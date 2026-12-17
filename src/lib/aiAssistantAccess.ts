import "server-only";

import { cache } from "react";
import { assistantScope, canUseAiAssistant, parsePilotUserIds } from "@/lib/aiAssistantPolicy.mjs";
import { serverSupabase } from "@/lib/serverSupabase";

/** Bật trong trang Admin > Trợ lý AI (cột staff_users.ai_assistant_enabled). Chưa có cột thì coi như tắt. */
const enabledInDatabase = cache(async (userId: string) => {
  const { data, error } = await serverSupabase.from("staff_users").select("ai_assistant_enabled").eq("id", userId).maybeSingle();
  return !error && (data as { ai_assistant_enabled?: boolean } | null)?.ai_assistant_enabled === true;
});

/** Lãnh đạo (TBT, admin), tài khoản Admin bật trên web, hoặc trong AI_ASSISTANT_PILOT_USER_IDS. */
export async function userCanUseAiAssistant(user: { id: string; role_code: string }) {
  if (canUseAiAssistant(user.role_code, user.id, parsePilotUserIds(process.env.AI_ASSISTANT_PILOT_USER_IDS))) return true;
  return enabledInDatabase(user.id);
}

/** Tài khoản dùng thử (không phải lãnh đạo): hiện ô Trợ lý AI, chỉ dữ liệu của chính mình. */
export async function isAiAssistantPilot(user: { id: string; role_code: string }) {
  return assistantScope(user.role_code) === "self" && await userCanUseAiAssistant(user);
}
