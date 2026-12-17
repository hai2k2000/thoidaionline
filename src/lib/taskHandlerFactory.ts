import { readTaskAttachmentMetadata, TASK_ATTACHMENT_FORMAT_MESSAGE } from "./taskAttachmentPolicy.mjs";
import { normalizeTaskLink } from "./taskLinkPolicy.mjs";
import { taskAttachmentHeaders, taskAttachmentRange } from "./taskAttachmentResponse.mjs";
import { TIME_24H_REGEX } from "./time24h.mjs";
import type {
  AuthorizationActor,
  TaskAccessSnapshot,
  TaskAction,
} from "./authorization";
import type { ServerAuthUser } from "./serverSession";
import { parseTaskListSearchParams } from "./taskFilters.mjs";
import { canUseJournalism } from "./journalismScope.mjs";
import { normalizeQuickReportBatch } from "./quickReportContract.mjs";
import type {
  AssignedTaskInput,
  LegacyEvaluationInput,
  TaskAssignmentBatchInput,
  TaskAssignmentBatchTask,
  QuickReportBatchInput,
  TaskRepository,
} from "./taskContracts";

type Guard =
  | { ok: true; actor: ServerAuthUser }
  | { ok: false; response: Response };

type Dependencies = {
  resolveAssignmentActor?: (id: string) => Promise<AuthorizationActor | null>;
  repository: TaskRepository;
  readActor: () => Promise<Guard>;
  mutationActor: () => Promise<Guard>;
  json: (body: unknown, status?: number) => Response;
  error: (code: "forbidden" | "invalid_request" | "not_found" | "conflict" | "service_unavailable", status: number) => Response;
  rpcFailure: (error: { code?: string | null }) => Response;
  asUuid: (value: unknown) => string | null;
  canAssignToDepartment: (
    actor: AuthorizationActor,
    departmentId: string | null,
  ) => boolean;
  resolveAssignmentParticipants: (actor: AuthorizationActor, input: {
    departmentId: string; assigneeId: string; reviewerId: string;
    collaboratorIds: string[]; watcherIds: string[];
    groupDepartmentId: string | null; excludedMemberIds: string[];
  }) => Promise<{ ok: true; collaboratorIds: string[]; watcherIds: string[] } | { ok: false }>;
  canTaskAction: (
    actor: AuthorizationActor,
    task: TaskAccessSnapshot,
    action: TaskAction,
  ) => boolean;
  shadowTaskAction?: (
    user: ServerAuthUser,
    task: TaskAccessSnapshot,
    action: TaskAction,
    legacyResult: boolean,
  ) => Promise<void>;
  taskRbacEnabled?: boolean;
  taskRbacBaseChecker?: (user: ServerAuthUser, action: TaskAction) => Promise<(task: TaskAccessSnapshot) => boolean>;
  taskRbacBaseAllowed?: (
    user: ServerAuthUser,
    action: TaskAction | "create",
    task?: TaskAccessSnapshot,
  ) => Promise<boolean>;
  normalizeLegacyEvaluationInput: (
    input: Record<string, unknown>,
  ) => Omit<LegacyEvaluationInput, "employeeId">;
  newUuid: () => string;
  uploadPrivateAttachment: (path: string, data: ArrayBuffer, mimeType: string) => Promise<{ ok: true } | { ok: false; error: { code?: string | null } }>;
  removePrivateAttachment: (path: string) => Promise<void>;
  suggestCompletionScore?: (taskId: string, actorId: string) => Promise<
    | { ok: true; suggestion: unknown }
    | { ok: false; code: "not_configured" | "not_found" | "refused" | "upstream_error" }
  >;
  downloadPrivateAttachment: (path: string, range?: string) => Promise<{ ok: true; data: Blob } | { ok: false; error: { code?: string | null } }>;
};

const toActor = (user: ServerAuthUser): AuthorizationActor => ({
  id: user.id,
  departmentId: user.department_id,
  roleCode: user.role_code,
  roleLevel: user.role_level,
  permissions: user.permissions,
});

const bodyObject = async (
  request: Request,
): Promise<Record<string, unknown> | null> => {
  const value = await request.json().catch(() => null);
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
};

const cleanText = (value: unknown, max: number) => {
  if (typeof value !== "string") return "";
  const normalized = value.normalize("NFC").trim();
  return [...normalized].length <= max ? normalized : "";
};

const dateValue = (value: unknown) => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
    ? value
    : null;
};

const timeValue = (value: unknown) =>
  typeof value === "string" && TIME_24H_REGEX.test(value)
    ? value
    : null;

const batchPriority = (value: unknown) =>
  ["low", "normal", "high", "urgent"].find((item) => item === value) as TaskAssignmentBatchTask["priority"] | undefined;

const batchIds = (value: unknown, asUuid: (value: unknown) => string | null) =>
  Array.isArray(value)
    ? (() => {
        const ids = value.map(asUuid);
        return ids.every((id): id is string => id !== null)
          ? [...new Set(ids)]
          : null;
      })()
    : null;

export function createTaskApplication(deps: Dependencies) {
  const taskGuard = async (
    user: ServerAuthUser,
    taskId: string,
    action: TaskAction,
  ) => {
    const accessResult = await deps.repository.access(taskId);
    if (!accessResult.ok) return deps.rpcFailure(accessResult.error);
    if (!accessResult.data) return deps.error("not_found", 404);
    const legacyResult = deps.canTaskAction(toActor(user), accessResult.data, action);
    await deps.shadowTaskAction?.(user, accessResult.data, action, legacyResult);
    let rbacBaseAllowed = !deps.taskRbacEnabled;
    if (deps.taskRbacEnabled && deps.taskRbacBaseAllowed) {
      try {
        rbacBaseAllowed = await deps.taskRbacBaseAllowed(user, action, accessResult.data);
      } catch {
        rbacBaseAllowed = false;
      }
    }
    return legacyResult
      && (!deps.taskRbacEnabled || rbacBaseAllowed)
      ? accessResult.data
      : deps.error("forbidden", 403);
  };

  const guardedBody = async (request: Request) => {
    const guard = await deps.mutationActor();
    if (!guard.ok) return guard.response;
    const body = await bodyObject(request);
    if (!body) return deps.error("invalid_request", 400);
    return { actor: guard.actor, body };
  };

  const authorizeMutation = async (
    actor: ServerAuthUser,
    taskIdValue: unknown,
    action: TaskAction,
  ) => {
    const taskId = deps.asUuid(taskIdValue);
    if (!taskId) return deps.error("invalid_request", 400);
    const access = await taskGuard(actor, taskId, action);
    if (access instanceof Response) return access;
    return taskId;
  };

  return {
    async viewableTaskIds(user: ServerAuthUser, taskIds: string[]): Promise<{ ok: true; ids: Set<string> } | { ok: false }> {
      const result = await deps.repository.accessMany(taskIds);
      if (!result.ok) return { ok: false };
      let checker: ((task: TaskAccessSnapshot) => boolean) | null = null;
      if (deps.taskRbacEnabled) {
        try { checker = await deps.taskRbacBaseChecker?.(user, "view") ?? null; }
        catch { checker = null; }
      }
      const ids = new Set<string>();
      for (const task of result.data) {
        let rbacBaseAllowed = !deps.taskRbacEnabled;
        if (checker) { try { rbacBaseAllowed = checker(task); } catch { rbacBaseAllowed = false; } }
        // Batch reads omit shadowTaskAction because it makes an RPC per task.
        if (deps.canTaskAction(toActor(user), task, "view") && (!deps.taskRbacEnabled || rbacBaseAllowed)) ids.add(task.id);
      }
      return { ok: true, ids };
    },
    async list(request: Request) {
      const guard = await deps.readActor();
      if (!guard.ok) return guard.response;
      const url = new URL(request.url);
      const query = parseTaskListSearchParams(url.searchParams, { defaultJournalism: "exclude", journalismUiHidden: false });
      if (query.journalism === "only" && !canUseJournalism({
        roleCode: guard.actor.role_code,
        departmentCode: guard.actor.department_code,
        rbacPermissions: guard.actor.rbacPermissions,
      })) {
        return deps.error("forbidden", 403);
      }
      if (query.fromDate && query.toDate && query.fromDate > query.toDate) {
        return deps.error("invalid_request", 400);
      }
      const result = await deps.repository.list(toActor(guard.actor), query);
      return result.ok
        ? deps.json({ tasks: result.data })
        : deps.rpcFailure(result.error);
    },

    async detail(taskIdValue: unknown) {
      const guard = await deps.readActor();
      if (!guard.ok) return guard.response;
      const taskId = deps.asUuid(taskIdValue);
      if (!taskId) return deps.error("invalid_request", 400);
      const access = await taskGuard(guard.actor, taskId, "view");
      if (access instanceof Response) return access;
      const result = await deps.repository.detail(taskId);
      if (!result.ok) return deps.rpcFailure(result.error);
      if (!result.data) return deps.error("not_found", 404);
      const canViewAllLegacy = deps.canTaskAction(
        toActor(guard.actor),
        access,
        "legacy_evaluate",
      );
      return deps.json({
        task: {
          ...result.data,
          legacy_evaluations: canViewAllLegacy
            ? result.data.legacy_evaluations
            : result.data.legacy_evaluations.filter(
                (row) => row.employee_id === guard.actor.id,
              ),
        },
      });
    },

    async submitStructuredProgress(request: Request, taskIdValue: unknown) {
      const guarded = await guardedBody(request);
      if (guarded instanceof Response) return guarded;
      const { actor, body } = guarded;
      const taskId = await authorizeMutation(actor, taskIdValue, "report");
      if (taskId instanceof Response) return taskId;
      const reportedOn = dateValue(body.reportedOn);
      const reportStatus = ["in_progress", "blocked", "waiting", "nearly_done"]
        .find((value) => value === body.reportStatus);
      const progressText = cleanText(body.progressText, 10000);
      const blockers = cleanText(body.blockers, 10000) || null;
      if (!reportedOn || !reportStatus || !progressText || (reportStatus === "blocked" && !blockers)) {
        return deps.error("invalid_request", 400);
      }
      const result = await deps.repository.submitStructuredProgress(actor.id, taskId, {
        reportedOn, reportStatus, progressText, blockers,
      });
      return result.ok ? deps.json({ report: result.data }, 201) : deps.rpcFailure(result.error);
    },

    async submitQualitativeEvaluation(request: Request, taskIdValue: unknown) {
      const guarded = await guardedBody(request);
      if (guarded instanceof Response) return guarded;
      const { actor, body } = guarded;
      const evaluationText = cleanText(body.evaluationText, 10000);
      const evaluationSource = body.evaluationSource === undefined
        ? "chatgpt"
        : body.evaluationSource === "chatgpt" || body.evaluationSource === "leader"
          ? body.evaluationSource
          : null;
      const suppliedDeadline = body.evaluationDeadline !== undefined
        && body.evaluationDeadline !== null
        && body.evaluationDeadline !== "";
      const evaluationDeadline = suppliedDeadline
        ? dateValue(body.evaluationDeadline)
        : null;
      if (!evaluationText || !evaluationSource || (suppliedDeadline && !evaluationDeadline)) {
        return deps.error("invalid_request", 400);
      }
      const taskId = await authorizeMutation(actor, taskIdValue,
        evaluationSource === "leader" ? "leader_evaluate" : "evaluate");
      if (taskId instanceof Response) return taskId;
      const result = await deps.repository.submitQualitativeEvaluation(actor.id, taskId, {
        evaluationText, evaluationDeadline, evaluationSource,
      });
      return result.ok
        ? deps.json({ evaluation: result.data }, 201)
        : deps.rpcFailure(result.error);
    },

    async generateAiEvaluation(request: Request, taskIdValue: unknown) {
      const guarded = await guardedBody(request);
      if (guarded instanceof Response) return guarded;
      const taskId = await authorizeMutation(guarded.actor, taskIdValue, "evaluate");
      if (taskId instanceof Response) return taskId;
      return deps.error("service_unavailable", 503);
    },

    /** AI chỉ gợi ý điểm; người duyệt tự xem và bấm lưu qua review-completion. */
    async suggestCompletionScore(_request: Request, taskIdValue: unknown) {
      const guard = await deps.mutationActor();
      if (!guard.ok) return guard.response;
      const taskId = await authorizeMutation(guard.actor, taskIdValue, "review");
      if (taskId instanceof Response) return taskId;
      if (!deps.suggestCompletionScore) return deps.error("service_unavailable", 503);
      const result = await deps.suggestCompletionScore(taskId, guard.actor.id);
      if (result.ok) return deps.json({ suggestion: result.suggestion });
      if (result.code === "not_found") return deps.error("not_found", 404);
      return deps.json({ error: { code: `ai_${result.code}` } }, result.code === "not_configured" ? 503 : 502);
    },

    async submitAssignedCompletion(_request: Request, taskIdValue: unknown) {
      const guard = await deps.mutationActor();
      if (!guard.ok) return guard.response;
      const taskId = await authorizeMutation(guard.actor, taskIdValue, "complete_assigned");
      if (taskId instanceof Response) return taskId;
      const result = await deps.repository.submitAssignedCompletion(guard.actor.id, taskId);
      return result.ok ? deps.json({ task: result.data }) : deps.rpcFailure(result.error);
    },
    async reviewAssignedCompletion(request: Request, taskIdValue: unknown) {
      const guarded = await guardedBody(request);
      if (guarded instanceof Response) return guarded;
      const { actor, body } = guarded;
      const taskId = await authorizeMutation(actor, taskIdValue, "review");
      if (taskId instanceof Response) return taskId;
      if (Array.isArray(body.requirementResults)) {
        const requirementScore = Number(body.requirementScore);
        const collaborationScore = Number(body.collaborationScore);
        const initiativeScore = Number(body.initiativeScore);
        const allowedScore = (score: number) => [5, 10, 15, 20].includes(score);
        if (!Number.isFinite(requirementScore) || requirementScore < 0 || requirementScore > 60 || !allowedScore(collaborationScore) || !allowedScore(initiativeScore)) return deps.error("invalid_request", 400);
        const results = body.requirementResults.filter((item) => item && typeof item === "object" && typeof (item as Record<string, unknown>).achieved === "boolean");
        if (results.length !== body.requirementResults.length) return deps.error("invalid_request", 400);
        const result = await deps.repository.scoreTaskCompletion(actor.id, taskId, results, requirementScore, collaborationScore, initiativeScore, cleanText(body.note, 2000) || null);
        return result.ok ? deps.json({ task: result.data }) : deps.rpcFailure(result.error);
      }
      const decision = body.decision === "approve" || body.decision === "return" ? body.decision : null;
      const reason = cleanText(body.reason, 2000) || null;
      if (!decision || (decision === "return" && !reason)) return deps.error("invalid_request", 400);
      const result = await deps.repository.reviewAssignedCompletion(actor.id, taskId, decision, reason);
      return result.ok ? deps.json({ task: result.data }) : deps.rpcFailure(result.error);
    },

    async cancelAssigned(request: Request, taskIdValue: unknown) {
      const guarded = await guardedBody(request);
      if (guarded instanceof Response) return guarded;
      const { actor, body } = guarded;
      const taskId = await authorizeMutation(actor, taskIdValue, "assigned_cancel");
      if (taskId instanceof Response) return taskId;
      const reason = cleanText(body.reason, 2000);
      if (!reason) return deps.error("invalid_request", 400);
      const result = await deps.repository.cancelAssigned(actor.id, taskId, reason);
      return result.ok ? deps.json({ task: result.data }) : deps.rpcFailure(result.error);
    },

    async changeAssignedDeadline(request: Request, taskIdValue: unknown) {
      const guarded = await guardedBody(request);
      if (guarded instanceof Response) return guarded;
      const { actor, body } = guarded;
      const taskId = await authorizeMutation(actor, taskIdValue, "assigned_deadline");
      if (taskId instanceof Response) return taskId;
      const dueDate = dateValue(body.dueDate);
      const reason = cleanText(body.reason, 2000);
      if (!dueDate || !reason) return deps.error("invalid_request", 400);
      const result = await deps.repository.changeAssignedDeadline(actor.id, taskId, dueDate, reason);
      return result.ok ? deps.json({ task: result.data }) : deps.rpcFailure(result.error);
    },

    async addLink(request: Request, taskIdValue: unknown) {
      const guard = await deps.mutationActor();
      if (!guard.ok) return guard.response;
      const taskId = guard.actor.role_code === "admin" ? deps.asUuid(taskIdValue) : await authorizeMutation(guard.actor, taskIdValue, "attachment");
      if (!taskId) return deps.error("invalid_request", 400);
      if (taskId instanceof Response) return taskId;
      if (guard.actor.role_code === "admin") {
        const access = await deps.repository.access(taskId);
        if (!access.ok) return deps.rpcFailure(access.error);
        if (!access.data) return deps.error("not_found", 404);
        if (access.data.status === "cancelled") return deps.error("forbidden", 403);
      }
      const body = await bodyObject(request);
      const input = body && normalizeTaskLink(body.url, body.title);
      if (!input) return deps.error("invalid_request", 400);
      const result = await deps.repository.addLink(guard.actor.id, taskId, input);
      return result.ok ? deps.json({ link: result.data }, 201) : deps.rpcFailure(result.error);
    },

    async deleteLink(_request: Request, taskIdValue: unknown, linkIdValue: unknown) {
      const guard = await deps.mutationActor();
      if (!guard.ok) return guard.response;
      const taskId = deps.asUuid(taskIdValue);
      const linkId = deps.asUuid(linkIdValue);
      if (!taskId || !linkId) return deps.error("invalid_request", 400);
      // The RPC enforces admin-or-creator permission, including cancelled tasks.
      const result = await deps.repository.deleteLink(guard.actor.id, taskId, linkId);
      if (!result.ok) return deps.rpcFailure(result.error);
      return result.data ? deps.json({ link: result.data }) : deps.error("not_found", 404);
    },

    async uploadAttachment(request: Request, taskIdValue: unknown) {
      const guard = await deps.mutationActor();
      if (!guard.ok) return guard.response;
      const taskId = guard.actor.role_code === "admin" ? deps.asUuid(taskIdValue) : await authorizeMutation(guard.actor, taskIdValue, "attachment");
      if (!taskId) return deps.error("invalid_request", 400);
      if (!(taskId instanceof Response) && guard.actor.role_code === "admin") {
        const access = await deps.repository.access(taskId);
        if (!access.ok) return deps.rpcFailure(access.error);
        if (!access.data) return deps.error("not_found", 404);
        if (access.data.status === "cancelled") return deps.error("forbidden", 403);
      }
      if (taskId instanceof Response) return taskId;
      const form = await request.formData().catch(() => null);
      const file = form?.get("file");
      if (!(file instanceof File)) return deps.error("invalid_request", 400);
      const metadata = await readTaskAttachmentMetadata(file);
      if (!metadata) return deps.json({ error: { code: "invalid_request", message: TASK_ATTACHMENT_FORMAT_MESSAGE } }, 400);
      const { extension, mimeType } = metadata;
      const storagePath = `${taskId}/${deps.newUuid()}.${extension}`;
      const upload = await deps.uploadPrivateAttachment(storagePath, await file.arrayBuffer(), mimeType);
      if (!upload.ok) return deps.rpcFailure(upload.error);
      const result = await deps.repository.addAttachmentMetadata(guard.actor.id, taskId, {
        storagePath, fileName: file.name.slice(0, 500), mimeType, sizeBytes: file.size,
      });
      if (!result.ok) {
        await deps.removePrivateAttachment(storagePath);
        return deps.rpcFailure(result.error);
      }
      return deps.json({ attachment: result.data }, 201);
    },

    async downloadAttachment(taskIdValue: unknown, attachmentIdValue: unknown, request?: Request) {
      const guard = await deps.readActor();
      if (!guard.ok) return guard.response;
      const taskId = deps.asUuid(taskIdValue);
      const attachmentId = deps.asUuid(attachmentIdValue);
      if (!taskId || !attachmentId) return deps.error("invalid_request", 400);
      const access = await taskGuard(guard.actor, taskId, "view");
      if (access instanceof Response) return access;
      const attachment = await deps.repository.attachment(taskId, attachmentId);
      if (!attachment.ok) return deps.rpcFailure(attachment.error);
      if (!attachment.data) return deps.error("not_found", 404);
      const metadata = attachment.data;
      const headers = taskAttachmentHeaders(metadata, request ? new URL(request.url).searchParams.get("disposition") ?? "inline" : "inline");
      const rangeHeader = request?.headers.get("range");
      const range = taskAttachmentRange(rangeHeader, metadata.size_bytes);
      if (range === false) {
        headers.set("Content-Range", `bytes */${metadata.size_bytes}`);
        return new Response(null, { status: 416, headers });
      }
      const downloaded = await deps.downloadPrivateAttachment(metadata.storage_path, range ? rangeHeader! : undefined);
      if (!downloaded.ok) return deps.rpcFailure(downloaded.error);
      let data = downloaded.data;
      if (range) {
        const length = range.end - range.start + 1;
        // Storage may ignore Range and return the full Blob; still serve correct partial bytes.
        if (data.size === metadata.size_bytes) data = data.slice(range.start, range.end + 1);
        if (data.size !== length) return deps.error("service_unavailable", 503);
        headers.set("Content-Range", `bytes ${range.start}-${range.end}/${metadata.size_bytes}`);
      }
      headers.set("Content-Length", String(data.size));
      return new Response(data.stream(), { status: range ? 206 : 200, headers });
    },
    async deleteAttachment(request: Request, taskIdValue: unknown, attachmentIdValue: unknown) {
      const guard = await deps.mutationActor();
      if (!guard.ok) return guard.response;
      if (guard.actor.role_code !== "admin") return deps.error("forbidden", 403);
      const taskId = deps.asUuid(taskIdValue); const attachmentId = deps.asUuid(attachmentIdValue);
      if (!taskId || !attachmentId) return deps.error("not_found", 404);
      const body = await request.json().catch(() => null) as Record<string, unknown> | null;
      const reason = cleanText(body?.reason, 2000);
      if (!reason) return deps.error("invalid_request", 400);
      const result = await deps.repository.deleteAttachment(guard.actor.id, taskId, attachmentId, reason);
      if (!result.ok) return deps.rpcFailure(result.error);
      if (!result.data) return deps.error("not_found", 404);
      try { await deps.removePrivateAttachment(result.data.storage_path); }
      catch { return deps.error("service_unavailable", 503); }
      return deps.json({ attachment: result.data });
    },

    async createPersonal(request: Request) {
      const guarded = await guardedBody(request);
      if (guarded instanceof Response) return guarded;
      const { actor, body } = guarded;
      const title = cleanText(body.title, 500);
      const description = cleanText(body.description, 10000);
      const startDate = dateValue(body.startDate);
      const dueDate = dateValue(body.dueDate);
      const evaluationCriteria = cleanText(body.evaluationCriteria, 10000) || null;
      const recurrenceFrequency = body.recurrenceFrequency === "daily" || body.recurrenceFrequency === "weekly" || body.recurrenceFrequency === "monthly" ? body.recurrenceFrequency : body.recurrenceFrequency === null ? null : undefined;
      const recurrenceEndsOn = body.recurrenceEndsOn === null ? null : dateValue(body.recurrenceEndsOn);
      if (!title || !description || !startDate || !dueDate || startDate > dueDate) {
        return deps.error("invalid_request", 400);
      }
      if (recurrenceFrequency === undefined || (body.recurrenceEndsOn !== null && !recurrenceEndsOn) || (recurrenceFrequency === null && recurrenceEndsOn !== null) || (recurrenceEndsOn !== null && dueDate !== null && recurrenceEndsOn < dueDate)) return deps.error("invalid_request", 400);
      if (deps.taskRbacEnabled) {
        if (!deps.taskRbacBaseAllowed) return deps.error("forbidden", 403);
        try {
          if (!await deps.taskRbacBaseAllowed(actor, "create")) return deps.error("forbidden", 403);
        } catch { return deps.error("forbidden", 403); }
      }
      const result = await deps.repository.createPersonal(actor.id, {
        title, description, startDate, dueDate, evaluationCriteria, recurrenceFrequency, recurrenceEndsOn,
      });
      return result.ok
        ? deps.json({ task: result.data }, 201)
        : deps.rpcFailure(result.error);
    },

    async quickReport(request: Request) {
      const guarded = await guardedBody(request);
      if (guarded instanceof Response) return guarded;
      const { actor, body } = guarded;
      if (!actor.rbacPermissions.includes("task.quick_report.create")) return deps.error("forbidden", 403);
      const requestId = deps.asUuid(body.requestId);
      if (!requestId) return deps.error("invalid_request", 400);
      let rows: ReturnType<typeof normalizeQuickReportBatch>;
      try {
        rows = normalizeQuickReportBatch(body.rows);
      } catch (error) {
        const message = error instanceof Error ? error.message : "invalid quick report";
        const match = /^row (\d+): (.+)$/.exec(message);
        return deps.json({ error: { code: "invalid_request", rowIndex: match ? Number(match[1]) - 1 : null, message: match?.[2] ?? message } }, 400);
      }
      const input = { requestId, rows } as QuickReportBatchInput;
      const result = await deps.repository.createQuickReportBatch(actor.id, input);
      return result.ok ? deps.json(result.data, 201) : deps.rpcFailure(result.error);
    },

    async editPersonal(request: Request, taskIdValue: unknown) {
      const guarded = await guardedBody(request);
      if (guarded instanceof Response) return guarded;
      const { actor, body } = guarded;
      const taskId = await authorizeMutation(actor, taskIdValue, "personal_edit");
      if (taskId instanceof Response) return taskId;
      const title = cleanText(body.title, 500);
      const description = cleanText(body.description, 10000);
      const startDate = dateValue(body.startDate);
      const evaluationCriteria = cleanText(body.evaluationCriteria, 10000) || null;
      if (!title || !description || !startDate) return deps.error("invalid_request", 400);
      const result = await deps.repository.editPersonal(actor.id, taskId, {
        title, description, startDate, evaluationCriteria,
      });
      return result.ok ? deps.json({ task: result.data }) : deps.rpcFailure(result.error);
    },

    async adminEditTask(request: Request, taskIdValue: unknown) {
      const guarded = await guardedBody(request);
      if (guarded instanceof Response) return guarded;
      const { actor, body } = guarded;
      if (actor.role_code !== "admin") return deps.error("forbidden", 403);
      const taskId = await authorizeMutation(actor, taskIdValue, "admin_edit");
      if (taskId instanceof Response) return taskId;
      const title = cleanText(body.title, 500);
      const description = cleanText(body.description, 10000);
      const startDate = dateValue(body.startDate);
      const dueDate = dateValue(body.dueDate);
      const hasDueDate = body.dueDate != null && body.dueDate !== "";
      const hasDueTime = body.dueTime != null && body.dueTime !== "";
      const dueTime = hasDueTime ? timeValue(body.dueTime) : null;
      const priority = ["low", "normal", "high", "urgent"].find((value) => value === body.priority);
      const status = ["new", "in_progress", "blocked", "waiting", "pending_review", "done", "rejected", "cancelled"].find((value) => value === body.status);
      const evaluationCriteria = typeof body.evaluationCriteria === "string" ? body.evaluationCriteria : null;
      const reason = cleanText(body.reason, 2000);
      const expectedUpdatedAt = typeof body.expectedUpdatedAt === "string" && !Number.isNaN(Date.parse(body.expectedUpdatedAt)) ? body.expectedUpdatedAt : null;
      const invalid = (field: string) => deps.json({ error: { code: "invalid_request", field } }, 400);
      if (body.expectedUpdatedAt !== undefined && expectedUpdatedAt === null) return invalid("expectedUpdatedAt");
      if (evaluationCriteria !== null && evaluationCriteria.length > 10000) return invalid("requirements");
      if (!title) return invalid("title");
      if (!description) return invalid("description");
      if (!startDate) return invalid("startDate");
      if (hasDueDate && !dueDate) return invalid("dueDate");
      if (dueDate && startDate > dueDate) return invalid("dueDate");
      if (!priority) return invalid("priority");
      if (!status) return invalid("status");
      if (!reason) return invalid("reason");
      if (hasDueTime && (!dueTime || !dueDate)) return invalid("dueTime");
      const result = await deps.repository.adminEditTask(actor.id, taskId, { title, description, startDate, dueDate, dueTime, priority, status, statusUnchanged: body.statusUnchanged === true, expectedUpdatedAt: expectedUpdatedAt ?? undefined, evaluationCriteria, reason });
      return result.ok ? deps.json({ task: result.data }) : deps.rpcFailure(result.error);
    },

    async adminSetTaskParticipants(request: Request, taskIdValue: unknown) {
      const guarded = await guardedBody(request);
      if (guarded instanceof Response) return guarded;
      const { actor, body } = guarded;
      if (actor.role_code !== "admin") return deps.error("forbidden", 403);
      const taskId = await authorizeMutation(actor, taskIdValue, "admin_edit");
      if (taskId instanceof Response) return taskId;
      const assigneeId = deps.asUuid(body.assigneeId);
      const collaboratorIds = batchIds(body.collaboratorIds, deps.asUuid);
      const watcherIds = batchIds(body.watcherIds, deps.asUuid);
      const reviewerId = body.reviewerId == null || body.reviewerId === "" ? null : deps.asUuid(body.reviewerId);
      const reason = cleanText(body.reason, 2000);
      const expectedUpdatedAt = typeof body.expectedUpdatedAt === "string" && !Number.isNaN(Date.parse(body.expectedUpdatedAt)) ? body.expectedUpdatedAt : null;
      const invalid = (field: string) => deps.json({ error: { code: "invalid_request", field } }, 400);
      if (body.expectedUpdatedAt !== undefined && expectedUpdatedAt === null) return invalid("expectedUpdatedAt");
      if (!assigneeId || !collaboratorIds || !watcherIds || !reason
        || (body.reviewerId != null && body.reviewerId !== "" && !reviewerId)
        || collaboratorIds.includes(assigneeId) || watcherIds.includes(assigneeId)
        || watcherIds.some(id => collaboratorIds.includes(id))) return invalid("participants");
      const result = await deps.repository.adminSetTaskParticipants(actor.id, taskId, { assigneeId, collaboratorIds, watcherIds, reviewerId, expectedUpdatedAt: expectedUpdatedAt ?? undefined, reason });
      return result.ok ? deps.json({ task: result.data }) : deps.rpcFailure(result.error);
    },

    async changePersonalDeadline(request: Request, taskIdValue: unknown) {
      const guarded = await guardedBody(request);
      if (guarded instanceof Response) return guarded;
      const { actor, body } = guarded;
      const taskId = await authorizeMutation(actor, taskIdValue, "personal_deadline");
      if (taskId instanceof Response) return taskId;
      const dueDate = dateValue(body.dueDate);
      const reason = cleanText(body.reason, 2000);
      if (!dueDate || !reason) return deps.error("invalid_request", 400);
      const result = await deps.repository.changePersonalDeadline(
        actor.id, taskId, dueDate, reason,
      );
      return result.ok ? deps.json({ task: result.data }) : deps.rpcFailure(result.error);
    },

    async cancelPersonal(request: Request, taskIdValue: unknown) {
      const guarded = await guardedBody(request);
      if (guarded instanceof Response) return guarded;
      const { actor, body } = guarded;
      const taskId = await authorizeMutation(actor, taskIdValue, "personal_cancel");
      if (taskId instanceof Response) return taskId;
      const reason = cleanText(body.reason, 2000);
      if (!reason) return deps.error("invalid_request", 400);
      const result = await deps.repository.cancelPersonal(actor.id, taskId, reason);
      return result.ok ? deps.json({ task: result.data }) : deps.rpcFailure(result.error);
    },

    async completePersonal(request: Request, taskIdValue: unknown) {
      const guard = await deps.mutationActor();
      if (!guard.ok) return guard.response;
      const taskId = await authorizeMutation(guard.actor, taskIdValue, "personal_complete");
      if (taskId instanceof Response) return taskId;
      const result = await deps.repository.completePersonal(guard.actor.id, taskId);
      return result.ok ? deps.json({ task: result.data }) : deps.rpcFailure(result.error);
    },

    async create(_request: Request) {
      void _request;
      const guard = await deps.mutationActor();
      if (!guard.ok) return guard.response;
      // Legacy task creation accepted a client-selected reviewer and bypassed
      // the hardened assignment workflow. Keep the endpoint explicit until
      // all clients use /api/tasks/assign.
      return new Response(JSON.stringify({ error: "legacy_task_create_disabled", message: "Hãy sử dụng luồng giao việc mới." }), {
        status: 410,
        headers: { "content-type": "application/json" },
      });
      /* const actor = toActor(guard.actor);
      const body = await bodyObject(request);
      const title = cleanText(body?.title, 500);
      const description = cleanText(body?.description, 10000);
      const assigneeId = deps.asUuid(body?.assigneeId);
      const reviewerId = deps.asUuid(body?.reviewerId);
      const departmentId = body?.departmentId === null
        ? null
        : deps.asUuid(body?.departmentId);
      const dueDate = dateValue(body?.dueDate);
      const modes = ["individual", "multi_user", "department", "mixed"] as const;
      const assignmentMode = modes.find((value) => value === body?.assignmentMode);
      const collaboratorIds = Array.isArray(body?.collaboratorIds)
        ? [...new Set(body.collaboratorIds.map(deps.asUuid).filter(
            (value): value is string => value !== null && value !== assigneeId,
          ))]
        : [];
      if (
        !title || !description || !assigneeId || !reviewerId
        || !dueDate || !assignmentMode
        || (body?.departmentId !== null && !departmentId)
      ) return deps.error("invalid_request", 400);
      if (!deps.canAssignToDepartment(actor, departmentId)) {
        return deps.error("forbidden", 403);
      }
      const input: LegacyCreateTaskInput = {
        title,
        description,
        departmentId,
        assigneeId,
        reviewerId,
        assignmentMode,
        dueDate,
        collaboratorIds,
      };
      const result = await deps.repository.create(guard.actor.id, input);
      return result.ok
        ? deps.json({ task: result.data }, 201)
        : deps.rpcFailure(result.error);
      */
    },

    async assign(request: Request) {
      const guard = await deps.mutationActor();
      if (!guard.ok) return guard.response;
      let actor = toActor(guard.actor);
      const body = await bodyObject(request);
      const onBehalfOfId = body?.onBehalfOfId == null ? null : deps.asUuid(body.onBehalfOfId);
      if (body?.onBehalfOfId != null) {
        if (guard.actor.role_code !== "admin") return deps.json({ error: { code: "forbidden", message: "Bạn không có quyền nhập thay người giao việc." } }, 403);
        if (!onBehalfOfId) return deps.error("invalid_request", 400);
        const selectedActor = await deps.resolveAssignmentActor?.(onBehalfOfId);
        if (!selectedActor) return deps.error("forbidden", 403);
        actor = selectedActor;
      }
      if (body?.mode === "batch") {
        const invalidBatch = (taskIndex: number | null, field: string, message: string) =>
          deps.json({ error: { code: "invalid_request", taskIndex, field, message } }, 400);
        const batchId = deps.asUuid(body.batchId);
        const departmentId = deps.asUuid(body.departmentId);
        const assigneeId = deps.asUuid(body.assigneeId);
        const cards = body.tasks;
        if (!batchId) return invalidBatch(null, "batchId", "Batch ID không hợp lệ");
        if (!departmentId) return invalidBatch(null, "departmentId", "Phòng ban không hợp lệ");
        if (!assigneeId) return invalidBatch(null, "assigneeId", "Người nhận việc không hợp lệ");
        if (!Array.isArray(cards) || cards.length < 1 || cards.length > 20) {
          return invalidBatch(null, "tasks", "Số lượng việc phải từ 1 đến 20");
        }

        const normalized: TaskAssignmentBatchTask[] = [];
        for (const [index, raw] of cards.entries()) {
          const card = raw && typeof raw === "object" && !Array.isArray(raw)
            ? raw as Record<string, unknown>
            : null;
          const title = cleanText(card?.title, 500);
          const description = cleanText(card?.description, 10000);
          const requirements = Array.isArray(card?.requirements)
            ? card.requirements.map((value) => cleanText(value, 2000)).filter(Boolean)
            : null;
          const dueDate = dateValue(card?.dueDate);
          const dueTime = dueDate ? timeValue(card?.dueTime || "17:00") : null;
          const priority = card?.priority === undefined ? "normal" : batchPriority(card?.priority);
          const collaboratorIds = batchIds(card?.collaboratorIds, deps.asUuid);
          const watcherIds = batchIds(card?.watcherIds, deps.asUuid);
          const recurrenceFrequency = card?.recurrenceFrequency == null || card?.recurrenceFrequency === ""
            ? null
            : card?.recurrenceFrequency === "daily"
              || card?.recurrenceFrequency === "weekly"
              || card?.recurrenceFrequency === "monthly"
              ? card.recurrenceFrequency
              : undefined;
          const recurrenceEndsOn = card?.recurrenceEndsOn == null || card?.recurrenceEndsOn === ""
            ? null
            : dateValue(card?.recurrenceEndsOn);
          if (!card || !title) return invalidBatch(index, "title", `Việc ${index + 1} chưa có Tên công việc`);
          if (!description) return invalidBatch(index, "description", `Việc ${index + 1} chưa có Mô tả`);
          if (!requirements || requirements.length < 1 || requirements.length > 50) {
            return invalidBatch(index, "requirements", `Việc ${index + 1} cần từ 1 đến 50 yêu cầu`);
          }
          if (card?.dueDate !== null && card?.dueDate !== undefined && card?.dueDate !== "" && !dueDate) return invalidBatch(index, "dueDate", `Việc ${index + 1} có Ngày hết hạn không hợp lệ`);
          if (dueDate && !dueTime) return invalidBatch(index, "dueTime", `Việc ${index + 1} có Giờ hết hạn không hợp lệ`);
          if (!priority) return invalidBatch(index, "priority", `Việc ${index + 1} có Mức độ ưu tiên không hợp lệ`);
          if (!collaboratorIds) return invalidBatch(index, "collaboratorIds", `Việc ${index + 1} có Người phối hợp không hợp lệ`);
          if (!watcherIds) return invalidBatch(index, "watcherIds", `Việc ${index + 1} có Người xem không hợp lệ`);
          if (recurrenceFrequency && !dueDate) return invalidBatch(index, "dueDate", `Việc ${index + 1} cần hạn hoàn thành để lặp lại`);
          if (recurrenceFrequency === undefined) return invalidBatch(index, "recurrenceFrequency", `Việc ${index + 1} có lịch lặp không hợp lệ`);
          if (card?.recurrenceEndsOn != null && card?.recurrenceEndsOn !== "" && !recurrenceEndsOn) {
            return invalidBatch(index, "recurrenceEndsOn", `Việc ${index + 1} có ngày kết thúc lặp không hợp lệ`);
          }
          if (recurrenceFrequency === null && recurrenceEndsOn !== null) {
            return invalidBatch(index, "recurrenceEndsOn", `Việc ${index + 1} cần tần suất lặp trước khi đặt ngày kết thúc`);
          }
          if (recurrenceEndsOn !== null && dueDate !== null && recurrenceEndsOn < dueDate) {
            return invalidBatch(index, "recurrenceEndsOn", `Việc ${index + 1} có ngày kết thúc lặp trước hạn hoàn thành`);
          }
          normalized.push({
            title,
            description,
            requirements,
            dueDate,
            dueTime,
            evaluationCriteria: JSON.stringify(requirements),
            priority,
            collaboratorIds,
            watcherIds,
            recurrenceFrequency,
            recurrenceEndsOn,
          });
        }

        const legacyAssignmentResult = deps.canAssignToDepartment(actor, departmentId);
        await deps.shadowTaskAction?.(
          guard.actor,
          {
            id: "assignment-scope",
            departmentId,
            createdBy: null,
            ownerId: null,
            assigneeId,
            reviewerId: actor.id,
            departmentManagerId: null,
            selfClaimable: false,
            taskType: "assigned",
            status: "new",
            participants: [],
          },
          "assign",
          legacyAssignmentResult,
        );
        if (!legacyAssignmentResult) return deps.error("forbidden", 403);
        if (deps.taskRbacEnabled) {
          if (!deps.taskRbacBaseAllowed) return deps.error("forbidden", 403);
          try {
            const allowed = await deps.taskRbacBaseAllowed(guard.actor, "assign", {
              id: "assignment-scope", departmentId, createdBy: actor.id, ownerId: null,
              assigneeId, reviewerId: actor.id, departmentManagerId: null, selfClaimable: false,
              taskType: "assigned", status: "new", participants: [],
            });
            if (!allowed) return deps.error("forbidden", 403);
          } catch { return deps.error("forbidden", 403); }
        }

        const resolvedTasks: TaskAssignmentBatchTask[] = [];
        for (const [index, task] of normalized.entries()) {
          const resolved = await deps.resolveAssignmentParticipants(actor, {
            departmentId, assigneeId, reviewerId: actor.id,
            collaboratorIds: task.collaboratorIds,
            watcherIds: task.watcherIds,
            groupDepartmentId: null,
            excludedMemberIds: [],
          });
          if (!resolved.ok) return invalidBatch(index, "participants", `Việc ${index + 1} có người tham gia không hợp lệ`);
          resolvedTasks.push({ ...task, collaboratorIds: resolved.collaboratorIds, watcherIds: resolved.watcherIds });
        }
        const input: TaskAssignmentBatchInput = { batchId, departmentId, assigneeId, tasks: resolvedTasks, ...(onBehalfOfId ? { onBehalfOfId } : {}) };
        const result = await deps.repository.assignBatch(guard.actor.id, input);
        return result.ok
          ? deps.json(result.data, 201)
          : deps.rpcFailure(result.error);
      }
      const title = cleanText(body?.title, 500);
      const requirements = Array.isArray(body?.requirements) ? body.requirements.map((value) => cleanText(value, 2000)).filter(Boolean) : [];
      const explicitDescription = cleanText(body?.description, 10000);
      const description = explicitDescription || requirements.map((value) => `- ${value}`).join("\n");
      const departmentId = deps.asUuid(body?.departmentId);
      const assigneeId = deps.asUuid(body?.assigneeId);
      const reviewerId = actor.id;
      const dueDate = dateValue(body?.dueDate);
      const dueTime = dueDate ? timeValue(body?.dueTime || "17:00") : null;
      const evaluationCriteria = JSON.stringify(requirements);
      const assignmentPriorities = ["low", "normal", "high", "urgent"] as const;
      const assignmentPriority = body?.priority === undefined
        ? "normal"
        : assignmentPriorities.find((value) => value === body.priority);
      const recurrenceFrequency = body?.recurrenceFrequency === "daily"
        || body?.recurrenceFrequency === "weekly"
        || body?.recurrenceFrequency === "monthly"
        ? body.recurrenceFrequency
        : body?.recurrenceFrequency == null || body?.recurrenceFrequency === "" ? null : undefined;
      const recurrenceEndsOn = body?.recurrenceEndsOn == null || body?.recurrenceEndsOn === ""
        ? null : dateValue(body?.recurrenceEndsOn);
      const ids = (value: unknown) => Array.isArray(value)
        ? [...new Set(value.map(deps.asUuid).filter((id): id is string => id !== null))]
        : null;
      const collaboratorIds = ids(body?.collaboratorIds);
      const watcherIds = ids(body?.watcherIds);
      const groupDepartmentId = body?.groupDepartmentId === undefined || body?.groupDepartmentId === null
        ? null : deps.asUuid(body.groupDepartmentId);
      const excludedMemberIds = body?.excludedMemberIds === undefined ? [] : ids(body.excludedMemberIds);
      if (!title || requirements.length < 1 || requirements.length > 50 || !departmentId || !assigneeId || !reviewerId
        || (body?.dueDate != null && body.dueDate !== "" && !dueDate) || (dueDate && !dueTime) || !assignmentPriority || !collaboratorIds || !watcherIds || !excludedMemberIds
        || (body?.groupDepartmentId !== undefined && body?.groupDepartmentId !== null && !groupDepartmentId)
        || recurrenceFrequency === undefined
        || (body?.recurrenceEndsOn != null && body?.recurrenceEndsOn !== "" && !recurrenceEndsOn)
        || (recurrenceFrequency === null && recurrenceEndsOn !== null)
        || (recurrenceEndsOn !== null && dueDate !== null && recurrenceEndsOn < dueDate)) {
        return deps.error("invalid_request", 400);
      }
      if (recurrenceFrequency && !dueDate) return deps.json({ error: { code: "invalid_request", message: "Cần hạn hoàn thành để lặp lại công việc." } }, 400);
      const legacyAssignmentResult = deps.canAssignToDepartment(actor, departmentId);
      await deps.shadowTaskAction?.(
        guard.actor,
        {
          id: "assignment-scope",
          departmentId,
          createdBy: null,
          ownerId: null,
          assigneeId,
          reviewerId,
          departmentManagerId: null,
          selfClaimable: false,
          taskType: "assigned",
          status: "new",
          participants: [],
        },
        "assign",
        legacyAssignmentResult,
      );
      if (!legacyAssignmentResult) {
        return deps.error("forbidden", 403);
      }
      if (deps.taskRbacEnabled) {
        if (!deps.taskRbacBaseAllowed) return deps.error("forbidden", 403);
        try {
          const rbacAssignmentResult = await deps.taskRbacBaseAllowed(guard.actor, "assign", {
            id: "assignment-scope", departmentId, createdBy: guard.actor.id, ownerId: null,
            assigneeId, reviewerId, departmentManagerId: null, selfClaimable: false,
            taskType: "assigned", status: "new",
            participants: [...collaboratorIds, ...watcherIds].map((userId) => ({ userId, assignmentRole: "watcher" })),
          });
          if (!rbacAssignmentResult) {
            return deps.error("forbidden", 403);
          }
        } catch { return deps.error("forbidden", 403); }
      }
      const resolved = await deps.resolveAssignmentParticipants(actor, {
        departmentId, assigneeId, reviewerId, collaboratorIds, watcherIds,
        groupDepartmentId, excludedMemberIds,
      });
      if (!resolved.ok) return deps.error("invalid_request", 400);
      const input: AssignedTaskInput = {
        ...(onBehalfOfId ? { onBehalfOfId } : {}),
        title, description, requirements, departmentId, assigneeId, reviewerId, dueDate, dueTime,
        evaluationCriteria,
        priority: assignmentPriority,
        collaboratorIds: resolved.collaboratorIds,
        watcherIds: resolved.watcherIds,
        recurrenceFrequency,
        recurrenceEndsOn,
      };
      const result = await deps.repository.assign(guard.actor.id, input);
      return result.ok
        ? deps.json({ task: result.data }, 201)
        : deps.rpcFailure(result.error);
    },

    async update(request: Request, taskIdValue: unknown) {
      const guarded = await guardedBody(request);
      if (guarded instanceof Response) return guarded;
      const { actor, body } = guarded;
      const statuses = ["new", "in_progress"] as const;
      const status = statuses.find((value) => value === body?.status);
      const dueDate = body?.dueDate === null ? null : dateValue(body?.dueDate);
      const priorities = ["low", "normal", "high", "urgent"] as const;
      const priority = priorities.find((value) => value === body?.priority);
      if (
        !body
        || (body.status !== undefined && !status)
        || (body.dueDate !== undefined && body.dueDate !== null && !dueDate)
        || (body.priority !== undefined && !priority)
        || (body.status === undefined && body.dueDate === undefined && body.priority === undefined)
      ) return deps.error("invalid_request", 400);
      const taskId = await authorizeMutation(actor, taskIdValue, "update");
      if (taskId instanceof Response) return taskId;
      const result = await deps.repository.update(actor.id, taskId, {
        ...(status ? { status } : {}),
        ...(body.dueDate !== undefined ? { dueDate } : {}),
        ...(priority ? { priority } : {}),
      });
      return result.ok
        ? deps.json({ task: result.data })
        : deps.rpcFailure(result.error);
    },

    async claim(request: Request) {
      const guarded = await guardedBody(request);
      if (guarded instanceof Response) return guarded;
      const taskId = await authorizeMutation(
        guarded.actor, guarded.body.taskId, "claim",
      );
      if (taskId instanceof Response) return taskId;
      const result = await deps.repository.claim(guarded.actor.id, taskId);
      return result.ok
        ? deps.json({ task: result.data })
        : deps.rpcFailure(result.error);
    },

    async report(request: Request) {
      const guarded = await guardedBody(request);
      if (guarded instanceof Response) return guarded;
      const { actor, body } = guarded;
      const progress = typeof body?.progress === "number"
        ? body.progress
        : Number(body?.progress);
      const report = cleanText(body?.report, 10000);
      const blockers = cleanText(body?.blockers, 10000) || null;
      if (!Number.isInteger(progress) || progress < 0 || progress > 100 || !report) {
        return deps.error("invalid_request", 400);
      }
      const taskId = await authorizeMutation(actor, body.taskId, "report");
      if (taskId instanceof Response) return taskId;
      const result = await deps.repository.report(
        actor.id, taskId, progress, report, blockers,
      );
      return result.ok
        ? deps.json({ task: result.data })
        : deps.rpcFailure(result.error);
    },

    async review(request: Request) {
      const guarded = await guardedBody(request);
      if (guarded instanceof Response) return guarded;
      const { actor, body } = guarded;
      const decision = body?.decision === "approve" || body?.decision === "reject"
        ? body.decision
        : null;
      const note = cleanText(body?.note, 10000) || null;
      if (!decision) return deps.error("invalid_request", 400);
      const taskId = await authorizeMutation(actor, body.taskId, "review");
      if (taskId instanceof Response) return taskId;
      const result = await deps.repository.review(
        actor.id, taskId, decision, note,
      );
      return result.ok
        ? deps.json({ task: result.data })
        : deps.rpcFailure(result.error);
    },

    async evaluate(request: Request) {
      const guarded = await guardedBody(request);
      if (guarded instanceof Response) return guarded;
      const { body } = guarded;
      const employeeId = deps.asUuid(body?.employeeId);
      if (!employeeId) return deps.error("invalid_request", 400);
      try {
        deps.normalizeLegacyEvaluationInput({
          rating: body?.rating,
          effortWeight: body?.effortWeight,
          completion: body?.completion,
          onTime: body?.onTime,
          opinion: body?.opinion,
          checkpointDate: body?.checkpointDate,
          isFinal: body?.isFinal,
        });
      } catch {
        return deps.error("invalid_request", 400);
      }
      // legacy_evaluation_retired: Phase 8 keeps 1-10 checkpoints read-only.
      return deps.error("conflict", 409);
    },

    async comment(request: Request, taskIdValue: unknown) {
      const guarded = await guardedBody(request);
      if (guarded instanceof Response) return guarded;
      const { actor, body } = guarded;
      const content = cleanText(body?.content, 10000);
      if (!content) return deps.error("invalid_request", 400);
      const taskId = await authorizeMutation(actor, taskIdValue, "comment");
      if (taskId instanceof Response) return taskId;
      const result = await deps.repository.comment(actor.id, taskId, content);
      return result.ok
        ? deps.json({ comment: result.data }, 201)
        : deps.rpcFailure(result.error);
    },

    async bulkPlan(request: Request) {
      const guard = await deps.mutationActor();
      if (!guard.ok) return guard.response;
      const actor = toActor(guard.actor);
      if (
        ["tong_bien_tap", "tbt_read_only"].includes(actor.roleCode)
        || !actor.permissions.can_assign_task
      ) return deps.error("forbidden", 403);
      const body = await bodyObject(request);
      const planPeriod = body?.planPeriod === "daily" || body?.planPeriod === "weekly"
        ? body.planPeriod
        : null;
      const dueDate = dateValue(body?.dueDate);
      const reviewerId = deps.asUuid(body?.reviewerId);
      const description = cleanText(body?.description, 10000);
      const items = Array.isArray(body?.items)
        ? body.items.map((item) => ({
            title: cleanText(
              item && typeof item === "object"
                ? (item as Record<string, unknown>).title
                : null,
              500,
            ),
          }))
        : [];
      const batchId = deps.asUuid(body?.batchId) ?? deps.newUuid();
      if (
        !planPeriod || !dueDate || !reviewerId || !description
        || items.length < 1 || items.length > 100
        || items.some((item) => !item.title)
      ) return deps.error("invalid_request", 400);
      const result = await deps.repository.bulkPlan(guard.actor.id, {
        planPeriod,
        dueDate,
        reviewerId,
        description,
        items,
        batchId,
      });
      return result.ok
        ? deps.json({ batchId, tasks: result.data })
        : deps.rpcFailure(result.error);
    },
  };
}
