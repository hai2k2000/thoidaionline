export const PROACTIVE_TIME_ZONE: string;
export const BULLETIN_AT_MINUTES: number;
export const REMINDER_AT_MINUTES: number;
export const STALE_PROGRESS_DAYS: number;
export type VietnamClock = { date: string; minutes: number; weekday: number };
export function vietnamClock(now?: Date): VietnamClock;
export function dueJobs(clock: VietnamClock): { bulletin: boolean; reminders: boolean };
export function addDays(date: string, days: number): string;
export type ProactiveNotification = {
  recipient_id: string; type: string; title: string; message: string; href: string;
  event_key: string; task_id: string | null; actor_id: null; actor_name: string;
};
export type BriefingInput = {
  today: string; overdue: number; dueToday: number; pendingReview: number;
  away: string[]; duty: { position: string | null; name: string | null }[];
};
export function bulletinNotification(input: { recipientId: string; briefing: BriefingInput; isAdmin?: boolean; extra?: { newTickets?: number } }): ProactiveNotification;
export type ReminderTask = { id: string; title: string; status: string; due_date: string | null; last_report_on?: string | null; started_on?: string | null };
export type PickedTask = ReminderTask & { reason: "overdue" | "today" | "tomorrow" | "stale" };
export function pickReminderTasks(tasks: ReminderTask[], today: string): PickedTask[];
export function reminderNotification(input: { recipientId: string; today: string; picked: PickedTask[] }): ProactiveNotification | null;
export const LAST_SEND_MINUTES: number;
