import { apiError, apiJson, readJsonObject, requireMutationActor, requireReadActor } from "@/lib/serverApi";
import { createSupportTicket, listSupportTickets } from "@/lib/supportTicketRepository";
import { SUPPORT_TICKET_STATUSES, validateSupportTicket } from "@/lib/supportTickets.mjs";

export const dynamic = "force-dynamic";

/** Ticket của chính người dùng; Admin thêm ?view=all để xem của mọi người. */
export async function GET(request: Request) {
  const guard = await requireReadActor();
  if (!guard.ok) return guard.response;
  const params = new URL(request.url).searchParams;
  const isAdmin = guard.actor.role_code === "admin";
  const all = params.get("view") === "all";
  if (all && !isAdmin) return apiError("forbidden", 403);
  const status = params.get("status");
  const result = await listSupportTickets(all ? null : guard.actor.id, status && (SUPPORT_TICKET_STATUSES as readonly string[]).includes(status) ? status : null);
  if (!result.ok) return result.error === "not_ready" ? apiError("service_unavailable", 503) : apiError("operation_failed", 500);
  return apiJson({ tickets: result.tickets, isAdmin });
}

export async function POST(request: Request) {
  const guard = await requireMutationActor();
  if (!guard.ok) return guard.response;
  const body = await readJsonObject(request);
  const parsed = validateSupportTicket(body);
  if (!parsed.ok) return apiJson({ ok: false, error: parsed.error }, 400);
  const source = body?.source === "ai" ? "ai" : "user";
  const result = await createSupportTicket({ id: guard.actor.id, full_name: guard.actor.full_name }, parsed.ticket, source);
  if (!result.ok) return result.error === "not_ready" ? apiError("service_unavailable", 503) : apiError("operation_failed", 500);
  return apiJson({ ok: true, ticket: result.ticket });
}
