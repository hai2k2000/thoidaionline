// Pure rules for the leadership AI assistant (Trợ lý AI). No I/O here so the
// rules can be unit-tested with `node --test`.

import { normalizeQuickReportRow } from "./quickReportContract.mjs";
import { isCollaboratorRole } from "./collaboratorRole.mjs";

export const AI_ASSISTANT_ROLES = Object.freeze(["tong_bien_tap", "admin"]);
export const AI_ASSISTANT_MAX_HISTORY = 20;
export const AI_ASSISTANT_MAX_MESSAGE_CHARS = 12000;
export const AI_ASSISTANT_TIME_ZONE = "Asia/Ho_Chi_Minh";

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const PRIORITIES = ["low", "normal", "high", "urgent"];

/** Ô trợ lý ở góc màn hình: lãnh đạo luôn có; nhân viên khác có khi được dùng (pilot = true). Ẩn ở trang Trợ lý AI và trang đăng nhập. */
export const AI_ASSISTANT_DOCK_ROLES = Object.freeze(["tong_bien_tap", "admin"]);

export function showAiAssistantDock(roleCode, pathname, pilot = false) {
  if (!AI_ASSISTANT_DOCK_ROLES.includes(roleCode) && pilot !== true) return false;
  const path = String(pathname ?? "");
  return !["/assistant", "/login", "/forgot-password", "/reset-password"].some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}

/** Mọi tài khoản có vai trò, trừ cộng tác viên, đều dùng được Trợ lý AI (thay cho nút Trợ giúp cũ). */
export function canUseAiAssistant(roleCode, userId = null, pilotUserIds = []) {
  if (AI_ASSISTANT_ROLES.includes(String(roleCode ?? ""))) return true;
  if (String(roleCode ?? "").trim() && !isCollaboratorRole(roleCode)) return true;
  return typeof userId === "string" && pilotUserIds.includes(userId.toLowerCase());
}

/** Danh sách tài khoản dùng thử Trợ lý AI (biến môi trường AI_ASSISTANT_PILOT_USER_IDS, mã cách nhau bởi dấu phẩy). */
export function parsePilotUserIds(raw) {
  return String(raw ?? "").split(/[\s,;]+/).map((item) => item.trim().toLowerCase()).filter((item) => /^[0-9a-f-]{36}$/.test(item));
}

/** Lãnh đạo tra toàn cơ quan; mọi tài khoản khác chỉ thấy dữ liệu của chính mình. */
export function assistantScope(roleCode) {
  return AI_ASSISTANT_ROLES.includes(String(roleCode ?? "")) ? "leader" : "self";
}

/** Công cụ được dùng ở chế độ cá nhân (nhân viên dùng thử). */
export const AI_ASSISTANT_SELF_TOOLS = Object.freeze(["ghi_nho", "quen_ghi_nho", "gui_yeu_cau_ho_tro", "bao_tien_do", "xin_nghi", "xuat_bao_cao_cong_viec", "bao_viec_phat_sinh", "xem_cong_viec", "chi_tiet_cong_viec", "tra_cham_cong", "tra_nghi_phep", "tra_co_so_du_lieu", "mo_trang"]);
/** Trang nhân viên được nhờ mở (không có trang chỉ dành cho lãnh đạo). */
export const AI_ASSISTANT_SELF_PAGES = Object.freeze(["bao_viec_phat_sinh", "tong_quan", "danh_sach_cong_viec", "bao_cao_cong_viec", "cham_cong", "lich_lam_viec", "lich_truc", "lam_viec_online", "thong_bao", "ticket_ho_tro", "co_so_du_lieu", "chi_tiet_cong_viec", "chi_tiet_ho_so"]);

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

/** Các trang Trợ lý AI được phép mở trên màn hình chính (chỉ đường dẫn nội bộ). */
export const AI_ASSISTANT_PAGES = Object.freeze({
  tong_quan: { path: "/", label: "Bàn làm việc" },
  danh_sach_cong_viec: { path: "/tasks", label: "Danh sách công việc" },
  bao_viec_phat_sinh: { path: "/tasks/quick-report", label: "Báo việc phát sinh" },
  giao_viec: { path: "/tasks/assign", label: "Giao việc" },
  du_an: { path: "/projects", label: "Dự án" },
  bao_cao_cong_viec: { path: "/reports/work", label: "Báo cáo công việc" },
  bao_cao_tuan: { path: "/reports/weekly", label: "Báo cáo tuần" },
  ke_hoach_phong: { path: "/planning/department", label: "Kế hoạch phòng ban" },
  danh_gia: { path: "/evaluations", label: "Đánh giá nhân viên" },
  tong_hop_danh_gia: { path: "/evaluation-summary", label: "Bảng đánh giá toàn cơ quan" },
  cham_cong: { path: "/attendance", label: "Chấm công" },
  lich_lam_viec: { path: "/work-schedule", label: "Lịch làm việc" },
  lich_lanh_dao: { path: "/work-schedule/leadership", label: "Lịch công tác lãnh đạo" },
  lich_truc: { path: "/duty-schedule", label: "Lịch trực" },
  lam_viec_online: { path: "/online-work", label: "Làm việc online" },
  thong_bao: { path: "/announcements", label: "Thông báo" },
  nhan_su: { path: "/hr-profiles", label: "Hồ sơ nhân sự" },
  tai_san: { path: "/assets", label: "Tài sản" },
  tai_lieu: { path: "/documents", label: "Sổ tài liệu" },
  co_so_du_lieu: { path: "/database/records", label: "Cơ sở dữ liệu" },
  thu_vien: { path: "/library", label: "Thư viện" },
  ticket_ho_tro: { path: "/support-tickets", label: "Ticket hỗ trợ" },
  chi_tiet_cong_viec: { path: "/tasks/:id", label: "Chi tiết công việc" },
  chi_tiet_ho_so: { path: "/database/records/:id", label: "Chi tiết hồ sơ" },
});

const NAV_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TASK_DEADLINES = { tre_han: "overdue", sap_den_han: "due_soon", dung_han: "on_time", khong_han: "no_deadline" };
const TASK_STATES = { chua_xong: "unfinished", hoan_thanh: "completed", bi_tra_lai: "returned" };
const RECORD_STATUSES = ["draft", "pending_review", "approved", "archived"];

/**
 * Dựng đường dẫn nội bộ cho công cụ mo_trang. Chỉ trang trong AI_ASSISTANT_PAGES,
 * bộ lọc hợp lệ; trang tự kiểm tra quyền khi mở.
 */
export function buildAssistantNavigation(input) {
  const key = String(input?.trang ?? "");
  const page = Object.prototype.hasOwnProperty.call(AI_ASSISTANT_PAGES, key) ? AI_ASSISTANT_PAGES[key] : null;
  if (!page) return { ok: false, error: "Không có trang này." };
  let path = page.path;
  if (path.includes(":id")) {
    const id = String(input?.id ?? "");
    if (!NAV_UUID.test(id)) return { ok: false, error: "Thiếu mã (id) hợp lệ của công việc/hồ sơ." };
    path = path.replace(":id", id);
  }
  const params = new URLSearchParams();
  const text = (value) => (typeof value === "string" && value.trim() ? value.trim().slice(0, 200) : null);
  const uuid = (value) => (typeof value === "string" && NAV_UUID.test(value) ? value : null);
  const day = (value) => (isDateString(value) ? value : null);
  if (key === "danh_sach_cong_viec") {
    if (text(input.tu_khoa)) params.set("q", text(input.tu_khoa));
    if (uuid(input.phong_ban_id)) params.set("department", input.phong_ban_id);
    if (uuid(input.nhan_su_id)) params.set("personId", input.nhan_su_id);
    if (TASK_STATES[input.trang_thai]) params.set("state", TASK_STATES[input.trang_thai]);
    if (TASK_DEADLINES[input.han]) params.set("deadline", TASK_DEADLINES[input.han]);
    if (input.cho_duyet === true) params.set("approvalQueue", "completion");
    if (day(input.tu)) params.set("from", input.tu);
    if (day(input.den)) params.set("to", input.den);
  } else if (key === "co_so_du_lieu") {
    if (text(input.tu_khoa)) params.set("q", text(input.tu_khoa));
    if (RECORD_STATUSES.includes(input.trang_thai)) params.set("status", input.trang_thai);
  } else if (key === "chi_tiet_cong_viec" && input.cham_diem === true) {
    params.set("aiScore", "1");
  }
  const query = params.toString();
  const label = text(input?.mo_ta) ?? page.label;
  return { ok: true, href: query ? `${path}?${query}` : path, label };
}

/** Chỉ chấp nhận đường dẫn nội bộ an toàn khi trình duyệt tự chuyển trang. */
export function isSafeAssistantHref(href) {
  return typeof href === "string" && href.startsWith("/") && !href.startsWith("//") && !href.includes("\\") && !/^\/[a-z]+:/i.test(href);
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

/** Most messages kept in the saved chat history. */
export const AI_ASSISTANT_STORED_MESSAGES = 40;
const STORED_CHAT_MAX_BYTES = 400_000;

/**
 * Validates a chat history the browser wants to save on the server. Keeps the
 * last 40 messages, each with an id, a role and text; draft cards ride along
 * as data. Drafts still "sending" go back to "draft". Returns null if invalid.
 */
export function normalizeStoredChat(raw) {
  if (!Array.isArray(raw)) return null;
  const out = [];
  for (const item of raw.slice(-AI_ASSISTANT_STORED_MESSAGES)) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    if (item.role !== "user" && item.role !== "assistant") return null;
    if (typeof item.id !== "string" || typeof item.text !== "string") return null;
    const message = { ...item, id: item.id.slice(0, 80), text: item.text.slice(0, 20_000) };
    for (const field of ["drafts", "quickReports", "taskReports", "progressReports", "leaveRequests", "supportTickets"]) {
      if (message[field] === undefined) continue;
      if (!Array.isArray(message[field])) return null;
      message[field] = message[field].slice(0, 20).map((draft) => draft && typeof draft === "object" && draft.status === "sending" ? { ...draft, status: "draft" } : draft);
    }
    out.push(message);
  }
  return JSON.stringify(out).length > STORED_CHAT_MAX_BYTES ? null : out;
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

const QUICK_CATEGORY_ALIASES = Object.freeze({ cntt: "computer", may_tinh: "computer", mang: "network", internet: "network", may_in: "printer_device", thiet_bi: "printer_device", dien: "facilities", co_so_vat_chat: "facilities", cong_van: "official_document", hanh_chinh: "administration", khac: "other" });

/**
 * Phiếu nháp "Báo việc phát sinh" do trợ lý điền. Chỉ kiểm tra và chuẩn hoá;
 * người dùng phải bấm Lưu trên phiếu thì mới gửi /api/tasks/quick-report.
 */
export function validateQuickReportDraft(input, today) {
  const items = Array.isArray(input?.viec) ? input.viec : [];
  if (!items.length) return { ok: false, error: "Cần ít nhất một việc phát sinh." };
  if (items.length > 10) return { ok: false, error: "Tối đa 10 việc mỗi phiếu." };
  const rows = [];
  for (const [index, item] of items.entries()) {
    const status = item?.trang_thai === "dang_lam" ? "in_progress" : "done";
    const startDate = typeof item?.ngay_bat_dau === "string" ? item.ngay_bat_dau : "";
    const completionDate = status === "done" ? (typeof item?.ngay_hoan_thanh === "string" && item.ngay_hoan_thanh ? item.ngay_hoan_thanh : startDate) : null;
    const rawCategory = typeof item?.nhom === "string" ? item.nhom : "other";
    const category = QUICK_CATEGORY_ALIASES[rawCategory] ?? rawCategory;
    if (startDate > today) return { ok: false, error: `Việc ${index + 1}: ngày bắt đầu không được sau hôm nay (${today}).` };
    try {
      rows.push(normalizeQuickReportRow({ title: item?.noi_dung, category, startDate, completionDate, status, notes: typeof item?.ket_qua === "string" ? item.ket_qua : "" }));
    } catch (error) {
      const field = error instanceof Error ? error.message : "";
      const labels = { title: "thiếu nội dung việc", category: "nhóm việc không hợp lệ", startDate: "ngày bắt đầu phải dạng YYYY-MM-DD", completionDate: "ngày hoàn thành không hợp lệ", status: "trạng thái không hợp lệ" };
      return { ok: false, error: `Việc ${index + 1}: ${labels[field] ?? field}.` };
    }
  }
  return { ok: true, draft: { rows } };
}

const clip = (value, max) => (typeof value === "string" ? value.normalize("NFC").trim().slice(0, max) : "");
const isoDay = (value) => typeof value === "string" && DATE_PATTERN.test(value);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Phiếu xuất "Báo cáo công việc" (nút Xuất báo cáo ở Quản lý công việc) do trợ lý chuẩn bị.
 * Chỉ để tải file Word qua /api/tasks/report/docx; máy chủ vẫn lọc theo quyền xem của người dùng.
 */
export function normalizeTaskReportDraft(input) {
  const source = input && typeof input === "object" ? input : {};
  const range = (value) => (value && isoDay(value.from) && isoDay(value.to) && value.from <= value.to ? { from: value.from, to: value.to } : null);
  const period = range(source.period);
  const planPeriod = range(source.planPeriod);
  if (!period || !planPeriod) return { ok: false, error: "Khoảng ngày báo cáo không hợp lệ." };
  const seen = new Set();
  const tasks = (Array.isArray(source.tasks) ? source.tasks : []).slice(0, 200)
    .map((task) => ({ id: typeof task?.id === "string" ? task.id.toLowerCase() : "", title: clip(task?.title, 500) }))
    .filter((task) => UUID.test(task.id) && !seen.has(task.id) && seen.add(task.id));
  const plan = (Array.isArray(source.plan) ? source.plan : []).slice(0, 100)
    .map((item) => ({ content: clip(typeof item === "string" ? item : item?.content, 1000), assignee: clip(item?.assignee, 200), dueDate: isoDay(item?.dueDate) ? item.dueDate : "" }))
    .filter((item) => item.content);
  const personId = typeof source.personId === "string" && UUID.test(source.personId) ? source.personId : null;
  return { ok: true, draft: { period, planPeriod, tasks, plan, personId } };
}

const PROGRESS_STATES = Object.freeze({ dang_lam: "in_progress", vuong_mac: "blocked", dang_cho: "waiting", sap_xong: "nearly_done" });

/** Phiếu nháp báo tiến độ một việc; người dùng bấm Gửi mới gọi /api/tasks/[id]/progress-reports. */
export function validateProgressDraft(input, today) {
  const taskId = typeof input?.cong_viec_id === "string" && UUID.test(input.cong_viec_id) ? input.cong_viec_id.toLowerCase() : null;
  if (!taskId) return { ok: false, error: "Thiếu mã công việc (tra bằng xem_cong_viec)." };
  const reportStatus = PROGRESS_STATES[input?.tinh_trang] ?? "in_progress";
  const progressText = clip(input?.noi_dung, 10000);
  const blockers = clip(input?.vuong_mac, 10000);
  const reportedOn = isoDay(input?.ngay) ? input.ngay : today;
  if (reportedOn > today) return { ok: false, error: "Ngày báo cáo không được sau hôm nay." };
  if (!progressText) return { ok: false, error: "Thiếu nội dung tiến độ." };
  if (reportStatus === "blocked" && !blockers) return { ok: false, error: "Tình trạng vướng mắc cần ghi rõ vướng mắc." };
  return { ok: true, draft: { taskId, taskTitle: clip(input?.ten_viec, 500), reportedOn, reportStatus, progressText, blockers } };
}

const LEAVE_TYPES = Object.freeze({ phep_nam: "annual", om: "sick", khong_luong: "unpaid", viec_rieng: "personal", cong_tac: "business" });
const LEAVE_PERIODS = Object.freeze({ ca_ngay: "full", sang: "morning", chieu: "afternoon" });

/** Đơn nháp xin nghỉ/công tác; người dùng bấm Gửi đơn mới gọi /api/leave-requests. */
export function validateLeaveDraft(input) {
  const startDate = isoDay(input?.tu_ngay) ? input.tu_ngay : null;
  const endDate = isoDay(input?.den_ngay) ? input.den_ngay : startDate;
  if (!startDate || !endDate || endDate < startDate) return { ok: false, error: "Ngày nghỉ không hợp lệ (YYYY-MM-DD, từ ≤ đến)." };
  const leaveType = LEAVE_TYPES[input?.loai] ?? null;
  if (!leaveType) return { ok: false, error: "Loại đơn phải là phep_nam, om, khong_luong, viec_rieng hoặc cong_tac." };
  const startPeriod = LEAVE_PERIODS[input?.buoi_bat_dau] ?? "full";
  const endPeriod = LEAVE_PERIODS[input?.buoi_ket_thuc] ?? (startDate === endDate ? startPeriod : "full");
  const reason = clip(input?.ly_do, 1000);
  if (reason.length < 3) return { ok: false, error: "Cần lý do (ít nhất 3 ký tự)." };
  return { ok: true, draft: { startDate, endDate, startPeriod, endPeriod, leaveType, reason } };
}

/** Giá Claude (USD cho 1 triệu token) để ước tính chi phí. Mô hình lạ tính theo giá cao hơn cho an toàn. */
export const AI_MODEL_PRICES = Object.freeze({
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  "claude-opus-5": { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  "claude-opus-4-8": { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
});
const FALLBACK_PRICE = { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 };

/** Ước tính chi phí (USD) của một lượt gọi từ số token trả về trong usage. */
export function estimateCostUsd(model, usage) {
  const price = AI_MODEL_PRICES[String(model ?? "").replace(/-\d{8}$/, "")] ?? FALLBACK_PRICE;
  const n = (value) => (Number.isFinite(value) && value > 0 ? value : 0);
  const cost = (n(usage?.input_tokens) * price.input + n(usage?.output_tokens) * price.output
    + n(usage?.cache_read_input_tokens) * price.cacheRead + n(usage?.cache_creation_input_tokens) * price.cacheWrite) / 1_000_000;
  return Math.round(cost * 1_000_000) / 1_000_000;
}

/** Mức lượt hỏi/ngày áp dụng cho một người: riêng người đó, nếu không thì mặc định. */
export function effectiveDailyLimit(personal, fallback) {
  if (Number.isInteger(personal) && personal >= 0) return personal;
  return Number.isInteger(fallback) && fallback >= 0 ? fallback : 100;
}

/** Có chặn vì vượt ngân sách tháng không. Lãnh đạo (TBT, admin) không bị chặn, chỉ nhận cảnh báo. */
export function blockedByBudget(settings, monthCost, isLeader) {
  if (isLeader || !settings?.stop_when_over_budget) return false;
  const budget = Number(settings.monthly_budget_usd);
  return Number.isFinite(budget) && budget > 0 && monthCost >= budget;
}

/** Số ghi nhớ tối đa mỗi tài khoản. */
export const AI_ASSISTANT_MAX_MEMORIES = 30;

/**
 * Kiểm tra một ghi nhớ trước khi lưu: 3–300 ký tự, một dòng, không chứa thông tin nhạy cảm
 * (số giấy tờ, số điện thoại, mật khẩu, mã OTP). Trả { ok, content } hoặc { ok:false, error }.
 */
export function validateMemoryNote(input) {
  const content = String(input ?? "").replace(/\s+/g, " ").trim();
  if (content.length < 3) return { ok: false, error: "Nội dung ghi nhớ quá ngắn." };
  if (content.length > 300) return { ok: false, error: "Ghi nhớ tối đa 300 ký tự, hãy viết ngắn gọn hơn." };
  if (/\d{9,}/.test(content.replace(/[\s.-]/g, ""))) return { ok: false, error: "Không ghi nhớ số giấy tờ, số điện thoại hay số tài khoản." };
  if (/mật khẩu|mat khau|password|\botp\b|mã xác (thực|nhận)/i.test(content)) return { ok: false, error: "Không ghi nhớ mật khẩu hay mã xác thực." };
  return { ok: true, content };
}

/**
 * Đọc tệp đính kèm: mặc định TẮT, trợ lý chỉ chat. Admin bật từng loại ở trang Quản lý Trợ lý AI.
 * word = .docx và tệp văn bản (.txt, .md); excel = .xlsx; image = ảnh; pdf = PDF.
 */
export const AI_FILE_KINDS = Object.freeze(["word", "excel", "image", "pdf"]);
export const AI_FILE_KIND_LABELS = Object.freeze({ word: "Word", excel: "Excel", image: "Ảnh", pdf: "PDF" });
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
export const AI_FILE_MEDIA_TYPES = Object.freeze({
  word: Object.freeze([DOCX_TYPE, "text/plain", "text/markdown"]),
  excel: Object.freeze([XLSX]),
  image: Object.freeze(["image/png", "image/jpeg", "image/webp", "image/gif"]),
  pdf: Object.freeze(["application/pdf"]),
});
export const AI_FILE_EXTENSIONS = Object.freeze({ word: Object.freeze([".docx", ".txt", ".md"]), excel: Object.freeze([".xlsx"]), image: Object.freeze([".png", ".jpg", ".jpeg", ".webp", ".gif"]), pdf: Object.freeze([".pdf"]) });

export function fileKindOf(mediaType) {
  return AI_FILE_KINDS.find((kind) => AI_FILE_MEDIA_TYPES[kind].includes(mediaType)) ?? null;
}

/** Danh sách loại tệp hợp lệ, không trùng, đúng thứ tự; giá trị lạ bị bỏ. */
export function normalizeFileKinds(raw) {
  if (!Array.isArray(raw)) return [];
  return AI_FILE_KINDS.filter((kind) => raw.includes(kind));
}

export function fileAllowed(mediaType, allowedKinds) {
  const kind = fileKindOf(mediaType);
  return Boolean(kind) && normalizeFileKinds(allowedKinds).includes(kind);
}
