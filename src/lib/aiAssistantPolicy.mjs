// Pure rules for the leadership AI assistant (Trợ lý AI). No I/O here so the
// rules can be unit-tested with `node --test`.

export const AI_ASSISTANT_ROLES = Object.freeze(["tong_bien_tap", "admin"]);
export const AI_ASSISTANT_MAX_HISTORY = 20;
export const AI_ASSISTANT_MAX_MESSAGE_CHARS = 4000;
export const AI_ASSISTANT_TIME_ZONE = "Asia/Ho_Chi_Minh";

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const PRIORITIES = ["low", "normal", "high", "urgent"];

/** Ô trợ lý ở góc màn hình: chỉ Tổng biên tập, tự mở lần đầu mỗi phiên, ẩn ở trang Trợ lý AI và trang đăng nhập. */
export const AI_ASSISTANT_DOCK_ROLES = Object.freeze(["tong_bien_tap"]);

export function showAiAssistantDock(roleCode, pathname) {
  if (!AI_ASSISTANT_DOCK_ROLES.includes(roleCode)) return false;
  const path = String(pathname ?? "");
  return !["/assistant", "/login", "/forgot-password", "/reset-password"].some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}

export function canUseAiAssistant(roleCode) {
  return AI_ASSISTANT_ROLES.includes(String(roleCode ?? ""));
}

/** Today's date (YYYY-MM-DD) in Vietnam time. */
/** Trợ lý AI: TBT được tra thêm Sổ tài liệu và tài sản (chỉ đọc, không gồm tài liệu mật). */
export const AI_ASSISTANT_EXTRA_MODULES = Object.freeze({ tong_bien_tap: Object.freeze(["documents", "assets"]) });

export function assistantModules(roleCode, baseModules) {
  const extra = AI_ASSISTANT_EXTRA_MODULES[roleCode] ?? [];
  return [...new Set([...(baseModules ?? []), ...extra])];
}

/**
 * Cách gọi người dùng: "anh Thiện" / "chị Lan" theo giới tính trong hồ sơ nhân sự,
 * không rõ giới tính thì "anh/chị Thiện". Tên gọi là chữ cuối của họ tên.
 */
export function assistantAddress(fullName, gender) {
  const parts = String(fullName ?? "").trim().split(/\s+/).filter(Boolean);
  const given = parts.at(-1) ?? "";
  if (parts.length < 2) return "anh/chị";
  // Hồ sơ chưa có giới tính: tên đệm có chữ "Thị" thì gọi "chị", còn lại "anh".
  const guessed = parts.slice(1, -1).some((part) => part.toLocaleLowerCase("vi") === "thị") ? "chị" : "anh";
  const title = gender === "male" ? "anh" : gender === "female" ? "chị" : guessed;
  return `${title} ${given}`;
}

/** "Chào buổi sáng, anh Thiện" theo giờ Việt Nam. */
export function assistantGreeting(address, now = new Date()) {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: AI_ASSISTANT_TIME_ZONE, hour: "2-digit", hourCycle: "h23" }).format(now));
  const period = hour < 11 ? "Chào buổi sáng" : hour < 13 ? "Chào buổi trưa" : hour < 18 ? "Chào buổi chiều" : "Chào buổi tối";
  return `${period}, ${address}`;
}

export function vietnamToday(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: AI_ASSISTANT_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export function addDays(date, days) {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

export function isDateString(value) {
  if (typeof value !== "string" || !DATE_PATTERN.test(value)) return false;
  const parsed = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

/**
 * Keeps only plain user/assistant text turns sent by the browser, so a client
 * can never inject tool calls or tool results into the model conversation.
 */
export function normalizeHistory(raw) {
  if (!Array.isArray(raw)) return null;
  const turns = [];
  for (const item of raw.slice(-AI_ASSISTANT_MAX_HISTORY)) {
    if (!item || (item.role !== "user" && item.role !== "assistant")) return null;
    if (typeof item.text !== "string") return null;
    const text = item.text.trim().slice(0, AI_ASSISTANT_MAX_MESSAGE_CHARS);
    if (!text) continue;
    const last = turns[turns.length - 1];
    if (last && last.role === item.role) last.text = `${last.text}\n\n${text}`;
    else turns.push({ role: item.role, text });
  }
  while (turns.length && turns[0].role !== "user") turns.shift();
  if (!turns.length || turns[turns.length - 1].role !== "user") return null;
  return turns;
}

/** Open = still needs work. */
export const OPEN_TASK_STATUSES = Object.freeze(["new", "in_progress", "blocked", "waiting", "pending_review"]);

/**
 * Validates a task draft proposed by the model against the actor's assignment
 * options (same scope as the Giao việc form). Returns { ok, draft } or
 * { ok:false, error } with a Vietnamese message the model can act on.
 */
export function validateTaskDraft(input, options, today) {
  const fail = (error) => ({ ok: false, error });
  if (!input || typeof input !== "object") return fail("Thiếu thông tin phiếu giao việc.");
  const title = typeof input.title === "string" ? input.title.trim().slice(0, 500) : "";
  if (!title) return fail("Thiếu tên công việc.");
  const requirements = Array.isArray(input.requirements)
    ? input.requirements.map((item) => (typeof item === "string" ? item.trim().slice(0, 2000) : "")).filter(Boolean)
    : [];
  if (requirements.length < 1 || requirements.length > 50) return fail("Cần từ 1 đến 50 yêu cầu cụ thể.");
  const department = options.departments.find((item) => item.id === input.departmentId);
  if (!department) return fail("Phòng ban không hợp lệ hoặc ngoài phạm vi giao việc. Hãy gọi danh_sach_phong_ban để lấy đúng mã.");
  if (!department.hasManager) return fail(`Phòng ${department.name} chưa có Trưởng phòng chính nên chưa giao việc được.`);
  const inDepartment = options.people.filter((person) => person.departmentId === department.id);
  const assignee = inDepartment.find((person) => person.id === input.assigneeId);
  if (!assignee) return fail(`Người thực hiện không thuộc ${department.name}. Hãy gọi tim_nhan_su để lấy đúng mã.`);
  if (!isDateString(input.dueDate)) return fail("Hạn hoàn thành phải có dạng YYYY-MM-DD.");
  if (input.dueDate < today) return fail("Hạn hoàn thành đã ở trong quá khứ.");
  const dueTime = input.dueTime === undefined || input.dueTime === null || input.dueTime === "" ? "17:00" : input.dueTime;
  if (typeof dueTime !== "string" || !TIME_PATTERN.test(dueTime)) return fail("Giờ hoàn thành phải có dạng HH:MM.");
  const priority = input.priority === undefined || input.priority === null ? "normal" : input.priority;
  if (!PRIORITIES.includes(priority)) return fail("Mức ưu tiên phải là low, normal, high hoặc urgent.");
  const pick = (ids, pool) => {
    if (ids === undefined || ids === null) return [];
    if (!Array.isArray(ids)) return null;
    const unique = [...new Set(ids)];
    const found = unique.map((id) => pool.find((person) => person.id === id));
    return found.every(Boolean) ? found : null;
  };
  const collaborators = pick(input.collaboratorIds, inDepartment.filter((person) => person.id !== assignee.id));
  if (!collaborators) return fail("Người phối hợp phải cùng phòng và khác người thực hiện.");
  const watchers = pick(input.watcherIds, options.people.filter((person) => person.id !== assignee.id
    && !collaborators.some((item) => item.id === person.id)));
  if (!watchers) return fail("Người theo dõi không hợp lệ.");
  return {
    ok: true,
    draft: {
      title,
      requirements,
      departmentId: department.id,
      departmentName: department.name,
      assigneeId: assignee.id,
      assigneeName: assignee.fullName,
      dueDate: input.dueDate,
      dueTime,
      priority,
      collaborators: collaborators.map((person) => ({ id: person.id, name: person.fullName })),
      watchers: watchers.map((person) => ({ id: person.id, name: person.fullName })),
    },
  };
}

/** Body for POST /api/tasks/assign, identical in shape to the Giao việc form. */
export function draftToAssignPayload(draft) {
  const requirements = draft.requirements.map((item) => item.trim()).filter(Boolean);
  return {
    title: draft.title.trim(),
    description: requirements.map((item) => `- ${item}`).join("\n"),
    requirements,
    departmentId: draft.departmentId,
    assigneeId: draft.assigneeId,
    reviewerId: draft.assigneeId,
    dueDate: draft.dueDate,
    dueTime: draft.dueTime,
    evaluationCriteria: null,
    priority: draft.priority,
    collaboratorIds: draft.collaborators.map((person) => person.id),
    watcherIds: draft.watchers.map((person) => person.id),
    groupDepartmentId: null,
    excludedMemberIds: [],
    recurrenceFrequency: null,
    recurrenceEndsOn: null,
  };
}
