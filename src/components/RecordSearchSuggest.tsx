"use client";

import { KeyboardEvent, ReactNode, useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { presentStatus } from "@/lib/databaseManagement/recordsListPresentation.mjs";
import { highlightRanges } from "@/lib/databaseManagement/searchHighlight.mjs";
import { recordDetailHref, saveRecordListUrl } from "@/lib/databaseManagement/recordListReturn.mjs";

type Suggestion = { id: string; record_code: string; title: string; status: string; record_type_name?: string | null; total_count?: number | null };

const MAX_SUGGESTIONS = 8;

function Highlighted({ text, query }: { text: string; query: string }) {
  const ranges = highlightRanges(text, query) as Array<[number, number]>;
  if (!ranges.length) return <>{text}</>;
  const parts: ReactNode[] = [];
  let cursor = 0;
  ranges.forEach(([start, end], index) => {
    if (start > cursor) parts.push(text.slice(cursor, start));
    parts.push(<mark key={index} className="rounded bg-orange-100 px-0.5 text-orange-900">{text.slice(start, end)}</mark>);
    cursor = end;
  });
  if (cursor < text.length) parts.push(text.slice(cursor));
  return <>{parts}</>;
}

/** Search box that searches while typing and lists the best matches right under it. */
export default function RecordSearchSuggest({ value, onChange, onSearch, scopeParams, className }: { value: string; onChange: (value: string) => void; onSearch: (value: string) => void; scopeParams: URLSearchParams; className: string }) {
  const router = useRouter();
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Suggestion[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(-1);
  const blurTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scope = scopeParams.toString();
  const query = value.trim();

  useEffect(() => {
    if (!query || !open) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const params = new URLSearchParams(scope);
      params.set("q", query);
      params.delete("page");
      params.set("pageSize", "20");
      setLoading(true);
      fetch(`/api/database/records?${params}`, { cache: "no-store", signal: controller.signal })
        .then((response) => response.ok ? response.json() : null)
        .then((body: { records?: Suggestion[] } | null) => {
          if (controller.signal.aborted) return;
          const records = body?.records ?? [];
          setItems(records.slice(0, MAX_SUGGESTIONS));
          setTotal(Number(records[0]?.total_count ?? records.length));
          setActive(-1);
        })
        .catch(() => { if (!controller.signal.aborted) setItems([]); })
        .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    }, 200);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, open, scope]);

  const showList = open && query !== "";
  const goTo = (item: Suggestion) => {
    setOpen(false);
    // Keep the typed term in the list URL so "back" returns to these search results.
    const params = new URLSearchParams(window.location.search);
    params.set("q", value.trim());
    params.delete("page");
    const listUrl = `/database/records?${params}`;
    saveRecordListUrl(listUrl);
    window.history.replaceState(window.history.state, "", listUrl);
    router.push(recordDetailHref(item.id, value));
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" && showList && items.length) { event.preventDefault(); setActive((current) => (current + 1) % items.length); }
    else if (event.key === "ArrowUp" && showList && items.length) { event.preventDefault(); setActive((current) => (current <= 0 ? items.length - 1 : current - 1)); }
    else if (event.key === "Enter") { event.preventDefault(); if (showList && active >= 0 && items[active]) goTo(items[active]); else { setOpen(false); onSearch(value); } }
    else if (event.key === "Escape") setOpen(false);
  };

  return <div className="relative">
    <input
      role="combobox"
      aria-expanded={showList}
      aria-controls={listId}
      aria-autocomplete="list"
      aria-activedescendant={showList && active >= 0 ? `${listId}-${active}` : undefined}
      aria-label="Tìm mã, tên hoặc trích yếu"
      autoComplete="off"
      className={className}
      placeholder="Gõ từ khóa: mã, tên, trích yếu, từ khóa..."
      value={value}
      onChange={(event) => { onChange(event.target.value); setOpen(true); }}
      onFocus={() => { if (blurTimer.current) clearTimeout(blurTimer.current); setOpen(true); }}
      onBlur={() => { blurTimer.current = setTimeout(() => setOpen(false), 150); }}
      onKeyDown={onKeyDown}
    />
    {showList ? <div id={listId} role="listbox" className="absolute left-0 right-0 top-full z-30 mt-1 max-h-96 overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-lg">
      {loading && !items.length ? <p className="px-3 py-2 text-sm text-slate-500">Đang tìm…</p> : null}
      {!loading && !items.length ? <p className="px-3 py-2 text-sm text-slate-500">Không có hồ sơ khớp “{query}”.</p> : null}
      {items.map((item, index) => <button
        key={item.id}
        id={`${listId}-${index}`}
        type="button"
        role="option"
        aria-selected={index === active}
        onMouseDown={(event) => event.preventDefault()}
        onMouseEnter={() => setActive(index)}
        onClick={() => goTo(item)}
        className={`block w-full px-3 py-2 text-left ${index === active ? "bg-orange-50" : "hover:bg-slate-50"}`}
      >
        <span className="block break-words text-sm font-semibold text-slate-900"><Highlighted text={item.title} query={query} /></span>
        <span className="mt-0.5 flex flex-wrap gap-x-2 text-xs text-slate-500"><span className="font-mono"><Highlighted text={item.record_code} query={query} /></span>{item.record_type_name ? <span>{item.record_type_name}</span> : null}<span>{presentStatus(item.status)}</span></span>
      </button>)}
      {items.length && total > items.length ? <button type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => { setOpen(false); onSearch(value); }} className="block w-full border-t px-3 py-2 text-left text-sm font-semibold text-orange-700 hover:bg-orange-50">Xem tất cả {total} kết quả</button> : null}
    </div> : null}
  </div>;
}
