"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import AppNav from "@/components/AppNav";
import { useAuth } from "@/lib/auth";
import { useActionFeedback } from "@/components/ActionFeedbackProvider";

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
};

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

  const load = useCallback(async () => {
    const response = await fetch("/api/admin/ai-assistant", { cache: "no-store" });
    if (!response.ok) { setMessage(response.status === 403 ? "Chỉ Admin được quản lý Trợ lý AI." : "Không tải được danh sách."); return; }
    const data = await response.json().catch(() => null) as { users?: Row[] } | null;
    setRows(Array.isArray(data?.users) ? data.users : []);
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
          <div className="mt-3 flex flex-wrap gap-3 text-sm"><span className="rounded-lg bg-orange-50 px-3 py-1.5 font-semibold text-orange-900">{totals.enabled} người đang dùng</span><span className="rounded-lg bg-slate-100 px-3 py-1.5 font-semibold text-slate-700">{totals.questions} câu hỏi trong tháng</span></div>
        </header>
        <section className="rounded-2xl border bg-white p-4 shadow-sm">
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Tìm tên, tài khoản, phòng ban" aria-label="Tìm nhân viên" className="min-w-[240px] flex-1 rounded-lg border px-3 py-2 text-sm" />
            <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={onlyEnabled} onChange={(event) => setOnlyEnabled(event.target.checked)} />Chỉ người đang dùng</label>
          </div>
          {message ? <p className="p-4 text-sm text-slate-600">{message}</p> : <div className="overflow-x-auto"><table className="w-full min-w-[720px] text-sm">
            <thead><tr className="border-b text-left text-xs uppercase tracking-wide text-slate-500"><th className="p-2">Nhân viên</th><th className="p-2">Phòng ban</th><th className="p-2">Vai trò</th><th className="p-2 text-right">Câu hỏi tháng này</th><th className="p-2 text-right">Phiếu AI soạn</th><th className="p-2 text-center">Trợ lý AI</th></tr></thead>
            <tbody>{shown.map((row) => <tr key={row.id} className="border-b last:border-0">
              <td className="p-2 font-semibold">{row.fullName}<span className="block text-xs font-normal text-slate-500">{row.username}</span></td>
              <td className="p-2">{row.departmentName ?? "—"}</td>
              <td className="p-2">{row.roleName}</td>
              <td className="p-2 text-right">{row.usage.questions}</td>
              <td className="p-2 text-right">{row.usage.drafts}</td>
              <td className="p-2 text-center">{row.leader ? <span className="text-xs font-semibold text-slate-500">Luôn bật (lãnh đạo)</span> : row.viaEnv ? <span className="text-xs font-semibold text-slate-500">Bật trong cấu hình máy chủ</span> : <label className="inline-flex cursor-pointer items-center gap-2"><input type="checkbox" role="switch" aria-label={`Trợ lý AI cho ${row.fullName}`} checked={row.toggled} disabled={pending === row.id} onChange={(event) => void toggle(row, event.target.checked)} className="h-4 w-4" /><span className="text-xs font-semibold">{row.toggled ? "Bật" : "Tắt"}</span></label>}</td>
            </tr>)}</tbody>
          </table></div>}
        </section>
      </div>
    </div>
  </main>;
}
