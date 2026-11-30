import type { ReactNode } from "react";
import { highlightRanges } from "@/lib/databaseManagement/searchHighlight.mjs";

/** Renders text with every word of `query` marked in yellow (case- and accent-insensitive). */
export default function HighlightText({ text, query }: { text: string; query: string }) {
  if (!query.trim() || !text) return <>{text}</>;
  const ranges = highlightRanges(text, query);
  if (!ranges.length) return <>{text}</>;
  const parts: ReactNode[] = [];
  let cursor = 0;
  ranges.forEach(([start, end], index) => {
    if (start > cursor) parts.push(text.slice(cursor, start));
    parts.push(<mark key={index} data-search-hit="" className="rounded-sm bg-yellow-200 px-0.5 text-inherit">{text.slice(start, end)}</mark>);
    cursor = end;
  });
  if (cursor < text.length) parts.push(text.slice(cursor));
  return <>{parts}</>;
}
