"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import type React from "react";
import { AiAssistantChat } from "@/components/AiAssistantShell";
import { useAuth } from "@/lib/auth";
import { showAiAssistantDock } from "@/lib/aiAssistantPolicy.mjs";

const OPEN_KEY = "td-ai-assistant-dock-open";
const PANEL_CLASS = "td-ai-panel-open";
const WIDTH_KEY = "td-ai-assistant-panel-width";
const NARROW = 400;
const WIDE = 720;
const clampWidth = (value: number) => Math.round(Math.min(Math.max(value, 340), Math.max(400, window.innerWidth * 0.7)));

type Briefing = {
  today: string;
  overdue: number;
  dueToday: number;
  pendingReview: number;
  open?: number;
  away: string[];
  duty: { position: string | null; name: string | null }[];
};

const SELF_QUICK_ASKS = [
  "Hôm nay tôi cần làm gì trước?",
  "Báo việc phát sinh hôm nay",
  "Chấm công tháng này của tôi",
  "Mở danh sách việc của tôi",
  "Tìm hồ sơ trong cơ sở dữ liệu",
];

const QUICK_ASKS = [
  "Giao việc nhanh",
  "Ai đang ít việc nhất ở từng phòng?",
  "Chấm công tuần này có ai đi muộn?",
  "Tìm hợp đồng mới nhất trong cơ sở dữ liệu",
];

/** Thanh Trợ lý AI bên phải cho Tổng biên tập: tự mở mỗi phiên, trang co lại nhường chỗ, có bản tin đầu phiên. */
export default function AiAssistantDock() {
  const { user } = useAuth();
  const pathname = usePathname();
  const visible = showAiAssistantDock(user?.role_code, pathname, user?.ai_assistant_pilot === true);
  const [open, setOpen] = useState(false);
  const [address, setAddress] = useState("anh/chị");
  const [greeting, setGreeting] = useState("");
  const [briefing, setBriefing] = useState<Briefing | null>(null);
  const [width, setWidth] = useState(NARROW);
  const [scope, setScope] = useState<"leader" | "self">("leader");

  useEffect(() => {
    if (!visible) return;
    const stored = window.sessionStorage.getItem(OPEN_KEY);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- restore panel state; first page of a session opens it.
    setOpen(stored === null ? true : stored === "1");
    const savedWidth = Number(window.localStorage.getItem(WIDTH_KEY));
    if (savedWidth) setWidth(clampWidth(savedWidth));
    const controller = new AbortController();
    fetch("/api/assistant/briefing", { signal: controller.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { address?: string; greeting?: string; briefing?: Briefing | null; scope?: "leader" | "self" } | null) => {
        if (data?.scope) setScope(data.scope);
        if (data?.address) setAddress(data.address);
        if (data?.greeting) setGreeting(data.greeting);
        if (data?.briefing) setBriefing(data.briefing);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [visible]);

  useEffect(() => {
    const root = document.documentElement;
    if (visible && open) root.classList.add(PANEL_CLASS);
    else root.classList.remove(PANEL_CLASS);
    root.style.setProperty("--td-ai-panel-width", `${width}px`);
    return () => root.classList.remove(PANEL_CLASS);
  }, [visible, open, width]);

  const saveWidth = (next: number) => {
    const value = clampWidth(next);
    setWidth(value);
    try { window.localStorage.setItem(WIDTH_KEY, String(value)); } catch { /* ignore */ }
  };

  const startResize = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const move = (moveEvent: PointerEvent) => saveWidth(window.innerWidth - moveEvent.clientX);
    const stop = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", stop); document.body.style.userSelect = ""; };
    document.body.style.userSelect = "none";
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
  };

  if (!visible) return null;

  const toggle = (next: boolean) => {
    setOpen(next);
    try { window.sessionStorage.setItem(OPEN_KEY, next ? "1" : "0"); } catch { /* ignore */ }
  };

  if (!open) {
    return <button type="button" onClick={() => toggle(true)} aria-label="Mở Trợ lý AI" className="group fixed bottom-5 right-5 z-50 flex items-center gap-2 rounded-full bg-gradient-to-r from-orange-600 to-rose-600 py-2 pl-2 pr-4 text-sm font-semibold text-white shadow-xl shadow-orange-900/20 transition hover:-translate-y-0.5 hover:shadow-2xl print:hidden">
      <span aria-hidden="true" className="relative flex h-9 w-9 items-center justify-center rounded-full bg-white/20 text-base">
        <span className="absolute inset-0 animate-ping rounded-full bg-white/25" />✦
      </span>
      Hỏi Trợ lý AI
    </button>;
  }

  const intro = (ask: (text: string) => void) => <div className="flex flex-col gap-3">
    <div className="rounded-2xl bg-gradient-to-br from-orange-600 via-orange-600 to-rose-600 p-4 text-white shadow-sm">
      <p className="text-xs font-medium uppercase tracking-wide text-orange-100">Bản tin hôm nay</p>
      <p className="mt-1 text-lg font-bold leading-snug">{greeting || `Chào ${address}`}</p>
      <p className="mt-1 text-sm text-orange-50">Em đã xem qua hệ thống. {address.charAt(0).toUpperCase() + address.slice(1)} chỉ cần hỏi, không cần mở từng trang.</p>
    </div>
    {briefing && scope === "self" ? <div className="grid grid-cols-2 gap-2">
      <Stat value={briefing.open ?? 0} label="việc đang làm" tone="calm" onClick={() => ask("Liệt kê việc tôi đang làm, việc nào nên làm trước?")} />
      <Stat value={briefing.dueToday} label="việc đến hạn hôm nay" tone={briefing.dueToday ? "warn" : "calm"} onClick={() => ask("Việc nào của tôi đến hạn hôm nay?")} />
      <Stat value={briefing.overdue} label="việc trễ hạn" tone={briefing.overdue ? "danger" : "calm"} onClick={() => ask("Việc nào của tôi đang trễ hạn?")} />
      <Stat value={briefing.pendingReview} label="việc chờ duyệt" tone="calm" onClick={() => ask("Việc nào của tôi đang chờ duyệt?")} />
    </div> : briefing ? <div className="grid grid-cols-2 gap-2">
      <Stat value={briefing.overdue} label="việc trễ hạn" tone={briefing.overdue ? "danger" : "calm"} onClick={() => ask("Liệt kê các việc đang trễ hạn, nhóm theo phòng ban")} />
      <Stat value={briefing.dueToday} label="việc đến hạn hôm nay" tone={briefing.dueToday ? "warn" : "calm"} onClick={() => ask("Những việc nào đến hạn hôm nay?")} />
      <Stat value={briefing.pendingReview} label="việc chờ duyệt" tone={briefing.pendingReview ? "warn" : "calm"} onClick={() => ask("Những việc nào đang chờ duyệt?")} />
      <Stat value={briefing.away.length} label="người nghỉ, công tác" tone="calm" onClick={() => ask("Hôm nay ai nghỉ phép hoặc đi công tác?")} />
    </div> : <div className="grid grid-cols-2 gap-2">{[0, 1, 2, 3].map((item) => <div key={item} className="h-[68px] animate-pulse rounded-xl bg-slate-100" />)}</div>}
    {briefing?.duty.length ? <button type="button" onClick={() => ask("Hôm nay ai trực?")} className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-left text-xs text-slate-600 hover:border-orange-300">
      <span className="font-semibold text-slate-800">Trực hôm nay: </span>{briefing.duty.map((row) => `${row.name ?? "chưa phân"}${row.position ? ` (${row.position})` : ""}`).join(", ")}
    </button> : null}
    <div>
      <p className="mb-1.5 text-xs font-semibold text-slate-500">Gợi ý</p>
      <div className="flex flex-wrap gap-1.5">{(scope === "self" ? SELF_QUICK_ASKS : QUICK_ASKS).map((item) => <button key={item} type="button" onClick={() => ask(item === "Giao việc nhanh" ? "Tôi muốn giao việc nhanh, hướng dẫn tôi cách nói một câu là đủ" : item)} className="rounded-full border border-orange-200 bg-orange-50 px-3 py-1.5 text-xs font-medium text-orange-900 hover:bg-orange-100">{item}</button>)}</div>
    </div>
  </div>;

  const wide = width >= (NARROW + WIDE) / 2;
  return <aside aria-label="Trợ lý AI" style={{ "--td-ai-panel-width": `${width}px` } as React.CSSProperties} className="fixed inset-0 z-50 flex flex-col border-orange-100 bg-white text-slate-900 shadow-2xl lg:inset-y-0 lg:left-auto lg:right-0 lg:w-[var(--td-ai-panel-width)] lg:border-l print:hidden">
    <div role="separator" aria-orientation="vertical" aria-label="Kéo để đổi độ rộng Trợ lý AI" onPointerDown={startResize} onDoubleClick={() => saveWidth(wide ? NARROW : WIDE)} className="absolute inset-y-0 -left-1 hidden w-2 cursor-col-resize lg:block hover:bg-orange-200/60" />
    <header className="flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
      <div className="flex items-center gap-2.5">
        <span aria-hidden="true" className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-orange-600 to-rose-600 text-white shadow-sm">✦</span>
        <div><p className="text-sm font-bold">Trợ lý AI</p><p className="flex items-center gap-1 text-xs text-slate-500"><span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />Sẵn sàng</p></div>
      </div>
      <div className="flex items-center gap-1">
        <button type="button" onClick={() => saveWidth(wide ? NARROW : WIDE)} className="hidden whitespace-nowrap rounded-lg px-2 py-1 text-xs font-semibold text-orange-800 hover:bg-orange-50 lg:inline-flex">{wide ? "Thu hẹp" : "Mở rộng"}</button>
        <Link href="/assistant" className="whitespace-nowrap rounded-lg px-2 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-50">Toàn màn hình</Link>
        <button type="button" onClick={() => toggle(false)} aria-label="Thu gọn Trợ lý AI" className="flex h-8 w-8 items-center justify-center rounded-lg text-xl leading-none text-slate-500 hover:bg-slate-100">»</button>
      </div>
    </header>
    <div className="flex min-h-0 flex-1 flex-col p-3">
      <AiAssistantChat address={address} compact intro={intro} scope={scope} />
    </div>
  </aside>;
}

function Stat({ value, label, tone, onClick }: { value: number; label: string; tone: "danger" | "warn" | "calm"; onClick: () => void }) {
  const tones = { danger: "border-red-200 bg-red-50 text-red-700", warn: "border-amber-200 bg-amber-50 text-amber-700", calm: "border-slate-200 bg-slate-50 text-slate-700" };
  return <button type="button" onClick={onClick} className={`rounded-xl border px-3 py-2 text-left transition hover:-translate-y-0.5 hover:shadow-sm ${tones[tone]}`}>
    <span className="block text-2xl font-bold leading-tight">{value}</span>
    <span className="block text-xs font-medium">{label}</span>
  </button>;
}
