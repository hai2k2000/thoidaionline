"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type React from "react";
import { AiAssistantChat } from "@/components/AiAssistantShell";
import { useAuth } from "@/lib/auth";
import { showAiAssistantDock } from "@/lib/aiAssistantPolicy.mjs";
import { pageSuggestions } from "@/lib/aiAssistantPage.mjs";

const OPEN_KEY = "td-ai-assistant-dock-open";
const LAYOUT_KEY = "td-ai-assistant-layout-v1";
const LEGACY_WIDTH_KEY = "td-ai-assistant-panel-width";
const NARROW = 400;
const WIDE = 720;
const BUBBLE = 56;
const SNAP = 40;
const MOBILE_NAV_GAP = 104;
const DESKTOP_QUERY = "(min-width: 1024px)";

type Mode = "right" | "left" | "bottom" | "float";
type Layout = { mode: Mode; width: number; height: number; bottomHeight: number; x: number; y: number; bubbleX: number | null; bubbleY: number | null };
const DEFAULT_LAYOUT: Layout = { mode: "right", width: NARROW, height: 560, bottomHeight: 320, x: 0, y: 0, bubbleX: null, bubbleY: null };
const DOCK_CLASSES = { right: "td-ai-dock-right", left: "td-ai-dock-left", bottom: "td-ai-dock-bottom" } as const;
const clamp = (value: number, min: number, max: number) => Math.round(Math.min(Math.max(value, min), Math.max(min, max)));
const clampWidth = (value: number) => clamp(value, 340, window.innerWidth * 0.7);
const clampHeight = (value: number) => clamp(value, 240, window.innerHeight * 0.75);

function readLayout(): Layout {
  try {
    const raw = JSON.parse(window.localStorage.getItem(LAYOUT_KEY) ?? "null") as Partial<Layout> | null;
    const legacyWidth = Number(window.localStorage.getItem(LEGACY_WIDTH_KEY)) || NARROW;
    const layout = { ...DEFAULT_LAYOUT, width: legacyWidth, ...(raw && typeof raw === "object" ? raw : {}) };
    if (!["right", "left", "bottom", "float"].includes(layout.mode)) layout.mode = "right";
    return layout;
  } catch {
    return DEFAULT_LAYOUT;
  }
}

/** Keeps the floating panel and the bubble inside the window (and above the phone's bottom bar). */
function fitFloat(layout: Layout): Layout {
  const width = Math.min(layout.width, window.innerWidth - 16);
  const height = Math.min(Math.max(layout.height, 320), window.innerHeight - 16);
  return { ...layout, width, height, x: clamp(layout.x, 8, window.innerWidth - width - 8), y: clamp(layout.y, 8, window.innerHeight - height - 8) };
}
function bubbleSpot(layout: Layout, desktop: boolean) {
  const bottomGap = desktop ? 20 : MOBILE_NAV_GAP;
  const x = layout.bubbleX ?? window.innerWidth - BUBBLE - 20;
  const y = layout.bubbleY ?? window.innerHeight - BUBBLE - bottomGap;
  return { x: clamp(x, 8, window.innerWidth - BUBBLE - 8), y: clamp(y, 8, window.innerHeight - BUBBLE - bottomGap) };
}
/** Which edge a floating panel dropped at (x, y) should stick to, if any. */
function snapTarget(pointerX: number, pointerY: number): Exclude<Mode, "float"> | null {
  if (pointerX <= SNAP) return "left";
  if (pointerX >= window.innerWidth - SNAP) return "right";
  if (pointerY >= window.innerHeight - SNAP) return "bottom";
  return null;
}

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

/**
 * Trợ lý AI nổi: thu gọn thành biểu tượng kéo đi khắp màn hình; khi mở, khung chat
 * gắn vào cạnh phải, trái, dưới hoặc thả nổi và kéo tự do. Vị trí được nhớ trên máy.
 */
export default function AiAssistantDock() {
  const { user } = useAuth();
  const pathname = usePathname();
  const visible = showAiAssistantDock(user?.role_code, pathname, user?.ai_assistant_pilot === true);
  const [open, setOpen] = useState(false);
  const [address, setAddress] = useState("anh/chị");
  const [greeting, setGreeting] = useState("");
  const [briefing, setBriefing] = useState<Briefing | null>(null);
  const [scope, setScope] = useState<"leader" | "self">("leader");
  const [layout, setLayout] = useState<Layout>(DEFAULT_LAYOUT);
  const [desktop, setDesktop] = useState(false);
  const [ready, setReady] = useState(false);
  const [snapHint, setSnapHint] = useState<Exclude<Mode, "float"> | null>(null);
  const [dragging, setDragging] = useState(false);
  const bubbleRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!visible) return;
    const stored = window.sessionStorage.getItem(OPEN_KEY);
    // Desktop: first page of a session opens the panel. Phone: always start as the bubble, tap to open.
    const onDesktop = window.matchMedia(DESKTOP_QUERY).matches;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- restore panel state once the screen size is known.
    setOpen(onDesktop ? (stored === null ? true : stored === "1") : false);
    setLayout(readLayout());
    const media = window.matchMedia(DESKTOP_QUERY);
    const syncMedia = () => setDesktop(media.matches);
    syncMedia();
    setReady(true);
    media.addEventListener("change", syncMedia);
    const refit = () => setLayout((current) => ({ ...current }));
    window.addEventListener("resize", refit);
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
    return () => { controller.abort(); media.removeEventListener("change", syncMedia); window.removeEventListener("resize", refit); };
  }, [visible]);

  // On a phone the chat covers the screen: when the assistant opens a page, fold back to the bubble so the page shows.
  const lastPath = useRef(pathname);
  useEffect(() => {
    if (lastPath.current === pathname) return;
    lastPath.current = pathname;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- follow route changes.
    if (!window.matchMedia(DESKTOP_QUERY).matches) setOpen(false);
  }, [pathname]);

  // A docked panel makes room on the page; a floating one sits on top.
  useEffect(() => {
    const root = document.documentElement;
    const classes = Object.values(DOCK_CLASSES);
    root.classList.remove(...classes);
    if (visible && open && desktop && layout.mode !== "float") root.classList.add(DOCK_CLASSES[layout.mode]);
    root.style.setProperty("--td-ai-panel-width", `${layout.width}px`);
    root.style.setProperty("--td-ai-panel-height", `${layout.bottomHeight}px`);
    return () => root.classList.remove(...classes);
  }, [visible, open, desktop, layout.mode, layout.width, layout.bottomHeight]);

  const saveLayout = (update: (current: Layout) => Layout) => {
    setLayout((current) => {
      const next = update(current);
      try { window.localStorage.setItem(LAYOUT_KEY, JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  };

  /** Pointer drag helper: calls onMove with the pointer position, onEnd when released. */
  const track = (event: React.PointerEvent, onMove: (x: number, y: number) => void, onEnd?: (x: number, y: number, moved: boolean) => void) => {
    event.preventDefault();
    const startX = event.clientX;
    const startY = event.clientY;
    let moved = false;
    const move = (moveEvent: PointerEvent) => {
      if (!moved && Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) < 5) return;
      if (!moved) { moved = true; setDragging(true); }
      onMove(moveEvent.clientX, moveEvent.clientY);
    };
    const stop = (upEvent: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
      document.body.style.userSelect = "";
      setDragging(false);
      onEnd?.(upEvent.clientX, upEvent.clientY, moved);
    };
    document.body.style.userSelect = "none";
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
  };

  if (!visible || !ready) return null;

  const toggle = (next: boolean) => {
    setOpen(next);
    try { window.sessionStorage.setItem(OPEN_KEY, next ? "1" : "0"); } catch { /* ignore */ }
    if (!next) window.setTimeout(() => bubbleRef.current?.focus(), 0);
  };
  const setMode = (mode: Mode) => saveLayout((current) => mode === "float"
    ? fitFloat({ ...current, mode, width: Math.min(current.width, 480), height: current.height, x: current.mode === "float" ? current.x : window.innerWidth - Math.min(current.width, 480) - 40, y: current.mode === "float" ? current.y : 80 })
    : { ...current, mode });

  if (!open) {
    const spot = bubbleSpot(layout, desktop);
    const moveBubble = (dx: number, dy: number) => saveLayout((current) => {
      const from = bubbleSpot(current, desktop);
      return { ...current, bubbleX: from.x + dx, bubbleY: from.y + dy };
    });
    return <button
      ref={bubbleRef}
      type="button"
      aria-label="Mở Trợ lý AI (kéo để di chuyển, phím mũi tên để dời chỗ)"
      title="Trợ lý AI: bấm để mở, kéo để di chuyển"
      style={{ left: spot.x, top: spot.y, width: BUBBLE, height: BUBBLE, touchAction: "none" }}
      onPointerDown={(event) => {
        const offsetX = event.clientX - spot.x;
        const offsetY = event.clientY - spot.y;
        track(event, (x, y) => saveLayout((current) => ({ ...current, bubbleX: x - offsetX, bubbleY: y - offsetY })), (_x, _y, moved) => {
          if (!moved) { toggle(true); return; }
          // Stick to the nearer side edge so the icon stays out of the way.
          saveLayout((current) => {
            const at = bubbleSpot(current, desktop);
            return { ...current, bubbleX: at.x + BUBBLE / 2 < window.innerWidth / 2 ? 12 : window.innerWidth - BUBBLE - 12, bubbleY: at.y };
          });
        });
      }}
      onClick={(event) => { if (event.detail === 0) toggle(true); }}
      onKeyDown={(event) => {
        const step = event.shiftKey ? 80 : 20;
        const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
        const delta = moves[event.key];
        if (delta) { event.preventDefault(); moveBubble(delta[0], delta[1]); }
      }}
      className={`group fixed z-[80] flex items-center justify-center rounded-full bg-gradient-to-br from-orange-600 to-rose-600 text-white shadow-xl shadow-orange-900/25 ring-4 ring-white/70 transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-orange-300 print:hidden ${dragging ? "cursor-grabbing scale-105" : "cursor-grab"}`}
    >
      <span aria-hidden="true" className="absolute inset-0 animate-ping rounded-full bg-orange-400/30 motion-reduce:hidden" />
      <span aria-hidden="true" className="relative text-2xl leading-none">✦</span>
      {briefing && briefing.overdue + briefing.dueToday > 0 ? <span aria-hidden="true" className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-red-600 px-1 text-xs font-bold ring-2 ring-white">{briefing.overdue + briefing.dueToday}</span> : null}
    </button>;
  }

  // Câu gợi ý riêng cho trang đang mở (chi tiết việc, hồ sơ, danh sách...), khác bộ mặc định.
  const defaultAsks = pageSuggestions("/", scope);
  const pageAsks = pageSuggestions(pathname, scope).filter((item) => !defaultAsks.includes(item));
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
    {pageAsks.length ? <div>
      <p className="mb-1.5 text-xs font-semibold text-slate-500">Hỏi về trang đang mở</p>
      <div className="flex flex-wrap gap-1.5">{pageAsks.map((item) => <button key={item} type="button" onClick={() => ask(item)} className="rounded-full border border-orange-300 bg-white px-3 py-1.5 text-xs font-medium text-orange-900 hover:bg-orange-50">{item}</button>)}</div>
    </div> : null}
    <div>
      <p className="mb-1.5 text-xs font-semibold text-slate-500">Gợi ý</p>
      <div className="flex flex-wrap gap-1.5">{(scope === "self" ? SELF_QUICK_ASKS : QUICK_ASKS).map((item) => <button key={item} type="button" onClick={() => ask(item === "Giao việc nhanh" ? "Tôi muốn giao việc nhanh, hướng dẫn tôi cách nói một câu là đủ" : item)} className="rounded-full border border-orange-200 bg-orange-50 px-3 py-1.5 text-xs font-medium text-orange-900 hover:bg-orange-100">{item}</button>)}</div>
    </div>
  </div>;

  const mode = desktop ? layout.mode : "right";
  const floating = desktop && mode === "float";
  const fitted = floating ? fitFloat(layout) : layout;
  const wide = layout.width >= (NARROW + WIDE) / 2;
  const panelStyle: React.CSSProperties = !desktop ? {}
    : mode === "right" ? { top: 0, bottom: 0, right: 0, width: layout.width }
    : mode === "left" ? { top: 0, bottom: 0, left: 0, width: layout.width }
    : mode === "bottom" ? { left: 0, right: 0, bottom: 0, height: Math.min(layout.bottomHeight, window.innerHeight * 0.75) }
    : { left: fitted.x, top: fitted.y, width: fitted.width, height: fitted.height };
  const panelClass = !desktop ? "inset-0"
    : mode === "right" ? "border-l"
    : mode === "left" ? "border-r"
    : mode === "bottom" ? "border-t"
    : "rounded-2xl border ring-1 ring-black/5";

  // Drag the header: a floating panel moves; a docked one comes loose and follows the pointer.
  const startMove = (event: React.PointerEvent<HTMLElement>) => {
    if (!desktop || event.button !== 0 || (event.target as HTMLElement).closest("button,a")) return;
    const rect = event.currentTarget.parentElement?.getBoundingClientRect();
    if (!rect) return;
    const floatWidth = floating ? fitted.width : Math.min(layout.width, 480);
    const offsetX = floating ? event.clientX - rect.left : Math.min(event.clientX - rect.left, floatWidth - 60);
    const offsetY = event.clientY - rect.top;
    track(event, (x, y) => {
      setSnapHint(snapTarget(x, y));
      saveLayout((current) => fitFloat({ ...current, mode: "float", width: floatWidth, height: current.height, x: x - offsetX, y: y - offsetY }));
    }, (x, y, moved) => {
      setSnapHint(null);
      if (!moved) return;
      const edge = snapTarget(x, y);
      if (edge) saveLayout((current) => ({ ...current, mode: edge }));
    });
  };
  const resize = (event: React.PointerEvent<HTMLElement>) => {
    if (mode === "right") track(event, (x) => saveLayout((current) => ({ ...current, width: clampWidth(window.innerWidth - x) })));
    else if (mode === "left") track(event, (x) => saveLayout((current) => ({ ...current, width: clampWidth(x) })));
    else if (mode === "bottom") track(event, (_x, y) => saveLayout((current) => ({ ...current, bottomHeight: clampHeight(window.innerHeight - y) })));
    else track(event, (x, y) => saveLayout((current) => fitFloat({ ...current, width: clamp(x - current.x, 340, window.innerWidth - current.x - 8), height: clamp(y - current.y, 320, window.innerHeight - current.y - 8) })));
  };
  const resizeByKey = (event: React.KeyboardEvent) => {
    const step = event.shiftKey ? 80 : 20;
    const grow = { right: { ArrowLeft: step, ArrowRight: -step }, left: { ArrowRight: step, ArrowLeft: -step }, bottom: { ArrowUp: step, ArrowDown: -step }, float: { ArrowRight: step, ArrowLeft: -step } }[mode] as Record<string, number>;
    const delta = grow[event.key];
    if (!delta) return;
    event.preventDefault();
    saveLayout((current) => mode === "bottom" ? { ...current, bottomHeight: clampHeight(current.bottomHeight + delta) } : { ...current, width: clampWidth(current.width + delta) });
  };
  const separatorClass = mode === "right" ? "inset-y-0 -left-1 w-2 cursor-col-resize"
    : mode === "left" ? "inset-y-0 -right-1 w-2 cursor-col-resize"
    : mode === "bottom" ? "inset-x-0 -top-1 h-2 cursor-row-resize"
    : "bottom-0 right-0 h-4 w-4 cursor-nwse-resize rounded-br-2xl";

  return <>
    {snapHint ? <div aria-hidden="true" className={`pointer-events-none fixed z-[79] rounded-xl border-2 border-dashed border-orange-400 bg-orange-100/40 ${snapHint === "right" ? "inset-y-2 right-2 w-[360px]" : snapHint === "left" ? "inset-y-2 left-2 w-[360px]" : "inset-x-2 bottom-2 h-[280px]"}`} /> : null}
    <aside aria-label="Trợ lý AI" style={panelStyle} className={`fixed z-[80] flex flex-col overflow-hidden border-orange-100 bg-white text-slate-900 shadow-2xl print:hidden ${panelClass} ${dragging ? "select-none" : ""}`}>
      {desktop ? <div role="separator" tabIndex={0} aria-orientation={mode === "bottom" ? "horizontal" : "vertical"} aria-label="Kéo hoặc dùng phím mũi tên để đổi kích thước Trợ lý AI" onPointerDown={resize} onKeyDown={resizeByKey} onDoubleClick={() => mode !== "bottom" && saveLayout((current) => ({ ...current, width: wide ? NARROW : WIDE }))} className={`absolute z-10 hover:bg-orange-200/60 focus-visible:bg-orange-300/60 focus-visible:outline-none ${separatorClass}`} /> : null}
      <header onPointerDown={startMove} className={`flex items-center justify-between gap-2 border-b border-slate-100 px-3 py-2.5 ${desktop ? "cursor-grab active:cursor-grabbing" : ""}`} title={desktop ? "Kéo thanh này để di chuyển; thả sát cạnh màn hình để gắn vào cạnh" : undefined}>
        <div className="flex min-w-0 items-center gap-2.5">
          <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-orange-600 to-rose-600 text-white shadow-sm">✦</span>
          <div className="min-w-0 whitespace-nowrap"><p className="text-sm font-bold">Trợ lý AI</p><p className="flex items-center gap-1 text-xs text-slate-500"><span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />Sẵn sàng</p></div>
        </div>
        <div className="flex items-center gap-0.5">
          {desktop ? <div role="group" aria-label="Vị trí khung chat" className="mr-1 flex items-center rounded-lg bg-slate-100 p-0.5">
            {(["left", "bottom", "float", "right"] as const).map((item) => <button key={item} type="button" onClick={() => setMode(item)} aria-pressed={mode === item} aria-label={{ left: "Gắn vào cạnh trái", bottom: "Gắn vào cạnh dưới", float: "Thả nổi, kéo tự do", right: "Gắn vào cạnh phải" }[item]} title={{ left: "Gắn cạnh trái", bottom: "Gắn cạnh dưới", float: "Thả nổi", right: "Gắn cạnh phải" }[item]} className={`flex h-7 w-7 items-center justify-center rounded-md ${mode === item ? "bg-white text-orange-700 shadow-sm" : "text-slate-500 hover:text-slate-800"}`}><DockIcon mode={item} /></button>)}
          </div> : null}
          <Link href="/assistant" aria-label="Mở Trợ lý AI toàn màn hình" title="Toàn màn hình" className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"><svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4 fill-none stroke-current" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3h5v5M8 17H3v-5M17 3l-6 6M3 17l6-6" /></svg></Link>
          <button type="button" onClick={() => toggle(false)} aria-label="Thu gọn Trợ lý AI thành biểu tượng" title="Thu gọn" className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"><svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4 fill-none stroke-current" strokeWidth="2" strokeLinecap="round"><path d="M5 10h10" /></svg></button>
        </div>
      </header>
      <div className="flex min-h-0 flex-1 flex-col p-3">
        <AiAssistantChat address={address} compact intro={intro} scope={scope} />
      </div>
    </aside>
  </>;
}

function DockIcon({ mode }: { mode: Mode }) {
  return <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4 fill-none stroke-current" strokeWidth="1.6">
    <rect x="2.5" y="3.5" width="15" height="13" rx="2" />
    {mode === "left" ? <rect x="2.5" y="3.5" width="5.5" height="13" rx="1.5" className="fill-current" /> : null}
    {mode === "right" ? <rect x="12" y="3.5" width="5.5" height="13" rx="1.5" className="fill-current" /> : null}
    {mode === "bottom" ? <rect x="2.5" y="11" width="15" height="5.5" rx="1.5" className="fill-current" /> : null}
    {mode === "float" ? <rect x="7" y="7" width="8" height="6.5" rx="1.5" className="fill-current" /> : null}
  </svg>;
}

function Stat({ value, label, tone, onClick }: { value: number; label: string; tone: "danger" | "warn" | "calm"; onClick: () => void }) {
  const tones = { danger: "border-red-200 bg-red-50 text-red-700", warn: "border-amber-200 bg-amber-50 text-amber-700", calm: "border-slate-200 bg-slate-50 text-slate-700" };
  return <button type="button" onClick={onClick} className={`rounded-xl border px-3 py-2 text-left transition hover:-translate-y-0.5 hover:shadow-sm ${tones[tone]}`}>
    <span className="block text-2xl font-bold leading-tight">{value}</span>
    <span className="block text-xs font-medium">{label}</span>
  </button>;
}
