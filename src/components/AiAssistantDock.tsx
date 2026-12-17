"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { AiAssistantChat } from "@/components/AiAssistantShell";
import { useAuth } from "@/lib/auth";
import { showAiAssistantDock } from "@/lib/aiAssistantPolicy.mjs";

const OPEN_KEY = "td-ai-assistant-dock-open";

/** Ô Trợ lý AI ở góc phải dưới cho Tổng biên tập: tự mở khi vào hệ thống, thu nhỏ được, hội thoại giữ khi chuyển trang. */
export default function AiAssistantDock() {
  const { user } = useAuth();
  const pathname = usePathname();
  const visible = showAiAssistantDock(user?.role_code, pathname);
  const [open, setOpen] = useState(false);
  const [address, setAddress] = useState("anh/chị");

  useEffect(() => {
    if (!visible) return;
    const stored = window.sessionStorage.getItem(OPEN_KEY);
    // First page of the session: open the assistant so leaders start from AI.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- restore dock state from sessionStorage.
    setOpen(stored === null ? true : stored === "1");
    const controller = new AbortController();
    fetch("/api/assistant/chat", { signal: controller.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { address?: string } | null) => { if (data?.address) setAddress(data.address); })
      .catch(() => undefined);
    return () => controller.abort();
  }, [visible]);

  if (!visible) return null;

  const toggle = (next: boolean) => {
    setOpen(next);
    try { window.sessionStorage.setItem(OPEN_KEY, next ? "1" : "0"); } catch { /* ignore */ }
  };

  if (!open) {
    return <button type="button" onClick={() => toggle(true)} aria-label="Mở Trợ lý AI" className="fixed bottom-4 right-4 z-50 flex items-center gap-2 rounded-full bg-orange-700 px-4 py-3 text-sm font-semibold text-white shadow-lg ring-4 ring-orange-200 transition hover:bg-orange-800 print:hidden">
      <span aria-hidden="true" className="text-lg leading-none">✦</span>Hỏi Trợ lý AI
    </button>;
  }

  return <section aria-label="Trợ lý AI" className="fixed inset-x-2 bottom-2 z-50 flex h-[min(640px,calc(100dvh-1rem))] flex-col rounded-2xl border border-orange-200 bg-white p-3 text-slate-900 shadow-2xl sm:inset-x-auto sm:bottom-4 sm:right-4 sm:w-[420px] print:hidden">
    <header className="mb-2 flex items-center justify-between gap-2 border-b pb-2">
      <div className="flex items-center gap-2">
        <span aria-hidden="true" className="flex h-8 w-8 items-center justify-center rounded-full bg-orange-700 text-white">✦</span>
        <div><p className="text-sm font-bold">Trợ lý AI</p><p className="text-xs text-slate-500">Hỏi, tra cứu và giao việc bằng lời</p></div>
      </div>
      <div className="flex items-center gap-1">
        <Link href="/assistant" className="rounded-lg px-2 py-1 text-xs font-semibold text-orange-800 hover:bg-orange-50">Mở rộng</Link>
        <button type="button" onClick={() => toggle(false)} aria-label="Thu nhỏ Trợ lý AI" className="rounded-lg px-2 py-1 text-lg leading-none text-slate-500 hover:bg-slate-100">–</button>
      </div>
    </header>
    <AiAssistantChat address={address} compact />
  </section>;
}
