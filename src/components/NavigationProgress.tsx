"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";

// Thin top bar shown from a same-origin link click until the next route renders.
// Pages carry their own navigation shell, so a route-level loading.tsx would
// blank the menu on every click; this keeps the current page and signals progress.
function Bar() {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const routeKey = `${pathname}?${search}`;
  // Route the click started from; the bar hides as soon as the route changes.
  const [startedOn, setStartedOn] = useState<string | null>(null);
  // Adjusting state during render (React's documented pattern) clears it once the route moves on.
  if (startedOn !== null && startedOn !== routeKey) setStartedOn(null);
  const active = startedOn !== null && startedOn === routeKey;

  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = (event.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!anchor || anchor.target && anchor.target !== "_self" || anchor.hasAttribute("download")) return;
      const url = new URL(anchor.href, window.location.href);
      if (url.origin !== window.location.origin || url.pathname.startsWith("/api/")) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      setStartedOn(`${window.location.pathname}?${new URLSearchParams(window.location.search).toString()}`);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  useEffect(() => {
    if (!active) return;
    const timer = window.setTimeout(() => setStartedOn(null), 15000);
    return () => window.clearTimeout(timer);
  }, [active]);

  if (!active) return null;
  return <div role="progressbar" aria-label="Đang tải trang" className="navigation-progress" />;
}

export default function NavigationProgress() {
  return <Suspense fallback={null}><Bar /></Suspense>;
}
