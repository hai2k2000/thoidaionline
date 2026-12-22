import { apiError, apiJson, readJsonObject, requireMutationActor, requireReadActor } from "@/lib/serverApi";
import { AI_ASSISTANT_ROLES, effectiveDailyLimit, normalizeFileKinds, parsePilotUserIds } from "@/lib/aiAssistantPolicy.mjs";
import { loadAiSettings, loadChatLogs, totalCost, vietnamDayStart } from "@/lib/aiAssistantLimits";
import { serverSupabase } from "@/lib/serverSupabase";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function monthStartVietnam(now = new Date()) {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh", year: "numeric", month: "2-digit" }).format(now);
  return `${day}-01T00:00:00+07:00`;
}

/** Danh sách nhân viên, trạng thái Trợ lý AI và số lượt hỏi trong tháng (chỉ Admin). */
export async function GET() {
  const guard = await requireReadActor();
  if (!guard.ok) return guard.response;
  if (guard.actor.role_code !== "admin") return apiError("forbidden", 403);
  const since = monthStartVietnam();
  const dayStart = vietnamDayStart();
  const [users, usage, settings, chats, personalLimits] = await Promise.all([
    serverSupabase.from("staff_users")
      .select("id,full_name,username,active,ai_assistant_enabled,roles(code,name),departments!staff_users_department_id_fkey(name)")
      .eq("active", true).order("full_name").limit(2000),
    serverSupabase.from("audit_logs").select("actor_id,action,entity_type")
      .eq("module", "ai_assistant").gte("created_at", since).limit(50000),
    loadAiSettings(),
    loadChatLogs(since, undefined, ["chat", "speech"]),
    // Cột hạn mức riêng có thể chưa có nếu migration chưa chạy: đọc tách riêng để không làm hỏng danh sách.
    serverSupabase.from("staff_users").select("id,ai_assistant_daily_limit").eq("active", true).limit(2000),
  ]);
  const costs = new Map<string, number>();
  const todayCounts = new Map<string, number>();
  for (const row of chats) {
    if (!row.actor_id) continue;
    costs.set(row.actor_id, (costs.get(row.actor_id) ?? 0) + (Number(row.new_data?.cost_usd) || 0));
    if (row.entity_type === "chat" && new Date(row.created_at) >= new Date(dayStart)) todayCounts.set(row.actor_id, (todayCounts.get(row.actor_id) ?? 0) + 1);
  }
  const limits = new Map<string, number | null>(((personalLimits.error ? [] : personalLimits.data) ?? []).map((row) => [String((row as { id: string }).id), (row as { ai_assistant_daily_limit: number | null }).ai_assistant_daily_limit ?? null]));
  const monthCost = totalCost(chats);
  if (users.error) return apiError("service_unavailable", 503);
  const pilots = parsePilotUserIds(process.env.AI_ASSISTANT_PILOT_USER_IDS);
  const counts = new Map<string, { questions: number; drafts: number }>();
  for (const row of (usage.data ?? []) as { actor_id: string | null; action: string; entity_type: string }[]) {
    if (!row.actor_id) continue;
    const entry = counts.get(row.actor_id) ?? { questions: 0, drafts: 0 };
    if (row.entity_type === "chat" && row.action === "answer") entry.questions += 1;
    else if (!["chat", "access", "settings", "speech"].includes(row.entity_type)) entry.drafts += 1;
    counts.set(row.actor_id, entry);
  }
  type Row = { id: string; full_name: string; username: string | null; ai_assistant_enabled: boolean | null; roles: { code: string; name: string } | null; departments: { name: string } | null };
  return apiJson({
    since,
    settings,
    limitsAvailable: !personalLimits.error,
    monthCostUsd: monthCost,
    users: ((users.data ?? []) as unknown as Row[]).map((row) => {
      const roleCode = row.roles?.code ?? "";
      const leader = AI_ASSISTANT_ROLES.includes(roleCode);
      const viaEnv = pilots.includes(row.id.toLowerCase());
      return {
        id: row.id,
        fullName: row.full_name,
        username: row.username,
        roleName: row.roles?.name ?? roleCode,
        departmentName: row.departments?.name ?? null,
        leader,
        viaEnv,
        enabled: leader || viaEnv || row.ai_assistant_enabled === true,
        toggled: row.ai_assistant_enabled === true,
        usage: counts.get(row.id) ?? { questions: 0, drafts: 0 },
        costUsd: Math.round((costs.get(row.id) ?? 0) * 10000) / 10000,
        today: todayCounts.get(row.id) ?? 0,
        dailyLimit: limits.get(row.id) ?? null,
        effectiveLimit: effectiveDailyLimit(limits.get(row.id) ?? null, settings.default_daily_limit),
      };
    }),
  });
}

/** Bật/tắt Trợ lý AI cho một nhân viên (lãnh đạo luôn có). */
export async function PATCH(request: Request) {
  const guard = await requireMutationActor();
  if (!guard.ok) return guard.response;
  if (guard.actor.role_code !== "admin") return apiError("forbidden", 403);
  const body = await readJsonObject(request);
  const userId = typeof body?.userId === "string" && UUID.test(body.userId) ? body.userId : null;
  const update: { ai_assistant_enabled?: boolean; ai_assistant_daily_limit?: number | null } = {};
  if (typeof body?.enabled === "boolean") update.ai_assistant_enabled = body.enabled;
  if (body && "dailyLimit" in body) {
    const value = body.dailyLimit;
    if (value === null) update.ai_assistant_daily_limit = null;
    else if (Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 10000) update.ai_assistant_daily_limit = value as number;
    else return apiError("invalid_request", 400);
  }
  if (!userId || !Object.keys(update).length) return apiError("invalid_request", 400);
  const { data, error } = await serverSupabase.from("staff_users")
    .update(update).eq("id", userId).eq("active", true)
    .select("id").maybeSingle();
  if (error) return apiError("service_unavailable", 503);
  if (!data) return apiError("not_found", 404);
  await serverSupabase.from("audit_logs").insert({
    actor_id: guard.actor.id,
    module: "ai_assistant",
    entity_type: "access",
    entity_id: userId,
    action: update.ai_assistant_enabled === undefined ? "set_limit" : update.ai_assistant_enabled ? "enable" : "disable",
    new_data: update,
  });
  return apiJson({ ok: true });
}

/** Cấu hình chung: lượt hỏi mặc định mỗi ngày, ngân sách tháng (USD), có dừng khi vượt không. */
export async function PUT(request: Request) {
  const guard = await requireMutationActor();
  if (!guard.ok) return guard.response;
  if (guard.actor.role_code !== "admin") return apiError("forbidden", 403);
  const body = await readJsonObject(request);
  const limit = body?.defaultDailyLimit;
  const budget = body?.monthlyBudgetUsd;
  const stop = body?.stopWhenOverBudget;
  if (!Number.isInteger(limit) || (limit as number) < 0 || (limit as number) > 10000) return apiError("invalid_request", 400);
  if (budget !== null && (typeof budget !== "number" || !Number.isFinite(budget) || budget < 0 || budget > 100000)) return apiError("invalid_request", 400);
  if (typeof stop !== "boolean") return apiError("invalid_request", 400);
  const fileTypes = body?.allowedFileTypes;
  if (fileTypes !== undefined && (!Array.isArray(fileTypes) || normalizeFileKinds(fileTypes).length !== fileTypes.length)) return apiError("invalid_request", 400);
  const row = { id: true, default_daily_limit: limit as number, monthly_budget_usd: budget === null ? null : Math.round((budget as number) * 100) / 100, stop_when_over_budget: stop, ...(fileTypes !== undefined ? { allowed_file_types: normalizeFileKinds(fileTypes) } : {}), updated_at: new Date().toISOString(), updated_by: guard.actor.id };
  const { error } = await serverSupabase.from("ai_assistant_settings").upsert(row, { onConflict: "id" });
  if (error) return apiError("service_unavailable", 503);
  await serverSupabase.from("audit_logs").insert({ actor_id: guard.actor.id, module: "ai_assistant", entity_type: "settings", action: "update", new_data: row });
  return apiJson({ ok: true });
}
