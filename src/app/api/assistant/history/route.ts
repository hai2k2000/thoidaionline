import { apiError, apiJson, requireMutationActor } from "@/lib/serverApi";
import { userCanUseAiAssistant } from "@/lib/aiAssistantAccess";
import { normalizeStoredChat } from "@/lib/aiAssistantPolicy.mjs";
import { serverSupabase } from "@/lib/serverSupabase";
import { getSessionUser } from "@/lib/serverSession";

export const dynamic = "force-dynamic";

/** Lịch sử chat Trợ lý AI của chính người dùng, để mở lại trên máy khác hoặc sau khi đăng nhập lại. */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return apiError("unauthenticated", 401);
  if (!await userCanUseAiAssistant(user)) return apiError("forbidden", 403);
  const { data, error } = await serverSupabase.from("ai_assistant_conversations").select("messages,updated_at").eq("user_id", user.id).maybeSingle();
  if (error) return apiJson({ messages: [], available: false });
  return apiJson({ messages: normalizeStoredChat(data?.messages) ?? [], updatedAt: data?.updated_at ?? null, available: true });
}

export async function PUT(request: Request) {
  const guard = await requireMutationActor();
  if (!guard.ok) return guard.response;
  const actor = guard.actor;
  if (!await userCanUseAiAssistant(actor)) return apiError("forbidden", 403);
  const body = await request.json().catch(() => null) as { messages?: unknown } | null;
  const messages = normalizeStoredChat(body?.messages);
  if (!messages) return apiError("invalid_request", 400);
  const { error } = await serverSupabase.from("ai_assistant_conversations")
    .upsert({ user_id: actor.id, messages, updated_at: new Date().toISOString() }, { onConflict: "user_id" });
  if (error) return apiJson({ ok: false, available: false }, 503);
  return apiJson({ ok: true });
}
