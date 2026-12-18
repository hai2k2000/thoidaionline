import "server-only";
import { nextWeekAfterReportDate } from "@/lib/taskListReport.mjs";

import type Anthropic from "@anthropic-ai/sdk";
import type { AuthorizationActor } from "@/lib/authorization";
import { createAssetRepository } from "@/lib/assetRepository";
import { dutyTaskRepository } from "@/lib/dutyTaskRepository";
import { listVisibleDatabaseRecords } from "@/lib/databaseManagement/repository";
import { presentStatus } from "@/lib/databaseManagement/recordsListPresentation.mjs";
import { serverSupabase } from "@/lib/serverSupabase";
import { taskAssignmentRepository } from "@/lib/taskAssignmentRepository";
import { addMemory, removeMemory } from "@/lib/aiAssistantMemory";
import { loadSystemStatus } from "@/lib/aiAssistantSystemStatus";
import { validateSupportTicket, type SupportTicketInput } from "@/lib/supportTickets.mjs";
import {
  addDays,
  isDateString,
  OPEN_TASK_STATUSES,
  validateTaskDraft,
  buildAssistantNavigation,
  AI_ASSISTANT_PAGES,
  type AssistantNavigation,
  type TaskDraft,
  AI_ASSISTANT_SELF_PAGES,
  AI_ASSISTANT_SELF_TOOLS,
  validateQuickReportDraft,
  type QuickReportDraft,
  normalizeTaskReportDraft,
  type TaskReportDraft,
  validateProgressDraft,
  validateLeaveDraft,
  type ProgressDraft,
  type LeaveDraft,
} from "@/lib/aiAssistantPolicy.mjs";

type Options = Extract<Awaited<ReturnType<typeof taskAssignmentRepository.options>>, { ok: true }>;
type AssistantActor = AuthorizationActor & { rbacPermissions: readonly string[] };

export type AssistantToolContext = {
  actor: AssistantActor;
  /** Modules this role may read, from getRoleAccessPolicy (work, hr, documents, assets...). */
  modules: readonly string[];
  today: string;
  /** leader: lãnh đạo tra toàn cơ quan; self: nhân viên dùng thử, chỉ dữ liệu của chính mình. */
  scope?: "leader" | "self";
  drafts: TaskDraft[];
  /** Phiếu nháp báo việc phát sinh; người dùng bấm Lưu mới ghi. */
  quickReports?: QuickReportDraft[];
  /** Phiếu xuất Báo cáo công việc (file Word) để người dùng xem và bấm tải. */
  taskReports?: TaskReportDraft[];
  /** Phiếu nháp báo tiến độ / đơn xin nghỉ; người dùng bấm Gửi mới ghi. */
  progressReports?: ProgressDraft[];
  leaveRequests?: LeaveDraft[];
  /** Phiếu nháp ticket gửi Admin; người dùng bấm Gửi Admin mới tạo ticket. */
  supportTickets?: SupportTicketInput[];
  /** Trang cần mở trên màn hình chính sau lượt trả lời (lần gọi mo_trang cuối cùng). */
  navigation?: AssistantNavigation;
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
  {
    name: "tra_cham_cong",
    description: "Tra dữ liệu chấm công (máy chấm công Wise Eye) trong một khoảng ngày, tối đa 62 ngày. Trả về tổng hợp theo người: số ngày đi làm, đi muộn, vắng, nghỉ; kèm chi tiết giờ vào/ra khi tra một người hoặc một ngày. Tra một ngày thì có thêm danh sách người chưa có dữ liệu chấm công.",
    input_schema: object({
      tu: date,
      den: date,
      nhan_su_id: uuid,
      phong_ban_id: uuid,
    }, ["tu", "den"]),
  },
  {
    name: "tra_nghi_phep",
    description: "Tra đơn nghỉ phép và đi công tác (gồm cả đơn đang chờ duyệt) giao với một khoảng ngày.",
    input_schema: object({
      tu: date,
      den: date,
      trang_thai: { type: "string", enum: ["cho_duyet", "da_duyet", "tu_choi", "tat_ca"], description: "Mặc định tat_ca (không gồm đơn đã hủy)." },
      nhan_su_id: uuid,
    }, ["tu", "den"]),
  },
  {
    name: "lich_cong_tac",
    description: "Tra lịch công tác, kế hoạch cá nhân, sự kiện và lịch làm trực tuyến (ngoại ngữ) trong một khoảng ngày, tối đa 62 ngày.",
    input_schema: object({ tu: date, den: date, nhan_su_id: uuid }, ["tu", "den"]),
  },
  {
    name: "ho_so_nhan_su",
    description: "Xem hồ sơ công việc của một nhân sự: chức vụ, phòng ban, mã nhân viên, ngày vào làm, loại và thời hạn hợp đồng, cùng số việc đang làm/trễ hạn/hoàn thành trong 30 ngày. Không gồm thông tin cá nhân nhạy cảm (CCCD, địa chỉ, số điện thoại).",
    input_schema: object({ nhan_su_id: uuid }, ["nhan_su_id"]),
  },
  {
    name: "chi_tiet_cong_viec",
    description: "Xem chi tiết một công việc: mô tả, người tham gia, các báo cáo tiến độ, bình luận và lịch sử gia hạn gần nhất.",
    input_schema: object({ cong_viec_id: uuid }, ["cong_viec_id"]),
  },
  {
    name: "tong_hop_danh_gia",
    description: "Tổng hợp kết quả công việc theo người trong một khoảng ngày (theo hạn công việc, tối đa 400 ngày): tổng việc, hoàn thành, trễ hạn, bị trả lại, tổng điểm hoàn thành, tỷ lệ chuyên cần.",
    input_schema: object({ tu: date, den: date, phong_ban_id: uuid }, ["tu", "den"]),
  },
];

/** Bộ nhớ riêng của người dùng: thói quen, cách làm việc, yêu cầu riêng. Luôn chỉ của chính người đang hỏi. */
const memoryTools: Anthropic.Beta.BetaTool[] = [
  {
    name: "ghi_nho",
    description: "Lưu một ghi nhớ lâu dài về CHÍNH người dùng để các cuộc trò chuyện sau dùng lại: thói quen, cách muốn nhận báo cáo, cách xưng hô, người hay giao việc, hạn quen dùng, yêu cầu riêng. Chỉ một ý ngắn gọn, viết ở ngôi thứ ba (ví dụ: Thích báo cáo dạng bảng, ngắn). Không lưu thông tin nhạy cảm (sức khoẻ, gia đình, tài chính, số giấy tờ, số điện thoại, mật khẩu) hay việc chỉ dùng một lần.",
    input_schema: object({ noi_dung: { type: "string", description: "Ghi nhớ, tối đa 300 ký tự." } }, ["noi_dung"]),
  },
  {
    name: "quen_ghi_nho",
    description: "Xoá một ghi nhớ không còn đúng hoặc khi người dùng bảo quên đi. Dùng id trong phần Bộ nhớ về người dùng.",
    input_schema: object({ id: uuid }, ["id"]),
  },
];

/** Gửi lỗi hoặc yêu cầu cho Admin: chỉ tạo phiếu nháp, người dùng bấm Gửi Admin. */
const supportTools: Anthropic.Beta.BetaTool[] = [
  {
    name: "gui_yeu_cau_ho_tro",
    description: "Tạo phiếu NHÁP ticket gửi Admin khi em không làm được yêu cầu của người dùng, một công cụ báo lỗi, hoặc người dùng báo phần mềm bị lỗi. CHỈ gọi sau khi đã hỏi \"Anh/chị có muốn em gửi vấn đề này cho Admin xử lý không?\" và người dùng đồng ý. Phiếu hiện trong khung chat; người dùng bấm Gửi Admin mới tạo ticket.",
    input_schema: object({
      tieu_de: { type: "string", description: "Tóm tắt vấn đề, tối đa 200 ký tự (ví dụ: Không xuất được báo cáo Word tuần 51)." },
      mo_ta: { type: "string", description: "Người dùng muốn làm gì, đã xảy ra gì, thông báo lỗi nếu có. Viết rõ để Admin hiểu mà không cần hỏi lại." },
      loai: { type: "string", enum: ["loi", "yeu_cau", "khac"], description: "loi = phần mềm/thao tác bị lỗi; yeu_cau = tính năng chưa có hoặc cần Admin cấp quyền, sửa dữ liệu." },
      ngu_canh: { type: "string", description: "Chi tiết kỹ thuật cho Admin: công cụ nào lỗi, thông báo lỗi, trang đang mở. Không ghi mật khẩu, số giấy tờ." },
    }, ["tieu_de", "mo_ta", "loai"]),
  },
];

/** Chỉ Admin: tình trạng phần mềm (phiên bản, máy chủ, lỗi, chi phí AI, ticket). */
const adminTools: Anthropic.Beta.BetaTool[] = [
  {
    name: "tinh_trang_he_thong",
    description: "Báo tình trạng phần mềm Thời Đại Work: phiên bản đang chạy và lúc cập nhật, ổ đĩa, RAM, tải CPU, số người dùng hôm nay, lượt hỏi và lỗi Trợ lý AI 24 giờ qua, chi phí AI tháng so với ngân sách, ticket hỗ trợ chưa xử lý. Dùng khi Admin hỏi hệ thống, phần mềm, máy chủ thế nào. Trả lời gọn: tình trạng chung trước (ổn hay có vấn đề), rồi các điểm cần chú ý (ổ đĩa dưới 10%, lỗi nhiều, vượt ngân sách, ticket mới).",
    input_schema: object({}),
  },
];

const navigationTools: Anthropic.Beta.BetaTool[] = [
  {
    name: "mo_trang",
    description: "Mở một trang của phần mềm trên màn hình chính cho người dùng xem (ví dụ danh sách công việc trễ hạn của một phòng, lịch trực, cơ sở dữ liệu lọc theo từ khoá). Dùng khi người dùng bảo mở, vào, xem, hiện trang/danh sách, hoặc khi kết quả quá dài để đọc trong khung chat. Bộ lọc chỉ áp dụng cho danh_sach_cong_viec và co_so_du_lieu. Trang chi tiết cần id lấy từ công cụ khác. Trả lời ngắn rằng đã mở trang gì.",
    input_schema: object({
      trang: { type: "string", enum: Object.keys(AI_ASSISTANT_PAGES) },
      id: { ...uuid, description: "Bắt buộc với chi_tiet_cong_viec / chi_tiet_ho_so." },
      tu_khoa: { type: "string" },
      phong_ban_id: uuid,
      nhan_su_id: { ...uuid, description: "Người thực hiện (danh sách công việc)." },
      trang_thai: { type: "string", description: "Công việc: chua_xong, hoan_thanh, bi_tra_lai. Cơ sở dữ liệu: draft, pending_review, approved, archived." },
      han: { type: "string", enum: ["tre_han", "sap_den_han", "dung_han", "khong_han"] },
      cho_duyet: { type: "boolean", description: "true để mở hàng việc chờ duyệt hoàn thành." },
      cham_diem: { type: "boolean", description: "Chỉ với chi_tiet_cong_viec: true để mở việc đang chờ duyệt và để AI tự điền sẵn phiếu chấm điểm cho người dùng xem lại rồi tự bấm lưu." },
      tu: date,
      den: date,
      mo_ta: { type: "string", description: "Tên ngắn của màn hình sẽ mở, ví dụ: Việc trễ hạn của Phòng Tổng hợp." },
    }, ["trang"]),
  },
];

const quickReportTools: Anthropic.Beta.BetaTool[] = [
  {
    name: "bao_viec_phat_sinh",
    description: "Tạo phiếu NHÁP \"Báo việc phát sinh\" cho chính người dùng: các việc ngoài kế hoạch/không được giao mà họ đã làm hoặc đang làm (hỗ trợ sự kiện, sửa máy, soạn công văn...). Dùng khi người dùng nói tạo/báo/ghi việc phát sinh. Phiếu hiện trong khung chat để người dùng sửa và bấm Lưu; CHƯA ghi vào hệ thống. Quy \"thứ Ba\", \"hôm qua\" ra ngày cụ thể; ngày không được sau hôm nay. Thiếu nội dung việc thì hỏi lại trước khi tạo.",
    input_schema: object({
      viec: {
        type: "array",
        description: "1-10 việc.",
        items: object({
          noi_dung: { type: "string", description: "Tên/nội dung việc, ngắn gọn." },
          nhom: { type: "string", enum: ["computer", "network", "printer_device", "facilities", "official_document", "administration", "other"], description: "computer=CNTT/máy tính, network=mạng, printer_device=máy in/thiết bị, facilities=điện/cơ sở vật chất, official_document=công văn, administration=hành chính, other=khác." },
          ngay_bat_dau: date,
          trang_thai: { type: "string", enum: ["hoan_thanh", "dang_lam"] },
          ngay_hoan_thanh: { ...date, description: "Khi đã hoàn thành; bỏ trống thì lấy ngày bắt đầu." },
          ket_qua: { type: "string", description: "Kết quả / ghi chú (thời lượng, sản phẩm...)." },
        }, ["noi_dung", "nhom", "ngay_bat_dau", "trang_thai"]),
      },
    }, ["viec"]),
  },
];

const selfServiceTools: Anthropic.Beta.BetaTool[] = [
  {
    name: "bao_tien_do",
    description: "Tạo phiếu NHÁP báo cáo tiến độ cho một việc người dùng đang làm (giống ô Báo cáo tiến độ ở trang chi tiết việc). Tra xem_cong_viec để lấy id trước. Phiếu hiện trong khung chat; người dùng bấm Gửi mới ghi. Chưa rõ việc nào thì hỏi lại.",
    input_schema: object({
      cong_viec_id: uuid,
      ten_viec: { type: "string" },
      tinh_trang: { type: "string", enum: ["dang_lam", "vuong_mac", "dang_cho", "sap_xong"] },
      noi_dung: { type: "string", description: "Đã làm được gì, kết quả, % nếu người dùng nói." },
      vuong_mac: { type: "string", description: "Bắt buộc khi tinh_trang = vuong_mac." },
      ngay: { ...date, description: "Ngày báo cáo; bỏ trống là hôm nay." },
    }, ["cong_viec_id", "noi_dung"]),
  },
  {
    name: "xin_nghi",
    description: "Tạo đơn NHÁP xin nghỉ phép hoặc đi công tác cho chính người dùng (giống trang Chấm công > Nghỉ phép). Quy \"chiều thứ Sáu\", \"mai\" ra ngày cụ thể. Đơn hiện trong khung chat; người dùng bấm Gửi đơn mới gửi đi duyệt. Thiếu lý do hoặc loại thì hỏi lại.",
    input_schema: object({
      loai: { type: "string", enum: ["phep_nam", "om", "khong_luong", "viec_rieng", "cong_tac"] },
      tu_ngay: date,
      den_ngay: { ...date, description: "Bỏ trống nếu nghỉ một ngày." },
      buoi_bat_dau: { type: "string", enum: ["ca_ngay", "sang", "chieu"] },
      buoi_ket_thuc: { type: "string", enum: ["ca_ngay", "sang", "chieu"] },
      ly_do: { type: "string" },
    }, ["loai", "tu_ngay", "ly_do"]),
  },
];

const taskReportTools: Anthropic.Beta.BetaTool[] = [
  {
    name: "xuat_bao_cao_cong_viec",
    description: "Chuẩn bị file Word \"Báo cáo công việc\" giống nút Xuất báo cáo ở trang Quản lý công việc: các việc trong khoảng ngày (mặc định tuần này, thứ Hai đến Chủ nhật) kèm Kế hoạch tuần sau. Dùng khi người dùng nhờ làm/xuất báo cáo tuần hoặc báo cáo công việc. Nếu người dùng nêu việc cụ thể, tra xem_cong_viec để lấy id rồi truyền vào cong_viec; không nêu thì bỏ trống để lấy mọi việc trong kỳ họ xem được. Phiếu hiện trong khung chat để người dùng sửa kế hoạch và bấm \"Tải file Word\"; không ghi gì vào hệ thống.",
    input_schema: object({
      tu: { ...date, description: "Ngày đầu kỳ; bỏ trống là thứ Hai tuần này." },
      den: { ...date, description: "Ngày cuối kỳ; bỏ trống là Chủ nhật tuần này." },
      cong_viec: { type: "array", description: "Chỉ xuất các việc này (id lấy từ xem_cong_viec).", items: object({ id: uuid, ten: { type: "string" } }, ["id"]) },
      ke_hoach_tuan_sau: {
        type: "array",
        items: object({ noi_dung: { type: "string" }, nguoi_thuc_hien: { type: "string" }, han: date }, ["noi_dung"]),
      },
      nhan_su_id: { ...uuid, description: "Chỉ lãnh đạo: xuất báo cáo việc của một người." },
    }, []),
  },
];

const databaseTools: Anthropic.Beta.BetaTool[] = [
  {
    name: "tra_co_so_du_lieu",
    description: "Tìm hồ sơ trong Cơ sở dữ liệu (CSDL) của cơ quan: hợp đồng, hồ sơ, bài, tư liệu... Chỉ thấy đúng những hồ sơ tài khoản này xem được trên trang Cơ sở dữ liệu. Trả về mã, tiêu đề, loại, danh mục, trạng thái, phòng ban, ngày cập nhật và đường dẫn mở hồ sơ; không đọc nội dung tệp đính kèm. Kết quả mới cập nhật trước.",
    input_schema: object({
      tu_khoa: { type: "string", description: "Từ khoá tìm trong mã, tiêu đề, tóm tắt (ví dụ: hợp đồng quảng cáo)." },
      trang_thai: { type: "string", enum: ["draft", "pending_review", "approved", "archived"] },
      phong_ban_id: uuid,
      tu: { ...date, description: "Cập nhật từ ngày (YYYY-MM-DD)." },
      den: { ...date, description: "Cập nhật đến ngày (YYYY-MM-DD)." },
    }),
  },
];

const documentTools: Anthropic.Beta.BetaTool[] = [
  {
    name: "tra_tai_lieu",
    description: "Tìm văn bản, công văn đến/đi, hợp đồng trong sổ tài liệu (không gồm tài liệu Mật). Trả về số hiệu, trích yếu, trạng thái, hạn xử lý, người phụ trách.",
    input_schema: object({
      tu_khoa: { type: "string", description: "Tìm trong số hiệu, tiêu đề hoặc trích yếu." },
      loai: { type: "string", enum: ["incoming", "outgoing", "contract", "common"] },
      trang_thai: { type: "string", enum: ["new", "in_progress", "done", "archived"] },
      qua_han: { type: "boolean", description: "true để chỉ lấy văn bản quá hạn xử lý chưa xong." },
    }),
  },
];

const assetTools: Anthropic.Beta.BetaTool[] = [
  {
    name: "tra_tai_san",
    description: "Tìm tài sản (máy ảnh, máy tính, thiết bị...) theo tên, mã, loại hoặc trạng thái, kèm người/phòng đang giữ.",
    input_schema: object({
      tu_khoa: { type: "string" },
      trang_thai: { type: "string", enum: ["available", "in_use", "maintenance", "broken", "liquidated"] },
    }),
  },
];

/** Tools for a role: work/HR tools always; documents and assets only where the role's module policy allows. */
export function toolsForModules(modules: readonly string[], scope: "leader" | "self" = "leader", canQuickReport = false, isAdmin = false) {
  const quick = canQuickReport ? quickReportTools : [];
  if (scope === "self") {
    return [...memoryTools, ...supportTools, ...assistantTools, ...quick, ...selfServiceTools, ...taskReportTools, ...navigationTools, ...databaseTools].filter((tool) => AI_ASSISTANT_SELF_TOOLS.includes(tool.name));
  }
  return [
    ...memoryTools,
    ...supportTools,
    ...(isAdmin ? adminTools : []),
    ...quick,
    ...selfServiceTools,
    ...taskReportTools,
    ...assistantTools,
    ...navigationTools,
    ...databaseTools,
    ...(modules.includes("documents") ? documentTools : []),
    ...(modules.includes("assets") ? assetTools : []),
  ];
}

const fold = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase();
const str = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : undefined);
const json = (value: unknown): ToolResult => ({ content: JSON.stringify(value) });
const failure = (message: string): ToolResult => ({ content: message, isError: true });
const assetRepository = createAssetRepository(serverSupabase);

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

/** Việc tài khoản này đang tham gia (thực hiện, phối hợp, theo dõi). */
async function myParticipantTaskIds(userId: string): Promise<string[] | null> {
  const { data, error } = await serverSupabase.from("task_assignees").select("task_id").eq("user_id", userId).limit(1000);
  if (error) return null;
  return [...new Set(((data ?? []) as { task_id: string }[]).map((row) => row.task_id))];
}

async function canSeeOwnTask(taskId: string, userId: string) {
  const [task, participant] = await Promise.all([
    serverSupabase.from("tasks").select("id").eq("id", taskId).or(`assignee_id.eq.${userId},owner_id.eq.${userId},reviewer_id.eq.${userId},created_by.eq.${userId}`).maybeSingle(),
    serverSupabase.from("task_assignees").select("task_id").eq("task_id", taskId).eq("user_id", userId).limit(1),
  ]);
  return Boolean(task.data) || Boolean(participant.data?.length);
}

/** Chấm công của chính tài khoản (chế độ nhân viên). */
async function ownAttendance(input: Record<string, unknown>, context: AssistantToolContext): Promise<ToolResult> {
  const range = dateRange(input);
  if (typeof range === "string") return failure(range);
  const { data, error } = await serverSupabase.from("attendance_logs")
    .select("work_date,check_in,check_out,status,note")
    .eq("user_id", context.actor.id)
    .gte("work_date", range.from).lte("work_date", range.to)
    .order("work_date").limit(400);
  if (error) return failure("Không tải được dữ liệu chấm công.");
  const rows = (data ?? []) as { work_date: string; check_in: string | null; check_out: string | null; status: string | null; note: string | null }[];
  const count = (status: string) => rows.filter((row) => (row.status ?? "").toLowerCase() === status).length;
  return json({
    tu: range.from,
    den: range.to,
    ghi_chu: "Chỉ chấm công của chính người dùng.",
    so_ngay_co_du_lieu: rows.length,
    di_lam: count("present"),
    di_muon: count("late"),
    vang: count("absent"),
    nghi: count("leave"),
    chi_tiet: rows.map((row) => ({ ngay: row.work_date, vao: row.check_in?.slice(0, 5) ?? null, ra: row.check_out?.slice(0, 5) ?? null, trang_thai: ATTENDANCE_LABELS[(row.status ?? "").toLowerCase()] ?? row.status, ghi_chu: row.note })),
  });
}

async function listTasks(rawTaskInput: Record<string, unknown>, context: AssistantToolContext): Promise<ToolResult> {
  let input = rawTaskInput;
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
  if (context.scope === "self") {
    const ids = await myParticipantTaskIds(context.actor.id);
    if (!ids) return failure("Không tải được danh sách công việc.");
    const me = context.actor.id;
    query = query.or([`assignee_id.eq.${me}`, `owner_id.eq.${me}`, `reviewer_id.eq.${me}`, ...(ids.length ? [`id.in.(${ids.join(",")})`] : [])].join(","));
    input = { ...input, phong_ban_id: undefined, nguoi_thuc_hien_id: undefined };
  }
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

const MAX_RANGE_DAYS = 62;
function dateRange(input: Record<string, unknown>, maxDays = MAX_RANGE_DAYS): { from: string; to: string } | string {
  const from = str(input.tu);
  const to = str(input.den);
  if (!from || !to || !isDateString(from) || !isDateString(to)) return "Ngày phải có dạng YYYY-MM-DD.";
  if (to < from) return "Ngày kết thúc phải sau ngày bắt đầu.";
  if (addDays(from, maxDays - 1) < to) return `Khoảng ngày tối đa ${maxDays} ngày; hãy chia nhỏ.`;
  return { from, to };
}

const ATTENDANCE_LABELS: Record<string, string> = { present: "Đi làm", late: "Đi muộn", absent: "Vắng", leave: "Nghỉ" };

async function attendance(input: Record<string, unknown>, context: AssistantToolContext): Promise<ToolResult> {
  const range = dateRange(input);
  if (typeof range === "string") return failure(range);
  const options = await loadOptions(context);
  const personId = str(input.nhan_su_id);
  const departmentId = str(input.phong_ban_id);
  const people = options.people.filter((person) => (!personId || person.id === personId) && (!departmentId || person.departmentId === departmentId));
  if (!people.length) return failure("Không tìm thấy nhân sự phù hợp.");
  let query = serverSupabase.from("attendance_logs")
    .select("user_id,work_date,check_in,check_out,status,note")
    .gte("work_date", range.from).lte("work_date", range.to)
    .order("work_date").limit(10000);
  if (personId) query = query.eq("user_id", personId);
  const { data, error } = await query;
  if (error) return failure("Không tải được dữ liệu chấm công.");
  const ids = new Set(people.map((person) => person.id));
  const rows = ((data ?? []) as { user_id: string; work_date: string; check_in: string | null; check_out: string | null; status: string | null; note: string | null }[])
    .filter((row) => ids.has(row.user_id));
  const detailed = Boolean(personId) || range.from === range.to;
  const summary = people.map((person) => {
    const own = rows.filter((row) => row.user_id === person.id);
    const count = (status: string) => own.filter((row) => (row.status ?? "").toLowerCase() === status).length;
    return {
      ho_ten: person.fullName,
      phong_ban: departmentName(options, person.departmentId),
      so_ngay_co_du_lieu: own.length,
      di_lam: count("present"),
      di_muon: count("late"),
      vang: count("absent"),
      nghi: count("leave"),
      ...(detailed ? {
        chi_tiet: own.map((row) => ({
          ngay: row.work_date,
          vao: row.check_in?.slice(0, 5) ?? null,
          ra: row.check_out?.slice(0, 5) ?? null,
          trang_thai: ATTENDANCE_LABELS[(row.status ?? "").toLowerCase()] ?? row.status,
          ghi_chu: row.note,
        })),
      } : {}),
    };
  });
  return json({
    tu: range.from,
    den: range.to,
    ghi_chu: "Số liệu lấy từ máy chấm công; ngày nghỉ phép/công tác đã duyệt tra bằng tra_nghi_phep.",
    nhan_su: summary.filter((row) => !(range.from === range.to) || row.so_ngay_co_du_lieu > 0),
    ...(range.from === range.to ? { chua_co_du_lieu: summary.filter((row) => row.so_ngay_co_du_lieu === 0).map((row) => row.ho_ten) } : {}),
  });
}

const LEAVE_TYPES: Record<string, string> = { annual: "Nghỉ phép năm", sick: "Nghỉ ốm", unpaid: "Nghỉ không lương", personal: "Nghỉ việc riêng", business: "Đi công tác" };
const LEAVE_STATUS: Record<string, string> = { pending: "Chờ duyệt", approved: "Đã duyệt", rejected: "Từ chối", cancelled: "Đã hủy" };
const PERIODS: Record<string, string> = { full: "cả ngày", morning: "buổi sáng", afternoon: "buổi chiều" };

async function leaveRequests(input: Record<string, unknown>): Promise<ToolResult> {
  const range = dateRange(input, 400);
  if (typeof range === "string") return failure(range);
  const statusMap: Record<string, string[]> = { cho_duyet: ["pending"], da_duyet: ["approved"], tu_choi: ["rejected"], tat_ca: ["pending", "approved", "rejected"] };
  let query = serverSupabase.from("leave_requests")
    .select("start_date,end_date,start_period,end_period,leave_type,reason,status,review_note,requester:staff_users!leave_requests_requester_id_fkey(full_name),reviewer:staff_users!leave_requests_reviewed_by_fkey(full_name)")
    .in("status", statusMap[str(input.trang_thai) ?? "tat_ca"] ?? statusMap.tat_ca)
    .lte("start_date", range.to).gte("end_date", range.from)
    .order("start_date").limit(200);
  const personId = str(input.nhan_su_id);
  if (personId) query = query.eq("requester_id", personId);
  const { data, error } = await query;
  if (error) return failure("Không tải được đơn nghỉ phép.");
  type Row = { start_date: string; end_date: string; start_period: string; end_period: string; leave_type: string; reason: string; status: string; review_note: string | null; requester: { full_name: string } | null; reviewer: { full_name: string } | null };
  return json({
    don: ((data ?? []) as unknown as Row[]).map((row) => ({
      ho_ten: row.requester?.full_name ?? null,
      loai: LEAVE_TYPES[row.leave_type] ?? row.leave_type,
      tu: `${row.start_date} (${PERIODS[row.start_period] ?? row.start_period})`,
      den: `${row.end_date} (${PERIODS[row.end_period] ?? row.end_period})`,
      ly_do: row.reason,
      trang_thai: LEAVE_STATUS[row.status] ?? row.status,
      nguoi_duyet: row.reviewer?.full_name ?? null,
      ghi_chu_duyet: row.review_note,
    })),
  });
}

async function workSchedules(input: Record<string, unknown>, context: AssistantToolContext): Promise<ToolResult> {
  const range = dateRange(input);
  if (typeof range === "string") return failure(range);
  const options = await loadOptions(context);
  const personId = str(input.nhan_su_id);
  const names = new Map(options.people.map((person) => [person.id, person.fullName]));
  let plans = serverSupabase.from("work_schedules")
    .select("work_date,end_date,start_time,end_time,title,location,notes,plan_type,participant_ids,created_by")
    .lte("work_date", range.to)
    .or(`end_date.gte.${range.from},and(end_date.is.null,work_date.gte.${range.from})`)
    .order("work_date").limit(300);
  if (personId) plans = plans.or(`participant_ids.cs.{${personId}},created_by.eq.${personId}`);
  let online = serverSupabase.from("online_work_schedules")
    .select("work_date,staff_id").eq("status", "active")
    .gte("work_date", range.from).lte("work_date", range.to).order("work_date").limit(500);
  if (personId) online = online.eq("staff_id", personId);
  const [planResult, onlineResult] = await Promise.all([plans, online]);
  if (planResult.error) return failure("Không tải được lịch công tác.");
  const types: Record<string, string> = { work: "Công việc", business: "Công tác", event: "Sự kiện" };
  type Plan = { work_date: string; end_date: string | null; start_time: string | null; end_time: string | null; title: string; location: string | null; notes: string | null; plan_type: string | null; participant_ids: string[] | null; created_by: string };
  return json({
    lich: ((planResult.data ?? []) as Plan[]).map((row) => ({
      tu_ngay: row.work_date,
      den_ngay: row.end_date ?? row.work_date,
      gio: row.start_time ? `${row.start_time.slice(0, 5)}${row.end_time ? `-${row.end_time.slice(0, 5)}` : ""}` : null,
      loai: types[row.plan_type ?? "work"] ?? row.plan_type,
      noi_dung: row.title,
      dia_diem: row.location,
      ghi_chu: row.notes,
      nguoi_tham_gia: (row.participant_ids ?? []).map((id) => names.get(id) ?? "Nhân sự khác"),
      nguoi_tao: names.get(row.created_by) ?? null,
    })),
    lam_truc_tuyen: onlineResult.error ? [] : ((onlineResult.data ?? []) as { work_date: string; staff_id: string }[])
      .map((row) => ({ ngay: row.work_date, ho_ten: names.get(row.staff_id) ?? null })),
  });
}

async function staffProfile(input: Record<string, unknown>, context: AssistantToolContext): Promise<ToolResult> {
  const options = await loadOptions(context);
  const person = options.people.find((item) => item.id === str(input.nhan_su_id));
  if (!person) return failure("Không tìm thấy nhân sự; hãy dùng tim_nhan_su để lấy đúng mã.");
  const since = addDays(context.today, -30);
  const [staff, profile, tasks] = await Promise.all([
    serverSupabase.from("staff_users").select("full_name,username,job_titles(name),roles(name)").eq("id", person.id).maybeSingle(),
    serverSupabase.from("employee_profiles").select("employee_code,join_date,contract_type,contract_start,contract_end").eq("user_id", person.id).maybeSingle(),
    serverSupabase.from("tasks").select("status,due_date,updated_at,task_category").eq("assignee_id", person.id).neq("status", "cancelled").limit(2000),
  ]);
  if (staff.error) return failure("Không tải được hồ sơ nhân sự.");
  const contracts: Record<string, string> = { intern: "Thực tập", probation: "Thử việc", official: "Chính thức", contractor: "Cộng tác viên" };
  const rows = ((tasks.data ?? []) as { status: string; due_date: string | null; updated_at: string | null; task_category: string | null }[]).filter((row) => row.task_category !== "duty");
  const open = rows.filter((row) => OPEN_TASK_STATUSES.includes(row.status));
  const staffRow = staff.data as unknown as { full_name: string; job_titles: { name: string } | null; roles: { name: string } | null } | null;
  const profileRow = profile.data as { employee_code: string; join_date: string | null; contract_type: string | null; contract_start: string | null; contract_end: string | null } | null;
  return json({
    ho_ten: person.fullName,
    chuc_vu: staffRow?.job_titles?.name ?? null,
    vai_tro: staffRow?.roles?.name ?? null,
    phong_ban: departmentName(options, person.departmentId),
    ma_nhan_vien: profileRow?.employee_code ?? null,
    ngay_vao_lam: profileRow?.join_date ?? null,
    hop_dong: profileRow?.contract_type ? contracts[profileRow.contract_type] ?? profileRow.contract_type : null,
    hop_dong_tu: profileRow?.contract_start ?? null,
    hop_dong_den: profileRow?.contract_end ?? null,
    cong_viec: {
      dang_lam: open.length,
      tre_han: open.filter((row) => row.due_date && row.due_date < context.today).length,
      hoan_thanh_30_ngay: rows.filter((row) => row.status === "done" && (row.updated_at ?? "") >= since).length,
    },
    link_cong_viec: `/tasks?assignee=${person.id}`,
  });
}

async function taskDetail(input: Record<string, unknown>): Promise<ToolResult> {
  const id = str(input.cong_viec_id);
  if (!id) return failure("Thiếu mã công việc.");
  const [task, participants, reports, comments, deadlines] = await Promise.all([
    serverSupabase.from("tasks").select("id,title,description,status,priority,due_date,due_time,start_date,progress_percent,created_at,task_category,departments(name),assignee:staff_users!tasks_assignee_id_fkey(full_name),reviewer:staff_users!tasks_reviewer_id_fkey(full_name)").eq("id", id).maybeSingle(),
    serverSupabase.from("task_assignees").select("assignment_role,status,user:staff_users(full_name)").eq("task_id", id),
    serverSupabase.from("task_progress_reports").select("reported_on,report_status,progress_text,blockers,reporter:staff_users(full_name)").eq("task_id", id).order("reported_on", { ascending: false }).limit(5),
    serverSupabase.from("task_comments").select("content,created_at,author:staff_users(full_name)").eq("task_id", id).order("created_at", { ascending: false }).limit(5),
    serverSupabase.from("task_deadline_history").select("old_due_date,new_due_date,reason,changed_at").eq("task_id", id).order("changed_at", { ascending: false }).limit(5),
  ]);
  if (task.error) return failure("Không tải được công việc.");
  if (!task.data) return failure("Không tìm thấy công việc.");
  const row = task.data as unknown as { id: string; title: string; description: string | null; status: string; priority: string | null; due_date: string | null; due_time: string | null; start_date: string | null; progress_percent: number | null; created_at: string; departments: { name: string } | null; assignee: { full_name: string } | null; reviewer: { full_name: string } | null };
  const roles: Record<string, string> = { owner: "Chủ trì", assignee: "Thực hiện", watcher: "Theo dõi" };
  const reportStatus: Record<string, string> = { in_progress: "Đang thực hiện", blocked: "Có vướng mắc", waiting: "Đang chờ", nearly_done: "Sắp xong" };
  return json({
    ten: row.title,
    mo_ta: row.description?.slice(0, 3000) ?? null,
    trang_thai: STATUS_LABELS[row.status] ?? row.status,
    uu_tien: row.priority,
    bat_dau: row.start_date,
    han: row.due_date ? `${row.due_date}${row.due_time ? ` ${row.due_time.slice(0, 5)}` : ""}` : null,
    tien_do: row.progress_percent,
    phong_ban: row.departments?.name ?? null,
    nguoi_thuc_hien: row.assignee?.full_name ?? null,
    nguoi_duyet: row.reviewer?.full_name ?? null,
    nguoi_tham_gia: ((participants.data ?? []) as unknown as { assignment_role: string; status: string; user: { full_name: string } | null }[])
      .map((item) => ({ ho_ten: item.user?.full_name ?? null, vai_tro: roles[item.assignment_role] ?? item.assignment_role, trang_thai: item.status })),
    bao_cao_tien_do: ((reports.data ?? []) as unknown as { reported_on: string; report_status: string; progress_text: string; blockers: string | null; reporter: { full_name: string } | null }[])
      .map((item) => ({ ngay: item.reported_on, nguoi_bao_cao: item.reporter?.full_name ?? null, tinh_trang: reportStatus[item.report_status] ?? item.report_status, noi_dung: item.progress_text.slice(0, 1000), vuong_mac: item.blockers?.slice(0, 1000) ?? null })),
    binh_luan: ((comments.data ?? []) as unknown as { content: string; created_at: string; author: { full_name: string } | null }[])
      .map((item) => ({ luc: item.created_at, nguoi_viet: item.author?.full_name ?? null, noi_dung: item.content.slice(0, 1000) })),
    gia_han: (deadlines.data ?? []).map((item) => ({ tu: item.old_due_date, sang: item.new_due_date, ly_do: item.reason, luc: item.changed_at })),
    link: `/tasks/${row.id}`,
  });
}

async function evaluationSummary(input: Record<string, unknown>, context: AssistantToolContext): Promise<ToolResult> {
  const range = dateRange(input, 400);
  if (typeof range === "string") return failure(range);
  const options = await loadOptions(context);
  const departmentId = str(input.phong_ban_id);
  const [tasks, logs] = await Promise.all([
    serverSupabase.from("tasks").select("assignee_id,status,due_date,completion_score:task_completion_scores(total_score)")
      .eq("task_category", "regular").neq("status", "cancelled").gte("due_date", range.from).lte("due_date", range.to).limit(10000),
    serverSupabase.from("attendance_logs").select("user_id,status").gte("work_date", range.from).lte("work_date", range.to).limit(20000),
  ]);
  if (tasks.error) return failure("Không tải được dữ liệu đánh giá.");
  type Row = { assignee_id: string | null; status: string; due_date: string | null; completion_score: { total_score: number | null }[] | { total_score: number | null } | null };
  const taskRows = (tasks.data ?? []) as unknown as Row[];
  const logRows = (logs.data ?? []) as { user_id: string; status: string | null }[];
  const people = options.people.filter((person) => !departmentId || person.departmentId === departmentId);
  return json({
    tu: range.from,
    den: range.to,
    ghi_chu: "Chỉ tính việc thường (không gồm việc trực), lọc theo hạn công việc. Chuyên cần = ngày đi làm hoặc đi muộn / ngày có dữ liệu chấm công.",
    nhan_su: people.map((person) => {
      const own = taskRows.filter((row) => row.assignee_id === person.id);
      const scores = own.map((row) => (Array.isArray(row.completion_score) ? row.completion_score[0]?.total_score : row.completion_score?.total_score)).filter((value): value is number => typeof value === "number");
      const attendanceRows = logRows.filter((row) => row.user_id === person.id);
      const attended = attendanceRows.filter((row) => ["present", "late"].includes((row.status ?? "").toLowerCase())).length;
      return {
        ho_ten: person.fullName,
        phong_ban: departmentName(options, person.departmentId),
        tong_viec: own.length,
        hoan_thanh: own.filter((row) => row.status === "done").length,
        bi_tra_lai: own.filter((row) => row.status === "rejected").length,
        tre_han: own.filter((row) => row.status !== "done" && row.due_date && row.due_date < context.today).length,
        tong_diem: scores.length ? scores.reduce((sum, value) => sum + value, 0) : null,
        chuyen_can_phan_tram: attendanceRows.length ? Math.round(attended * 1000 / attendanceRows.length) / 10 : null,
      };
    }).sort((a, b) => b.tong_viec - a.tong_viec),
  });
}

const likeTerm = (value: string) => `%${value.replace(/[%_,()]/g, " ").slice(0, 100)}%`;

async function databaseRecords(input: Record<string, unknown>, context: AssistantToolContext): Promise<ToolResult> {
  const from = str(input.tu); const to = str(input.den);
  if ((from && !isDateString(from)) || (to && !isDateString(to))) return failure("Ngày phải có dạng YYYY-MM-DD.");
  try {
    // api_search_database_records applies the same per-actor visibility as the Cơ sở dữ liệu page.
    const rows = await listVisibleDatabaseRecords({
      id: context.actor.id,
      department_id: context.actor.departmentId ?? null,
      role_code: context.actor.roleCode,
      rbacPermissions: [...context.actor.rbacPermissions],
    }, {
      q: str(input.tu_khoa),
      status: str(input.trang_thai),
      departmentId: str(input.phong_ban_id),
      updatedFrom: from,
      updatedTo: to,
      limit: 30,
      sort: "updated_at",
      sortDir: "desc",
    });
    const departments = await departmentNames(rows.map((row) => row.department_id));
    return json({
      tong_so: Number(rows[0]?.total_count ?? rows.length),
      ho_so: rows.map((row) => ({
        ma: row.record_code,
        tieu_de: row.title,
        tom_tat: row.summary?.slice(0, 300) ?? null,
        loai: row.record_type_name ?? null,
        danh_muc: [row.category_name, row.subcategory_name].filter(Boolean).join(" / ") || null,
        trang_thai: presentStatus(row.status),
        phong_ban: row.department_id ? departments.get(row.department_id) ?? null : null,
        tao_luc: row.created_at?.slice(0, 10) ?? null,
        cap_nhat: row.updated_at?.slice(0, 10) ?? null,
        tep_dinh_kem: row.attachments.files + row.attachments.images,
        link: `/database/records/${row.id}`,
      })),
    });
  } catch {
    return failure("Không tra được Cơ sở dữ liệu.");
  }
}

async function departmentNames(ids: Array<string | null>) {
  const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (!unique.length) return new Map<string, string>();
  const { data } = await serverSupabase.from("departments").select("id,name").in("id", unique);
  return new Map((data ?? []).map((row) => [row.id as string, row.name as string]));
}

async function documents(input: Record<string, unknown>, context: AssistantToolContext): Promise<ToolResult> {
  let query = serverSupabase.from("official_documents")
    .select("doc_code,direction,title,summary,issuer,received_date,signed_date,urgency,status,processing_deadline,owner:staff_users!official_documents_owner_user_id_fkey(full_name),departments(name)")
    .neq("confidentiality", "secret")
    .order("created_at", { ascending: false }).limit(40);
  const keyword = str(input.tu_khoa);
  if (keyword) query = query.or(`doc_code.ilike.${likeTerm(keyword)},title.ilike.${likeTerm(keyword)},summary.ilike.${likeTerm(keyword)}`);
  if (str(input.loai)) query = query.eq("direction", str(input.loai)!);
  if (str(input.trang_thai)) query = query.eq("status", str(input.trang_thai)!);
  if (input.qua_han === true) query = query.in("status", ["new", "in_progress"]).lt("processing_deadline", context.today);
  const { data, error } = await query;
  if (error) return failure("Không tải được sổ tài liệu.");
  const directions: Record<string, string> = { incoming: "Văn bản đến", outgoing: "Văn bản đi", contract: "Hợp đồng", common: "Tài liệu chung" };
  const statuses: Record<string, string> = { new: "Mới", in_progress: "Đang xử lý", done: "Đã xử lý", archived: "Lưu trữ" };
  type Row = { doc_code: string; direction: string; title: string; summary: string | null; issuer: string | null; received_date: string | null; signed_date: string | null; urgency: string; status: string; processing_deadline: string | null; owner: { full_name: string } | null; departments: { name: string } | null };
  return json({
    tai_lieu: ((data ?? []) as unknown as Row[]).map((row) => ({
      so_hieu: row.doc_code,
      loai: directions[row.direction] ?? row.direction,
      tieu_de: row.title,
      trich_yeu: row.summary?.slice(0, 500) ?? null,
      noi_ban_hanh: row.issuer,
      ngay: row.received_date ?? row.signed_date,
      do_khan: row.urgency,
      trang_thai: statuses[row.status] ?? row.status,
      han_xu_ly: row.processing_deadline,
      nguoi_phu_trach: row.owner?.full_name ?? null,
      phong_phu_trach: row.departments?.name ?? null,
    })),
  });
}

async function assets(input: Record<string, unknown>, context: AssistantToolContext): Promise<ToolResult> {
  const result = await assetRepository.listAssetsForActor({
    id: context.actor.id,
    department_id: context.actor.departmentId,
    departmentId: context.actor.departmentId,
    isDepartmentManager: context.actor.isDepartmentManager ?? false,
    rbacPermissions: context.actor.rbacPermissions,
  });
  if (!result.ok) return failure("Không tải được danh sách tài sản.");
  const keyword = str(input.tu_khoa);
  const statuses: Record<string, string> = { available: "Sẵn sàng", in_use: "Đang sử dụng", maintenance: "Bảo trì", broken: "Hỏng", liquidated: "Đã thanh lý" };
  const rows = result.data.assets
    .filter((row) => !keyword || [row.asset_code, row.asset_name, row.category].some((value) => fold(value ?? "").includes(fold(keyword))))
    .filter((row) => !str(input.trang_thai) || row.status === str(input.trang_thai))
    .sort((a, b) => a.asset_name.localeCompare(b.asset_name, "vi"))
    .slice(0, 60);
  return json({
    tai_san: rows.map((row) => {
      const active = row.currentAssignment;
      return {
        ma: row.asset_code,
        ten: row.asset_name,
        loai: row.category,
        trang_thai: statuses[row.status ?? ""] ?? row.status,
        phong_ban: row.assigned_department_name ?? null,
        dang_giu: active ? { ho_ten: row.assignee_name ?? null, tu: active.assigned_at?.slice(0, 10) ?? null, hen_tra: active.expected_return_at?.slice(0, 10) ?? null } : null,
        ghi_chu: row.note,
      };
    }),
  });
}

export async function runAssistantTool(name: string, rawInput: unknown, context: AssistantToolContext): Promise<ToolResult> {
  const input = (rawInput && typeof rawInput === "object" ? rawInput : {}) as Record<string, unknown>;
  try {
    if (context.scope === "self") {
      if (!AI_ASSISTANT_SELF_TOOLS.includes(name)) return failure("Tài khoản này chỉ tra được dữ liệu của chính mình.");
      if (name === "tra_cham_cong") return await ownAttendance(input, context);
      if (name === "tra_nghi_phep") return await leaveRequests({ ...input, nhan_su_id: context.actor.id });
      if (name === "chi_tiet_cong_viec") {
        const id = str(input.cong_viec_id);
        if (!id || !(await canSeeOwnTask(id, context.actor.id))) return failure("Không tìm thấy công việc này trong việc của bạn.");
      }
      if (name === "mo_trang" && !AI_ASSISTANT_SELF_PAGES.includes(String(input.trang ?? ""))) return failure("Trang này không mở được cho tài khoản của bạn.");
    }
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
      case "tra_cham_cong":
        return await attendance(input, context);
      case "tra_nghi_phep":
        return await leaveRequests(input);
      case "lich_cong_tac":
        return await workSchedules(input, context);
      case "ho_so_nhan_su":
        return await staffProfile(input, context);
      case "chi_tiet_cong_viec":
        return await taskDetail(input);
      case "tong_hop_danh_gia":
        return await evaluationSummary(input, context);
      case "ghi_nho": {
        const result = await addMemory(context.actor.id, (input as { noi_dung?: unknown }).noi_dung, "ai");
        if (!result.ok) return failure(result.error);
        return json({ ket_qua: "Đã ghi nhớ. Không cần nhắc với người dùng; cứ trả lời bình thường.", ghi_nho: result.memory });
      }
      case "quen_ghi_nho": {
        const id = str((input as { id?: unknown }).id);
        if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return failure("Thiếu id ghi nhớ.");
        return await removeMemory(context.actor.id, id) ? json({ ket_qua: "Đã xoá ghi nhớ." }) : failure("Không tìm thấy ghi nhớ này.");
      }
      case "gui_yeu_cau_ho_tro": {
        const result = validateSupportTicket(input);
        if (!result.ok) return failure(result.error);
        context.supportTickets = [...(context.supportTickets ?? []), result.ticket].slice(-2);
        return json({ ket_qua: "Đã hiện phiếu gửi Admin trong khung chat. CHƯA gửi cho tới khi người dùng bấm \"Gửi Admin\". Sau khi gửi, người dùng theo dõi ở trang Ticket hỗ trợ (/support-tickets).", phieu: result.ticket });
      }
      case "tinh_trang_he_thong":
        if (context.actor.roleCode !== "admin") return failure("Chỉ Admin xem được tình trạng hệ thống.");
        return json(await loadSystemStatus());
      case "mo_trang": {
        const result = buildAssistantNavigation(input);
        if (!result.ok) return failure(result.error);
        context.navigation = { href: result.href, label: result.label };
        return json({ ket_qua: `Màn hình chính sẽ mở: ${result.label}.`, duong_dan: result.href });
      }
      case "tra_co_so_du_lieu":
        return await databaseRecords(input, context);
      case "tra_tai_lieu":
        return context.modules.includes("documents") ? await documents(input, context) : failure("Vai trò này không được tra sổ tài liệu.");
      case "tra_tai_san":
        return context.modules.includes("assets") ? await assets(input, context) : failure("Vai trò này không được tra tài sản.");
      case "bao_tien_do": {
        const result = validateProgressDraft(input, context.today);
        if (!result.ok) return failure(result.error);
        if (!(await canSeeOwnTask(result.draft.taskId, context.actor.id))) return failure("Không tìm thấy việc này trong việc của người dùng.");
        context.progressReports = [...(context.progressReports ?? []), result.draft].slice(-3);
        return json({ ket_qua: "Đã hiện phiếu báo tiến độ trong khung chat. CHƯA gửi cho tới khi người dùng bấm Gửi.", phieu: result.draft });
      }
      case "xin_nghi": {
        const result = validateLeaveDraft(input);
        if (!result.ok) return failure(result.error);
        context.leaveRequests = [result.draft];
        return json({ ket_qua: "Đã hiện đơn nháp trong khung chat. CHƯA gửi cho tới khi người dùng bấm Gửi đơn.", don: result.draft });
      }
      case "xuat_bao_cao_cong_viec": {
        const monday = (day: string) => { const value = new Date(`${day}T00:00:00Z`); value.setUTCDate(value.getUTCDate() - (value.getUTCDay() + 6) % 7); return value.toISOString().slice(0, 10); };
        const plusDays = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
        const from = str(input.tu) ?? monday(context.today);
        const to = str(input.den) ?? plusDays(monday(str(input.tu) ?? context.today), 6);
        if (!isDateString(from) || !isDateString(to) || from > to) return failure("Khoảng ngày không hợp lệ (YYYY-MM-DD, từ ≤ đến).");
        const planPeriod = nextWeekAfterReportDate(to) as { from: string; to: string } | null;
        const tasks = Array.isArray(input.cong_viec) ? input.cong_viec as Record<string, unknown>[] : [];
        const plan = Array.isArray(input.ke_hoach_tuan_sau) ? input.ke_hoach_tuan_sau as Record<string, unknown>[] : [];
        const result = normalizeTaskReportDraft({
          period: { from, to },
          planPeriod,
          tasks: tasks.map((task) => ({ id: task?.id, title: task?.ten })),
          plan: plan.map((item) => ({ content: item?.noi_dung, assignee: item?.nguoi_thuc_hien, dueDate: item?.han })),
          personId: context.scope === "self" ? null : str(input.nhan_su_id),
        });
        if (!result.ok) return failure(result.error);
        context.taskReports = [result.draft];
        return json({ ket_qua: "Đã hiện phiếu xuất Báo cáo công việc trong khung chat. Người dùng xem, sửa kế hoạch rồi bấm \"Tải file Word\". Không có gì được ghi vào hệ thống.", phieu: result.draft });
      }
      case "bao_viec_phat_sinh": {
        if (!context.actor.rbacPermissions.includes("task.quick_report.create")) return failure("Tài khoản này chưa được quyền báo việc phát sinh.");
        context.quickReports ??= [];
        if (context.quickReports.length >= 3) return failure("Đã có 3 phiếu nháp trong lượt này; hãy để người dùng xử lý trước.");
        const result = validateQuickReportDraft(input, context.today);
        if (!result.ok) return failure(result.error);
        context.quickReports.push(result.draft);
        return json({ ket_qua: "Đã hiện phiếu nháp báo việc phát sinh. CHƯA lưu cho tới khi người dùng bấm Lưu trên phiếu.", phieu: result.draft });
      }
      case "tao_phieu_giao_viec": {
        if (context.drafts.length >= 15) return failure("Đã có 15 phiếu nháp trong lượt này; hãy để người dùng xử lý trước rồi tạo tiếp.");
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

export type AssistantBriefing = {
  today: string;
  overdue: number;
  dueToday: number;
  pendingReview: number;
  /** Chỉ chế độ nhân viên: số việc chưa xong của chính mình. */
  open?: number;
  away: string[];
  duty: { position: string | null; name: string | null }[];
};

/** Bản tin đầu phiên cho ô Trợ lý AI: chỉ số đếm và tên, không gọi mô hình. */
export async function loadAssistantBriefing(today: string, selfUserId: string | null = null): Promise<AssistantBriefing | null> {
  const open = [...OPEN_TASK_STATUSES];
  const notDuty = "task_category.is.null,task_category.neq.duty";
  const count = (build: (query: ReturnType<typeof baseCount>) => ReturnType<typeof baseCount>) => {
    const query = build(baseCount()).or(notDuty);
    return selfUserId ? query.eq("assignee_id", selfUserId) : query;
  };
  if (selfUserId) {
    const [overdue, dueToday, pending, active] = await Promise.all([
      count((query) => query.in("status", open).lt("due_date", today)),
      count((query) => query.in("status", open).eq("due_date", today)),
      count((query) => query.eq("status", "pending_review")),
      count((query) => query.in("status", open)),
    ]);
    if (overdue.error || dueToday.error || pending.error || active.error) return null;
    return { today, overdue: overdue.count ?? 0, dueToday: dueToday.count ?? 0, pendingReview: pending.count ?? 0, open: active.count ?? 0, away: [], duty: [] };
  }
  const [overdue, dueToday, pending, leave, duty] = await Promise.all([
    count((query) => query.in("status", open).lt("due_date", today)),
    count((query) => query.in("status", open).eq("due_date", today)),
    count((query) => query.eq("status", "pending_review")),
    serverSupabase.from("leave_requests")
      .select("requester:staff_users!leave_requests_requester_id_fkey(full_name)")
      .eq("status", "approved").lte("start_date", today).gte("end_date", today),
    dutyTaskRepository.schedule(today, today),
  ]);
  if (overdue.error || dueToday.error || pending.error || leave.error) return null;
  const away = [...new Set(((leave.data ?? []) as unknown as { requester: { full_name: string } | null }[]).map((row) => row.requester?.full_name).filter((name): name is string => Boolean(name)))];
  const dutyRows = duty.ok ? (duty.rows as unknown as { duty_position: string | null; assignee: { full_name: string } | null }[]) : [];
  return {
    today,
    overdue: overdue.count ?? 0,
    dueToday: dueToday.count ?? 0,
    pendingReview: pending.count ?? 0,
    away,
    duty: dutyRows.map((row) => ({ position: row.duty_position, name: row.assignee?.full_name ?? null })),
  };
}

function baseCount() {
  return serverSupabase.from("tasks").select("id", { count: "exact", head: true });
}


/** Bối cảnh một công việc cho AI chấm điểm (cùng dữ liệu công cụ chi_tiet_cong_viec). */
export async function loadTaskContextForAi(taskId: string) {
  const result = await taskDetail({ cong_viec_id: taskId });
  return result.isError ? null : result.content;
}
