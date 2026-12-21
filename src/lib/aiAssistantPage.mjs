/**
 * Ngữ cảnh trang: trợ lý biết người dùng đang mở trang nào để hiểu "việc này", "hồ sơ này",
 * và khung chat gợi ý câu hỏi hợp với trang đó.
 */

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

/** Trang có mã: đọc id từ đường dẫn. Thứ tự: cụ thể trước. */
const DETAIL_PAGES = Object.freeze([
  { pattern: new RegExp(`^/tasks/(${UUID})$`, "i"), kind: "task", label: "Chi tiết công việc", hint: "Khi người dùng nói \"việc này\", đó là công việc có id {id}: tra bằng chi_tiet_cong_viec với id này." },
  { pattern: new RegExp(`^/database/records/(${UUID})$`, "i"), kind: "record", label: "Chi tiết hồ sơ trong Cơ sở dữ liệu", hint: "Khi người dùng nói \"hồ sơ này\", đó là hồ sơ có id {id} trong Cơ sở dữ liệu." },
  { pattern: new RegExp(`^/hr-profiles/(${UUID})$`, "i"), kind: "person", label: "Hồ sơ nhân sự", hint: "Khi người dùng nói \"người này\", đó là nhân sự có id {id}: tra bằng ho_so_nhan_su (nếu có công cụ này)." },
]);

/** Trang danh sách: tiền tố đường dẫn → nhãn. */
const LIST_PAGES = Object.freeze([
  ["/tasks/assign", "Giao việc"],
  ["/tasks/quick-report", "Báo việc phát sinh"],
  ["/tasks", "Danh sách công việc"],
  ["/my-tasks", "Việc của tôi"],
  ["/reports/work", "Báo cáo công việc"],
  ["/planning/department", "Kế hoạch phòng ban"],
  ["/evaluations", "Đánh giá nhân viên"],
  ["/evaluation-summary", "Bảng đánh giá toàn cơ quan"],
  ["/my-attendance", "Chấm công của tôi"],
  ["/attendance", "Chấm công toàn cơ quan"],
  ["/work-schedule/leadership", "Lịch công tác lãnh đạo"],
  ["/work-schedule", "Lịch làm việc"],
  ["/duty-schedule", "Lịch trực"],
  ["/online-work", "Lịch làm trực tuyến"],
  ["/hr-profiles", "Hồ sơ nhân sự"],
  ["/database/records", "Cơ sở dữ liệu"],
  ["/documents", "Sổ tài liệu"],
  ["/assets", "Tài sản"],
  ["/my-assets", "Tài sản của tôi"],
  ["/announcements", "Bảng tin tòa soạn"],
  ["/support-tickets", "Ticket hỗ trợ"],
  ["/ai-assistant-admin", "Quản lý Trợ lý AI"],
  ["/assistant", "Trợ lý AI"],
  ["/", "Trang chủ"],
]);

/** Kiểm tra đường dẫn trang gửi từ trình duyệt; trả null nếu không dùng được. */
export function parsePageContext(raw) {
  const value = typeof raw === "string" ? raw : raw && typeof raw === "object" ? raw.path : null;
  if (typeof value !== "string") return null;
  const path = value.split(/[?#]/)[0].trim();
  if (!path.startsWith("/") || path.startsWith("//") || path.length > 200 || !/^[\w\-/.]+$/.test(path)) return null;
  for (const page of DETAIL_PAGES) {
    const match = path.match(page.pattern);
    if (match) return { path, kind: page.kind, id: match[1].toLowerCase(), label: page.label };
  }
  const list = LIST_PAGES.find(([prefix]) => prefix === "/" ? path === "/" : path === prefix || path.startsWith(`${prefix}/`));
  return { path, kind: "page", id: null, label: list ? list[1] : null };
}

/** Khối lời dặn: người dùng đang mở trang nào. */
export function pagePromptBlock(page) {
  if (!page) return "";
  const detail = DETAIL_PAGES.find((item) => item.kind === page.kind);
  const lines = [`Trang người dùng đang mở trên màn hình chính: ${page.label ?? "trang khác"} (${page.path}).`];
  if (detail && page.id) lines.push(detail.hint.replace("{id}", page.id));
  lines.push("Chỉ dùng thông tin này khi câu hỏi nói tới \"trang này\", \"việc này\", \"cái này\" hoặc rõ ràng liên quan tới trang đang mở; không tự kể lại trang đang mở.");
  return lines.join("\n");
}

const TOOL_STATUS = Object.freeze({
  danh_sach_phong_ban: "phòng ban", tim_nhan_su: "nhân sự", ho_so_nhan_su: "hồ sơ nhân sự",
  xem_cong_viec: "công việc", chi_tiet_cong_viec: "chi tiết công việc", khoi_luong_viec: "khối lượng việc",
  lich_trong_ngay: "lịch trực và nghỉ", lich_cong_tac: "lịch công tác", tra_cham_cong: "chấm công", tra_nghi_phep: "nghỉ phép",
  tong_hop_danh_gia: "đánh giá", tra_co_so_du_lieu: "cơ sở dữ liệu", tra_tai_lieu: "sổ tài liệu", tra_tai_san: "tài sản",
  tinh_trang_he_thong: "tình trạng hệ thống",
});
const TOOL_ACTION = Object.freeze({
  tao_phieu_giao_viec: "Đang soạn phiếu giao việc…", bao_viec_phat_sinh: "Đang soạn phiếu báo việc…", bao_tien_do: "Đang soạn phiếu báo tiến độ…",
  xin_nghi: "Đang soạn đơn…", xuat_bao_cao_cong_viec: "Đang chuẩn bị báo cáo…", gui_yeu_cau_ho_tro: "Đang soạn phiếu gửi Admin…", mo_trang: "Đang mở trang…",
});

/** Dòng trạng thái khi trợ lý đang gọi công cụ, ví dụ "Đang tra công việc, chấm công…". */
export function toolStatusText(names) {
  const list = Array.isArray(names) ? names : [];
  const action = list.map((name) => TOOL_ACTION[name]).find(Boolean);
  if (action) return action;
  const topics = [...new Set(list.map((name) => TOOL_STATUS[name]).filter(Boolean))];
  return topics.length ? `Đang tra ${topics.slice(0, 3).join(", ")}…` : "Đang tra cứu…";
}

const LEADER_DEFAULT = ["Tóm tắt tình hình công việc hôm nay", "Những việc nào đang trễ hạn?", "Hôm nay ai trực, ai nghỉ phép?", "Ai đang ít việc nhất ở từng phòng?"];
const SELF_DEFAULT = ["Hôm nay tôi cần làm gì trước?", "Báo việc phát sinh hôm nay", "Báo tiến độ việc đang làm", "Xin nghỉ chiều thứ Sáu", "Xuất báo cáo công việc tuần này", "Chấm công tháng này của tôi"];

/** Câu hỏi gợi ý theo trang đang mở; trang khác dùng bộ mặc định theo vai trò. */
export function pageSuggestions(path, scope = "leader") {
  const page = parsePageContext(path);
  const self = scope === "self";
  if (page?.kind === "task") return self
    ? ["Việc này cần làm gì tiếp?", "Báo tiến độ việc này", "Hạn của việc này là khi nào?"]
    : ["Tóm tắt tình hình việc này", "Việc này có bị chậm không?", "Ai đang làm việc này, có vướng gì không?"];
  if (page?.kind === "record") return ["Tóm tắt hồ sơ này", "Tìm hồ sơ liên quan tới hồ sơ này"];
  if (page?.kind === "person" && !self) return ["Người này đang làm những việc gì?", "Chấm công tháng này của người này", "Người này có đang nghỉ phép không?"];
  const label = page?.label;
  if (label === "Giao việc" && !self) return ["Giao việc cho người đang ít việc nhất ở phòng Biên tập", "Ai đang rảnh để nhận việc gấp hôm nay?"];
  if (label === "Danh sách công việc" || label === "Việc của tôi") return self
    ? ["Việc nào của tôi sắp đến hạn?", "Việc nào của tôi đang trễ?"]
    : ["Những việc nào đang trễ hạn?", "Việc nào đang chờ duyệt?", "Phòng nào nhiều việc trễ nhất?"];
  if (label === "Chấm công của tôi" || label === "Chấm công toàn cơ quan") return self
    ? ["Chấm công tháng này của tôi", "Đơn nghỉ phép của tôi tháng này"]
    : ["Hôm nay ai đi muộn?", "Ai nghỉ nhiều nhất tháng này?"];
  if (label === "Lịch trực" || label === "Lịch làm việc" || label === "Lịch công tác lãnh đạo") return ["Hôm nay ai trực?", "Lịch tuần này có gì đáng chú ý?"];
  if (label === "Cơ sở dữ liệu" || label === "Sổ tài liệu") return ["Tìm hợp đồng còn hiệu lực", "Tìm công văn tuần này"];
  if (label === "Quản lý Trợ lý AI" && !self) return ["Hệ thống hôm nay thế nào?", "Có ticket nào chưa xử lý?"];
  return self ? SELF_DEFAULT : LEADER_DEFAULT;
}
