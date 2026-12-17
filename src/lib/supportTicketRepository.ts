import "server-only";

import { serverSupabase } from "@/lib/serverSupabase";
import {
  SUPPORT_TICKET_STATUS_LABELS,
  ticketCode,
  type SupportTicketInput,
  type SupportTicketStatus,
} from "@/lib/supportTickets.mjs";

export type SupportTicketRow = {
  id: string;
  ticket_no: number;
  reporter_id: string;
  title: string;
  description: string;
  category: string;
  source: "ai" | "user";
  context: string | null;
  page: string | null;
  status: SupportTicketStatus;
  admin_note: string | null;
  handled_by: string | null;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
  reporter_name?: string | null;
  handler_name?: string | null;
};

const COLUMNS = "id,ticket_no,reporter_id,title,description,category,source,context,page,status,admin_note,handled_by,created_at,updated_at,resolved_at";

async function withNames(rows: SupportTicketRow[]) {
  const ids = [...new Set(rows.flatMap((row) => [row.reporter_id, row.handled_by]).filter(Boolean) as string[])];
  if (!ids.length) return rows;
  const people = await serverSupabase.from("staff_users").select("id,full_name").in("id", ids);
  const names = new Map((people.data ?? []).map((person: { id: string; full_name: string }) => [person.id, person.full_name]));
  return rows.map((row) => ({ ...row, reporter_name: names.get(row.reporter_id) ?? null, handler_name: row.handled_by ? names.get(row.handled_by) ?? null : null }));
}

/** Ticket của một người (reporterId) hoặc của mọi người (null, chỉ Admin). */
export async function listSupportTickets(reporterId: string | null, status?: string | null) {
  let query = serverSupabase.from("support_tickets").select(COLUMNS).order("created_at", { ascending: false }).limit(200);
  if (reporterId) query = query.eq("reporter_id", reporterId);
  if (status) query = query.eq("status", status);
  const result = await query;
  if (result.error) return { ok: false as const, error: result.error.code === "42P01" ? "not_ready" : "load_failed" };
  return { ok: true as const, tickets: await withNames((result.data ?? []) as SupportTicketRow[]) };
}

async function adminIds() {
  const admins = await serverSupabase.from("staff_users").select("id,roles!inner(code)").eq("active", true).eq("roles.code", "admin");
  return (admins.data ?? []).map((row: { id: string }) => row.id);
}

export async function createSupportTicket(reporter: { id: string; full_name: string }, ticket: SupportTicketInput, source: "ai" | "user") {
  const insert = await serverSupabase.from("support_tickets").insert({
    reporter_id: reporter.id,
    title: ticket.title,
    description: ticket.description,
    category: ticket.category,
    context: ticket.context,
    page: ticket.page,
    source,
  }).select(COLUMNS).single();
  if (insert.error || !insert.data) return { ok: false as const, error: insert.error?.code === "42P01" ? "not_ready" : "save_failed" };
  const row = insert.data as SupportTicketRow;
  const rows = (await adminIds()).filter((id) => id !== reporter.id).map((adminId) => ({
    recipient_id: adminId,
    type: "support_ticket",
    title: `Ticket ${ticketCode(row.ticket_no)}: ${row.title}`.slice(0, 200),
    message: `${reporter.full_name} gửi: ${row.description}`.slice(0, 200),
    href: "/support-tickets?view=all",
    event_key: `support-ticket:${row.id}:new:${adminId}`,
    task_id: null,
    actor_id: reporter.id,
    actor_name: reporter.full_name,
  }));
  if (rows.length) {
    const notify = await serverSupabase.from("notifications").upsert(rows, { onConflict: "event_key", ignoreDuplicates: true });
    if (notify.error) console.error("[support-ticket] notify failed", { code: notify.error.code });
  }
  return { ok: true as const, ticket: row };
}

/** Admin đổi trạng thái / ghi chú; báo lại cho người gửi. */
export async function updateSupportTicket(id: string, admin: { id: string; full_name: string }, patch: { status?: SupportTicketStatus; admin_note?: string | null }) {
  const current = await serverSupabase.from("support_tickets").select(COLUMNS).eq("id", id).maybeSingle();
  if (current.error) return { ok: false as const, error: "load_failed" };
  if (!current.data) return { ok: false as const, error: "not_found" };
  const before = current.data as SupportTicketRow;
  const now = new Date().toISOString();
  const update: Record<string, unknown> = { ...patch, handled_by: admin.id, updated_at: now };
  if (patch.status) update.resolved_at = ["da_xu_ly", "tu_choi"].includes(patch.status) ? now : null;
  const saved = await serverSupabase.from("support_tickets").update(update).eq("id", id).select(COLUMNS).single();
  if (saved.error || !saved.data) return { ok: false as const, error: "save_failed" };
  const after = saved.data as SupportTicketRow;
  if (after.reporter_id !== admin.id && (after.status !== before.status || after.admin_note !== before.admin_note)) {
    const label = SUPPORT_TICKET_STATUS_LABELS[after.status];
    const notify = await serverSupabase.from("notifications").upsert([{
      recipient_id: after.reporter_id,
      type: "support_ticket",
      title: `Ticket ${ticketCode(after.ticket_no)}: ${label}`,
      message: (after.admin_note ? `Admin: ${after.admin_note}` : after.title).slice(0, 200),
      href: "/support-tickets",
      event_key: `support-ticket:${after.id}:${after.status}:${Date.parse(now)}`,
      task_id: null,
      actor_id: admin.id,
      actor_name: admin.full_name,
    }], { onConflict: "event_key", ignoreDuplicates: true });
    if (notify.error) console.error("[support-ticket] notify failed", { code: notify.error.code });
  }
  const [named] = await withNames([after]);
  return { ok: true as const, ticket: named };
}

/** Đếm ticket chưa xử lý và vài ticket gần nhất, cho công cụ tình trạng hệ thống. */
export async function supportTicketSummary() {
  const [open, recent] = await Promise.all([
    serverSupabase.from("support_tickets").select("status").in("status", ["moi", "dang_xu_ly"]),
    serverSupabase.from("support_tickets").select("ticket_no,title,status,created_at").in("status", ["moi", "dang_xu_ly"]).order("created_at", { ascending: false }).limit(5),
  ]);
  if (open.error) return null;
  const rows = (open.data ?? []) as { status: string }[];
  return {
    moi: rows.filter((row) => row.status === "moi").length,
    dang_xu_ly: rows.filter((row) => row.status === "dang_xu_ly").length,
    gan_nhat: ((recent.data ?? []) as { ticket_no: number; title: string; status: SupportTicketStatus; created_at: string }[])
      .map((row) => ({ ma: ticketCode(row.ticket_no), tieu_de: row.title, trang_thai: SUPPORT_TICKET_STATUS_LABELS[row.status], gui_luc: row.created_at })),
  };
}
