"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import AppNav from "@/components/AppNav";
import { useAuth } from "@/lib/auth";
import { useActionFeedback } from "@/components/ActionFeedbackProvider";
import { AI_FILE_KINDS, AI_FILE_KIND_LABELS, normalizeFileKinds, type AiFileKind } from "@/lib/aiAssistantPolicy.mjs";

const FILE_KIND_HINTS: Record<AiFileKind, string> = { word: ".docx, .txt", excel: ".xlsx", image: "ảnh chụp văn bản", pdf: "công văn, biên bản" };

type Row = {
  id: string;
  fullName: string;
  username: string | null;
  roleName: string;
  departmentName: string | null;
  leader: boolean;
  viaEnv: boolean;
  enabled: boolean;
  toggled: boolean;
  usage: { questions: number; drafts: number };
  costUsd: number;
  today: number;
  dailyLimit: number | null;
  effectiveLimit: number;
};
type Settings = { default_daily_limit: number; monthly_budget_usd: number | null; stop_when_over_budget: boolean; allowed_file_types?: AiFileKind[] };
const usd = (value: number) => `${value < 1 ? value.toFixed(3) : value.toFixed(2)} USD`;

/** Admin: bật/tắt Trợ lý AI cho từng nhân viên và xem lượt dùng trong tháng. */
export default function AiAssistantAdminPage() {
  const router = useRouter();
  const { loading, user } = useAuth();
  const { notify } = useActionFeedback();
  const [rows, setRows] = useState<Row[]>([]);
  const [message, setMessage] = useState("Đang tải…");
  const [search, setSearch] = useState("");
  const [onlyEnabled, setOnlyEnabled] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [form, setForm] = useState({ limit: "", budget: "", stop: false, files: [] as AiFileKind[] });
  const [monthCost, setMonthCost] = useState(0);
  const [limitsAvailable, setLimitsAvailable] = useState(true);
  const [savingSettings, setSavingSettings] = useState(false);

  const load = useCallback(async () => {
    const response = await fetch("/api/admin/ai-assistant", { cache: "no-store" });
    if (!response.ok) { setMessage(response.status === 403 ? "Chỉ Admin được quản lý Trợ lý AI." : "Không tải được danh sách."); return; }
    const data = await response.json().catch(() => null) as { users?: Row[]; settings?: Settings; monthCostUsd?: number; limitsAvailable?: boolean } | null;
    setRows(Array.isArray(data?.users) ? data.users : []);
    setMonthCost(Number(data?.monthCostUsd) || 0);
    setLimitsAvailable(data?.limitsAvailable !== false);
    if (data?.settings) {
      setSettings(data.settings);
      setForm({ limit: String(data.settings.default_daily_limit), budget: data.settings.monthly_budget_usd === null ? "" : String(data.settings.monthly_budget_usd), stop: data.settings.stop_when_over_budget, files: normalizeFileKinds(data.settings.allowed_file_types) });
    }
    setMessage("");
  }, []);

  useEffect(() => {
    if (loading) return;
    if (!user) { router.push("/login"); return; }
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
  }, [load, loading, router, user]);

  const toggle = async (row: Row, enabled: boolean) => {
    setPending(row.id);
    try {
      const response = await fetch("/api/admin/ai-assistant", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ userId: row.id, enabled }) });
      if (!response.ok) throw new Error("Không lưu được.");
      setRows((current) => current.map((item) => item.id === row.id ? { ...item, toggled: enabled, enabled: item.leader || item.viaEnv || enabled } : item));
      notify("success", `${enabled ? "Đã bật" : "Đã tắt"} Trợ lý AI cho ${row.fullName}. Người dùng tải lại trang để thấy thay đổi.`);
    } catch (error) {
      notify("error", error instanceof Error ? error.message : "Có lỗi xảy ra.");
    } finally { setPending(null); }
  };

  const saveSettings = async () => {
    const limit = Number(form.limit);
    const budget = form.budget.trim() === "" ? null : Number(form.budget.replace(",", "."));
    if (!Number.isInteger(limit) || limit < 0 || limit > 10000) { notify("error", "Lượt hỏi mặc định là số nguyên từ 0 đến 10.000."); return; }
    if (budget !== null && (!Number.isFinite(budget) || budget < 0)) { notify("error", "Ngân sách tháng là số USD không âm, để trống nếu không giới hạn."); return; }
    setSavingSettings(true);
    try {
      const response = await fetch("/api/admin/ai-assistant", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ defaultDailyLimit: limit, monthlyBudgetUsd: budget, stopWhenOverBudget: form.stop, allowedFileTypes: form.files }) });
      if (!response.ok) throw new Error(response.status === 503 ? "Chưa lưu được. Có thể máy chủ chưa cập nhật cơ sở dữ liệu cho phần hạn mức." : "Không lưu được cấu hình.");
      notify("success", "Đã lưu cài đặt Trợ lý AI.");
      await load();
    } catch (error) {
      notify("error", error instanceof Error ? error.message : "Có lỗi xảy ra.");
    } finally { setSavingSettings(false); }
  };

  const saveLimit = async (row: Row, raw: string) => {
    const value = raw.trim() === "" ? null : Number(raw);
    if (value === row.dailyLimit) return;
    if (value !== null && (!Number.isInteger(value) || value < 0 || value > 10000)) { notify("error", "Lượt/ngày là số nguyên từ 0 đến 10.000, để trống để theo mặc định."); return; }
    setPending(row.id);
    try {
      const response = await fetch("/api/admin/ai-assistant", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ userId: row.id, dailyLimit: value }) });
      if (!response.ok) throw new Error("Không lưu được hạn mức.");
      setRows((current) => current.map((item) => item.id === row.id ? { ...item, dailyLimit: value, effectiveLimit: value ?? settings?.default_daily_limit ?? item.effectiveLimit } : item));
      notify("success", value === null ? `${row.fullName} dùng theo mức mặc định.` : `${row.fullName}: ${value} lượt mỗi ngày.`);
    } catch (error) {
      notify("error", error instanceof Error ? error.message : "Có lỗi xảy ra.");
    } finally { setPending(null); }
  };

  const budget = settings?.monthly_budget_usd ?? null;
  const ratio = budget ? Math.min(1, monthCost / budget) : 0;

  const shown = useMemo(() => {
    const key = search.trim().toLocaleLowerCase("vi");
    return rows.filter((row) => (!onlyEnabled || row.enabled) && (!key || `${row.fullName} ${row.username ?? ""} ${row.departmentName ?? ""}`.toLocaleLowerCase("vi").includes(key)));
  }, [rows, search, onlyEnabled]);
  const totals = useMemo(() => rows.reduce((sum, row) => ({ enabled: sum.enabled + (row.enabled ? 1 : 0), questions: sum.questions + row.usage.questions }), { enabled: 0, questions: 0 }), [rows]);

  return <main className="mobile-page-shell min-h-screen bg-slate-50 p-3 text-slate-900 sm:p-6">
    <div className="mx-auto max-w-7xl lg:grid lg:grid-cols-[260px_1fr] lg:gap-5">
      <div className="mb-4 lg:mb-0"><AppNav currentPath="/ai-assistant-admin" userLabel={`${user?.full_name ?? ""} (${user?.role_name ?? ""})`} /></div>
      <div className="min-w-0">
        <header className="mb-4 rounded-2xl border border-orange-200 bg-white p-5 shadow-sm">
          <h1 className="text-2xl font-bold">Quản lý Trợ lý AI</h1>
          <p className="mt-1 text-sm text-slate-600">Bật Trợ lý AI cho từng nhân viên. Nhân viên chỉ tra và thao tác trên dữ liệu của chính mình; Tổng biên tập và Admin luôn có trợ lý.</p>
          <div className="mt-3 flex flex-wrap gap-3 text-sm"><span className="rounded-lg bg-orange-50 px-3 py-1.5 font-semibold text-orange-900">{totals.enabled} người đang dùng</span><span className="rounded-lg bg-slate-100 px-3 py-1.5 font-semibold text-slate-700">{totals.questions} câu hỏi trong tháng</span><span className="rounded-lg bg-slate-100 px-3 py-1.5 font-semibold text-slate-700">Chi phí ước tính tháng này: {usd(monthCost)}</span></div>
        </header>
        <section aria-labelledby="ai-limits-title" className="mb-4 rounded-2xl border bg-white p-5 shadow-sm">
          <h2 id="ai-limits-title" className="text-lg font-bold">Cài đặt AI: hạn mức, chi phí, đọc tệp</h2>
          <p className="mt-1 text-sm text-slate-600">Chi phí ước tính theo bảng giá Claude, tính từ số token mỗi câu hỏi; số thật xem trên hóa đơn Anthropic. Câu hỏi trước khi có tính năng này chưa có chi phí.</p>
          {budget ? <div className="mt-3">
            <div className="flex justify-between text-xs font-semibold text-slate-600"><span>{usd(monthCost)} / {usd(budget)}</span><span>{Math.round((monthCost / budget) * 100)}%</span></div>
            <div className="mt-1 h-2.5 overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-label="Chi phí tháng so với ngân sách" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(ratio * 100)}><div className={`h-full rounded-full ${ratio >= 1 ? "bg-red-600" : ratio >= 0.8 ? "bg-amber-500" : "bg-emerald-500"}`} style={{ width: `${ratio * 100}%` }} /></div>
            {ratio >= 1 ? <p className="mt-1 text-xs font-semibold text-red-700">Đã vượt ngân sách tháng.{settings?.stop_when_over_budget ? " Trợ lý đang tạm dừng với nhân viên (lãnh đạo vẫn dùng được)." : ""}</p> : null}
          </div> : null}
          <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
            <label className="grid gap-1 text-sm font-semibold text-slate-700">Lượt hỏi mặc định mỗi người mỗi ngày<input inputMode="numeric" value={form.limit} onChange={(event) => setForm((current) => ({ ...current, limit: event.target.value }))} className="rounded-lg border px-3 py-2 font-normal" /></label>
            <label className="grid gap-1 text-sm font-semibold text-slate-700">Ngân sách tháng (USD, để trống nếu không giới hạn)<input inputMode="decimal" value={form.budget} onChange={(event) => setForm((current) => ({ ...current, budget: event.target.value }))} placeholder="Ví dụ 50" className="rounded-lg border px-3 py-2 font-normal" /></label>
            <button type="button" disabled={savingSettings || !settings} onClick={() => void saveSettings()} className="rounded-lg bg-orange-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{savingSettings ? "Đang lưu…" : "Lưu"}</button>
          </div>
          <label className="mt-3 flex items-start gap-2 text-sm"><input type="checkbox" checked={form.stop} onChange={(event) => setForm((current) => ({ ...current, stop: event.target.checked }))} className="mt-0.5" /><span>Tạm dừng trợ lý với nhân viên khi vượt ngân sách. Tổng biên tập và Admin vẫn dùng được. Dù có chọn hay không, Admin đều nhận thông báo khi vượt.</span></label>
          <fieldset className="mt-4 rounded-xl border border-slate-200 p-3">
            <legend className="px-1 text-sm font-bold text-slate-800">Cho phép trợ lý đọc tệp</legend>
            <p className="text-sm text-slate-600">Mặc định trợ lý chỉ trò chuyện, không đọc tệp. Chọn loại tệp người dùng được đính kèm cho trợ lý đọc, rồi bấm Lưu. Đọc tệp tốn nhiều token hơn.</p>
            <div className="mt-2 flex flex-wrap gap-x-5 gap-y-2">{AI_FILE_KINDS.map((kind) => <label key={kind} className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={form.files.includes(kind)} onChange={(event) => setForm((current) => ({ ...current, files: event.target.checked ? normalizeFileKinds([...current.files, kind]) : current.files.filter((item) => item !== kind) }))} />{AI_FILE_KIND_LABELS[kind]}<span className="font-normal text-slate-500">({FILE_KIND_HINTS[kind]})</span></label>)}</div>
            {form.files.length === 0 ? <p className="mt-2 text-xs font-semibold text-slate-500">Đang tắt: trợ lý chỉ chat, nút đính kèm không hiện.</p> : null}
          </fieldset>
          <button type="button" disabled={savingSettings || !settings} onClick={() => void saveSettings()} className="mt-3 rounded-lg bg-orange-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{savingSettings ? "Đang lưu…" : "Lưu cài đặt"}</button>
          {!limitsAvailable ? <p className="mt-2 text-xs font-semibold text-amber-700">Máy chủ chưa cập nhật cơ sở dữ liệu cho phần hạn mức; đang dùng mức mặc định.</p> : null}
        </section>
        <section className="rounded-2xl border bg-white p-4 shadow-sm">
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Tìm tên, tài khoản, phòng ban" aria-label="Tìm nhân viên" className="min-w-[240px] flex-1 rounded-lg border px-3 py-2 text-sm" />
            <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={onlyEnabled} onChange={(event) => setOnlyEnabled(event.target.checked)} />Chỉ người đang dùng</label>
          </div>
          {message ? <p className="p-4 text-sm text-slate-600">{message}</p> : <div className="overflow-x-auto"><table className="w-full min-w-[980px] text-sm">
            <thead><tr className="border-b text-left text-xs uppercase tracking-wide text-slate-500"><th className="p-2">Nhân viên</th><th className="p-2">Phòng ban</th><th className="p-2">Vai trò</th><th className="p-2 text-right">Câu hỏi tháng này</th><th className="p-2 text-right">Phiếu AI soạn</th><th className="p-2 text-right">Hôm nay</th><th className="p-2 text-right">Lượt/ngày</th><th className="p-2 text-right">Chi phí tháng</th><th className="p-2 text-center">Trợ lý AI</th></tr></thead>
            <tbody>{shown.map((row) => <tr key={row.id} className="border-b last:border-0">
              <td className="p-2 font-semibold">{row.fullName}<span className="block text-xs font-normal text-slate-500">{row.username}</span></td>
              <td className="p-2">{row.departmentName ?? "—"}</td>
              <td className="p-2">{row.roleName}</td>
              <td className="p-2 text-right">{row.usage.questions}</td>
              <td className="p-2 text-right">{row.usage.drafts}</td>
              <td className="p-2 text-right">{row.today}</td>
              <td className="p-2 text-right"><input key={`${row.id}-${row.dailyLimit ?? "d"}`} defaultValue={row.dailyLimit ?? ""} placeholder={String(row.effectiveLimit)} inputMode="numeric" disabled={pending === row.id || !limitsAvailable} aria-label={`Lượt hỏi mỗi ngày của ${row.fullName}, để trống để theo mặc định`} title="Để trống để theo mức mặc định" onBlur={(event) => void saveLimit(row, event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }} className="w-20 rounded-md border px-2 py-1 text-right" /></td>
              <td className="p-2 text-right">{usd(row.costUsd)}</td>
              <td className="p-2 text-center">{row.leader ? <span className="text-xs font-semibold text-slate-500">Luôn bật (lãnh đạo)</span> : row.enabled ? <span className="text-xs font-semibold text-slate-500" title="Muốn tắt riêng một người, đặt Lượt/ngày bằng 0">Bật cho mọi nhân viên</span> : row.viaEnv ? <span className="text-xs font-semibold text-slate-500">Bật trong cấu hình máy chủ</span> : <label className="inline-flex cursor-pointer items-center gap-2"><input type="checkbox" role="switch" aria-label={`Trợ lý AI cho ${row.fullName}`} checked={row.toggled} disabled={pending === row.id} onChange={(event) => void toggle(row, event.target.checked)} className="h-4 w-4" /><span className="text-xs font-semibold">{row.toggled ? "Bật" : "Tắt"}</span></label>}</td>
            </tr>)}</tbody>
          </table></div>}
        </section>
      </div>
    </div>
  </main>;
}
