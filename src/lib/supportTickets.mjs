/** Ticket hỗ trợ: kiểm tra dữ liệu, nhãn trạng thái. Dùng chung cho API, trang Ticket và Trợ lý AI. */

export const SUPPORT_TICKET_STATUSES = Object.freeze(["moi", "dang_xu_ly", "da_xu_ly", "tu_choi"]);
export const SUPPORT_TICKET_OPEN_STATUSES = Object.freeze(["moi", "dang_xu_ly"]);
export const SUPPORT_TICKET_STATUS_LABELS = Object.freeze({ moi: "Mới gửi", dang_xu_ly: "Đang xử lý", da_xu_ly: "Đã xử lý", tu_choi: "Không xử lý" });
export const SUPPORT_TICKET_CATEGORIES = Object.freeze(["loi", "yeu_cau", "khac"]);
export const SUPPORT_TICKET_CATEGORY_LABELS = Object.freeze({ loi: "Lỗi phần mềm", yeu_cau: "Yêu cầu, góp ý", khac: "Khác" });

const clip = (value, max) => (typeof value === "string" ? value.replace(/\s+\n/g, "\n").trim().slice(0, max) : "");
/** Che chuỗi số dài (giấy tờ, số điện thoại, tài khoản) và mật khẩu trước khi lưu ticket. */
export function redactSensitive(text) {
  return String(text ?? "")
    .replace(/\d[\d .-]{7,}\d/g, (match) => (match.replace(/\D/g, "").length >= 9 ? "[đã ẩn]" : match))
    .replace(/(mật khẩu|mat khau|password|otp)\s*[:=]?\s*\S+/gi, "$1 [đã ẩn]");
}

/**
 * Kiểm tra một ticket (từ trang hoặc phiếu nháp của trợ lý).
 * input: { title, description, category?, context?, page? } — chấp nhận cả tên tiếng Việt của công cụ.
 */
export function validateSupportTicket(input) {
  const title = clip(input?.title ?? input?.tieu_de, 200);
  const description = redactSensitive(clip(input?.description ?? input?.mo_ta, 4000));
  if (title.length < 3) return { ok: false, error: "Cần tiêu đề ngắn (ít nhất 3 ký tự)." };
  if (description.length < 3) return { ok: false, error: "Cần mô tả vấn đề (ít nhất 3 ký tự)." };
  const rawCategory = input?.category ?? input?.loai;
  const category = SUPPORT_TICKET_CATEGORIES.includes(rawCategory) ? rawCategory : "loi";
  const context = redactSensitive(clip(input?.context ?? input?.ngu_canh, 4000)) || null;
  const rawPage = clip(input?.page, 300);
  const page = rawPage.startsWith("/") && !rawPage.startsWith("//") ? rawPage : null;
  return { ok: true, ticket: { title, description, category, context, page } };
}

/** Admin cập nhật trạng thái và ghi chú trả lời. */
export function validateTicketUpdate(input) {
  const status = SUPPORT_TICKET_STATUSES.includes(input?.status) ? input.status : null;
  const hasNote = typeof input?.adminNote === "string";
  if (!status && !hasNote) return { ok: false, error: "Cần trạng thái hoặc ghi chú." };
  const patch = {};
  if (status) patch.status = status;
  if (hasNote) patch.admin_note = clip(input.adminNote, 2000) || null;
  return { ok: true, patch };
}

export function ticketCode(ticketNo) {
  return `#${ticketNo ?? "?"}`;
}
