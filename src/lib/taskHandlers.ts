import "server-only";

import { randomUUID } from "node:crypto";

import {
  canAssignToDepartment,
  canTaskAction,
} from "@/lib/authorization";
import { normalizeLegacyEvaluationInput } from "@/lib/legacyEvaluationValidation";
import {
  apiError,
  apiJson,
  asUuid,
  requireMutationActor,
  requireReadActor,
  rpcFailure,
} from "@/lib/serverApi";
import { createTaskApplication } from "@/lib/taskHandlerFactory";
import { taskRepository } from "@/lib/taskRepository";
import { taskAssignmentRepository } from "@/lib/taskAssignmentRepository";
import { serverSupabase } from "@/lib/serverSupabase";
import { loadRbacActor } from "@/lib/rbac/repository";
import { can } from "@/lib/rbac/authorization";
import { shadowAuthorize } from "@/lib/rbac/shadow";
import { taskBasePermission } from "@/lib/taskAuthorization";
import { isTaskRbacV2Enabled } from "@/lib/taskRbacFlag";

const privateAttachments = serverSupabase.storage.from("task-private");

const shadowPermission = (action: string) => {
  return taskBasePermission(action);
};

const shadowTaskAction = async (
  user: Parameters<typeof loadRbacActor>[0] & { role_code: string },
  task: Parameters<typeof canTaskAction>[1],
  action: Parameters<typeof canTaskAction>[2],
  legacyResult: boolean,
) => {
  const permission = shadowPermission(action);
  if (!permission) return;
  try {
    const rbacActor = await loadRbacActor(user);
    shadowAuthorize({
      actorId: user.id,
      roleCode: user.role_code,
      permission,
      resourceKind: "task",
      resourceId: task.id,
      legacy: legacyResult,
      rbac: can(rbacActor, permission, {
        kind: "task",
        id: task.id,
        projectId: task.projectId,
        projectMemberIds: task.projectMembers?.map((member) => member.userId),
      projectLeadIds: task.projectMembers?.filter(member => member.role === "lead").map(member => member.userId),
      projectDeputyIds: task.projectMembers?.filter(member => member.role === "deputy").map(member => member.userId),
        departmentId: task.departmentId,
        createdBy: task.createdBy,
        ownerId: task.ownerId,
        assigneeId: task.assigneeId,
        reviewerId: task.reviewerId,
        participantIds: task.participants.map((participant) => participant.userId),
      }),
    }, (metadata) => console.warn("RBAC shadow discrepancy", metadata));
  } catch {
    // Shadow failures never affect legacy authorization or the client response.
  }
};

const toRbacTaskResource = (task: Parameters<typeof canTaskAction>[1]) => ({
  kind: "task" as const, id: task.id, projectId: task.projectId,
  projectMemberIds: task.projectMembers?.map((member) => member.userId),
  projectLeadIds: task.projectMembers?.filter((member) => member.role === "lead").map((member) => member.userId),
  projectDeputyIds: task.projectMembers?.filter((member) => member.role === "deputy").map((member) => member.userId),
  departmentId: task.departmentId, createdBy: task.createdBy, ownerId: task.ownerId,
  assigneeId: task.assigneeId, reviewerId: task.reviewerId,
  participantIds: task.participants.map((participant) => participant.userId),
});

export const taskHandlers = createTaskApplication({
  repository: taskRepository,
  readActor: requireReadActor,
  mutationActor: requireMutationActor,
  json: apiJson,
  error: apiError,
  rpcFailure,
  asUuid,
  canAssignToDepartment,
  resolveAssignmentParticipants: (actor, input) => taskAssignmentRepository.resolveParticipants(actor, input),
  resolveAssignmentActor: (id) => taskAssignmentRepository.assigner(id),
  canTaskAction,
  shadowTaskAction,
  taskRbacEnabled: isTaskRbacV2Enabled(),
  taskRbacBaseChecker: async (user, action) => {
    const rbacActor = await loadRbacActor(user);
    const permission = taskBasePermission(action, user.role_code);
    return (task) => can(rbacActor, permission, toRbacTaskResource(task));
  },
  taskRbacBaseAllowed: async (user, action, task) => {
    const rbacActor = await loadRbacActor(user);
    const resource = task ? toRbacTaskResource(task) : undefined;
    return can(rbacActor, taskBasePermission(action, user.role_code), resource);
  },
  normalizeLegacyEvaluationInput,
  suggestCompletionScore: async (taskId, actorId) => (await import("@/lib/aiTaskScoring")).suggestCompletionScore(taskId, actorId),
  newUuid: randomUUID,
  uploadPrivateAttachment: async (path, data, mimeType) => {
    const { error } = await privateAttachments.upload(path, data, {
      cacheControl: "3600",
      contentType: mimeType,
      upsert: false,
    });
    return error
      ? { ok: false as const, error: { code: "storage_upload_failed" } }
      : { ok: true as const };
  },
  removePrivateAttachment: async (path) => {
    const { error } = await privateAttachments.remove([path]);
    if (error) throw new Error("storage_delete_failed");
  },
  downloadPrivateAttachment: async (path, range) => {
    const { data, error } = await privateAttachments.download(path, {}, {
      cache: "no-store",
      ...(range ? { headers: { Range: range } } : {}),
    });
    return error || !data
      ? { ok: false as const, error: { code: "storage_download_failed" } }
      : { ok: true as const, data };
  },
});
