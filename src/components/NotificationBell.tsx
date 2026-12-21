"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

type NotificationItem = {
  key: string;
  kind: "assignment" | "department_collaboration" | "deadline" | "comment" | "status" | "deadline_change" | "assistant";
  title: string;
  message: string;
  href: string;
  createdAt: string;
  unread: boolean;
};

const kindClass: Record<NotificationItem["kind"], string> = {
  assignment: "bg-sky-100 text-sky-700",
  deadline: "bg-red-100 text-red-700",
  comment: "bg-amber-100 text-amber-700",
  status: "bg-emerald-100 text-emerald-700",
  deadline_change: "bg-orange-100 text-orange-700",
  department_collaboration: "bg-sky-100 text-sky-700",
  assistant: "bg-violet-100 text-violet-700",
};

const timeText = (value: string) => new Intl.DateTimeFormat("vi-VN", {
  timeZone: "Asia/Ho_Chi_Minh", dateStyle: "short", timeStyle: "short",
}).format(new Date(value));

export default function NotificationBell() {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const itemsRef = useRef<NotificationItem[]>([]);
  const loadFailed = useRef(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const sessionExpired = useRef(false);
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const redirectToLogin = () => {
    if (typeof window !== "undefined" && window.location.pathname !== "/login") {
      window.location.replace("/login?reason=session_expired");
    }
  };

  const load = useCallback(async () => {
    if (sessionExpired.current) return;
    const response = await fetch("/api/notifications", { cache: "no-store" }).catch(() => null);
    if (response?.status === 401) {
      sessionExpired.current = true;
      setLoading(false);
      redirectToLogin();
      return;
    }
    if (!response?.ok) {
      loadFailed.current = true;
      setLoading(false);
      window.dispatchEvent(new CustomEvent("thoidai:notifications", { detail: { failed: true } }));
      return;
    }
    const payload = await response.json() as { items?: NotificationItem[]; unreadCount?: number };
    loadFailed.current = false;
    setItems(payload.items ?? []);
    setUnreadCount(payload.unreadCount ?? 0);
    setLoading(false);
  }, []);

  useEffect(() => {
    const initialLoad = window.setTimeout(() => void load(), 0);
    const timer = window.setInterval(load, 60000);
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    return () => { window.clearTimeout(initialLoad); window.clearInterval(timer); window.removeEventListener("focus", onFocus); };
  }, [load]);

  useEffect(() => { itemsRef.current = items; }, [items]);
  useEffect(() => {
    if (!loading && !loadFailed.current) {
      window.dispatchEvent(new CustomEvent("thoidai:notifications", { detail: { items, unreadCount, failed: false } }));
    }
  }, [items, unreadCount, loading]);
  useEffect(() => {
    const onRead = (event: Event) => {
      const keys = (event as CustomEvent<{ keys: string[] }>).detail.keys;
      const changed = itemsRef.current.filter((item) => keys.includes(item.key) && item.unread).length;
      if (!changed) return;
      setItems((current) => current.map((item) => keys.includes(item.key) ? { ...item, unread: false } : item));
      setUnreadCount((count) => Math.max(0, count - changed));
    };
    window.addEventListener("thoidai:notifications-read", onRead);
    return () => window.removeEventListener("thoidai:notifications-read", onRead);
  }, []);

  const mark = async (keys: string[]) => {
    if (!keys.length) return;
    setItems((current) => current.map((item) => keys.includes(item.key) ? { ...item, unread: false } : item));
    setUnreadCount((count) => Math.max(0, count - keys.filter((key) => items.some((item) => item.key === key && item.unread)).length));
    await fetch("/api/notifications", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ keys }),
    }).then((response) => {
      if (response.status === 401) {
        sessionExpired.current = true;
        redirectToLogin();
      }
    }).catch(() => null);
  };

  useEffect(() => { const onPointerDown = (event: PointerEvent) => { if (detailsRef.current?.open && !detailsRef.current.contains(event.target as Node)) detailsRef.current.open = false; }; const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape" && detailsRef.current?.open) { detailsRef.current.open = false; detailsRef.current.querySelector("summary")?.focus(); } }; document.addEventListener("pointerdown", onPointerDown); document.addEventListener("keydown", onKeyDown); return () => { document.removeEventListener("pointerdown", onPointerDown); document.removeEventListener("keydown", onKeyDown); }; }, []);

  const unreadKeys = items.filter((item) => item.unread).map((item) => item.key);
  return <details ref={detailsRef} className="group relative z-[80] text-left">
    <summary aria-label={`Thông báo${unreadCount ? `, ${unreadCount} chưa đọc` : ""}`} className="relative grid size-10 cursor-pointer list-none place-items-center rounded-full border border-slate-200 bg-white text-slate-700 shadow-sm transition hover:border-orange-300 hover:text-orange-700 [&::-webkit-details-marker]:hidden">
      <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M10 21h4"/></svg>
      {unreadCount ? <span className="absolute -right-1.5 -top-1.5 min-w-5 rounded-full bg-red-600 px-1.5 py-0.5 text-center text-xs font-bold leading-4 text-white">{unreadCount > 99 ? "99+" : unreadCount}</span> : null}
    </summary>
    <div className="fixed inset-x-3 top-[calc(4rem+env(safe-area-inset-top))] z-[90] max-h-[calc(100dvh-8rem-env(safe-area-inset-bottom))] w-auto overflow-y-auto lg:absolute lg:inset-x-auto lg:right-0 lg:top-auto lg:mt-2 lg:max-h-none lg:w-[min(360px,calc(100vw-32px))] max-lg:overflow-y-auto lg:overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
      <div className="flex items-center justify-between border-b px-4 py-3"><div><p className="font-bold text-slate-900">Thông báo</p><p className="text-xs text-slate-500">{unreadCount} chưa đọc</p></div>{unreadCount ? <button type="button" onClick={() => void mark(unreadKeys)} className="text-xs font-semibold text-orange-700 hover:underline">Đánh dấu tất cả đã đọc</button> : null}</div>
      <div className="max-h-[420px] overflow-y-auto">
        {loading ? <p className="p-6 text-center text-sm text-slate-500">Đang tải… thông báo…</p> : null}
        {!loading && !items.length ? <p className="p-6 text-center text-sm text-slate-500">Chưa có thông báo.</p> : null}
        {items.map((item) => <Link key={item.key} href={item.href} onClick={() => { if (item.unread) void mark([item.key]); if (detailsRef.current) detailsRef.current.open = false; }} className={`block border-b px-4 py-3 transition hover:bg-orange-50 ${item.unread ? "bg-orange-50/60" : "bg-white"}`}>
          <div className="flex gap-3"><span className={`mt-1 size-2.5 shrink-0 rounded-full ${kindClass[item.kind]}`} /><div className="min-w-0"><p className={`text-sm ${item.unread ? "font-bold text-slate-900" : "font-semibold text-slate-700"}`}>{item.title}</p><p className="mt-1 line-clamp-2 text-xs leading-5 text-slate-600">{item.message}</p><p className="mt-1 text-xs text-slate-400">{timeText(item.createdAt)}</p></div></div>
        </Link>)}
      </div>
    </div>
  </details>;
}
