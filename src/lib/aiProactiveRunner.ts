import "server-only";

import { AI_ASSISTANT_ROLES, OPEN_TASK_STATUSES, parsePilotUserIds } from "@/lib/aiAssistantPolicy.mjs";
import { loadAssistantBriefing } from "@/lib/aiAssistantTools";
import {
  addDays, bulletinNotification, dueJobs, pickReminderTasks, reminderNotification, vietnamClock,
  type ProactiveNotification, type ReminderTask,
} from "@/lib/aiProactive.mjs";
import { serverSupabase } from "@/lib/serverSupabase";

type StaffRow = { id: string; ai_assistant_enabled?: boolean | null; roles: { code: string } | null };

async function activeStaff(): Promise<StaffRow[]> {
  const { data, error } = await serverSupabase.from("staff_users").select("id,ai_assistant_enabled,roles(code)").eq("active", true);
  if (error) throw new Error("staff_load_failed");
  return (data ?? []) as unknown as StaffRow[];
}

async function insert(rows: ProactiveNotification[]) {
  if (!rows.length) return 0;
  const { error } = await serverSupabase.from("notifications").upsert(rows, { onConflict: "event_key", ignoreDuplicates: true });
  if (error) throw new Error("notify_failed");
  return rows.length;
}

/** Bản tin sáng: TBT + Admin, một thông báo/người/ngày (event_key chống trùng). */
export async function sendMorningBulletins(today: string, staff?: StaffRow[]) {
  const people = (staff ?? await activeStaff()).filter((row) => AI_ASSISTANT_ROLES.includes(row.roles?.code ?? ""));
  if (!people.length) return 0;
  const briefing = await loadAssistantBriefing(today);
  if (!briefing) throw new Error("briefing_failed");
  let newTickets = 0;
  if (people.some((row) => row.roles?.code === "admin")) {
    const tickets = await serverSupabase.from("support_tickets").select("id", { count: "exact", head: true }).eq("status", "moi");
    newTickets = tickets.error ? 0 : tickets.count ?? 0;
  }
  return insert(people.map((row) => bulletinNotification({
    recipientId: row.id, briefing, isAdmin: row.roles?.code === "admin", extra: { newTickets },
  })));
}

/**
 * Nhắc việc: người đang được dùng Trợ lý AI (lãnh đạo, tài khoản Admin bật, dùng thử).
 * Đặt AI_REMINDERS_ALL_STAFF=1 để nhắc toàn bộ nhân viên.
 */
export async function sendTaskReminders(today: string, staff?: StaffRow[]) {
  const pilots = parsePilotUserIds(process.env.AI_ASSISTANT_PILOT_USER_IDS);
  const everyone = process.env.AI_REMINDERS_ALL_STAFF === "1";
  const people = (staff ?? await activeStaff()).filter((row) => everyone || row.ai_assistant_enabled === true
    || pilots.includes(row.id) || AI_ASSISTANT_ROLES.includes(row.roles?.code ?? ""));
  if (!people.length) return 0;
  const ids = people.map((row) => row.id);
  const tasks = await serverSupabase.from("tasks")
    .select("id,title,status,due_date,start_date,created_at,assignee_id")
    .in("assignee_id", ids).in("status", [...OPEN_TASK_STATUSES])
    .or("task_category.is.null,task_category.neq.duty")
    .lte("due_date", addDays(today, 1));
  const staleTasks = await serverSupabase.from("tasks")
    .select("id,title,status,due_date,start_date,created_at,assignee_id")
    .in("assignee_id", ids).in("status", ["in_progress", "blocked", "waiting"])
    .or("task_category.is.null,task_category.neq.duty")
    .or(`due_date.is.null,due_date.gt.${addDays(today, 1)}`)
    .limit(2000);
  if (tasks.error || staleTasks.error) throw new Error("tasks_load_failed");
  type Row = { id: string; title: string; status: string; due_date: string | null; start_date: string | null; created_at: string; assignee_id: string };
  const rows = [...(tasks.data ?? []), ...(staleTasks.data ?? [])] as Row[];
  const lastReport = new Map<string, string>();
  const openIds = (staleTasks.data ?? []).map((row) => (row as Row).id);
  for (let index = 0; index < openIds.length; index += 200) {
    const reports = await serverSupabase.from("task_progress_reports").select("task_id,reported_on")
      .in("task_id", openIds.slice(index, index + 200)).gte("reported_on", addDays(today, -30));
    if (reports.error) throw new Error("reports_load_failed");
    for (const report of (reports.data ?? []) as { task_id: string; reported_on: string }[]) {
      if ((lastReport.get(report.task_id) ?? "") < report.reported_on) lastReport.set(report.task_id, report.reported_on);
    }
  }
  const byPerson = new Map<string, ReminderTask[]>();
  for (const row of rows) {
    const list = byPerson.get(row.assignee_id) ?? [];
    list.push({
      id: row.id, title: row.title, status: row.status, due_date: row.due_date,
      last_report_on: lastReport.get(row.id) ?? null, started_on: row.start_date ?? row.created_at.slice(0, 10),
    });
    byPerson.set(row.assignee_id, list);
  }
  const notices = [...byPerson.entries()]
    .map(([recipientId, list]) => reminderNotification({ recipientId, today, picked: pickReminderTasks(list, today) }))
    .filter((row): row is ProactiveNotification => row !== null);
  return insert(notices);
}

const state = globalThis as typeof globalThis & { thoidaiAiProactive?: ReturnType<typeof setInterval>; thoidaiAiProactiveDone?: Record<string, string> };

/** Chạy định kỳ trong tiến trình web (10 phút/lần). Tắt bằng AI_PROACTIVE_DISABLED=1. */
export async function proactiveTick(now = new Date()) {
  if (process.env.AI_PROACTIVE_DISABLED === "1") return;
  const clock = vietnamClock(now);
  const jobs = dueJobs(clock);
  const done = (state.thoidaiAiProactiveDone ??= {});
  if (!jobs.bulletin && !jobs.reminders) return;
  if (done.bulletin === clock.date && (done.reminders === clock.date || !jobs.reminders)) return;
  try {
    const staff = await activeStaff();
    if (jobs.bulletin && done.bulletin !== clock.date) {
      const sent = await sendMorningBulletins(clock.date, staff);
      done.bulletin = clock.date;
      console.info("[ai-proactive] bulletin", { date: clock.date, sent });
    }
    if (jobs.reminders && done.reminders !== clock.date) {
      const sent = await sendTaskReminders(clock.date, staff);
      done.reminders = clock.date;
      console.info("[ai-proactive] reminders", { date: clock.date, sent });
    }
  } catch (error) {
    console.warn("[ai-proactive] tick failed; retrying later", { reason: error instanceof Error ? error.message : "unknown" });
  }
}

export function startAiProactiveJobs() {
  if (process.env.AI_PROACTIVE_DISABLED === "1" || state.thoidaiAiProactive) return;
  state.thoidaiAiProactive = setInterval(() => { void proactiveTick(); }, 10 * 60_000);
  state.thoidaiAiProactive.unref();
  setTimeout(() => { void proactiveTick(); }, 60_000).unref();
}
