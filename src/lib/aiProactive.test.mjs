import test from "node:test";
import assert from "node:assert/strict";
import { addDays, bulletinNotification, dueJobs, pickReminderTasks, reminderNotification, vietnamClock } from "./aiProactive.mjs";

test("vietnamClock dùng giờ Việt Nam", () => {
  const clock = vietnamClock(new Date("2026-12-21T00:45:00Z"));
  assert.deepEqual(clock, { date: "2026-12-21", minutes: 7 * 60 + 45, weekday: 1 });
  assert.equal(vietnamClock(new Date("2026-12-20T17:10:00Z")).date, "2026-12-21");
});

test("dueJobs: 7h30 bản tin, 8h nhắc việc, Chủ nhật và sau 12h thì không", () => {
  assert.deepEqual(dueJobs({ date: "2026-12-21", minutes: 7 * 60, weekday: 1 }), { bulletin: false, reminders: false });
  assert.deepEqual(dueJobs({ date: "2026-12-21", minutes: 7 * 60 + 30, weekday: 1 }), { bulletin: true, reminders: false });
  assert.deepEqual(dueJobs({ date: "2026-12-21", minutes: 8 * 60 + 5, weekday: 6 }), { bulletin: true, reminders: true });
  assert.deepEqual(dueJobs({ date: "2026-12-20", minutes: 9 * 60, weekday: 0 }), { bulletin: false, reminders: false });
  assert.deepEqual(dueJobs({ date: "2026-12-21", minutes: 12 * 60, weekday: 1 }), { bulletin: false, reminders: false });
});

test("addDays qua tháng", () => {
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addDays("2026-12-01", -5), "2026-11-26");
});

const briefing = { today: "2026-12-21", overdue: 3, dueToday: 2, pendingReview: 1, away: ["An", "Bình"], duty: [{ position: "Biên tập", name: "Cường" }] };

test("bản tin sáng: số liệu, nghỉ, trực; ticket chỉ cho Admin; event_key theo ngày", () => {
  const tbt = bulletinNotification({ recipientId: "u1", briefing, extra: { newTickets: 4 } });
  assert.equal(tbt.title, "Bản tin sáng 21/12");
  assert.match(tbt.message, /Trễ hạn 3, đến hạn hôm nay 2, chờ duyệt 1\./);
  assert.match(tbt.message, /Nghỉ: An, Bình\./);
  assert.match(tbt.message, /Trực: Biên tập Cường\./);
  assert.doesNotMatch(tbt.message, /Ticket/);
  assert.equal(tbt.event_key, "ai-bulletin:2026-12-21:u1");
  assert.equal(tbt.href, "/tasks?deadline=overdue");
  const admin = bulletinNotification({ recipientId: "a1", briefing, isAdmin: true, extra: { newTickets: 4 } });
  assert.match(admin.message, /Ticket hỗ trợ chưa xử lý: 4\./);
  assert.equal(bulletinNotification({ recipientId: "u1", briefing: { ...briefing, overdue: 0 } }).href, "/tasks");
});

test("nhắc việc: ưu tiên trễ > hôm nay > mai > lâu chưa báo tiến độ", () => {
  const today = "2026-12-21";
  const picked = pickReminderTasks([
    { id: "s", title: "Cũ", status: "in_progress", due_date: null, last_report_on: "2026-12-10" },
    { id: "f", title: "Mới báo", status: "in_progress", due_date: null, last_report_on: "2026-12-19" },
    { id: "m", title: "Mai", status: "new", due_date: "2026-12-22" },
    { id: "o", title: "Trễ", status: "in_progress", due_date: "2026-12-18" },
    { id: "t", title: "Nay", status: "new", due_date: today },
    { id: "p", title: "Chờ duyệt lâu", status: "pending_review", due_date: null, last_report_on: "2026-11-01" },
    { id: "n", title: "Chưa báo, mới giao", status: "in_progress", due_date: null, started_on: "2026-12-20" },
  ], today);
  assert.deepEqual(picked.map((task) => [task.id, task.reason]), [["o", "overdue"], ["t", "today"], ["m", "tomorrow"], ["s", "stale"]]);
  const notice = reminderNotification({ recipientId: "u2", today, picked });
  assert.equal(notice.title, "Nhắc việc: 4 việc cần chú ý");
  assert.match(notice.message, /^1 việc đã trễ hạn, 1 việc đến hạn hôm nay, 1 việc đến hạn ngày mai, 1 việc 5 ngày chưa báo tiến độ\./);
  assert.match(notice.message, /Gấp nhất: "Trễ"/);
  assert.equal(notice.href, "/tasks/o");
  assert.equal(notice.task_id, "o");
  assert.equal(notice.event_key, "ai-reminder:2026-12-21:u2");
  assert.equal(reminderNotification({ recipientId: "u2", today, picked: [] }), null);
  assert.equal(reminderNotification({ recipientId: "u2", today, picked: picked.slice(0, 1) }).title, "Nhắc việc: Trễ");
});
