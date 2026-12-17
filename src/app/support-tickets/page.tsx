"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import AppNav from "@/components/AppNav";
import { useAuth } from "@/lib/auth";
import { useActionFeedback } from "@/components/ActionFeedbackProvider";
import {
  SUPPORT_TICKET_CATEGORY_LABELS,
  SUPPORT_TICKET_STATUSES,
  SUPPORT_TICKET_STATUS_LABELS,
  ticketCode,
  type SupportTicketCategory,
  type SupportTicketStatus,
} from "@/lib/supportTickets.mjs";

type Ticket = {
  id: string;
  ticket_no: number;
  title: string;
  description: string;
  category: SupportTicketCategory;
  source: "ai" | "user";
  context: string | null;
  page: string | null;
  status: SupportTicketStatus;
  admin_note: string | null;
  created_at: string;
  updated_at: string;
  reporter_name?: string | null;
  handler_name?: string | null;
};

const STATUS_STYLES: Record<SupportTicketStatus, string> = {
  moi: "bg-sky-50 text-sky-800 ring-sky-200",
  dang_xu_ly: "bg-amber-50 text-amber-800 ring-amber-200",
  da_xu_ly: "bg-emerald-50 text-emerald-800 ring-emerald-200",
  tu_choi: "bg-slate-100 text-slate-700 ring-slate-200",
};
const when = (value: string) => new Date(value).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit", year: "numeric" });

/** Ticket hỗ trợ: người dùng xem lỗi/yêu cầu đã gửi Admin và trạng thái; Admin xem tất cả và cập nhật. */
export default function SupportTicketsPage() {
  const router = useRouter();
  const { loading, user } = useAuth();
  const { notify } = useActionFeedback();
  const isAdmin = user?.role_code === "admin";
  const [viewAll, setViewAll] = useState(false);
  const [status, setStatus] = useState<"" | SupportTicketStatus>("");
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [message, setMessage] = useState("Đang tải…");
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ title: "", description: "", category: "loi" as SupportTicketCategory });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      const params = new URLSearchParams(window.location.search);
      if (params.get("view") === "all") setViewAll(true);
      if (params.get("new") === "1") setShowForm(true);
    }, 0);
    return () => clearTimeout(timer);
  }, []);

  const load = useCallback(async () => {
    const params = new URLSearchParams();
    if (viewAll && isAdmin) params.set("view", "all");
    if (status) params.set("status", status);
    const response = await fetch(`/api/support-tickets?${params}`, { cache: "no-store" });
    if (!response.ok) { setMessage(response.status === 503 ? "Máy chủ chưa cập nhật cơ sở dữ liệu cho phần Ticket hỗ trợ." : "Không tải được danh sách ticket."); return; }
    const data = await response.json().catch(() => null) as { tickets?: Ticket[] } | null;
    setTickets(Array.isArray(data?.tickets) ? data.tickets : []);
    setMessage("");
  }, [isAdmin, status, viewAll]);

  useEffect(() => {
    if (loading) return;
    if (!user) { router.push("/login"); return; }
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
  }, [load, loading, router, user]);

  const submit = async () => {
    if (form.title.trim().length < 3 || form.description.trim().length < 3) { notify("error", "Cần tiêu đề và mô tả (ít nhất 3 ký tự)."); return; }
    setSaving(true);
    try {
      const response = await fetch("/api/support-tickets", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...form, source: "user" }) });
      const data = await response.json().catch(() => null) as { ticket?: Ticket; error?: string | { code?: string } } | null;
      if (!response.ok || !data?.ticket) throw new Error(typeof data?.error === "string" ? data.error : "Chưa gửi được ticket.");
      notify("success", `Đã gửi ticket ${ticketCode(data.ticket.ticket_no)} cho Admin.`);
      setForm({ title: "", description: "", category: "loi" });
      setShowForm(false);
      await load();
    } catch (error) {
      notify("error", error instanceof Error ? error.message : "Có lỗi xảy ra.");
    } finally { setSaving(false); }
  };

  const counts = useMemo(() => tickets.reduce((sum, ticket) => ({ ...sum, [ticket.status]: (sum[ticket.status] ?? 0) + 1 }), {} as Partial<Record<SupportTicketStatus, number>>), [tickets]);

  return <main className="mobile-page-shell min-h-screen bg-slate-50 p-3 text-slate-900 sm:p-6">
    <div className="mx-auto max-w-7xl lg:grid lg:grid-cols-[260px_1fr] lg:gap-5">
      <div className="mb-4 lg:mb-0"><AppNav currentPath="/support-tickets" userLabel={`${user?.full_name ?? ""} (${user?.role_name ?? ""})`} /></div>
      <div className="min-w-0">
        <header className="mb-4 rounded-2xl border border-orange-200 bg-white p-5 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h1 className="text-2xl font-bold">Ticket hỗ trợ</h1>
              <p className="mt-1 text-sm text-slate-600">Lỗi phần mềm và yêu cầu đã gửi cho Admin, kèm trạng thái xử lý. Có thể gửi từ đây hoặc nhờ Trợ lý AI gửi giúp.</p>
            </div>
            <button type="button" onClick={() => setShowForm((value) => !value)} className="rounded-lg bg-orange-700 px-4 py-2 text-sm font-semibold text-white">{showForm ? "Đóng" : "Gửi yêu cầu mới"}</button>
          </div>
          <div className="mt-3 flex flex-wrap gap-2 text-sm">
            {SUPPORT_TICKET_STATUSES.map((key) => <span key={key} className={`rounded-lg px-3 py-1.5 font-semibold ring-1 ${STATUS_STYLES[key]}`}>{SUPPORT_TICKET_STATUS_LABELS[key]}: {counts[key] ?? 0}</span>)}
          </div>
        </header>

        {showForm ? <section aria-labelledby="ticket-form-title" className="mb-4 rounded-2xl border bg-white p-5 shadow-sm">
          <h2 id="ticket-form-title" className="text-lg font-bold">Gửi yêu cầu cho Admin</h2>
          <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_200px]">
            <label className="grid gap-1 text-sm font-semibold text-slate-700">Tiêu đề<input value={form.title} maxLength={200} onChange={(event) => setForm((current) => ({ ...current, title: event.target.value }))} placeholder="Ví dụ: Không xuất được báo cáo Word" className="rounded-lg border px-3 py-2 font-normal" /></label>
            <label className="grid gap-1 text-sm font-semibold text-slate-700">Loại<select value={form.category} onChange={(event) => setForm((current) => ({ ...current, category: event.target.value as SupportTicketCategory }))} className="rounded-lg border px-3 py-2 font-normal">{Object.entries(SUPPORT_TICKET_CATEGORY_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
          </div>
          <label className="mt-3 grid gap-1 text-sm font-semibold text-slate-700">Mô tả<textarea value={form.description} maxLength={4000} rows={4} onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))} placeholder="Anh/chị đang làm gì, ở trang nào, thấy báo lỗi gì" className="rounded-lg border px-3 py-2 font-normal" /></label>
          <p className="mt-2 text-xs text-slate-500">Không ghi mật khẩu, số giấy tờ hay số tài khoản vào ticket.</p>
          <button type="button" disabled={saving} onClick={() => void submit()} className="mt-3 rounded-lg bg-orange-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{saving ? "Đang gửi…" : "Gửi Admin"}</button>
        </section> : null}

        <section className="rounded-2xl border bg-white p-4 shadow-sm">
          <div className="mb-3 flex flex-wrap items-center gap-3">
            {isAdmin ? <div role="tablist" aria-label="Phạm vi" className="inline-flex rounded-lg bg-slate-100 p-1 text-sm font-semibold">
              <button type="button" role="tab" aria-selected={!viewAll} onClick={() => setViewAll(false)} className={`rounded-md px-3 py-1.5 ${!viewAll ? "bg-white shadow-sm" : "text-slate-600"}`}>Của tôi</button>
              <button type="button" role="tab" aria-selected={viewAll} onClick={() => setViewAll(true)} className={`rounded-md px-3 py-1.5 ${viewAll ? "bg-white shadow-sm" : "text-slate-600"}`}>Tất cả (Admin)</button>
            </div> : null}
            <label className="flex items-center gap-2 text-sm font-semibold">Trạng thái
              <select value={status} onChange={(event) => setStatus(event.target.value as "" | SupportTicketStatus)} className="rounded-lg border px-2 py-1.5 font-normal"><option value="">Tất cả</option>{SUPPORT_TICKET_STATUSES.map((key) => <option key={key} value={key}>{SUPPORT_TICKET_STATUS_LABELS[key]}</option>)}</select>
            </label>
          </div>
          {message ? <p className="p-4 text-sm text-slate-600">{message}</p>
            : tickets.length === 0 ? <p className="p-4 text-sm text-slate-600">Chưa có ticket nào.</p>
            : <ul className="grid gap-3">{tickets.map((ticket) => <TicketItem key={ticket.id} ticket={ticket} admin={isAdmin && viewAll} onSaved={(saved) => setTickets((current) => current.map((item) => item.id === saved.id ? { ...item, ...saved } : item))} />)}</ul>}
        </section>
      </div>
    </div>
  </main>;
}

function TicketItem({ ticket, admin, onSaved }: { ticket: Ticket; admin: boolean; onSaved: (ticket: Ticket) => void }) {
  const { notify } = useActionFeedback();
  const [status, setStatus] = useState<SupportTicketStatus>(ticket.status);
  const [note, setNote] = useState(ticket.admin_note ?? "");
  const [saving, setSaving] = useState(false);
  const changed = status !== ticket.status || note.trim() !== (ticket.admin_note ?? "");

  const save = async () => {
    setSaving(true);
    try {
      const response = await fetch(`/api/support-tickets/${ticket.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ status, adminNote: note }) });
      const data = await response.json().catch(() => null) as { ticket?: Ticket } | null;
      if (!response.ok || !data?.ticket) throw new Error("Không lưu được ticket.");
      onSaved(data.ticket);
      notify("success", `Đã cập nhật ticket ${ticketCode(ticket.ticket_no)}. Người gửi sẽ nhận thông báo.`);
    } catch (error) {
      notify("error", error instanceof Error ? error.message : "Có lỗi xảy ra.");
    } finally { setSaving(false); }
  };

  return <li className="rounded-xl border p-4">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0">
        <p className="text-sm font-semibold text-slate-500">{ticketCode(ticket.ticket_no)} · {SUPPORT_TICKET_CATEGORY_LABELS[ticket.category] ?? ticket.category}{ticket.source === "ai" ? " · gửi qua Trợ lý AI" : ""}</p>
        <h3 className="mt-0.5 font-bold">{ticket.title}</h3>
      </div>
      <span className={`shrink-0 rounded-full px-3 py-1 text-xs font-semibold ring-1 ${STATUS_STYLES[ticket.status]}`}>{SUPPORT_TICKET_STATUS_LABELS[ticket.status]}</span>
    </div>
    <p className="mt-2 whitespace-pre-wrap text-sm text-slate-700">{ticket.description}</p>
    {ticket.context ? <details className="mt-2 text-sm"><summary className="cursor-pointer font-semibold text-slate-600">Chi tiết kèm theo</summary><p className="mt-1 whitespace-pre-wrap rounded-lg bg-slate-50 p-2 text-slate-700">{ticket.context}</p></details> : null}
    <p className="mt-2 text-xs text-slate-500">{admin && ticket.reporter_name ? `${ticket.reporter_name} · ` : ""}Gửi lúc {when(ticket.created_at)}{ticket.page ? ` · trang ${ticket.page}` : ""}{ticket.updated_at !== ticket.created_at ? ` · cập nhật ${when(ticket.updated_at)}${ticket.handler_name ? ` bởi ${ticket.handler_name}` : ""}` : ""}</p>
    {!admin && ticket.admin_note ? <p className="mt-2 rounded-lg bg-orange-50 p-2 text-sm text-orange-950"><span className="font-semibold">Admin trả lời:</span> {ticket.admin_note}</p> : null}
    {admin ? <div className="mt-3 grid gap-2 border-t pt-3 sm:grid-cols-[180px_1fr_auto] sm:items-end">
      <label className="grid gap-1 text-sm font-semibold text-slate-700">Trạng thái<select value={status} onChange={(event) => setStatus(event.target.value as SupportTicketStatus)} className="rounded-lg border px-2 py-2 font-normal">{SUPPORT_TICKET_STATUSES.map((key) => <option key={key} value={key}>{SUPPORT_TICKET_STATUS_LABELS[key]}</option>)}</select></label>
      <label className="grid gap-1 text-sm font-semibold text-slate-700">Trả lời người gửi<input value={note} maxLength={2000} onChange={(event) => setNote(event.target.value)} placeholder="Ví dụ: Đã sửa, anh/chị tải lại trang giúp" className="rounded-lg border px-3 py-2 font-normal" /></label>
      <button type="button" disabled={saving || !changed} onClick={() => void save()} className="rounded-lg bg-orange-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{saving ? "Đang lưu…" : "Lưu"}</button>
    </div> : null}
  </li>;
}
