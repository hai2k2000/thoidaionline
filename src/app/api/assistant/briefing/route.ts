import { apiError, apiJson } from "@/lib/serverApi";
import { getSessionUser } from "@/lib/serverSession";
import { loadAssistantAddress } from "@/lib/aiAssistantAddress";
import { loadAssistantBriefing } from "@/lib/aiAssistantTools";
import { assistantGreeting, assistantScope, vietnamToday } from "@/lib/aiAssistantPolicy.mjs";
import { userCanUseAiAssistant } from "@/lib/aiAssistantAccess";

/** Lời chào và bản tin đầu phiên cho Trợ lý AI (nhân viên dùng thử: chỉ việc của chính mình). */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return apiError("unauthenticated", 401);
  if (!await userCanUseAiAssistant(user)) return apiError("forbidden", 403);
  const scope = assistantScope(user.role_code);
  const [address, briefing] = await Promise.all([
    loadAssistantAddress(user.id, user.full_name),
    loadAssistantBriefing(vietnamToday(), scope === "self" ? user.id : null),
  ]);
  return apiJson({ address, greeting: assistantGreeting(address), briefing, scope });
}
