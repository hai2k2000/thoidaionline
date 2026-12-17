import "server-only";

import type Anthropic from "@anthropic-ai/sdk";
import type { AuthorizationActor } from "@/lib/authorization";
import { dutyTaskRepository } from "@/lib/dutyTaskRepository";
import { serverSupabase } from "@/lib/serverSupabase";
import { taskAssignmentRepository } from "@/lib/taskAssignmentRepository";
import {
  addDays,
  isDateString,
  OPEN_TASK_STATUSES,
  validateTaskDraft,
  type TaskDraft,
} from "@/lib/aiAssistantPolicy.mjs";

type Options = Extract<Awaited<ReturnType<typeof taskAssignmentRepository.options>>, { ok: true }>;

export type AssistantToolContext = {
  actor: AuthorizationActor;
  today: string;
  drafts: TaskDraft[];
  options?: Options;
};

type ToolResult = { content: string; isError?: boolean };

const STATUS_LABELS: Record<string, string> = {
  new: "Mới giao",
  in_progress: "Đang làm",
  blocked: "Có vướng mắc",
  waiting: "Đang chờ",
  pending_review: "Chờ duyệt",
  done: "Hoàn thành",
  rejected: "Bị trả lại",
  cancelled: "Đã hủy",
};

const object = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: "object" as const,
  properties,
  required,
  additionalProperties: false,
});
const uuid = { type: "string", description: "Mã (UUID) lấy từ kết quả công cụ khác." };
const date = { type: "string", description: "Ngày dạng YYYY-MM-DD." };

export const assistantTools: Anthropic.Beta.BetaTool[] = [
  {
    name: "danh_sach_phong_ban",
    description: "Liệt kê các phòng ban đang hoạt động mà người dùng được giao việc, kèm mã phòng và việc đã có Trưởng phòng chính hay chưa.",
    input_schema: object({}),
  },
  {
    name: "tim_nhan_su",
    description: "Tìm nhân sự đang hoạt động theo tên (không phân biệt dấu) và/hoặc phòng ban. Trả về mã, họ tên, phòng ban, vai trò. Dùng trước khi nhắc tới hoặc giao việc cho một người cụ thể.",
    input_schema: object({
      ten: { type: "string", description: "Một phần họ tên, ví dụ 'Lan' hoặc 'Nguyễn Văn'." },
      phong_ban_id: uuid,
    }),
  },
  {
    name: "xem_cong_viec",
    description: "Tra danh sách công việc trong hệ thống Thời Đại Work. Mặc định chỉ lấy việc chưa xong, không gồm việc trực. Mỗi dòng có đường dẫn mở trên web.",
    input_schema: object({
      trang_thai: {
        type: "string",
        enum: ["chua_xong", "tre_han", "cho_duyet", "hoan_thanh", "tat_ca"],
        description: "chua_xong = mới/đang làm/vướng/chờ/chờ duyệt; tre_han = chưa xong và đã quá hạn.",
      },
      phong_ban_id: uuid,
      nguoi_thuc_hien_id: uuid,
      han_tu: date,
      han_den: date,
      tu_khoa: { type: "string", description: "Tìm trong tên công việc." },
      gom_viec_truc: { type: "boolean", description: "true để gồm cả việc trực (lịch trực). Mặc định false." },
      gioi_han: { type: "integer", minimum: 1, maximum: 100, description: "Số dòng tối đa, mặc định 40." },
    }),
  },
  {
    name: "khoi_luong_viec",
    description: "Thống kê khối lượng việc chưa xong theo từng người (tổng, trễ hạn, đến hạn trong 3 ngày tới). Dùng để biết ai đang quá tải hoặc ai còn rảnh.",
    input_schema: object({ phong_ban_id: uuid }),
  },
  {
    name: "lich_trong_ngay",
    description: "Xem ai trực (Xuất bản, Biên tập, Phóng viên) và ai nghỉ phép/đi công tác đã được duyệt trong một ngày.",
    input_schema: object({ ngay: date }, ["ngay"]),
  },
  {
    name: "tao_phieu_giao_viec",
    description: "Tạo PHIẾU NHÁP giao việc để người dùng xem và bấm nút Giao việc trên màn hình. Công cụ này KHÔNG tự giao việc. Phải dùng đúng mã phòng ban và mã người lấy từ công cụ khác; người thực hiện và người phối hợp phải cùng phòng ban.",
    input_schema: object({
      title: { type: "string", description: "Tên công việc ngắn gọn." },
      requirements: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 50, description: "Các yêu cầu cụ thể, mỗi ý một dòng." },
      departmentId: uuid,
      assigneeId: uuid,
      dueDate: date,
      dueTime: { type: "string", description: "Giờ hạn HH:MM, mặc định 17:00." },
      priority: { type: "string", enum: ["low", "normal", "high", "urgent"] },
      collaboratorIds: { type: "array", items: uuid },
      watcherIds: { type: "array", items: uuid },
    }, ["title", "requirements", "departmentId", "assigneeId", "dueDate"]),
  },
];

const fold = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase();
const str = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : undefined);
const json = (value: unknown): ToolResult => ({ content: JSON.stringify(value) });
const failure = (message: string): ToolResult => ({ content: message, isError: true });

async function loadOptions(context: AssistantToolContext) {
  if (context.options) return context.options;
  const options = await taskAssignmentRepository.options(context.actor);
  if (!options.ok) throw new Error("options_unavailable");
  context.options = options;
  return options;
}

const departmentName = (options: Options, id: string | null) => options.departments.find((item) => item.id === id)?.name ?? null;

type TaskRow = {
  id: string; title: string; status: string; priority: string | null; due_date: string | null; due_time: string | null;
  progress_percent: number | null; task_category: string | null; assignee_id: string | null; department_id: string | null;
  assignee: { full_name: string } | null; departments: { name: string } | null;
};

async function listTasks(input: Record<string, unknown>, context: AssistantToolContext): Promise<ToolResult> {
  const status = str(input.trang_thai) ?? "chua_xong";
  const limit = Math.min(100, Math.max(1, Number.isInteger(input.gioi_han) ? Number(input.gioi_han) : 40));
  let query = serverSupabase.from("tasks")
    .select("id,title,status,priority,due_date,due_time,progress_percent,task_category,assignee_id,department_id,assignee:staff_users!tasks_assignee_id_fkey(full_name),departments(name)")
    .order("due_date", { ascending: true, nullsFirst: false })
    .limit(limit);
  if (status === "chua_xong") query = query.in("status", [...OPEN_TASK_STATUSES]);
  else if (status === "tre_han") query = query.in("status", [...OPEN_TASK_STATUSES]).lt("due_date", context.today);
  else if (status === "cho_duyet") query = query.eq("status", "pending_review");
  else if (status === "hoan_thanh") query = query.eq("status", "done");
  else query = query.neq("status", "cancelled");
  if (input.gom_viec_truc !== true) query = query.or("task_category.is.null,task_category.neq.duty");
  const departmentId = str(input.phong_ban_id);
  const assigneeId = str(input.nguoi_thuc_hien_id);
  const from = str(input.han_tu);
  const to = str(input.han_den);
  const keyword = str(input.tu_khoa);
  if ((from && !isDateString(from)) || (to && !isDateString(to))) return failure("Ngày phải có dạng YYYY-MM-DD.");
  if (departmentId) query = query.eq("department_id", departmentId);
  if (assigneeId) query = query.eq("assignee_id", assigneeId);
  if (from) query = query.gte("due_date", from);
  if (to) query = query.lte("due_date", to);
  if (keyword) query = query.ilike("title", `%${keyword.replace(/[%_,()]/g, " ").slice(0, 100)}%`);
  const { data, error } = await query;
  if (error) return failure("Không tải được danh sách công việc.");
  const rows = (data ?? []) as unknown as TaskRow[];
  return json({
    hom_nay: context.today,
    so_dong: rows.length,
    co_the_con_nua: rows.length === limit,
    cong_viec: rows.map((row) => ({
      id: row.id,
      ten: row.title,
      trang_thai: STATUS_LABELS[row.status] ?? row.status,
      uu_tien: row.priority,
      han: row.due_date ? `${row.due_date}${row.due_time ? ` ${row.due_time.slice(0, 5)}` : ""}` : null,
      tre_han: Boolean(row.due_date && row.due_date < context.today && OPEN_TASK_STATUSES.includes(row.status)),
      tien_do: row.progress_percent,
      nguoi_thuc_hien: row.assignee?.full_name ?? null,
      phong_ban: row.departments?.name ?? null,
      viec_truc: row.task_category === "duty",
      link: `/tasks/${row.id}`,
    })),
  });
}

async function workload(input: Record<string, unknown>, context: AssistantToolContext): Promise<ToolResult> {
  const options = await loadOptions(context);
  const departmentId = str(input.phong_ban_id);
  let query = serverSupabase.from("tasks")
    .select("assignee_id,due_date,status,task_category")
    .in("status", [...OPEN_TASK_STATUSES])
    .not("assignee_id", "is", null)
    .limit(5000);
  if (departmentId) query = query.eq("department_id", departmentId);
  const { data, error } = await query;
  if (error) return failure("Không tải được khối lượng việc.");
  const soon = addDays(context.today, 3);
  const stats = new Map<string, { tong: number; tre_han: number; den_han_3_ngay: number; viec_truc: number }>();
  for (const row of (data ?? []) as { assignee_id: string; due_date: string | null; task_category: string | null }[]) {
    const entry = stats.get(row.assignee_id) ?? { tong: 0, tre_han: 0, den_han_3_ngay: 0, viec_truc: 0 };
    if (row.task_category === "duty") entry.viec_truc += 1;
    else {
      entry.tong += 1;
      if (row.due_date && row.due_date < context.today) entry.tre_han += 1;
      else if (row.due_date && row.due_date <= soon) entry.den_han_3_ngay += 1;
    }
    stats.set(row.assignee_id, entry);
  }
  const people = options.people.filter((person) => !departmentId || person.departmentId === departmentId);
  return json({
    hom_nay: context.today,
    ghi_chu: "tong/tre_han/den_han_3_ngay không tính việc trực; viec_truc là số ca trực chưa xong.",
    nhan_su: people
      .map((person) => ({ id: person.id, ho_ten: person.fullName, phong_ban: departmentName(options, person.departmentId), ...(stats.get(person.id) ?? { tong: 0, tre_han: 0, den_han_3_ngay: 0, viec_truc: 0 }) }))
      .sort((a, b) => b.tong - a.tong),
  });
}

async function dayAgenda(input: Record<string, unknown>): Promise<ToolResult> {
  const day = str(input.ngay);
  if (!day || !isDateString(day)) return failure("Ngày phải có dạng YYYY-MM-DD.");
  const [duty, leave] = await Promise.all([
    dutyTaskRepository.schedule(day, day),
    serverSupabase.from("leave_requests")
      .select("start_date,end_date,start_period,end_period,leave_type,requester:staff_users!leave_requests_requester_id_fkey(full_name)")
      .eq("status", "approved").lte("start_date", day).gte("end_date", day),
  ]);
  if (!duty.ok || leave.error) return failure("Không tải được lịch trong ngày.");
  const leaveTypes: Record<string, string> = { annual: "Nghỉ phép năm", sick: "Nghỉ ốm", unpaid: "Nghỉ không lương", personal: "Nghỉ việc riêng", business: "Đi công tác" };
  const periods: Record<string, string> = { full: "cả ngày", morning: "buổi sáng", afternoon: "buổi chiều" };
  return json({
    ngay: day,
    truc: (duty.rows as unknown as { duty_position: string | null; status: string; assignee: { full_name: string } | null; departments: { name: string } | null }[])
      .map((row) => ({ vi_tri: row.duty_position, nguoi_truc: row.assignee?.full_name ?? null, phong_ban: row.departments?.name ?? null, trang_thai: STATUS_LABELS[row.status] ?? row.status })),
    nghi_hoac_cong_tac: ((leave.data ?? []) as unknown as { start_date: string; end_date: string; start_period: string; end_period: string; leave_type: string; requester: { full_name: string } | null }[])
      .map((row) => ({
        ho_ten: row.requester?.full_name ?? null,
        loai: leaveTypes[row.leave_type] ?? row.leave_type,
        tu: `${row.start_date} (${periods[row.start_period] ?? row.start_period})`,
        den: `${row.end_date} (${periods[row.end_period] ?? row.end_period})`,
      })),
  });
}

export async function runAssistantTool(name: string, rawInput: unknown, context: AssistantToolContext): Promise<ToolResult> {
  const input = (rawInput && typeof rawInput === "object" ? rawInput : {}) as Record<string, unknown>;
  try {
    switch (name) {
      case "danh_sach_phong_ban": {
        const options = await loadOptions(context);
        return json(options.departments.map((item) => ({ id: item.id, ten: item.name, co_truong_phong: item.hasManager })));
      }
      case "tim_nhan_su": {
        const options = await loadOptions(context);
        const name = str(input.ten);
        const departmentId = str(input.phong_ban_id);
        const matches = options.people.filter((person) =>
          (!departmentId || person.departmentId === departmentId)
          && (!name || fold(person.fullName).includes(fold(name))));
        return json({
          so_ket_qua: matches.length,
          nhan_su: matches.slice(0, 60).map((person) => ({ id: person.id, ho_ten: person.fullName, phong_ban_id: person.departmentId, phong_ban: departmentName(options, person.departmentId), vai_tro: person.roleCode })),
        });
      }
      case "xem_cong_viec":
        return await listTasks(input, context);
      case "khoi_luong_viec":
        return await workload(input, context);
      case "lich_trong_ngay":
        return await dayAgenda(input);
      case "tao_phieu_giao_viec": {
        if (context.drafts.length >= 5) return failure("Đã có 5 phiếu nháp trong lượt này; hãy để người dùng xử lý trước.");
        const options = await loadOptions(context);
        const result = validateTaskDraft(input, options, context.today);
        if (!result.ok) return failure(result.error);
        context.drafts.push(result.draft);
        return json({ ket_qua: "Đã hiển thị phiếu nháp cho người dùng. Việc CHƯA được giao cho tới khi người dùng bấm nút Giao việc trên phiếu.", phieu: result.draft });
      }
      default:
        return failure(`Không có công cụ ${name}.`);
    }
  } catch {
    return failure("Công cụ gặp lỗi khi tải dữ liệu, hãy thử lại sau.");
  }
}
