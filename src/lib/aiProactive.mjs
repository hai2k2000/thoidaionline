// Bản tin sáng cho lãnh đạo và nhắc việc chủ động cho nhân viên.
// Chỉ ghép chữ từ số liệu có sẵn, KHÔNG gọi mô hình AI (không tốn token).

export const PROACTIVE_TIME_ZONE = "Asia/Ho_Chi_Minh";
/** Giờ gửi theo giờ Việt Nam (phút tính từ 0h). */
export const BULLETIN_AT_MINUTES = 7 * 60 + 30;
export const REMINDER_AT_MINUTES = 8 * 60;
/** Việc đang làm mà quá số ngày này chưa báo tiến độ thì nhắc. */
export const STALE_PROGRESS_DAYS = 5;

/** Ngày (YYYY-MM-DD), phút trong ngày và thứ (0 = Chủ nhật) theo giờ Việt Nam. */
export function vietnamClock(now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: PROACTIVE_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", weekday: "short", hourCycle: "h23",
  }).formatToParts(now).map((part) => [part.type, part.value]));
  const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(parts.weekday);
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute), weekday };
}

/** Giờ cuối còn gửi trong ngày (máy chủ khởi động lại muộn thì thôi, không gửi bản tin buổi tối). */
export const LAST_SEND_MINUTES = 12 * 60;

/** Chủ nhật nghỉ; các ngày khác gửi khi đã tới giờ, trước 12h trưa. */
export function dueJobs(clock) {
  if (clock.weekday === 0 || clock.minutes >= LAST_SEND_MINUTES) return { bulletin: false, reminders: false };
  return { bulletin: clock.minutes >= BULLETIN_AT_MINUTES, reminders: clock.minutes >= REMINDER_AT_MINUTES };
}

export function addDays(date, days) {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

const names = (list, max = 4) => {
  const unique = [...new Set((list ?? []).filter(Boolean))];
  if (!unique.length) return "";
  return unique.length > max ? `${unique.slice(0, max).join(", ")} và ${unique.length - max} người khác` : unique.join(", ");
};

/**
 * Bản tin sáng cho TBT/Admin. briefing: { today, overdue, dueToday, pendingReview, away[], duty[] }.
 * extra (chỉ Admin): { newTickets }.
 */
export function bulletinNotification({ recipientId, briefing, isAdmin = false, extra = {} }) {
  const lines = [
    `Trễ hạn ${briefing.overdue}, đến hạn hôm nay ${briefing.dueToday}, chờ duyệt ${briefing.pendingReview}.`,
  ];
  const away = names(briefing.away);
  if (away) lines.push(`Nghỉ: ${away}.`);
  const duty = (briefing.duty ?? []).filter((row) => row?.name).map((row) => row.position ? `${row.position} ${row.name}` : row.name);
  if (duty.length) lines.push(`Trực: ${duty.slice(0, 4).join("; ")}.`);
  if (isAdmin && Number(extra.newTickets) > 0) lines.push(`Ticket hỗ trợ chưa xử lý: ${extra.newTickets}.`);
  const day = briefing.today.split("-").reverse().slice(0, 2).join("/");
  return {
    recipient_id: recipientId,
    type: "ai_bulletin",
    title: `Bản tin sáng ${day}`,
    message: lines.join(" ").slice(0, 500),
    href: briefing.overdue > 0 ? "/tasks?deadline=overdue" : "/tasks",
    event_key: `ai-bulletin:${briefing.today}:${recipientId}`,
    task_id: null,
    actor_id: null,
    actor_name: "Trợ lý AI",
  };
}

/**
 * Chọn việc cần nhắc cho một người. tasks: [{ id, title, status, due_date, last_report_on }].
 * Thứ tự ưu tiên: trễ hạn, đến hạn hôm nay, đến hạn ngày mai, lâu chưa báo tiến độ.
 */
export function pickReminderTasks(tasks, today) {
  const tomorrow = addDays(today, 1);
  const staleBefore = addDays(today, -STALE_PROGRESS_DAYS);
  const picked = [];
  for (const task of tasks ?? []) {
    if (!task?.id) continue;
    const due = task.due_date ?? null;
    let reason = null;
    if (due && due < today) reason = "overdue";
    else if (due === today) reason = "today";
    else if (due === tomorrow) reason = "tomorrow";
    else if (task.status !== "pending_review" && (task.last_report_on ?? task.started_on ?? today) <= staleBefore) reason = "stale";
    if (reason && !(reason === "stale" && task.status === "pending_review")) picked.push({ ...task, reason });
  }
  const rank = { overdue: 0, today: 1, tomorrow: 2, stale: 3 };
  return picked.sort((a, b) => rank[a.reason] - rank[b.reason] || String(a.due_date ?? "9").localeCompare(String(b.due_date ?? "9")));
}

const REASON_TEXT = { overdue: "đã trễ hạn", today: "đến hạn hôm nay", tomorrow: "đến hạn ngày mai", stale: `${STALE_PROGRESS_DAYS} ngày chưa báo tiến độ` };

/** Một thông báo nhắc việc mỗi người mỗi ngày; bấm vào mở việc gấp nhất (ở đó có nút soạn báo tiến độ). */
export function reminderNotification({ recipientId, today, picked }) {
  if (!picked?.length) return null;
  const first = picked[0];
  const counts = picked.reduce((acc, task) => ({ ...acc, [task.reason]: (acc[task.reason] ?? 0) + 1 }), {});
  const summary = ["overdue", "today", "tomorrow", "stale"].filter((key) => counts[key])
    .map((key) => `${counts[key]} việc ${REASON_TEXT[key]}`).join(", ");
  const title = picked.length === 1 ? `Nhắc việc: ${first.title}` : `Nhắc việc: ${picked.length} việc cần chú ý`;
  const message = `${summary}. Gấp nhất: "${first.title}" (${REASON_TEXT[first.reason]}). Mở việc rồi bấm "Báo tiến độ việc này" để Trợ lý AI soạn sẵn phiếu, anh/chị chỉ cần xem và bấm Lưu.`;
  return {
    recipient_id: recipientId,
    type: "ai_reminder",
    title: title.slice(0, 160),
    message: message.slice(0, 500),
    href: `/tasks/${first.id}`,
    event_key: `ai-reminder:${today}:${recipientId}`,
    task_id: first.id,
    actor_id: null,
    actor_name: "Trợ lý AI",
  };
}
