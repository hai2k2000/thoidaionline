import { TIME_24H_REGEX } from "@/lib/time24h.mjs";
import { apiError, apiJson, readJsonObject, requireMutationActor, requireReadActor, rpcFailure } from "@/lib/serverApi";
import { workScheduleRepository } from "@/lib/workScheduleRepository";
import { personalPlanViewScope } from "@/lib/personalPlanViewScope.mjs";
const date = /^\d{4}-\d{2}-\d{2}$/;
export async function GET(request: Request) {
  const guard = await requireReadActor();
  if (!guard.ok) return guard.response;
  const params = new URL(request.url).searchParams;
  const from = params.get("from") ?? "2000-01-01";
  const to = params.get("to") ?? "2100-12-31";
  if (guard.actor.role_code === "admin") {
    const result = await workScheduleRepository.list(from, to);
    return result.ok ? apiJson({ rows: result.rows }) : rpcFailure(result.error);
  }
  const othersScope = personalPlanViewScope(guard.actor.rbacPermissionScopes?.["schedule.view_all"]);
  const [organization, personal, others] = await Promise.all([
    workScheduleRepository.listOrganization(from, to),
    workScheduleRepository.listPersonal(from, to, guard.actor.id),
    othersScope
      ? workScheduleRepository.listPersonalOfOthers(from, to, othersScope, guard.actor.department_id)
      : Promise.resolve({ ok: true as const, rows: [] }),
  ]);
  if (!organization.ok) return rpcFailure(organization.error);
  if (!personal.ok) return rpcFailure(personal.error);
  if (!others.ok) return rpcFailure(others.error);
  const rows = [...new Map([...organization.rows, ...personal.rows, ...others.rows]
    .map((row) => [String((row as { id?: unknown }).id), row])).values()];
  return apiJson({ rows });
}
export async function POST(request: Request) { const guard = await requireMutationActor(); if (!guard.ok) return guard.response; const body = (await readJsonObject(request)) ?? {}; const title = typeof body.title === "string" ? body.title.trim() : ""; const workDate = typeof body.workDate === "string" ? body.workDate : ""; const endDate = typeof body.endDate === "string" ? body.endDate : workDate; const startTime = typeof body.startTime === "string" ? body.startTime : ""; const endTime = typeof body.endTime === "string" ? body.endTime : ""; if (body.planType !== "business" && body.planType !== "event") return apiError("invalid_request", 400); const planType = body.planType; const requestedParticipants = Array.isArray(body.participantIds) && body.participantIds.every((id) => typeof id === "string") ? body.participantIds as string[] : []; const participantIds = guard.actor.role_code === "admin" && requestedParticipants.length > 0 ? requestedParticipants : [guard.actor.id]; if (!title || title.length > 500 || !date.test(workDate) || !date.test(endDate) || endDate < workDate || (planType === "event" && endDate !== workDate) || (planType === "event" && (!TIME_24H_REGEX.test(startTime) || !TIME_24H_REGEX.test(endTime) || endTime <= startTime)) || participantIds.length > 50) return apiError("invalid_request", 400); const result = await workScheduleRepository.save(guard.actor.id, { id: typeof body.id === "string" ? body.id : undefined, workDate, endDate, planType, startTime: planType === "event" ? startTime : null, endTime: planType === "event" ? endTime : null, title, location: typeof body.location === "string" ? body.location.trim().slice(0, 500) || null : null, notes: typeof body.notes === "string" ? body.notes.trim().slice(0, 2000) || null : null, participantIds }, guard.actor.role_code === "admin"); return result.ok ? apiJson({ row: result.row }) : rpcFailure(result.error); }
export async function DELETE(request: Request) { const guard = await requireMutationActor(); if (!guard.ok) return guard.response; const id = new URL(request.url).searchParams.get("id"); if (!id) return apiError("invalid_request", 400); const result = await workScheduleRepository.remove(guard.actor.id, id, guard.actor.role_code === "admin"); return result.ok ? apiJson({ ok: true }) : rpcFailure(result.error); }
