import { apiError, apiJson, readJsonObject, requireMutationActor } from "@/lib/serverApi";
import { updateSupportTicket } from "@/lib/supportTicketRepository";
import { validateTicketUpdate } from "@/lib/supportTickets.mjs";

export const dynamic = "force-dynamic";

/** Admin cập nhật trạng thái và ghi chú trả lời của một ticket. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireMutationActor();
  if (!guard.ok) return guard.response;
  if (guard.actor.role_code !== "admin") return apiError("forbidden", 403);
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return apiError("invalid_request", 400);
  const parsed = validateTicketUpdate(await readJsonObject(request));
  if (!parsed.ok) return apiJson({ ok: false, error: parsed.error }, 400);
  const result = await updateSupportTicket(id, { id: guard.actor.id, full_name: guard.actor.full_name }, parsed.patch);
  if (!result.ok) return result.error === "not_found" ? apiError("not_found", 404) : apiError("operation_failed", 500);
  return apiJson({ ok: true, ticket: result.ticket });
}
