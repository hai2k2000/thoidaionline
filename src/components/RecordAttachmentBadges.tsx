"use client";

import { recordListReturnUrl, saveRecordListUrl } from "@/lib/databaseManagement/recordListReturn.mjs";

type Summary = { files: number; images: number; links: number } | undefined;

const icons = {
  files: <path d="m21 11-8.5 8.5a5 5 0 0 1-7-7L14 4a3.5 3.5 0 0 1 5 5l-8.5 8.5a2 2 0 0 1-3-3L15 7" />,
  images: <><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="10" r="2" /><path d="m21 16-5-5-9 9" /></>,
  links: <><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" /><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" /></>,
};
const labels = { files: "tệp đính kèm", images: "ảnh", links: "liên kết" };
const tones = { files: "bg-slate-100 text-slate-700", images: "bg-violet-50 text-violet-700", links: "bg-sky-50 text-sky-700" };

/** Small icons showing that a record has files, images or links. */
export function AttachmentBadges({ value }: { value: Summary }) {
  if (!value) return null;
  const kinds = (["files", "images", "links"] as const).filter((kind) => value[kind] > 0);
  if (!kinds.length) return null;
  return <span className="ml-2 inline-flex gap-1 align-middle">{kinds.map((kind) => <span key={kind} title={`${value[kind]} ${labels[kind]}`} aria-label={`${value[kind]} ${labels[kind]}`} className={`inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[11px] font-bold ${tones[kind]}`}><svg aria-hidden="true" viewBox="0 0 24 24" className="h-3.5 w-3.5 fill-none stroke-current" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">{icons[kind]}</svg>{value[kind]}</span>)}</span>;
}

export const rememberRecordListUrl = (url: string) => saveRecordListUrl(url);
export const lastRecordListUrl = () => recordListReturnUrl();
