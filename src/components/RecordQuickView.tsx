"use client";
/* eslint-disable @next/next/no-img-element -- Private files use authenticated same-origin URLs. */

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { FilePreviewList } from "@/components/FilePreviewDialog";
import { formatIsoDateVi } from "@/lib/databaseManagement/dateVi.mjs";
import { formatGroupedNumber, usesGroupedNumber } from "@/lib/databaseManagement/numberVi.mjs";
import { isSafeExternalUrl } from "@/lib/databaseManagement/externalLinks.mjs";
import { presentStatus } from "@/lib/databaseManagement/recordsListPresentation.mjs";
import { recordDetailHref } from "@/lib/databaseManagement/recordListReturn.mjs";
import HighlightText from "@/components/HighlightText";

type FormField = { field_key: string; label: string; data_type: string; hidden?: boolean; sort_order?: number | null; options?: Array<{ value: string; label: string }> };
type Catalog = { forms?: Array<{ record_type_id: string; db_form_fields?: FormField[] }> };
type QuickDetail = {
  record: { id: string; record_code: string; title: string; summary: string | null; status: string; record_type_id: string; metadata: Record<string, unknown> };
  files: Array<{ id: string; original_name: string; mime_type: string; size_bytes: number }>;
  externalLinks?: Array<{ id: string; url: string; label?: string | null }>;
  canPreview?: boolean;
  canDownload?: boolean;
};

const SYSTEM_KEYS = new Set(["record_code", "title", "summary", "status", "keywords", "reference_url"]);
let catalogPromise: Promise<Catalog | null> | null = null;
const loadCatalog = (): Promise<Catalog | null> => (catalogPromise ??= fetch("/api/database/catalog", { cache: "no-store" }).then((response) => response.ok ? response.json() as Promise<Catalog> : null).catch(() => { catalogPromise = null; return null; }));

function formatValue(field: FormField | undefined, value: unknown) {
  const label = (item: unknown) => field?.options?.find((option) => option.value === item)?.label ?? String(item);
  if (Array.isArray(value)) return value.map(label).join(", ");
  if (field?.data_type === "date" && typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return formatIsoDateVi(value);
  if (field?.data_type === "boolean" && typeof value === "boolean") return value ? "Có" : "Không";
  if (usesGroupedNumber(field) && typeof value === "number") return formatGroupedNumber(value);
  return typeof value === "string" && field?.options?.length ? label(value) : String(value);
}

/** Popup with a record's main details, attachments and links, without leaving the list. */
export default function RecordQuickView({ recordId, query = "", onClose }: { recordId: string; query?: string; onClose: () => void }) {
  const [detail, setDetail] = useState<QuickDetail | null>(null);
  const [fields, setFields] = useState<FormField[]>([]);
  const [error, setError] = useState("");
  const [previewUrl, setPreviewUrl] = useState("");
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([fetch(`/api/database/records/${recordId}`, { cache: "no-store", signal: controller.signal }).then(async (response) => { const body = await response.json().catch(() => null) as { record?: QuickDetail } | null; if (!response.ok || !body?.record) throw new Error("load"); return body.record; }), loadCatalog()])
      .then(([record, catalog]) => {
        if (controller.signal.aborted) return;
        setDetail(record);
        const forms: NonNullable<Catalog["forms"]> = (catalog as Catalog | null)?.forms ?? [];
        setFields(forms.find((form) => form.record_type_id === record.record.record_type_id)?.db_form_fields ?? []);
      })
      .catch(() => { if (!controller.signal.aborted) setError("Không tải được hồ sơ. Thử mở trang chi tiết."); });
    return () => controller.abort();
  }, [recordId]);

  useEffect(() => {
    dialogRef.current?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape" && !previewUrl) onClose(); };
    document.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", onKey); document.body.style.overflow = overflow; };
  }, [onClose, previewUrl]);

  const record = detail?.record;
  const fieldByKey = new Map(fields.map((field) => [field.field_key, field]));
  const metadataRows = record ? fields
    .filter((field) => !SYSTEM_KEYS.has(field.field_key))
    .map((field) => [field, record.metadata?.[field.field_key]] as const)
    .filter(([, value]) => value !== undefined && value !== null && value !== "" && !(Array.isArray(value) && value.length === 0)) : [];
  const referenceUrl = typeof record?.metadata?.reference_url === "string" ? record.metadata.reference_url.trim() : "";
  const links = [...(detail?.externalLinks ?? []).map((link) => ({ key: link.id, url: link.url, label: link.label || link.url })), ...(referenceUrl ? [{ key: "reference_url", url: referenceUrl, label: fieldByKey.get("reference_url")?.label ? `${fieldByKey.get("reference_url")?.label}: ${referenceUrl}` : referenceUrl }] : [])];
  const fileUrl = (fileId: string) => `/api/database/records/${recordId}/files/${fileId}`;
  const images = (detail?.files ?? []).filter((file) => file.mime_type?.startsWith("image/"));
  const canSeeFiles = Boolean(detail?.canPreview || detail?.canDownload);

  return <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-0 sm:items-center sm:p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="quick-view-title" className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-t-2xl bg-white shadow-xl outline-none sm:rounded-2xl">
      <header className="flex items-start justify-between gap-3 border-b px-4 py-3 sm:px-5">
        <div className="min-w-0">
          <p className="font-mono text-xs font-semibold text-slate-500">{record?.record_code ?? "…"}{record ? <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 font-sans text-slate-700">{presentStatus(record.status)}</span> : null}</p>
          <h2 id="quick-view-title" className="mt-1 break-words text-lg font-bold text-slate-900">{record ? <HighlightText text={record.title} query={query} /> : (error ? "Không tải được" : "Đang tải…")}</h2>
        </div>
        <button type="button" onClick={onClose} aria-label="Đóng" className="min-h-11 min-w-11 rounded-lg border text-lg font-semibold text-slate-600 hover:bg-slate-50">×</button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5">
        {error ? <p className="text-sm text-red-700" role="alert">{error}</p> : null}
        {!detail && !error ? <p className="text-sm text-slate-500" role="status">Đang tải hồ sơ…</p> : null}
        {record?.summary ? <p className="whitespace-pre-line break-words text-sm text-slate-700"><HighlightText text={record.summary} query={query} /></p> : null}
        {metadataRows.length ? <dl className="mt-4 grid gap-x-4 gap-y-2 sm:grid-cols-2">{metadataRows.map(([field, value]) => <div key={field.field_key} className="min-w-0 rounded-lg bg-slate-50 px-3 py-2"><dt className="text-xs font-semibold text-slate-500">{field.label}</dt><dd className="mt-0.5 whitespace-pre-line break-words text-sm text-slate-900"><HighlightText text={formatValue(field, value)} query={query} /></dd></div>)}</dl> : null}
        {images.length && detail?.canPreview ? <section className="mt-5"><h3 className="text-sm font-bold uppercase tracking-wide text-slate-500">Ảnh ({images.length})</h3><div className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-4">{images.map((file) => <button key={file.id} type="button" onClick={() => setPreviewUrl(`${fileUrl(file.id)}?mode=preview`)} className="aspect-square overflow-hidden rounded-lg border bg-slate-100 focus-visible:ring-2 focus-visible:ring-orange-500"><img src={`${fileUrl(file.id)}?mode=preview`} alt={file.original_name} loading="lazy" className="h-full w-full object-cover" /></button>)}</div></section> : null}
        {detail?.files.length ? <section className="mt-5"><h3 className="text-sm font-bold uppercase tracking-wide text-slate-500">Tệp đính kèm ({detail.files.length})</h3>{canSeeFiles ? <div className="mt-2"><ul className="divide-y divide-slate-100 rounded-lg border">{detail.files.map((file) => <li key={file.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm"><span className="min-w-0 break-words text-slate-800">{file.original_name} <span className="text-xs text-slate-500">({(file.size_bytes / 1024 / 1024).toFixed(2)} MB)</span></span><span className="flex gap-3">{detail.canPreview ? <button type="button" onClick={() => setPreviewUrl(`${fileUrl(file.id)}?mode=preview`)} className="font-semibold text-orange-700 hover:underline">Xem</button> : null}{detail.canDownload ? <a href={fileUrl(file.id)} className="font-semibold text-orange-700 hover:underline">Tải xuống</a> : null}</span></li>)}</ul><FilePreviewList files={detail.files.map((file) => ({ url: `${fileUrl(file.id)}?mode=preview`, downloadUrl: detail.canDownload ? fileUrl(file.id) : undefined, fileName: file.original_name, mimeType: file.mime_type, sizeBytes: file.size_bytes }))} selectedUrl={previewUrl} onSelect={setPreviewUrl} onClose={() => setPreviewUrl("")} /></div> : <p className="mt-2 text-sm text-slate-500">Bạn không có quyền xem tệp của hồ sơ này.</p>}</section> : null}
        {links.length ? <section className="mt-5"><h3 className="text-sm font-bold uppercase tracking-wide text-slate-500">Liên kết ({links.length})</h3><ul className="mt-2 space-y-1">{links.map((link) => <li key={link.key} className="break-words text-sm">{isSafeExternalUrl(link.url) ? <a href={link.url} target="_blank" rel="noopener noreferrer" className="font-semibold text-orange-700 hover:underline">{link.label}</a> : <span>{link.label}</span>}</li>)}</ul></section> : null}
      </div>
      <footer className="flex flex-wrap justify-end gap-2 border-t px-4 py-3 sm:px-5">
        <button type="button" onClick={onClose} className="min-h-11 rounded-lg border px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50">Đóng</button>
        <Link href={recordDetailHref(recordId, query)} className="inline-flex min-h-11 items-center rounded-lg bg-orange-700 px-4 text-sm font-semibold text-white hover:bg-orange-800">Mở trang chi tiết</Link>
      </footer>
    </div>
  </div>;
}
