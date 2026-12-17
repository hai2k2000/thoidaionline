import { apiError, apiJson, readJsonObject, requireMutationActor } from "@/lib/serverApi";
import { userCanUseAiAssistant } from "@/lib/aiAssistantAccess";
import { addMemory, listMemories, removeMemory } from "@/lib/aiAssistantMemory";
import { AI_ASSISTANT_MAX_MEMORIES } from "@/lib/aiAssistantPolicy.mjs";
import { getSessionUser } from "@/lib/serverSession";

export const dynamic = "force-dynamic";

/** Bộ nhớ Trợ lý AI của chính người dùng: xem, thêm, xoá. Không ai khác xem được, kể cả Admin. */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return apiError("unauthenticated", 401);
  if (!await userCanUseAiAssistant(user)) return apiError("forbidden", 403);
  return apiJson({ memories: await listMemories(user.id), max: AI_ASSISTANT_MAX_MEMORIES });
}

export async function POST(request: Request) {
  const guard = await requireMutationActor();
  if (!guard.ok) return guard.response;
  if (!await userCanUseAiAssistant(guard.actor)) return apiError("forbidden", 403);
  const body = await readJsonObject(request);
  const result = await addMemory(guard.actor.id, body?.content, "user");
  return result.ok ? apiJson({ ok: true, memory: result.memory }) : apiJson({ ok: false, error: result.error }, 400);
}

export async function DELETE(request: Request) {
  const guard = await requireMutationActor();
  if (!guard.ok) return guard.response;
  if (!await userCanUseAiAssistant(guard.actor)) return apiError("forbidden", 403);
  const id = new URL(request.url).searchParams.get("id") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(id)) return apiError("invalid_request", 400);
  return await removeMemory(guard.actor.id, id) ? apiJson({ ok: true }) : apiError("not_found", 404);
}
