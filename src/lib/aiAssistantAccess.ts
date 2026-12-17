import "server-only";

import { assistantScope, canUseAiAssistant, parsePilotUserIds } from "@/lib/aiAssistantPolicy.mjs";

/** Lãnh đạo (TBT, admin) và các tài khoản dùng thử trong AI_ASSISTANT_PILOT_USER_IDS. */
export function userCanUseAiAssistant(user: { id: string; role_code: string }) {
  return canUseAiAssistant(user.role_code, user.id, parsePilotUserIds(process.env.AI_ASSISTANT_PILOT_USER_IDS));
}

/** Tài khoản dùng thử (không phải lãnh đạo): hiện ô Trợ lý AI, chỉ dữ liệu của chính mình. */
export function isAiAssistantPilot(user: { id: string; role_code: string }) {
  return assistantScope(user.role_code) === "self" && userCanUseAiAssistant(user);
}
