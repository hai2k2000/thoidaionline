export declare const AI_ASSISTANT_ROLES: readonly string[];
export declare const AI_ASSISTANT_MAX_HISTORY: number;
export declare const AI_ASSISTANT_MAX_MESSAGE_CHARS: number;
export declare const AI_ASSISTANT_TIME_ZONE: string;
export declare const OPEN_TASK_STATUSES: readonly string[];

export type AssistantTurn = { role: "user" | "assistant"; text: string };
export type AssistantPerson = { id: string; fullName: string; departmentId: string | null };
export type AssistantDepartment = { id: string; name: string; hasManager: boolean };
export type TaskPriority = "low" | "normal" | "high" | "urgent";

export type TaskDraft = {
  title: string;
  requirements: string[];
  departmentId: string;
  departmentName: string;
  assigneeId: string;
  assigneeName: string;
  dueDate: string;
  dueTime: string;
  priority: TaskPriority;
  collaborators: { id: string; name: string }[];
  watchers: { id: string; name: string }[];
};

export declare const AI_ASSISTANT_DOCK_ROLES: readonly string[];
export declare function showAiAssistantDock(roleCode: string | null | undefined, pathname: string | null | undefined, pilot?: boolean): boolean;
export declare const AI_ASSISTANT_EXTRA_MODULES: Readonly<Record<string, readonly string[]>>;
export declare function assistantModules(roleCode: string | null | undefined, baseModules: readonly string[] | null | undefined): string[];
export declare function assistantAddress(fullName: string | null | undefined, gender: string | null | undefined): string;
export declare function assistantGreeting(address: string, now?: Date): string;
export declare const AI_ASSISTANT_PAGES: Readonly<Record<string, { path: string; label: string }>>;
export type AssistantNavigation = { href: string; label: string };
export declare function buildAssistantNavigation(input: Record<string, unknown> | null | undefined): ({ ok: true } & AssistantNavigation) | { ok: false; error: string };
export declare function isSafeAssistantHref(href: unknown): href is string;
export declare function vietnamToday(now?: Date): string;
export declare function addDays(date: string, days: number): string;
export declare function isDateString(value: unknown): value is string;
export declare function normalizeHistory(raw: unknown): AssistantTurn[] | null;
export declare function validateTaskDraft(
  input: unknown,
  options: { departments: AssistantDepartment[]; people: AssistantPerson[] },
  today: string,
): { ok: true; draft: TaskDraft } | { ok: false; error: string };
export declare function draftToAssignPayload(draft: TaskDraft): Record<string, unknown>;

export declare function canUseAiAssistant(roleCode: string | null | undefined, userId?: string | null, pilotUserIds?: readonly string[]): boolean;
export declare function parsePilotUserIds(raw: string | null | undefined): string[];
export declare function assistantScope(roleCode: string | null | undefined): "leader" | "self";
export declare const AI_ASSISTANT_SELF_TOOLS: readonly string[];
export declare const AI_ASSISTANT_SELF_PAGES: readonly string[];

export type QuickReportDraftRow = { title: string; category: string; startDate: string; completionDate: string | null; status: "in_progress" | "done"; notes: string };
export type QuickReportDraft = { rows: QuickReportDraftRow[] };
export declare function validateQuickReportDraft(input: unknown, today: string): { ok: true; draft: QuickReportDraft } | { ok: false; error: string };

export type TaskReportDraft = {
  period: { from: string; to: string };
  planPeriod: { from: string; to: string };
  /** Rỗng = mọi việc trong kỳ mà người dùng xem được. */
  tasks: { id: string; title: string }[];
  plan: { content: string; assignee: string; dueDate: string }[];
  personId: string | null;
};
export declare function normalizeTaskReportDraft(input: unknown): { ok: true; draft: TaskReportDraft } | { ok: false; error: string };

export type ProgressDraft = { taskId: string; taskTitle: string; reportedOn: string; reportStatus: "in_progress" | "blocked" | "waiting" | "nearly_done"; progressText: string; blockers: string };
export declare function validateProgressDraft(input: unknown, today: string): { ok: true; draft: ProgressDraft } | { ok: false; error: string };
export type LeaveDraft = { startDate: string; endDate: string; startPeriod: "full" | "morning" | "afternoon"; endPeriod: "full" | "morning" | "afternoon"; leaveType: "annual" | "sick" | "unpaid" | "personal" | "business"; reason: string };
export declare function validateLeaveDraft(input: unknown): { ok: true; draft: LeaveDraft } | { ok: false; error: string };

export declare const AI_ASSISTANT_STORED_MESSAGES: number;
export declare function normalizeStoredChat(raw: unknown): Array<Record<string, unknown> & { id: string; role: "user" | "assistant"; text: string }> | null;

export type AiUsage = { input_tokens?: number | null; output_tokens?: number | null; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null };
export declare const AI_MODEL_PRICES: Readonly<Record<string, { input: number; output: number; cacheRead: number; cacheWrite: number }>>;
export declare function estimateCostUsd(model: string | null | undefined, usage: AiUsage | null | undefined): number;
export declare function effectiveDailyLimit(personal: number | null | undefined, fallback: number | null | undefined): number;
export declare function blockedByBudget(settings: { stop_when_over_budget?: boolean; monthly_budget_usd?: number | string | null } | null | undefined, monthCost: number, isLeader: boolean): boolean;
export declare const AI_ASSISTANT_MAX_MEMORIES: number;
export declare function validateMemoryNote(input: unknown): { ok: true; content: string } | { ok: false; error: string };

export type AiFileKind = "word" | "excel" | "image" | "pdf";
export declare const AI_FILE_KINDS: readonly AiFileKind[];
export declare const AI_FILE_KIND_LABELS: Readonly<Record<AiFileKind, string>>;
export declare const AI_FILE_MEDIA_TYPES: Readonly<Record<AiFileKind, readonly string[]>>;
export declare const AI_FILE_EXTENSIONS: Readonly<Record<AiFileKind, readonly string[]>>;
export declare function fileKindOf(mediaType: string): AiFileKind | null;
export declare function normalizeFileKinds(raw: unknown): AiFileKind[];
export declare function fileAllowed(mediaType: string, allowedKinds: readonly string[] | null | undefined): boolean;
