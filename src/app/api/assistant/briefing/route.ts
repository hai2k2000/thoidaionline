import { apiError, apiJson } from "@/lib/serverApi";
import { getSessionUser } from "@/lib/serverSession";
import { loadAssistantAddress } from "@/lib/aiAssistantAddress";
import { loadAssistantBriefing } from "@/lib/aiAssistantTools";
import { assistantGreeting, canUseAiAssistant, vietnamToday } from "@/lib/aiAssistantPolicy.mjs";

/** Lời chào và bản tin đầu phiên cho Trợ lý AI. */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return apiError("unauthenticated", 401);
  if (!canUseAiAssistant(user.role_code)) return apiError("forbidden", 403);
  const [address, briefing] = await Promise.all([
    loadAssistantAddress(user.id, user.full_name),
    loadAssistantBriefing(vietnamToday()),
  ]);
  return apiJson({ address, greeting: assistantGreeting(address), briefing });
}
