"use client";

import Link from "next/link";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import MobileFilters from "@/components/MobileFilters";
import MobileCardList, { MobileCard, MobileCardBadge } from "@/components/mobile/MobileCardList";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/StateViews";
import AppNav from "@/components/AppNav";
import RecordSearchSuggest from "@/components/RecordSearchSuggest";
import RecordQuickView from "@/components/RecordQuickView";
import { AttachmentBadges, rememberRecordListUrl } from "@/components/RecordAttachmentBadges";
import { recordDetailHref } from "@/lib/databaseManagement/recordListReturn.mjs";
import { useAuth } from "@/lib/auth";
import { useConfirm, usePromptDialog } from "@/components/ConfirmDialog";
import { approvalSelection, createApprovalRunner, returnSelection, runBulkApproval, runBulkReturn, summarizeApproval } from "@/lib/databaseManagement/bulkApprove.mjs";
import { validateReturnReason, workflowErrorMessage } from "@/lib/databaseManagement/approvalUi.mjs";
import { LANGUAGE_OPTIONS, recordTypesForFilter, resolveCategoryFilter, selectableCategories } from "@/lib/databaseManagement/languageGroup.mjs";
import { formatIsoDateVi, formatViDateInput, parseViDate } from "@/lib/databaseManagement/dateVi.mjs";
import { getTotalPages, getVisibleRecordCount, presentCategory, presentRecordType, presentStatus, statusLabels as rawStatusLabels, statusToneClasses as rawStatusToneClasses } from "@/lib/databaseManagement/recordsListPresentation.mjs";
import { parseRecordListState, serializeRecordListState } from "@/lib/databaseManagement/recordsListFilters.mjs";

type Category = { id: string; parent_id?: string | null; code: string; name: string; sort_order?: number | null };
type RecordType = { id: string; category_id: string; code: string; name: string; sort_order?: number | null };
type Option = { value: string; label: string };
type Catalog = { categories?: Category[]; recordTypes?: RecordType[]; forms?: { db_form_fields?: { field_key?: string; data_type?: string; options?: Option[] }[] }[] };
type Row = { department_id?: string | null; department_name?: string | null; id: string; record_code: string; title: string; summary: string | null; status: string; visibility?: "department" | "public"; category_code?: string | null; category_name?: string | null; subcategory_name?: string | null; record_type_code?: string | null; record_type_name?: string | null; updated_at: string; total_count?: number | null; attachments?: { files: number; images: number; links: number } };
type Stats = { all: number; draft: number; pending_review: number; archived: number };
type ApprovalQueueBody = { records?: { id: string }[] };
type FilterState = ReturnType<typeof parseRecordListState>;
const statusLabels = rawStatusLabels as Record<string, string>;
const statusToneClasses = rawStatusToneClasses as Record<string, string>;
const emptyStats: Stats = { all: 0, draft: 0, pending_review: 0, archived: 0 };
const statuses = [["", "Tất cả trạng thái"], ["draft", statusLabels.draft], ["pending_review", statusLabels.pending_review], ["approved", statusLabels.approved], ["archived", statusLabels.archived]] as const;
const dateText = (value: string) => { const date = new Date(value); return Number.isNaN(date.getTime()) ? "Chưa xác định" : date.toLocaleString("vi-VN", { dateStyle: "medium", timeStyle: "short" }); };
const uniqueOptions = (items: Option[]) => [...new Map(items.map((item) => [item.value, item])).values()];
const emptyAdvanced = { status: "", visibility: "", createdFrom: "", createdTo: "", updatedFrom: "", updatedTo: "", departmentId: "", ownerId: "", createdBy: "", hasFiles: undefined, keyword: "" };
const controlClass = "mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm font-normal text-slate-900 focus:border-orange-500 focus:outline-none focus:ring-2 focus:ring-orange-100";

function DatabaseRecordsPageContent() {
  const router = useRouter(); const searchParams = useSearchParams(); const { loading, user, logout, hasPermission } = useAuth();
  const [filters, setFilters] = useState<FilterState>(() => parseRecordListState(new URLSearchParams(searchParams.toString())));
  const [quickViewId, setQuickViewId] = useState<string | null>(null);
  const [searchDraft, setSearchDraft] = useState(filters.q); const [advanced, setAdvanced] = useState(false); const [dateReset, setDateReset] = useState(0);
  const [categories, setCategories] = useState<Category[]>([]); const [recordTypes, setRecordTypes] = useState<RecordType[]>([]); const [departments, setDepartments] = useState<Option[]>([]); const [people, setPeople] = useState<Option[]>([]);
  const [rows, setRows] = useState<Row[]>([]); const [stats, setStats] = useState<Stats>(emptyStats); const [reloadKey, setReloadKey] = useState(0); const [total, setTotal] = useState(0); const [busy, setBusy] = useState(true); const [error, setError] = useState("");
  const requestConfirmation = useConfirm();
  const [approvalRunner] = useState(() => createApprovalRunner());
  const [rowsKey, setRowsKey] = useState("");
  const listKey = `${serializeRecordListState(filters)}:${reloadKey}`;
  const suggestScope = useMemo(() => { const params = serializeRecordListState({ ...filters, q: "", page: 1 }); params.delete("sort"); params.delete("sortDir"); return params; }, [filters]);
  const [approvalQueue, setApprovalQueue] = useState<{ key: string; ids: string[] }>({ key: "", ids: [] }); const [selectedIds, setSelectedIds] = useState<string[]>([]); const [approveBusy, setApproveBusy] = useState(false); const [approveProgress, setApproveProgress] = useState(""); const [approveSummary, setApproveSummary] = useState<{ count: number; issues: { code: string; reason: string }[]; kind?: "approve" | "return" } | null>(null);
  const askPrompt = usePromptDialog();
  // URL changes (including browser back/forward) are the source of truth for filters.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { const next = parseRecordListState(new URLSearchParams(searchParams.toString())); setFilters(next); setSearchDraft(next.q); }, [searchParams]);
  useEffect(() => { rememberRecordListUrl(`/database/records${searchParams.toString() ? `?${searchParams.toString()}` : ""}`); }, [searchParams]);
  const replace = useCallback((patch: Partial<FilterState>, resetPage = true) => { const next = { ...filters, ...patch, ...(resetPage ? { page: 1 } : {}) }; setFilters(next); router.replace(`/database/records?${serializeRecordListState(next)}`, { scroll: false }); }, [filters, router]);
  useEffect(() => { const timer = setTimeout(() => { if (searchDraft !== filters.q) replace({ q: searchDraft }); }, 350); return () => clearTimeout(timer); }, [searchDraft, filters.q, replace]);
  const approvableRows = !busy && rowsKey === listKey && approvalQueue.key === listKey ? approvalSelection(rows, approvalQueue.ids, filters.status) : [];
  const selectedRows = approvableRows.filter((row) => selectedIds.includes(row.id));
  // Bulk return (unapprove) is offered to users who may unapprove; each record is re-checked before it is returned.
  const returnableRows = !busy && rowsKey === listKey && hasPermission("record.sensitive.access") ? returnSelection(rows, filters.status) : [];
  const selectedReturnRows = returnableRows.filter((row) => selectedIds.includes(row.id));
  // Every row that some bulk action applies to; one selection drives both "Duyệt" and "Trả lại".
  const actionableRows = [...approvableRows, ...returnableRows];
  const selectedCount = selectedRows.length + selectedReturnRows.length;
  const allSelected = actionableRows.length > 0 && selectedCount === actionableRows.length;
  const toggleAll = () => setSelectedIds(allSelected ? [] : actionableRows.map((row) => row.id));
  const returnItems = (items: Array<{ id: string; record_code: string; title: string; updated_at: string; status: string }>) => approvalRunner(async () => {
    if (!items.length) return;
    const listed = items.slice();
    let started = false;
    setApproveBusy(true);
    try {
      const reason = await askPrompt({ title: `Trả lại ${listed.length} hồ sơ đã duyệt?`, message: "Các hồ sơ sẽ bị hủy duyệt và gửi lại người tạo để sửa. Lý do dùng chung cho tất cả hồ sơ đã chọn.", label: "Lý do trả lại", multiline: true, required: true, confirmLabel: "Trả lại" });
      if (reason === null) return;
      const invalid = validateReturnReason(reason);
      if (invalid) { setApproveSummary({ count: 0, issues: [{ code: "Lý do", reason: invalid }], kind: "return" }); return; }
      started = true;
      setApproveSummary(null);
      const result = await runBulkReturn(listed, {
        getRecord: async (id) => {
          try {
            const response = await fetch(`/api/database/records/${id}`, { cache: "no-store" });
            if (!response.ok) throw new Error("detail_failed");
            return await response.json();
          } catch { throw new Error("Không thể tải hồ sơ để kiểm tra."); }
        },
        unapprove: async (id) => {
          let response: Response;
          try { response = await fetch(`/api/database/records/${id}/workflow`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "unapprove", reason: reason.trim() }) }); }
          catch { throw new Error("Không thể kết nối để trả lại hồ sơ."); }
          const body = await response.json().catch(() => null) as { error?: string } | null;
          return { ok: response.ok, error: response.ok ? undefined : workflowErrorMessage(response.status, body?.error) };
        },
        onProgress: (current, totalCount) => setApproveProgress(`Đang trả lại ${current}/${totalCount}`),
      });
      setApproveSummary({ ...summarizeApproval(result), kind: "return" });
    } finally {
      setApproveBusy(false);
      setApproveProgress("");
      if (started) { setSelectedIds([]); setReloadKey((value) => value + 1); }
    }
  });
  const toggleSelected = (id: string) => setSelectedIds((current) => current.includes(id) ? current.filter((value) => value !== id) : [...current, id]);
  const approveItems = (items: Array<{ id: string; record_code: string; title: string; updated_at: string; status: string }>) => approvalRunner(async () => {
    if (!items.length) return;
    const listed = items.slice();
    const names = listed.slice(0, 10).map((item) => `${item.record_code} – ${item.title}`).join("; ");
    const extra = listed.length > 10 ? ` và ${listed.length - 10} hồ sơ khác` : "";
    let started = false;
    setApproveBusy(true);
    try {
      if (!await requestConfirmation({ title: `Duyệt ${listed.length} hồ sơ?`, message: `${names}${extra}. Việc duyệt sẽ thực hiện mà không mở từng hồ sơ.`, confirmLabel: "Duyệt" })) return;
      started = true;
      setApproveSummary(null);
      const result = await runBulkApproval(listed, {
        getRecord: async (id) => {
          try {
            const response = await fetch(`/api/database/records/${id}`, { cache: "no-store" });
            if (!response.ok) throw new Error("detail_failed");
            return await response.json();
          } catch { throw new Error("Không thể tải hồ sơ để kiểm tra."); }
        },
        approve: async (id) => {
          let response: Response;
          try { response = await fetch(`/api/database/records/${id}/workflow`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "approve" }) }); }
          catch { throw new Error("Không thể kết nối để duyệt hồ sơ."); }
          const body = await response.json().catch(() => null) as { error?: string; result?: { replayed?: boolean } } | null;
          return { ok: response.ok, result: body?.result, error: response.ok ? undefined : workflowErrorMessage(response.status, body?.error) };
        },
        onProgress: (current, totalCount) => setApproveProgress(`Đang duyệt ${current}/${totalCount}`),
      });
      setApproveSummary(summarizeApproval(result));
    } finally {
      setApproveBusy(false);
      setApproveProgress("");
      if (started) { setSelectedIds([]); setReloadKey((value) => value + 1); }
    }
  });
  const approvalControls = (row: Row) => actionableRows.some((item) => item.id === row.id) ? <div className="flex shrink-0 items-center gap-2" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}><input aria-label={`Chọn ${row.record_code}`} type="checkbox" checked={selectedIds.includes(row.id)} disabled={approveBusy} onChange={() => toggleSelected(row.id)} className="h-4 w-4 shrink-0 accent-orange-600" />{row.status === "pending_review" && approvableRows.some((item) => item.id === row.id) ? <button type="button" disabled={approveBusy} onClick={() => void approveItems([row])} className="inline-flex min-h-9 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-orange-700 px-3 text-xs font-semibold text-white shadow-sm hover:bg-orange-800 focus-visible:ring-2 focus-visible:ring-orange-500 focus-visible:ring-offset-1 disabled:opacity-50"><svg aria-hidden="true" viewBox="0 0 24 24" className="h-3.5 w-3.5 fill-none stroke-current" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12 5 5L20 7" /></svg>Duyệt</button> : null}</div> : null;
  // eslint-disable-next-line react-hooks/set-state-in-effect -- Clear selection whenever the URL-backed filters change.
  useEffect(() => { setSelectedIds([]); setApproveSummary(null); }, [filters]);
  // Fetching is tied to the URL-backed filter object; loading/error state is updated from the request lifecycle.
  useEffect(() => {
    if (loading || !user) return;
    const controller = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- This effect owns the record list fetch lifecycle.
    setBusy(true); setError(""); setApprovalQueue({ key: "", ids: [] });
    const params = serializeRecordListState(filters);
    params.set("includeStats", "1");
    const queueParams = new URLSearchParams(params);
    ["status", "page", "pageSize", "includeStats"].forEach((key) => queueParams.delete(key));
    queueParams.set("limit", "100"); queueParams.set("offset", "0");
    if (!filters.status || filters.status === "pending_review") {
      fetch(`/api/database/records?${queueParams}&approvalQueue=1`, { cache: "no-store", signal: controller.signal }).then(async (response) => {
        if (!response.ok) return;
        const body = await response.json() as ApprovalQueueBody;
        if (!controller.signal.aborted) setApprovalQueue({ key: listKey, ids: (body.records ?? []).map((record) => record.id) });
      }).catch(() => { if (!controller.signal.aborted) setApprovalQueue({ key: listKey, ids: [] }); });
    }
    fetch(`/api/database/records?${params}`, { cache: "no-store", signal: controller.signal }).then(async (response) => {
      const body = await response.json().catch(() => null) as { records?: Row[]; stats?: Partial<Stats>; error?: string } | null;
      if (controller.signal.aborted) return;
      if (!response.ok) throw new Error(body?.error ?? "Không thể tải hồ sơ.");
      const nextRows = body?.records ?? [];
      setRows(nextRows); setRowsKey(listKey); setTotal(getVisibleRecordCount(nextRows));
      setStats({ ...emptyStats, ...body?.stats, all: body?.stats?.all ?? getVisibleRecordCount(nextRows) });
    }).catch((caught) => {
      if (!controller.signal.aborted) { setRows([]); setTotal(0); setError(caught instanceof Error ? caught.message : "Không thể tải hồ sơ."); }
    }).finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [loading, user, hasPermission, filters, reloadKey, listKey]);
  useEffect(() => { if (loading || !user) return; fetch("/api/database/catalog", { cache: "no-store" }).then((response) => response.ok ? response.json() : null).then((catalog: Catalog | null) => { setCategories(catalog?.categories ?? []); setRecordTypes(catalog?.recordTypes ?? []); const fields = (catalog?.forms ?? []).flatMap((form) => form.db_form_fields ?? []); setDepartments(uniqueOptions(fields.filter((field) => field.data_type === "department").flatMap((field) => field.options ?? []))); setPeople(uniqueOptions(fields.filter((field) => field.data_type === "person" || field.field_key === "participants").flatMap((field) => field.options ?? []).filter((option) => /^[0-9a-f-]{36}$/i.test(option.value)))); }); }, [loading, user, hasPermission]);
  const resolved = resolveCategoryFilter(categories, filters.categoryId, filters.languageCode || null); const rootOptions = selectableCategories(categories).filter((category) => !category.parent_id).sort((left, right) => (left.sort_order ?? Number.POSITIVE_INFINITY) - (right.sort_order ?? Number.POSITIVE_INFINITY) || left.name.localeCompare(right.name));
  const types = useMemo(() => recordTypesForFilter(recordTypes, categories, filters.categoryId, filters.languageCode || null), [recordTypes, categories, filters.categoryId, filters.languageCode]);
  const recordTypeDisabled = !resolved.rootId || (resolved.mode === "language" || resolved.mode === "children") && !resolved.subId;
  const advancedCount = Object.keys(emptyAdvanced).filter((key) => key === "hasFiles" ? filters.hasFiles !== undefined : Boolean(filters[key as keyof FilterState])).length;
  const clearAdvanced = () => { setDateReset((value) => value + 1); replace(emptyAdvanced); };
  const pages = getTotalPages(total, filters.pageSize); const setField = (key: keyof FilterState, value: string | number | boolean | undefined) => replace({ [key]: value } as Partial<FilterState>);
  const chips = [["categoryId", filters.categoryId, "Nhóm"], ["recordTypeId", filters.recordTypeId, "Loại"], ["languageCode", filters.languageCode, "Tổ ngôn ngữ"], ["status", filters.status, "Trạng thái"], ["createdFrom", filters.createdFrom, "Tạo từ"], ["createdTo", filters.createdTo, "Tạo đến"], ["updatedFrom", filters.updatedFrom, "Cập nhật từ"], ["updatedTo", filters.updatedTo, "Cập nhật đến"], ["departmentId", filters.departmentId, "Đơn vị"], ["ownerId", filters.ownerId, "Phụ trách"], ["createdBy", filters.createdBy, "Người tạo"], ["keyword", filters.keyword, "Từ khóa"], ["visibility", filters.visibility, "Phạm vi"]] as const;
  const chipValue = (key: keyof FilterState, value: string) => {
    if (key === "categoryId") { const category = categories.find((item) => item.id === value); const parent = categories.find((item) => item.id === category?.parent_id); return category ? [parent?.name, category.name].filter(Boolean).join(" › ") : "Nhóm không còn khả dụng"; }
    if (key === "recordTypeId") return recordTypes.find((item) => item.id === value)?.name ?? "Loại không còn khả dụng";
    if (key === "languageCode") return LANGUAGE_OPTIONS.find((item) => item.value === value)?.label ?? "Tổ không còn khả dụng";
    if (key === "departmentId") return departments.find((item) => item.value === value)?.label ?? "Đơn vị không còn khả dụng";
    if (key === "ownerId" || key === "createdBy") return people.find((item) => item.value === value)?.label ?? "Người dùng không còn khả dụng";
    if (["createdFrom", "createdTo", "updatedFrom", "updatedTo"].includes(key)) return formatIsoDateVi(value);
    if (key === "visibility") return value === "public" ? "Tài liệu chung" : "Trong phòng";
    return key === "status" ? presentStatus(value) : value;
  };
  const removeChip = (key: keyof FilterState) => { if (key === "categoryId") replace({ categoryId: "", languageCode: "", recordTypeId: "" }); else if (key === "languageCode") replace({ languageCode: "", recordTypeId: "" }); else setField(key, ""); };
  const clear = () => { setSearchDraft(""); setDateReset((value) => value + 1); replace({ ...emptyAdvanced, q: "", categoryId: "", recordTypeId: "", languageCode: "", sort: "updated_at", sortDir: "desc" }); };
  const sort = (key: FilterState["sort"]) => replace({ sort: key, sortDir: filters.sort === key && filters.sortDir === "asc" ? "desc" : "asc" });
  if (loading || !user) return <main className="grid min-h-screen place-items-center bg-slate-50 text-sm text-slate-600">Đang tải danh sách hồ sơ…</main>;
  if (!hasPermission("record.discover")) return <main className="grid min-h-screen place-items-center bg-slate-50 p-6 text-center text-slate-700"><div><p className="text-lg font-semibold">Không có quyền truy cập</p><Link className="mt-4 inline-flex min-h-11 items-center rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white" href="/">Về trang chính</Link></div></main>;
  return <main className="min-h-screen bg-[#f5f7fa] p-3 text-slate-900 sm:p-6"><div className="mx-auto max-w-[1500px] lg:grid lg:grid-cols-[250px_1fr] lg:gap-6"><div className="mb-4 lg:mb-0"><AppNav currentPath="/database/records" userLabel={`${user.full_name} (${user.role_name})`} onLogout={logout} /></div><div className="min-w-0"><header className="mb-6 flex flex-wrap items-end justify-between gap-4"><div><p className="text-xs font-bold uppercase tracking-[0.16em] text-orange-700">Cơ sở dữ liệu / Hồ sơ</p><h1 className="mt-2 text-3xl font-bold tracking-tight text-slate-950">Danh sách hồ sơ</h1><p className="mt-2 text-sm text-slate-600">Tra cứu trong phạm vi được phân quyền; bộ lọc được lưu trên URL.</p></div>{hasPermission("record.create") ? <Link href="/database/records/new" className="inline-flex min-h-11 items-center rounded-lg bg-orange-700 px-4 py-2 text-sm font-bold text-white">+ Tạo hồ sơ</Link> : null}</header>
  {actionableRows.length ? <section aria-label="Thao tác hàng loạt" className="sticky top-2 z-20 mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-orange-200 bg-orange-50/95 p-3 shadow-sm backdrop-blur"><label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" className="h-4 w-4 accent-orange-600" checked={allSelected} ref={(element) => { if (element) element.indeterminate = selectedCount > 0 && !allSelected; }} disabled={approveBusy} onChange={toggleAll} />Chọn tất cả ({actionableRows.length})</label><span className="text-sm text-slate-600">{selectedCount ? `Đã chọn ${selectedCount} hồ sơ` : "Chưa chọn hồ sơ nào"}</span><span className="ml-auto flex flex-wrap gap-2">{approvableRows.length ? <button type="button" disabled={approveBusy || !selectedRows.length} onClick={() => void approveItems(selectedRows)} className="inline-flex min-h-9 items-center gap-1 rounded-lg px-3 text-sm font-bold text-white disabled:opacity-50 bg-orange-700 hover:bg-orange-800"><svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4 fill-none stroke-current" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12 5 5L20 7" /></svg>{`Duyệt (${selectedRows.length})`}</button> : null}{returnableRows.length ? <button type="button" disabled={approveBusy || !selectedReturnRows.length} onClick={() => void returnItems(selectedReturnRows)} title="Hủy duyệt và gửi lại người tạo để sửa, dùng một lý do chung" className="inline-flex min-h-9 items-center gap-1 rounded-lg px-3 text-sm font-bold text-white disabled:opacity-50 bg-amber-600 hover:bg-amber-700"><svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4 fill-none stroke-current" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M9 14 4 9l5-5" /><path d="M4 9h11a5 5 0 0 1 0 10h-3" /></svg>{`Trả lại (${selectedReturnRows.length})`}</button> : null}{selectedCount ? <button type="button" disabled={approveBusy} onClick={() => setSelectedIds([])} className="inline-flex min-h-9 items-center rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">Bỏ chọn</button> : null}</span></section> : null}{approveProgress ? <p role="status" className="mb-3 text-sm font-semibold">{approveProgress}</p> : null}{approveSummary ? <div role="status" className="mb-4 rounded-xl border border-slate-200 bg-white p-3 text-sm"><p className="font-semibold">{approveSummary.kind === "return" ? "Đã trả lại" : "Đã duyệt"} {approveSummary.count} hồ sơ</p>{approveSummary.issues.length ? <ul className="mt-2 list-disc pl-5">{approveSummary.issues.map((issue) => <li key={`${issue.code}-${issue.reason}`}>{issue.code}: {issue.reason}</li>)}</ul> : null}</div> : null}<section aria-label="Tổng quan hồ sơ" className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{[["Tổng hồ sơ", "all"], ["Hồ sơ nháp", "draft"], ["Chờ duyệt", "pending_review"], ["Đã lưu trữ", "archived"]].map(([label, key]) => <button type="button" key={key} onClick={() => replace({ status: key === "all" ? "" : key })} className={`min-h-28 rounded-xl border bg-white p-4 text-left shadow-sm transition hover:border-orange-300 ${filters.status === (key === "all" ? "" : key) ? "border-orange-500 ring-2 ring-orange-100" : "border-slate-200"}`}><p className="text-sm font-semibold text-slate-600">{label}</p><p className="mt-4 text-3xl font-bold">{stats[key as keyof Stats].toLocaleString("vi-VN")}</p></button>)}</section>
<MobileFilters>
  <section aria-label="Bộ lọc hồ sơ" className="mb-6 rounded-xl border border-slate-200 bg-white shadow-sm"><form onSubmit={(event) => { event.preventDefault(); replace({ q: searchDraft }); }} className="p-3 sm:p-4"><div className={`grid items-end gap-3 sm:grid-cols-2 ${resolved.mode === "language" || resolved.mode === "children" ? "lg:grid-cols-[repeat(3,minmax(0,1fr))_auto] 2xl:grid-cols-[minmax(0,1.3fr)_repeat(3,minmax(11rem,1fr))_auto]" : "lg:grid-cols-[repeat(2,minmax(0,1fr))_auto] 2xl:grid-cols-[minmax(0,1.3fr)_repeat(2,minmax(11rem,1fr))_auto]"}`}><div className="min-w-0 lg:col-span-full 2xl:col-span-1"><Field label="Tìm kiếm hồ sơ"><RecordSearchSuggest className={controlClass} value={searchDraft} onChange={setSearchDraft} onSearch={(value) => replace({ q: value })} scopeParams={suggestScope} /></Field></div><Field label="Nhóm hồ sơ"><select title={rootOptions.find((item) => item.id === resolved.rootId)?.name ?? "Tất cả nhóm"} className={controlClass} value={resolved.rootId} onChange={(event) => replace({ categoryId: event.target.value, recordTypeId: "", languageCode: "" })}><option value="">Tất cả nhóm</option>{rootOptions.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></Field>{resolved.mode === "language" ? <Field label="Tổ ngôn ngữ"><select title={LANGUAGE_OPTIONS.find((item) => item.value === resolved.subId)?.label ?? "Tất cả tổ"} className={controlClass} value={resolved.subId} onChange={(event) => replace({ categoryId: resolved.rootId, languageCode: event.target.value, recordTypeId: "" })}><option value="">Tất cả tổ</option>{LANGUAGE_OPTIONS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></Field> : resolved.mode === "children" ? <Field label="Nhóm con"><select title={resolved.subOptions.find((item: Option) => item.value === resolved.subId)?.label ?? "Tất cả nhóm con"} className={controlClass} value={resolved.subId} onChange={(event) => replace({ categoryId: event.target.value || resolved.rootId, recordTypeId: "" })}><option value="">Tất cả nhóm con</option>{resolved.subOptions.map((item: Option) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></Field> : null}<Field label="Loại hồ sơ"><select title={recordTypeDisabled ? !resolved.rootId ? "Chọn nhóm hồ sơ trước" : resolved.mode === "language" ? "Chọn tổ ngôn ngữ trước" : "Chọn nhóm con trước" : types.find((item) => item.id === filters.recordTypeId)?.name ?? "Tất cả loại"} className={controlClass} value={filters.recordTypeId} disabled={recordTypeDisabled} onChange={(event) => setField("recordTypeId", event.target.value)}><option value="">{recordTypeDisabled ? !resolved.rootId ? "Chọn nhóm hồ sơ trước" : resolved.mode === "language" ? "Chọn tổ ngôn ngữ trước" : "Chọn nhóm con trước" : "Tất cả loại"}</option>{types.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></Field><div className="flex flex-wrap items-center gap-2 lg:flex-nowrap"><button className="h-10 whitespace-nowrap rounded-lg bg-slate-900 px-3 text-sm font-bold text-white">Tìm kiếm</button><button type="button" aria-expanded={advanced} aria-controls="advanced-record-filters" onClick={() => setAdvanced((value) => !value)} className="inline-flex h-10 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-300 px-3 text-xs font-semibold"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="h-4 w-4 shrink-0"><path strokeLinecap="round" strokeLinejoin="round" d="M3 4h18l-7 8v7l-4 2v-9L3 4Z" /></svg>Lọc nâng cao{advancedCount > 0 && <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-xs">{advancedCount}</span>} <span aria-hidden="true">{advanced ? "↑" : "↓"}</span></button></div></div></form>
  {Boolean(filters.q || chips.some(([, value]) => value) || filters.hasFiles !== undefined) && <div className="flex flex-wrap items-center gap-2 border-t px-3 py-2 sm:px-4">{filters.q && <Chip label={`Tìm: ${filters.q}`} onClick={() => { setSearchDraft(""); setField("q", ""); }} />}{chips.filter(([, value]) => value).map(([key, value, label]) => <Chip key={key} label={`${label}: ${chipValue(key, String(value))}`} onClick={() => removeChip(key)} />)}{filters.hasFiles !== undefined && <Chip label={`Tệp: ${filters.hasFiles ? "Có tệp" : "Không có tệp"}`} onClick={() => setField("hasFiles", undefined)} />}<button type="button" onClick={clear} className="ml-auto text-xs font-semibold text-orange-700 hover:underline">Xóa tất cả</button></div>}
  {advanced && <Advanced key={dateReset} filters={filters} departments={departments} people={people} setField={setField} onClear={clearAdvanced} onCollapse={() => setAdvanced(false)} />}
  </section>
</MobileFilters>
  {quickViewId ? <RecordQuickView recordId={quickViewId} query={filters.q} onClose={() => setQuickViewId(null)} /> : null}
  <section className="rounded-xl border border-slate-200 bg-white shadow-sm"><div className="flex flex-wrap items-center justify-between gap-2 px-4 py-4 sm:px-5"><div><h2 className="font-bold">Hồ sơ</h2><p className="mt-1 text-xs text-slate-500">{busy ? "Đang cập nhật..." : `${total.toLocaleString("vi-VN")} hồ sơ trong phạm vi được phép`}</p></div><label className="text-xs font-semibold">Hiển thị <select value={filters.pageSize} onChange={(event) => setField("pageSize", Number(event.target.value))} className="rounded border px-2 py-1 text-sm"><option>20</option><option>50</option><option>100</option></select></label></div>
  {busy ? <LoadingState /> : error ? <ErrorState message={error} /> : !rows.length ? <EmptyState title="Không tìm thấy hồ sơ phù hợp" /> : <div className="border-t"><div className="p-4 md:hidden"><MobileCardList ariaLabel="Danh sách hồ sơ">{rows.map((row) => <MobileCard key={row.id} href={recordDetailHref(row.id, filters.q)} title={<>{row.title}<AttachmentBadges value={row.attachments} /></>} status={<MobileCardBadge tone={row.status === "approved" ? "success" : row.status === "pending_review" ? "warning" : "neutral"}>{statusLabels[row.status] ?? presentStatus(row.status)}</MobileCardBadge>} footer={<div className="flex flex-wrap items-center gap-2">{approvalControls(row)}<button type="button" onClick={() => setQuickViewId(row.id)} className="inline-flex min-h-9 items-center gap-1 whitespace-nowrap rounded-lg border border-orange-200 px-2.5 text-xs font-semibold text-orange-700 hover:bg-orange-50"><svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4 fill-none stroke-current" strokeWidth="2"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></svg>Xem nhanh</button></div>} meta={[{ label: "Mã", value: row.record_code }, { label: "Nhóm / loại", value: `${presentCategory({ code: row.category_code, name: row.category_name })}${row.subcategory_name ? ` › ${row.subcategory_name}` : ""} · ${presentRecordType({ code: row.record_type_code, name: row.record_type_name })}` }, { label: "Phòng / đơn vị", value: row.department_name ?? departments.find((item) => item.value === row.department_id)?.label ?? "Chưa xác định" }, { label: "Cập nhật", value: dateText(row.updated_at) }]} />)}</MobileCardList></div><div className="hidden overflow-x-auto mobile-table-scroll md:block"><table className="w-full min-w-[900px] text-left text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr>{actionableRows.length ? <th className="px-4 py-3"><label className="inline-flex items-center gap-2 normal-case"><input type="checkbox" aria-label="Chọn tất cả hồ sơ trên trang" className="h-4 w-4 accent-orange-600" checked={allSelected} ref={(element) => { if (element) element.indeterminate = selectedCount > 0 && !allSelected; }} disabled={approveBusy} onChange={toggleAll} />Tất cả</label></th> : null}{[["record_code", "Mã"], ["title", "Tên"], ["status", "Trạng thái"], ["updated_at", "Cập nhật"]].map(([key, label]) => <th key={key} className="px-4 py-3"><button type="button" onClick={() => sort(key as FilterState["sort"])}>{label} {filters.sort === key ? filters.sortDir === "asc" ? "↑" : "↓" : "↕"}</button></th>)}<th className="px-4 py-3">Nhóm / loại</th><th className="px-4 py-3"><span className="sr-only">Xem nhanh</span></th></tr></thead><tbody className="divide-y divide-slate-200">{rows.map((row) => <tr key={row.id} tabIndex={0} role="link" className="cursor-pointer hover:bg-orange-50" onClick={(event) => { if (!(event.target as HTMLElement).closest("button, input, a")) router.push(recordDetailHref(row.id, filters.q)); }} onKeyDown={(event) => { if (event.target === event.currentTarget && ["Enter", " "].includes(event.key)) { event.preventDefault(); router.push(recordDetailHref(row.id, filters.q)); } }}>{actionableRows.length ? <td className="whitespace-nowrap px-4 py-4">{approvalControls(row)}</td> : null}<td className="whitespace-nowrap px-4 py-4"><span className="font-mono text-xs font-semibold">{row.record_code}</span></td><td className="max-w-[320px] px-4 py-4"><p className="truncate font-semibold">{row.title}<AttachmentBadges value={row.attachments} />{row.visibility ? <span className={`ml-2 rounded-full px-2 py-0.5 align-middle text-xs font-bold ${row.visibility === "public" ? "bg-sky-100 text-sky-800" : "bg-slate-100 text-slate-600"}`}>{row.visibility === "public" ? "Chung" : "Phòng"}</span> : null}</p>{row.summary && <p className="mt-1 line-clamp-1 text-xs text-slate-500">{row.summary}</p>}</td><td className="px-4 py-4"><span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-bold ${statusToneClasses[row.status] ?? "bg-slate-100 text-slate-700"}`}>{statusLabels[row.status] ?? presentStatus(row.status)}</span></td><td className="whitespace-nowrap px-4 py-4 text-xs text-slate-500">{dateText(row.updated_at)}</td><td className="min-w-[14rem] px-4 py-4 text-slate-700">{presentCategory({ code: row.category_code, name: row.category_name })}{row.subcategory_name ? ` › ${row.subcategory_name}` : ""} · {presentRecordType({ code: row.record_type_code, name: row.record_type_name })}</td><td className="px-4 py-4 text-right"><button type="button" onClick={() => setQuickViewId(row.id)} className="inline-flex min-h-9 items-center gap-1 whitespace-nowrap rounded-lg border border-orange-200 px-2.5 text-xs font-semibold text-orange-700 hover:bg-orange-50"><svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4 fill-none stroke-current" strokeWidth="2"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></svg>Xem nhanh</button></td></tr>)}</tbody></table></div><nav className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-4"><p className="text-xs text-slate-500">{total ? `${(filters.page - 1) * filters.pageSize + 1}–${Math.min(filters.page * filters.pageSize, total)} / ${total}` : "0 / 0"}</p><div className="flex items-center gap-2"><button disabled={filters.page <= 1} onClick={() => replace({ page: filters.page - 1 }, false)} className="rounded-lg border px-3 py-2 disabled:opacity-40">Trước</button><span className="text-xs">Trang {filters.page} / {pages}</span><button disabled={filters.page >= pages} onClick={() => replace({ page: filters.page + 1 }, false)} className="rounded-lg border px-3 py-2 disabled:opacity-40">Sau</button></div></nav></div>}</section></div></div></main>;
}

function Field({ label, children }: { label: string; children: React.ReactNode }) { return <label className="grid min-w-0 gap-0 text-xs font-medium text-slate-500">{label}{children}</label>; }
function Chip({ label, onClick }: { label: string; onClick: () => void }) { return <button type="button" aria-label={`Xóa bộ lọc ${label}`} onClick={onClick} className="rounded-full bg-orange-50 px-2.5 py-1 text-xs font-semibold text-orange-800">{label} ×</button>; }
function DateField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  const [draft, setDraft] = useState({ source: value, text: formatIsoDateVi(value) });
  if (draft.source !== value) setDraft({ source: value, text: formatIsoDateVi(value) });
  const invalid = Boolean(draft.text && !parseViDate(draft.text));
  return <label className="grid min-w-0"><span className="sr-only">{label}</span><input type="text" inputMode="numeric" placeholder="dd/mm/yyyy" className={`${controlClass} min-w-0 px-1 text-xs`} value={draft.text} aria-invalid={invalid} onChange={(event) => { const text = formatViDateInput(event.target.value); const parsed = text ? parseViDate(text) : ""; setDraft({ source: parsed === null ? value : parsed, text }); if (parsed !== null) onChange(parsed); }} />{invalid && <span role="alert" className="mt-1 text-xs font-normal text-red-600">Ngày không hợp lệ (dd/mm/yyyy)</span>}</label>;
}
function DateRange({ label, from, to, onFrom, onTo }: { label: string; from: string; to: string; onFrom: (value: string) => void; onTo: (value: string) => void }) { return <fieldset className="min-w-0"><legend className="text-xs font-medium text-slate-500">{label}</legend><div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-start gap-1"><DateField label="Từ" value={from} onChange={onFrom} /><span aria-hidden="true" className="mt-1 flex h-10 items-center text-slate-400">–</span><DateField label="Đến" value={to} onChange={onTo} /></div>{from && to && from > to && <p role="alert" className="mt-1 text-xs text-red-600">Ngày bắt đầu sau ngày kết thúc</p>}</fieldset>; }
function Advanced({ filters, departments, people, setField, onClear, onCollapse }: { filters: FilterState; departments: Option[]; people: Option[]; setField: (key: keyof FilterState, value: string | boolean | undefined) => void; onClear: () => void; onCollapse: () => void }) { return <div id="advanced-record-filters" className="grid items-start gap-3 border-t border-slate-200 bg-slate-50 p-3 sm:p-4 sm:grid-cols-2 lg:grid-cols-4">
  <DateRange label="Ngày tạo" from={filters.createdFrom} to={filters.createdTo} onFrom={(value) => setField("createdFrom", value)} onTo={(value) => setField("createdTo", value)} />
  <DateRange label="Ngày cập nhật" from={filters.updatedFrom} to={filters.updatedTo} onFrom={(value) => setField("updatedFrom", value)} onTo={(value) => setField("updatedTo", value)} />
  <Field label="Trạng thái"><select className={controlClass} value={filters.status} onChange={(event) => setField("status", event.target.value)}>{statuses.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
  <Field label="Phạm vi"><select className={controlClass} value={filters.visibility ?? ""} onChange={(event) => setField("visibility", event.target.value)}><option value="">Tất cả</option><option value="department">Trong phòng</option><option value="public">Tài liệu chung</option></select></Field>
  <OptionField label="Phòng / đơn vị" value={filters.departmentId} options={departments} empty="Tất cả đơn vị" onChange={(value) => setField("departmentId", value)} />
  <OptionField label="Người phụ trách" value={filters.ownerId} options={people} empty="Tất cả người phụ trách" onChange={(value) => setField("ownerId", value)} />
  <OptionField label="Người tạo" value={filters.createdBy} options={people} empty="Tất cả người tạo" onChange={(value) => setField("createdBy", value)} />
  <Field label="Tệp đính kèm"><select className={controlClass} value={filters.hasFiles === undefined ? "" : filters.hasFiles ? "1" : "0"} onChange={(event) => setField("hasFiles", event.target.value === "" ? undefined : event.target.value === "1")}><option value="">Tất cả</option><option value="1">Có tệp</option><option value="0">Không có tệp</option></select></Field>
  <Field label="Từ khóa"><input className={controlClass} value={filters.keyword} onChange={(event) => setField("keyword", event.target.value)} placeholder="Nhập từ khóa, khớp chính xác" /></Field>
  <div className="flex flex-wrap items-end justify-end gap-2 lg:col-span-3"><button type="button" onClick={onClear} className="h-9 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-orange-700">Xóa bộ lọc nâng cao</button><button type="button" onClick={onCollapse} className="h-9 rounded-lg px-3 text-xs font-semibold text-slate-600">Thu gọn</button></div></div>; }

function OptionField({ label, value, options, empty, onChange }: { label: string; value: string; options: Option[]; empty: string; onChange: (value: string) => void }) { return <Field label={label}><select className={controlClass} value={value} onChange={(e) => onChange(e.target.value)}><option value="">{empty}</option>{options.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></Field>; }

export default function DatabaseRecordsPage() {
  return <Suspense fallback={<main className="min-h-screen bg-[#f5f7fa] p-6 text-sm text-slate-600">Đang tải danh sách hồ sơ…</main>}><DatabaseRecordsPageContent /></Suspense>;
}
