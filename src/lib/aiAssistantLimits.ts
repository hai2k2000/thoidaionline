import "server-only";

import { AI_ASSISTANT_ROLES, blockedByBudget, effectiveDailyLimit, normalizeFileKinds, type AiFileKind } from "@/lib/aiAssistantPolicy.mjs";
import { serverSupabase } from "@/lib/serverSupabase";

export type AiAssistantSettings = { default_daily_limit: number; monthly_budget_usd: number | null; stop_when_over_budget: boolean; allowed_file_types: AiFileKind[] };
const ENV_LIMIT = Number(process.env.AI_ASSISTANT_DAILY_LIMIT || 100);
const DEFAULTS: AiAssistantSettings = { default_daily_limit: Number.isInteger(ENV_LIMIT) ? ENV_LIMIT : 100, monthly_budget_usd: null, stop_when_over_budget: false, allowed_file_types: [] };

const vietnamParts = (now = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
export const vietnamDayStart = (now = new Date()) => `${vietnamParts(now)}T00:00:00+07:00`;
export const vietnamMonthStart = (now = new Date()) => `${vietnamParts(now).slice(0, 7)}-01T00:00:00+07:00`;
export const vietnamMonthKey = (now = new Date()) => vietnamParts(now).slice(0, 7);

/** Cấu hình chung; chưa có bảng (chưa chạy migration) thì dùng mặc định. Chưa có cột loại tệp thì không đọc tệp nào. */
export async function loadAiSettings(): Promise<AiAssistantSettings> {
  const full = await serverSupabase.from("ai_assistant_settings").select("default_daily_limit,monthly_budget_usd,stop_when_over_budget,allowed_file_types").eq("id", true).maybeSingle();
  const { data, error } = full.error
    ? await serverSupabase.from("ai_assistant_settings").select("default_daily_limit,monthly_budget_usd,stop_when_over_budget").eq("id", true).maybeSingle()
    : full;
  if (error || !data) return DEFAULTS;
  const row = data as { default_daily_limit: number; monthly_budget_usd: number | null; stop_when_over_budget: boolean; allowed_file_types?: unknown };
  return {
    default_daily_limit: Number(row.default_daily_limit),
    monthly_budget_usd: row.monthly_budget_usd === null ? null : Number(row.monthly_budget_usd),
    stop_when_over_budget: row.stop_when_over_budget === true,
    allowed_file_types: normalizeFileKinds(row.allowed_file_types),
  };
}

type ChatLog = { actor_id: string | null; entity_type?: string; new_data: { cost_usd?: number } | null; created_at: string };

/** Các lượt hỏi Trợ lý từ một thời điểm, kèm chi phí ước tính đã ghi. */
export async function loadChatLogs(since: string, actorId?: string, entityTypes: string[] = ["chat"]): Promise<ChatLog[]> {
  const rows: ChatLog[] = [];
  for (let page = 0; page < 20; page += 1) {
    let query = serverSupabase.from("audit_logs").select("actor_id,entity_type,new_data,created_at")
      .eq("module", "ai_assistant").in("entity_type", entityTypes).gte("created_at", since)
      .order("created_at", { ascending: true }).range(page * 1000, page * 1000 + 999);
    if (actorId) query = query.eq("actor_id", actorId);
    const { data, error } = await query;
    if (error || !data) break;
    rows.push(...(data as ChatLog[]));
    if (data.length < 1000) break;
  }
  return rows;
}

const costOf = (rows: ChatLog[]) => Math.round(rows.reduce((sum, row) => sum + (Number(row.new_data?.cost_usd) || 0), 0) * 10000) / 10000;

// Chi phí tháng dùng ở mọi câu hỏi: giữ 2 phút trong bộ nhớ để khỏi cộng lại toàn bộ nhật ký mỗi lần.
let monthCache: { key: string; at: number; cost: number } | null = null;
export async function monthCostUsd(): Promise<number> {
  const key = vietnamMonthKey();
  if (monthCache && monthCache.key === key && Date.now() - monthCache.at < 120_000) return monthCache.cost;
  // Gồm cả tiền đọc giọng (entity_type "speech").
  const cost = costOf(await loadChatLogs(vietnamMonthStart(), undefined, ["chat", "speech"]));
  monthCache = { key, at: Date.now(), cost };
  return cost;
}
export const addToMonthCost = (usd: number) => { if (monthCache && monthCache.key === vietnamMonthKey()) monthCache.cost += usd; };
export const totalCost = costOf;

export type LimitCheck = { ok: true } | { ok: false; code: "rate_limited" | "budget_exceeded"; text: string };

/** Kiểm tra trước khi hỏi: còn lượt trong ngày không, có bị dừng vì vượt ngân sách tháng không. */
export async function checkAiLimits(user: { id: string; role_code: string }): Promise<LimitCheck> {
  const [settings, personal, today, monthCost] = await Promise.all([
    loadAiSettings(),
    serverSupabase.from("staff_users").select("ai_assistant_daily_limit").eq("id", user.id).maybeSingle(),
    serverSupabase.from("audit_logs").select("id", { count: "exact", head: true })
      .eq("module", "ai_assistant").eq("entity_type", "chat").eq("actor_id", user.id).gte("created_at", vietnamDayStart()),
    monthCostUsd(),
  ]);
  const leader = AI_ASSISTANT_ROLES.includes(user.role_code);
  if (blockedByBudget(settings, monthCost, leader)) {
    return { ok: false, code: "budget_exceeded", text: "Trợ lý AI tạm dừng vì đã dùng hết ngân sách AI của tháng này. Anh/chị liên hệ quản trị nếu cần dùng tiếp." };
  }
  const personalLimit = personal.error ? null : (personal.data as { ai_assistant_daily_limit?: number | null } | null)?.ai_assistant_daily_limit ?? null;
  const limit = effectiveDailyLimit(personalLimit, settings.default_daily_limit);
  if ((today.count ?? 0) >= limit) {
    return { ok: false, code: "rate_limited", text: `Anh/chị đã dùng hết ${limit} lượt hỏi Trợ lý AI trong hôm nay. Ngày mai dùng tiếp được.` };
  }
  return { ok: true };
}

/** Báo một lần mỗi tháng cho các Admin khi chi phí vượt ngân sách. */
export async function alertBudgetIfOver(monthCost: number) {
  const settings = await loadAiSettings();
  const budget = settings.monthly_budget_usd;
  if (!budget || monthCost < budget) return;
  const admins = await serverSupabase.from("staff_users").select("id,roles!inner(code)").eq("active", true).eq("roles.code", "admin");
  if (admins.error || !admins.data?.length) return;
  const month = vietnamMonthKey();
  const rows = (admins.data as { id: string }[]).map((admin) => ({
    recipient_id: admin.id,
    type: "ai_budget",
    title: "Chi phí Trợ lý AI vượt ngân sách tháng",
    message: `Tháng ${month.slice(5)}/${month.slice(0, 4)} đã dùng khoảng ${monthCost.toFixed(2)} USD, vượt mức ${budget.toFixed(2)} USD.${settings.stop_when_over_budget ? " Trợ lý đã tạm dừng với nhân viên." : ""}`,
    href: "/ai-assistant-admin",
    event_key: `ai-budget:${month}:${admin.id}`,
    task_id: null,
  }));
  await serverSupabase.from("notifications").upsert(rows, { onConflict: "event_key", ignoreDuplicates: true });
}
