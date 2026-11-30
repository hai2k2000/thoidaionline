const labels = {
  future: ["", "Chưa tới ngày", 0],
  weekend: ["·", "Thứ 7/Chủ nhật", 0],
  leave_full: ["P", "Nghỉ phép", 1],
  leave_half: ["½P", "Nghỉ phép nửa ngày", 0.5],
  business: ["CT", "Đi công tác", 1],
  event: ["SK", "Đi sự kiện", 1],
  online: ["OL", "Làm việc online", 1],
  present: ["✓", "Đi làm", 1],
  late: ["M", "Đi muộn", 1],
  early: ["S", "Về sớm", 1],
  late_early: ["S.M", "Đi muộn và về sớm", 1],
  incomplete: ["✓", "Đi làm (thiếu giờ/đi muộn/về sớm)", 0],
  absent: ["✗", "Nghỉ không phép", 0],
  forgot_card: ["QT", "Quên thẻ", 1],
  forgot_swipe: ["QQ", "Quên quẹt thẻ", 1],
};

const normalizeNote = (value) => String(value ?? "").normalize("NFC").toLocaleLowerCase("vi-VN");
const forgotCodeFromNotes = (...notes) => {
  const text = notes.map(normalizeNote).join("; ");
  if (text.includes("quên quẹt thẻ")) return "forgot_swipe";
  if (text.includes("quên thẻ")) return "forgot_card";
  return null;
};

export function classifyAttendanceDay({ workDate, today, isBusinessDate, log = null, leave = null, online = false, business = false, event = false, adjustment = null, calculation = null, note = null, adminNote = null, systemNote = null }) {
  // Calculation flags retain the raw lateness for counters; approval only changes the mark.
  const late = calculation?.late && !(log?.late_exception === "sudden_work" && log?.late_exception_status === "approved");
  /** @type {string} */
  let code;
  if (workDate > today) code = "future";
  else if (!isBusinessDate) code = "weekend";
  else if (leave) code = leave.full ? "leave_full" : "leave_half";
  else if (forgotCodeFromNotes(adminNote, systemNote, note, log?.note)) code = forgotCodeFromNotes(adminNote, systemNote, note, log?.note);
  else if (business) code = "business";
  else if (event) code = "event";
  else if (online && !log?.check_in && !log?.check_out) code = "online";
  else if (log?.check_in && log?.check_out && late && calculation?.early) code = "late_early";
  else if (log?.check_in && log?.check_out && late) code = "late";
  else if (log?.check_in && log?.check_out && calculation?.early) code = "early";
  else if (log?.check_in && log?.check_out) code = "present";
  else if (log?.check_in || log?.check_out) code = "incomplete";
  else code = "absent";
  const [symbol, baseLabel, defaultWorkday] = labels[code];
  const workday = adjustment ? Number(adjustment.workday) : code === "forgot_card" || code === "forgot_swipe" ? 1 : calculation?.workday ?? defaultWorkday;
  return { code, symbol, label: `${baseLabel}${adjustment ? " (điều chỉnh)" : ""}`, workday };
}

export const ATTENDANCE_DAY_STATUS_LABELS = Object.fromEntries(Object.entries(labels).map(([code, [, label]]) => [code, label]));
