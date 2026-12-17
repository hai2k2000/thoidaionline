import { apiError, apiJson, readJsonObject, requireMutationActor, requireReadActor } from "@/lib/serverApi";
import { AI_ASSISTANT_ROLES, parsePilotUserIds } from "@/lib/aiAssistantPolicy.mjs";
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
  const [users, usage] = await Promise.all([
    serverSupabase.from("staff_users")
      .select("id,full_name,username,active,ai_assistant_enabled,roles(code,name),departments!staff_users_department_id_fkey(name)")
      .eq("active", true).order("full_name").limit(2000),
    serverSupabase.from("audit_logs").select("actor_id,action,entity_type")
      .eq("module", "ai_assistant").gte("created_at", since).limit(50000),
  ]);
  if (users.error) return apiError("service_unavailable", 503);
  const pilots = parsePilotUserIds(process.env.AI_ASSISTANT_PILOT_USER_IDS);
  const counts = new Map<string, { questions: number; drafts: number }>();
  for (const row of (usage.data ?? []) as { actor_id: string | null; action: string; entity_type: string }[]) {
    if (!row.actor_id) continue;
    const entry = counts.get(row.actor_id) ?? { questions: 0, drafts: 0 };
    if (row.entity_type === "chat" && row.action === "answer") entry.questions += 1;
    else if (row.entity_type !== "chat" && row.entity_type !== "access") entry.drafts += 1;
    counts.set(row.actor_id, entry);
  }
  type Row = { id: string; full_name: string; username: string | null; ai_assistant_enabled: boolean | null; roles: { code: string; name: string } | null; departments: { name: string } | null };
  return apiJson({
    since,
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
  if (!userId || typeof body?.enabled !== "boolean") return apiError("invalid_request", 400);
  const { data, error } = await serverSupabase.from("staff_users")
    .update({ ai_assistant_enabled: body.enabled }).eq("id", userId).eq("active", true)
    .select("id").maybeSingle();
  if (error) return apiError("service_unavailable", 503);
  if (!data) return apiError("not_found", 404);
  await serverSupabase.from("audit_logs").insert({
    actor_id: guard.actor.id,
    module: "ai_assistant",
    entity_type: "access",
    entity_id: userId,
    action: body.enabled ? "enable" : "disable",
    new_data: { enabled: body.enabled },
  });
  return apiJson({ ok: true });
}
