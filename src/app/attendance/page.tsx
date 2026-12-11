"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import MobileFilters from "@/components/MobileFilters";
import AppNav from "@/components/AppNav";
import { useAuth } from "@/lib/auth";
import { defaultLeaveRequestFilters, monthRange } from "@/lib/leaveRequestFilters.mjs";
import { formatLeaveDays, leaveCalendarDays, leaveDurationDays } from "@/lib/leaveDuration.mjs";
import { attendanceDetailsForEmployee } from "@/lib/attendanceSummaryDetails.mjs";
import { isAttendanceListedStaff } from "@/lib/attendanceVisibility.mjs";
import { canEditCreatorMutation, leaveLifecycleState } from "@/lib/creatorMutationPolicy.mjs";
import AttendanceMonthGrid from "@/components/attendance/AttendanceMonthGrid";
import AttendanceAnomalyReview from "@/components/attendance/AttendanceAnomalyReview";
import MobileCardList, { MobileCard, MobileCardBadge } from "@/components/mobile/MobileCardList";
import { useConfirm, usePromptDialog } from "@/components/ConfirmDialog";
import { LoadingState } from "@/components/ui/StateViews";

type AttendanceRow = {
  id: string;
  user_id: string;
  work_date: string;
  check_in: string | null;
  check_out: string | null;
  note: string | null;
  status: string | null;
  late_exception?: string | null;
  late_exception_status?: "pending" | "approved" | "rejected" | null;
  admin_note?: string | null;
  admin_note_at?: string | null;
  workday_adjustment?: { workday: number; reason: string } | null;
  has_attendance_log?: boolean;
  workday?: number;
  attendance_sources?: { leave?: boolean; business?: boolean; event?: boolean; online?: boolean };
  day_status?: { code: string; symbol: string; label: string; workday: number };
  staff_users?: { full_name: string } | null;
};

type LeaveRequest = {
  id: string;
  requester_id: string;
  start_date: string;
  end_date: string;
  start_period: string;
  end_period: string;
  leave_type: string;
  reason: string;
  status: "pending" | "approved" | "rejected" | "cancelled";
  review_note?: string | null;
  reviewed_at?: string | null;
  reviewer?: { full_name: string } | null;
  requester?: { full_name: string } | null;
};

type SyncRequest = {
  id: string;
  status: "pending" | "running" | "completing" | "succeeded" | "failed";
  requested_at: string;
  completed_at: string | null;
  result?: { punches_received?: number; matched_users?: number; daily_logs?: number; inserted_count?: number; duplicate_skipped_count?: number } | null;
  error?: string | null;
};

const attendanceStatusLabel: Record<string, string> = {
  present: "Có mặt",
  absent: "Vắng",
  late: "Đi trễ",
  leave: "Nghỉ / Công tác",
  forgot_card: "Quên thẻ",
  forgot_swipe: "Quên quẹt thẻ",
};

const leaveTypeLabel: Record<string, string> = {
  annual: "Nghỉ phép năm",
  sick: "Nghỉ ốm",
  unpaid: "Nghỉ không lương",
  personal: "Nghỉ việc riêng",
  business: "Công tác/Sự kiện",
};

const toDateInput = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const today = toDateInput();

const leaveItemDays = (item: Pick<LeaveRequest, "start_date" | "end_date" | "start_period" | "end_period">) => leaveDurationDays(item.start_date, item.end_date, item.start_period, item.end_period);
// Cấp duyệt vẫn theo số ngày lịch, khớp với ngưỡng 3 ngày trong CSDL.
const leaveNeedsChiefApproval = (item: Pick<LeaveRequest, "start_date" | "end_date">) => leaveCalendarDays(item.start_date, item.end_date) >= 3;

const leavePeriodLabel = (item: Pick<LeaveRequest, "start_date" | "end_date" | "start_period" | "end_period">) => {
  return `${item.start_date} → ${item.end_date} · ${formatLeaveDays(leaveItemDays(item))} ngày`;
};

const selectedRange = (date: string, period: "day" | "week" | "month") => {
  const anchor = new Date(`${date}T12:00:00Z`);
  if (period === "day") return { start: date, end: date };
  if (period === "month") {
    const start = `${date.slice(0, 7)}-01`;
    const end = new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() + 1, 0, 12)).toISOString().slice(0, 10);
    return { start, end };
  }
  const day = anchor.getUTCDay();
  const start = new Date(anchor);
  start.setUTCDate(start.getUTCDate() + (day === 0 ? -6 : 1 - day));
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 6);
  return { start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10) };
};
const monthEnd = (date: string) => new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)), 0, 12)).toISOString().slice(0, 10);

const formatAttendanceDate = (value?: string | null) => {
  if (!value) return "-";
  const [year, month, day] = value.split("-");
  return year && month && day ? `${day}/${month}/${year}` : value;
};

const weekdayLabel = (value: string) => new Intl.DateTimeFormat("vi-VN", { weekday: "long", timeZone: "UTC" }).format(new Date(`${value}T12:00:00Z`));

function AttendancePageContent() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { loading: authLoading, user, logout, canAccessModule } = useAuth();
  const requestConfirmation = useConfirm();
  const promptDialog = usePromptDialog();

  const [rows, setRows] = useState<AttendanceRow[]>([]);
  const [monthlyRows, setMonthlyRows] = useState<AttendanceRow[]>([]);
  const [grid, setGrid] = useState<{ days: string[]; rows: Array<{ staffId: string; name: string; departmentName: string; cells: Array<{ date: string; code: string; symbol: string; label: string; workday: number }>; totalWorkday: number }> } | null>(null);
  const [view, setView] = useState<"list" | "grid">(searchParams.get("view") === "grid" ? "grid" : "list");
  const [staffFilter, setStaffFilter] = useState(searchParams.get("staffId") ?? "");
  const [staffQuery, setStaffQuery] = useState("");
  const [departmentFilter, setDepartmentFilter] = useState(searchParams.get("departmentId") ?? "");
  const [statusFilter, setStatusFilter] = useState(searchParams.get("status") ?? "");
  const [filterOptions, setFilterOptions] = useState<{ staff: Array<{ id: string; full_name: string; department_id: string | null; department_name: string | null }>; departments: Array<{ id: string; name: string }> }>({ staff: [], departments: [] });
  const [selectedDate, setSelectedDate] = useState(toDateInput());
  const [period, setPeriod] = useState<"day" | "week" | "month">("day");
  const [recentOffset, setRecentOffset] = useState(0);
  const [recentRows, setRecentRows] = useState<AttendanceRow[]>([]);
  const [recentLoading, setRecentLoading] = useState(false);
  const [message, setMessage] = useState("Đang tải dữ liệu chấm công…");
  const [syncRequests, setSyncRequests] = useState<SyncRequest[]>([]);
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncMessage, setSyncMessage] = useState("");
  const [leaveRequests, setLeaveRequests] = useState<LeaveRequest[]>([]);
  const [leaveApprovals, setLeaveApprovals] = useState<LeaveRequest[]>([]);
  const [leaveManagement, setLeaveManagement] = useState<LeaveRequest[]>([]);
  const [leaveForm, setLeaveForm] = useState({ startDate: selectedDate, endDate: selectedDate, startPeriod: "full", endPeriod: "full", leaveType: "annual", reason: "" });
  const [leaveBusy, setLeaveBusy] = useState(false);
  const [leaveModalOpen, setLeaveModalOpen] = useState(false);
  const [editingLeaveId, setEditingLeaveId] = useState<string | null>(null);
  const [leaveError, setLeaveError] = useState("");
  const [lateExceptionRow, setLateExceptionRow] = useState<AttendanceRow | null>(null);
  const [lateExceptionNote, setLateExceptionNote] = useState("");
  const [lateExceptionBusy, setLateExceptionBusy] = useState(false);
  const [lateExceptionError, setLateExceptionError] = useState("");
  const [reviewableLateExceptionIds, setReviewableLateExceptionIds] = useState<string[]>([]);
  const [adminNoteRow, setAdminNoteRow] = useState<AttendanceRow | null>(null);
  const [adminNoteText, setAdminNoteText] = useState("");
  const [adminNoteBusy, setAdminNoteBusy] = useState(false);
  const [adminNoteError, setAdminNoteError] = useState("");
  const [adjustmentRow, setAdjustmentRow] = useState<AttendanceRow | null>(null);
  const [adjustmentWorkday, setAdjustmentWorkday] = useState("1");
  const [adjustmentReason, setAdjustmentReason] = useState("");
  const [adjustmentBusy, setAdjustmentBusy] = useState(false);
  const [adjustmentError, setAdjustmentError] = useState("");
  const initialLeaveFilters = useMemo(() => defaultLeaveRequestFilters(), []);
  const [leaveTimeScope, setLeaveTimeScope] = useState<"month" | "all">(initialLeaveFilters.timeScope as "month" | "all");
  const [leaveMonth, setLeaveMonth] = useState(initialLeaveFilters.month);
  const [leaveStatus, setLeaveStatus] = useState<"all" | "pending" | "approved" | "rejected" | "cancelled">(initialLeaveFilters.status as "all" | "pending" | "approved" | "rejected" | "cancelled");
  const [selectedSummaryEmployee, setSelectedSummaryEmployee] = useState<{ userId: string; name: string } | null>(null);
  const [selectedAttendanceRow, setSelectedAttendanceRow] = useState<AttendanceRow | null>(null);
  const [anomalyReviewOpen, setAnomalyReviewOpen] = useState(false);
  const appendAdminNoteQuickText = (value: string) => setAdminNoteText((current) => current.trim() ? `${current.trim()}; ${value}` : value);
  const [attendanceAccess, setAttendanceAccess] = useState<{ orgScope: "all" | "department" | null; canManage: boolean }>({ orgScope: null, canManage: false });
  const attendanceRequestSequence = useRef<number>(0);
  const skipNextAttendanceEffect = useRef(false);
  const userOrgScope = user?.rbacPermissionScopes?.["attendance.view_all"]?.includes("all")
    ? "all" as const
    : user?.rbacPermissionScopes?.["attendance.view_all"]?.includes("department")
      ? "department" as const
      : null;
  const effectiveOrgScope = attendanceAccess.orgScope ?? userOrgScope;
  const effectiveCanManage = attendanceAccess.canManage || user?.rbacPermissions?.includes("attendance.manage") === true;
  const isOrganizationView = pathname === "/attendance" && effectiveOrgScope !== null;
  const canQuickReport = !!user?.rbacPermissions?.includes("task.quick_report.create");

  useEffect(() => {
    if (!staffFilter || !filterOptions.staff.length) return;
    const selected = filterOptions.staff.find((item) => item.id === staffFilter);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Synchronize the visible staff label with the URL-selected staff record.
    if (selected) setStaffQuery(selected.full_name);
  }, [filterOptions.staff, staffFilter]);

  const canMutateLeave = (item: LeaveRequest) => canEditCreatorMutation({
    actorId: user?.id,
    createdBy: item.requester_id,
    isAdmin: false,
    state: leaveLifecycleState(item.status),
  });

  const loadSyncStatus = useCallback(async () => {
    if (!isOrganizationView) return;
    const response = await fetch("/api/attendance/sync/status", { cache: "no-store" });
    const payload = await response.json().catch(() => null) as { requests?: SyncRequest[] } | null;
    if (response.ok && payload) {
      const requests = payload.requests ?? [];
      setSyncRequests(requests);
      const latest = requests[0];
      if (latest?.status === "succeeded" && latest.result) {
        setSyncMessage(`Đồng bộ xong: ${latest.result.punches_received ?? 0} lượt chấm, ${latest.result.matched_users ?? 0} nhân sự khớp, ${latest.result.daily_logs ?? 0} ngày công.`);
      } else if (latest?.status === "failed") {
        setSyncMessage(`Đồng bộ thất bại: ${latest.error ?? "Không rõ nguyên nhân"}`);
      } else if (latest?.status === "completing") {
        setSyncMessage("Đang chốt dữ liệu chấm công...");
      } else if (latest?.status === "running") {
        setSyncMessage("Đang đọc dữ liệu từ máy chấm công...");
      } else if (latest?.status === "pending") {
        setSyncMessage("Đang chờ máy Windows xử lý...");
      }
    }
  }, [isOrganizationView]);

  const requestSync = async () => {
    const range = selectedRange(selectedDate, period);
    setSyncBusy(true);
    setSyncMessage("Đang gửi yêu cầu tới máy đồng bộ...");
    try {
      const response = await fetch("/api/attendance/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          device_id: "wise-eye-on-39-machine-1",
          period,
          range_start: range.start,
          range_end: range.end,
        }),
      });
      if (!response.ok) throw new Error();
      setSyncMessage("Đã xếp hàng. Máy Windows sẽ đọc Wise Eye và cập nhật dữ liệu trong ít phút.");
      await loadSyncStatus();
    } catch {
      setSyncMessage("Chưa tạo được yêu cầu đồng bộ. Vui lòng thử lại.");
    } finally {
      setSyncBusy(false);
    }
  };

  const loadAttendance = useCallback(async (overrides: Partial<{ staffFilter: string; departmentFilter: string; statusFilter: string; recentOffset: number }> = {}) => {
    const requestSequence = ++attendanceRequestSequence.current;
    const effectiveStaffFilter = overrides.staffFilter ?? staffFilter;
    const effectiveDepartmentFilter = overrides.departmentFilter ?? departmentFilter;
    const effectiveStatusFilter = overrides.statusFilter ?? statusFilter;
    const effectiveRecentOffset = overrides.recentOffset ?? recentOffset;
    const scope = isOrganizationView ? "organization" : "personal";
    const recentMode = period === "day";
    const filterQuery = new URLSearchParams();
    if (isOrganizationView && effectiveStaffFilter) filterQuery.set("staffId", effectiveStaffFilter);
    if (isOrganizationView && effectiveDepartmentFilter) filterQuery.set("departmentId", effectiveDepartmentFilter);
    if (isOrganizationView && effectiveStatusFilter) filterQuery.set("status", effectiveStatusFilter);
    const filterSuffix = filterQuery.toString() ? `&${filterQuery.toString()}` : "";
    setMessage("Đang tải dữ liệu chấm công…");
    const response = await fetch(`/api/attendance?date=${encodeURIComponent(selectedDate)}&period=${period}&scope=${scope}&recent=${recentMode ? "1" : "0"}&offset=${effectiveRecentOffset}&limit=10${filterSuffix}`, {
      cache: "no-store",
    });
    const payload = await response.json().catch(() => null) as {
      rows?: AttendanceRow[];
      monthlyRows?: AttendanceRow[];
      message?: string;
      orgScope?: "all" | "department" | null;
      canManage?: boolean;
      reviewableLateExceptionIds?: string[];
      grid?: { days: string[]; rows: Array<{ staffId: string; name: string; departmentName: string; cells: Array<{ date: string; code: string; symbol: string; label: string; workday: number }>; totalWorkday: number }> };
      filterOptions?: typeof filterOptions;
    } | null;
    if (requestSequence !== attendanceRequestSequence.current) return;
    if (!response.ok || !payload) {
      setRows([]);
      setRecentRows([]);
      setMonthlyRows([]);
      setMessage("⚠️ Chưa tải được dữ liệu chấm công.");
      setRecentLoading(false);
      return;
    }
    const dayList = payload.rows ?? [];
    setRows(dayList);
    setRecentRows((current) => !recentMode || effectiveRecentOffset === 0 ? dayList : [...current, ...dayList.filter((row) => !current.some((item) => item.id === row.id))]);
    setMonthlyRows(payload.monthlyRows ?? []);
    setGrid(payload.grid ?? null);
    if (payload.filterOptions) setFilterOptions(payload.filterOptions);
    setAttendanceAccess({ orgScope: payload.orgScope ?? null, canManage: payload.canManage === true });
    setReviewableLateExceptionIds(payload.reviewableLateExceptionIds ?? []);
    setMessage(`✅ ${payload.message ?? `Đã tải ${dayList.length} bản ghi.`}`);
    setRecentLoading(false);
  }, [departmentFilter, isOrganizationView, period, recentOffset, selectedDate, staffFilter, statusFilter]);

  const refreshAfterFilterChange = (filters: Partial<{ staffFilter: string; departmentFilter: string; statusFilter: string }>) => {
    skipNextAttendanceEffect.current = true;
    setRecentOffset(0);
    setRecentRows([]);
    void loadAttendance({ ...filters, recentOffset: 0 });
  };

  const changeDepartmentFilter = (nextDepartment: string) => {
    const nextStaff = filterOptions.staff.find((item) => item.id === staffFilter);
    if (nextStaff && nextDepartment && nextStaff.department_id !== nextDepartment) {
      setDepartmentFilter(nextDepartment); setStaffFilter(""); setStaffQuery("");
      updateQuery({ staffId: "", departmentId: nextDepartment });
      refreshAfterFilterChange({ staffFilter: "", departmentFilter: nextDepartment });
      return;
    }
    setDepartmentFilter(nextDepartment);
    updateQuery({ departmentId: nextDepartment });
    refreshAfterFilterChange({ departmentFilter: nextDepartment });
  };

  const updateQuery = (updates: Record<string, string>) => {
    const next = new URLSearchParams(searchParams.toString());
    Object.entries(updates).forEach(([key, value]) => value ? next.set(key, value) : next.delete(key));
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  };

  const loadOlderAttendance = async () => {
    setRecentLoading(true);
    setRecentOffset((value) => value + 10);
  };

  const loadLeaveRequests = useCallback(async () => {
    const range = selectedRange(selectedDate, period);
    const leaveRange = leaveTimeScope === "month" ? monthRange(leaveMonth) : null;
    if (leaveTimeScope === "month" && !leaveRange) return;
    const approvalRange = leaveRange ?? range;
    const params = new URLSearchParams({ from: approvalRange.start, to: approvalRange.end, mineScope: leaveTimeScope, mineStatus: leaveStatus });
    if (leaveRange) { params.set("mineFrom", leaveRange.start); params.set("mineTo", leaveRange.end); params.set("mineMonth", leaveMonth); }
    const response = await fetch(`/api/leave-requests?${params.toString()}`, { cache: "no-store" });
    const payload = await response.json().catch(() => null) as { mine?: LeaveRequest[]; approvals?: LeaveRequest[]; management?: LeaveRequest[] } | null;
    if (response.ok && payload) { setLeaveRequests(payload.mine ?? []); setLeaveApprovals(payload.approvals ?? []); setLeaveManagement(payload.management ?? []); }
  }, [leaveMonth, leaveStatus, leaveTimeScope, period, selectedDate]);

  const submitLeave = async (event: React.FormEvent) => {
    event.preventDefault();
    if (leaveForm.endDate < leaveForm.startDate) return setLeaveError("Ngày kết thúc không được trước ngày bắt đầu.");
    setLeaveBusy(true); setLeaveError("");
    try {
      const response = await fetch("/api/leave-requests", { method: editingLeaveId ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(editingLeaveId ? { ...leaveForm, id: editingLeaveId, action: "edit" } : leaveForm) });
      if (!response.ok) throw new Error("Chưa gửi được đơn. Vui lòng kiểm tra khoảng ngày và thử lại.");
      setLeaveForm((current) => ({ ...current, reason: "" })); setEditingLeaveId(null); await loadLeaveRequests();
      setLeaveModalOpen(false);
    } catch (error) { setLeaveError(error instanceof Error ? error.message : "Chưa gửi được đơn."); }
    finally { setLeaveBusy(false); }
  };


  const submitLateException = async (event: React.FormEvent) => {
    event.preventDefault();
    const note = lateExceptionNote.trim();
    const targetRow = lateExceptionRow ?? selectedAttendanceRow;
    if (!targetRow || note.length < 3) {
      setLateExceptionError("Vui lòng nhập ghi chú từ 3 ký tự.");
      return;
    }
    setLateExceptionBusy(true); setLateExceptionError("");
    try {
      const response = await fetch("/api/attendance", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ workDate: targetRow.work_date, note }) });
      if (!response.ok) throw new Error("Chưa ghi nhận được ngoại lệ. Vui lòng tải lại và thử lại.");
      setLateExceptionRow(null); setLateExceptionNote(""); await loadAttendance();
    } catch (error) { setLateExceptionError(error instanceof Error ? error.message : "Chưa ghi nhận được ngoại lệ."); }
    finally { setLateExceptionBusy(false); }
  };

  const submitAdminNote = async (event: React.FormEvent) => {
    event.preventDefault();
    const note = adminNoteText.trim();
    const targetRow = adminNoteRow ?? selectedAttendanceRow;
    if (!targetRow || note.length < 3) {
      setAdminNoteError("Vui lòng nhập ghi chú từ 3 ký tự.");
      return;
    }
    setAdminNoteBusy(true); setAdminNoteError("");
    try {
      const response = await fetch("/api/attendance", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: targetRow.user_id, workDate: targetRow.work_date, note }),
      });
      if (!response.ok) throw new Error("Chưa lưu được ghi chú Admin. Vui lòng thử lại.");
      setAdminNoteRow(null); setAdminNoteText("");
      await loadAttendance();
    } catch (error) {
      setAdminNoteError(error instanceof Error ? error.message : "Chưa lưu được ghi chú Admin.");
    } finally { setAdminNoteBusy(false); }
  };

  const submitAdjustment = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!adjustmentRow || adjustmentReason.trim().length < 3) { setAdjustmentError("Vui lòng nhập lý do từ 3 ký tự."); return; }
    setAdjustmentBusy(true); setAdjustmentError("");
    try {
      const response = await fetch("/api/attendance/workday-adjustment", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ userId: adjustmentRow.user_id, workDate: adjustmentRow.work_date, workday: Number(adjustmentWorkday), reason: adjustmentReason.trim() }) });
      if (!response.ok) throw new Error("Chưa lưu được điều chỉnh công.");
      setAdjustmentRow(null); await loadAttendance();
    } catch (error) { setAdjustmentError(error instanceof Error ? error.message : "Chưa lưu được điều chỉnh công."); }
    finally { setAdjustmentBusy(false); }
  };

  const deleteAdjustment = async () => {
    if (!adjustmentRow) return;
    setAdjustmentBusy(true); setAdjustmentError("");
    try {
      const response = await fetch("/api/attendance/workday-adjustment", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ userId: adjustmentRow.user_id, workDate: adjustmentRow.work_date }) });
      if (!response.ok) throw new Error("Chưa xóa được điều chỉnh công.");
      setAdjustmentRow(null); await loadAttendance();
    } catch (error) { setAdjustmentError(error instanceof Error ? error.message : "Chưa xóa được điều chỉnh công."); }
    finally { setAdjustmentBusy(false); }
  };

  const reviewLateException = async (row: AttendanceRow, decision: "approved" | "rejected") => {
    const note = decision === "rejected" ? (await promptDialog({ title: "Nhập lý do từ chối", label: "Lý do", required: true, multiline: true }) ?? "").trim() : "";
    if (decision === "rejected" && note.length < 3) return;
    setLateExceptionBusy(true);
    try {
      const response = await fetch("/api/attendance/late-exception", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ logId: row.id, decision, note }) });
      if (!response.ok) throw new Error("Chưa xử lý được ngoại lệ.");
      await loadAttendance();
    } catch (error) { setLateExceptionError(error instanceof Error ? error.message : "Chưa xử lý được ngoại lệ."); }
    finally { setLateExceptionBusy(false); }
  };

  const cancelLeave = async (request: LeaveRequest) => {
    if (!await requestConfirmation({ title: "Hủy đơn nghỉ / công tác này?", tone: "danger" })) return;
    setLeaveBusy(true);
    try {
      const response = await fetch("/api/leave-requests", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: request.id, action: "cancel" }) });
      if (!response.ok) throw new Error("Chưa hủy được đơn. Vui lòng tải lại và thử lại.");
      await loadLeaveRequests();
      await loadAttendance();
    } catch (error) {
      setLeaveError(error instanceof Error ? error.message : "Chưa hủy được đơn.");
    } finally { setLeaveBusy(false); }
  };

  const reviewLeave = async (request: LeaveRequest, action: "approve" | "reject") => {
    const note = action === "reject" ? (await promptDialog({ title: "Nhập lý do từ chối", label: "Lý do", required: true, multiline: true }) ?? "").trim() : "";
    if (action === "reject" && note.length < 3) return;
    setLeaveBusy(true);
    try {
      const response = await fetch("/api/leave-requests", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: request.id, action, note }) });
      if (!response.ok) throw new Error("Chưa cập nhật được đơn. Vui lòng tải lại và thử lại.");
      await loadLeaveRequests();
      await loadAttendance();
    } catch (error) {
      setLeaveError(error instanceof Error ? error.message : "Chưa cập nhật được đơn.");
    } finally { setLeaveBusy(false); }
  };

  useEffect(() => {
    if (authLoading) return;
    if (!user) return void router.push("/login");
    if (pathname === "/attendance" && !effectiveOrgScope) return void router.push("/my-attendance");
    if (!canAccessModule("hr")) return void router.push("/");
    // eslint-disable-next-line react-hooks/set-state-in-effect -- This effect owns the authenticated attendance data fetch lifecycle.
    void loadLeaveRequests();
    if (skipNextAttendanceEffect.current) {
      skipNextAttendanceEffect.current = false;
      return;
    }
    const t = setTimeout(() => {
      void loadAttendance();
    }, 0);
    return () => clearTimeout(t);
  }, [authLoading, user, canAccessModule, router, selectedDate, pathname, isOrganizationView, effectiveOrgScope, loadAttendance, loadLeaveRequests]);

  useEffect(() => {
    if (!user) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- This effect owns the authenticated attendance data fetch lifecycle.
    if (isOrganizationView) void loadSyncStatus();
    const interval = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      void loadAttendance();
      if (isOrganizationView) void loadSyncStatus();
    }, 5000);
    return () => window.clearInterval(interval);
  }, [user, isOrganizationView, loadAttendance, loadSyncStatus]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Reset pagination when the server-backed filter range changes.
    setRecentOffset(0);
    setRecentRows([]);
  }, [selectedDate, period, isOrganizationView]);

  useEffect(() => {
    if (!selectedSummaryEmployee) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") { setSelectedSummaryEmployee(null); setSelectedAttendanceRow(null); }
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [selectedSummaryEmployee]);

  const stats = useMemo(() => {
    const total = rows.filter((r) => r.has_attendance_log !== false).length;
    const checkedIn = rows.filter((r) => r.has_attendance_log !== false && !!r.check_in).length;
    const checkedOut = rows.filter((r) => r.has_attendance_log !== false && !!r.check_out).length;
    return { total, checkedIn, checkedOut };
  }, [rows]);

  const monthlySummary = useMemo(() => {
    // Nghỉ phép nửa ngày (½P) tính 0,5 ngày nghỉ có phép; nếu buổi còn lại có chấm công thì tính thêm 0,5 ngày có công.
    const map = new Map<string, { name: string; presentDays: Map<string, number>; leaveWithPermission: Map<string, number>; leaveWithoutPermission: Set<string>; businessDays: Set<string> }>();
    const sumDays = (days: Map<string, number>) => Array.from(days.values()).reduce((total, value) => total + value, 0);

    monthlyRows.forEach((r) => {
      const key = r.user_id;
      const name = r.staff_users?.full_name ?? "-";
      if (!map.has(key)) map.set(key, { name, presentDays: new Map<string, number>(), leaveWithPermission: new Map<string, number>(), leaveWithoutPermission: new Set<string>(), businessDays: new Set<string>() });
      const current = map.get(key)!;
      const halfLeave = r.day_status?.code === "leave_half";
      if (r.attendance_sources?.business) current.businessDays.add(r.work_date);
      if (r.attendance_sources?.leave) {
        current.leaveWithPermission.set(r.work_date, halfLeave ? 0.5 : 1);
        if (halfLeave && r.has_attendance_log !== false && !!r.check_in) current.presentDays.set(r.work_date, 0.5);
      }
      else if (r.has_attendance_log !== false && r.status === "absent") current.leaveWithoutPermission.add(r.work_date);
      if (!r.attendance_sources?.business && !r.attendance_sources?.leave && r.workday === 1) current.presentDays.set(r.work_date, 1);
    });

    return Array.from(map.entries())
      .map(([userId, v]) => ({
        userId,
        name: v.name,
        daysPresent: sumDays(v.presentDays),
        leaveWithPermission: sumDays(v.leaveWithPermission),
        leaveWithoutPermission: v.leaveWithoutPermission.size,
        businessDays: v.businessDays.size,
      }))
      .sort((a, b) => a.name.localeCompare(b.name, "vi"));
  }, [monthlyRows]);

  const leaveFormDays = useMemo(() => leaveDurationDays(leaveForm.startDate, leaveForm.endDate, leaveForm.startPeriod, leaveForm.endPeriod), [leaveForm.endDate, leaveForm.endPeriod, leaveForm.startDate, leaveForm.startPeriod]);
  const leaveFormNeedsChief = leaveCalendarDays(leaveForm.startDate, leaveForm.endDate) >= 3;
  const visibleLeaveRequests = leaveRequests;
  const visibleLeaveApprovals = leaveApprovals;
  const summaryDetailRange = useMemo(() => period === "day" ? { start: `${selectedDate.slice(0, 7)}-01`, end: selectedDate } : selectedRange(selectedDate, period), [period, selectedDate]);
  const selectedSummaryDetails = useMemo(() => selectedSummaryEmployee ? attendanceDetailsForEmployee(monthlyRows, selectedSummaryEmployee.userId, summaryDetailRange.start, summaryDetailRange.end) as AttendanceRow[] : [], [monthlyRows, selectedSummaryEmployee, summaryDetailRange]);
  const visibleAttendanceRows = useMemo(() => {
    const source = recentRows.length ? recentRows : rows;
    return source.filter((row) => {
      const day = new Date(`${row.work_date}T12:00:00Z`).getUTCDay();
      return day !== 0 && day !== 6 && (!isOrganizationView || isAttendanceListedStaff({ full_name: row.staff_users?.full_name, roleCode: "employee" }));
    });
  }, [isOrganizationView, recentRows, rows]);

  return (
    <main className="attendance-page-main mobile-page-shell min-h-screen bg-slate-50 p-3 text-slate-900 sm:p-6">
      <div className="mx-auto w-full min-w-0 max-w-7xl lg:grid lg:grid-cols-[260px_minmax(0,1fr)] lg:gap-4">
        <div className="mb-4 min-w-0 lg:mb-0">
          <AppNav currentPath={pathname} userLabel={`${user?.full_name ?? ""} (${user?.role_name ?? ""})`} onLogout={logout} />
        </div>

        <div className="min-w-0">
          <div className="mb-4">
            <h1 className="text-2xl font-bold">{isOrganizationView ? (effectiveOrgScope === "department" ? `Chấm công phòng${user?.department_code ? ` ${user.department_code}` : ""}` : "Chấm công toàn cơ quan") : "Chấm công của tôi"}</h1>
          </div>

          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-white p-4">
            <div><h2 className="text-lg font-semibold">Đơn xin nghỉ / việc phát sinh</h2><p className="mt-1 text-sm text-slate-600">Đơn nghỉ đã duyệt sẽ tự động hiện trong cột Ghi chú. Việc phát sinh dùng cùng luồng Báo cáo việc phát sinh và không cần phê duyệt.</p></div>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => { setLeaveError(""); setLeaveModalOpen(true); }} className="min-h-11 rounded-lg bg-orange-700 px-4 py-2 text-sm font-semibold text-white">Gửi đơn xin nghỉ</button>
              {canQuickReport && !isOrganizationView ? <a href={`/tasks/quick-report?returnTo=${encodeURIComponent(pathname)}`} className="inline-flex min-h-11 items-center rounded-lg border border-orange-300 bg-white px-4 py-2 text-sm font-semibold text-orange-800">Báo việc phát sinh</a> : null}
            </div>
          </div>
          {selectedAttendanceRow ? <div className="mobile-dialog-overlay fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4" role="dialog" aria-modal="true" aria-labelledby="attendance-row-dialog-title" onClick={(event) => { if (event.target === event.currentTarget) setSelectedAttendanceRow(null); }}>
            <div className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-2xl">
              <div className="flex items-center justify-between"><h2 id="attendance-row-dialog-title" className="text-lg font-semibold">{selectedAttendanceRow.staff_users?.full_name ?? "Nhân sự"} — {weekdayLabel(selectedAttendanceRow.work_date)}, {formatAttendanceDate(selectedAttendanceRow.work_date)}</h2><button type="button" onClick={() => setSelectedAttendanceRow(null)} className="rounded px-2 py-1 text-slate-500" aria-label="Đóng">×</button></div>
              <div className="mt-3 grid gap-2 rounded-lg border bg-slate-50 p-3 text-sm sm:grid-cols-2"><div>Giờ vào: <strong>{selectedAttendanceRow.check_in ?? "-"}</strong></div><div>Giờ ra: <strong>{selectedAttendanceRow.check_out ?? "-"}</strong></div><div>Ngày công: <strong>{selectedAttendanceRow.workday ?? 0}</strong></div><div>Trạng thái: <strong>{attendanceStatusLabel[(selectedAttendanceRow.status ?? "").toLowerCase()] ?? selectedAttendanceRow.status ?? "-"}</strong></div></div>
              <p className="mt-3 text-sm"><strong>Ghi chú:</strong> {selectedAttendanceRow.note ?? "-"}</p>
              {selectedAttendanceRow.attendance_sources ? <p className="mt-2 text-sm text-slate-600">{selectedAttendanceRow.attendance_sources.leave ? "Nghỉ phép · " : ""}{selectedAttendanceRow.attendance_sources.online ? "Làm việc online · " : ""}{selectedAttendanceRow.attendance_sources.business ? "Công tác · " : ""}{selectedAttendanceRow.attendance_sources.event ? "Sự kiện" : ""}</p> : null}
              {isOrganizationView && reviewableLateExceptionIds.includes(selectedAttendanceRow.id) ? <div className="mt-3 flex gap-2"><button type="button" onClick={() => void reviewLateException(selectedAttendanceRow, "approved")} className="rounded bg-emerald-700 px-3 py-2 text-xs font-semibold text-white">Duyệt</button><button type="button" onClick={() => void reviewLateException(selectedAttendanceRow, "rejected")} className="rounded border border-red-300 px-3 py-2 text-xs font-semibold text-red-700">Từ chối</button></div> : null}
              {!isOrganizationView && (!selectedAttendanceRow.late_exception_status || selectedAttendanceRow.late_exception_status === "rejected") && !!selectedAttendanceRow.check_in && selectedAttendanceRow.check_in > "08:15:00" ? <form onSubmit={submitLateException} className="mt-3"><input type="hidden" value={selectedAttendanceRow.id} readOnly /><label className="block text-sm font-semibold">Báo đi muộn do việc phát sinh<textarea required minLength={3} maxLength={2000} value={lateExceptionNote} onChange={(event) => { setLateExceptionRow(selectedAttendanceRow); setLateExceptionNote(event.target.value); }} className="mt-1 min-h-20 w-full rounded border px-3 py-2 font-normal" /></label>{lateExceptionError ? <p className="mt-2 text-sm text-red-700" role="alert">{lateExceptionError}</p> : null}<button disabled={lateExceptionBusy} className="mt-2 rounded bg-orange-700 px-3 py-2 text-sm font-semibold text-white">{lateExceptionBusy ? "Đang lưu..." : "Gửi báo cáo"}</button></form> : null}
              <form onSubmit={(event) => { setAdminNoteRow(selectedAttendanceRow); void submitAdminNote(event); }} className="mt-4"><label className="block text-sm font-semibold">Ghi chú Admin<textarea readOnly={!effectiveCanManage} required={effectiveCanManage} minLength={3} maxLength={2000} value={adminNoteText} onChange={(event) => setAdminNoteText(event.target.value)} className="mt-1 min-h-24 w-full rounded border px-3 py-2 font-normal" /></label>{effectiveCanManage ? <div className="mt-2 flex flex-wrap gap-2"><button type="button" onClick={() => appendAdminNoteQuickText("Quên thẻ")} className="rounded border border-amber-300 px-2 py-1 text-xs font-semibold text-amber-700">Quên thẻ (QT)</button><button type="button" onClick={() => appendAdminNoteQuickText("Quên quẹt thẻ")} className="rounded border border-amber-300 px-2 py-1 text-xs font-semibold text-amber-700">Quên quẹt thẻ (QQ)</button></div> : null}{adminNoteError ? <p className="mt-2 text-sm text-red-700" role="alert">{adminNoteError}</p> : null}{effectiveCanManage ? <div className="mt-3 flex justify-end gap-2"><button type="button" onClick={() => setAdminNoteText(selectedAttendanceRow.admin_note ?? "")} className="rounded border px-3 py-2 text-sm font-semibold">Hủy</button><button disabled={adminNoteBusy} className="rounded bg-orange-700 px-3 py-2 text-sm font-semibold text-white">{adminNoteBusy ? "Đang lưu..." : "Lưu ghi chú"}</button></div> : null}</form>
            </div>
          </div> : null}
          {anomalyReviewOpen ? <AttendanceAnomalyReview initialFrom={`${selectedDate.slice(0, 7)}-01`} initialTo={selectedDate.slice(0, 7) < today.slice(0, 7) ? monthEnd(selectedDate) : today} onClose={() => setAnomalyReviewOpen(false)} onSelect={(staffId, date) => { const target = monthlyRows.find((row) => row.user_id === staffId && row.work_date === date) ?? rows.find((row) => row.user_id === staffId && row.work_date === date) ?? null; setAnomalyReviewOpen(false); setSelectedDate(date); setPeriod("day"); setStaffFilter(staffId); setSelectedAttendanceRow(target); }} /> : null}
          {adjustmentRow ? <div className="mobile-dialog-overlay fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4" role="dialog" aria-modal="true" aria-labelledby="adjustment-title"><form onSubmit={submitAdjustment} className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-2xl"><h2 id="adjustment-title" className="text-lg font-semibold">Điều chỉnh công</h2><p className="mt-1 text-sm text-slate-600">{adjustmentRow.staff_users?.full_name ?? "Nhân sự"} · {formatAttendanceDate(adjustmentRow.work_date)}</p><label className="mt-4 block text-sm font-semibold">Ngày công<select value={adjustmentWorkday} onChange={(event) => setAdjustmentWorkday(event.target.value)} className="mt-1 w-full rounded border px-3 py-2 font-normal"><option value="1">1</option><option value="0.5">0.5</option><option value="0">0</option></select></label><label className="mt-3 block text-sm font-semibold">Lý do<textarea required minLength={3} maxLength={2000} value={adjustmentReason} onChange={(event) => setAdjustmentReason(event.target.value)} className="mt-1 min-h-24 w-full rounded border px-3 py-2 font-normal" /></label>{adjustmentError ? <p className="mt-2 text-sm text-red-700" role="alert">{adjustmentError}</p> : null}<div className="mt-4 flex justify-between gap-2"><button type="button" onClick={deleteAdjustment} disabled={adjustmentBusy || !adjustmentRow.workday_adjustment} className="rounded border border-red-300 px-4 py-2 text-sm font-semibold text-red-700 disabled:opacity-50">Xóa điều chỉnh</button><div className="flex gap-2"><button type="button" onClick={() => setAdjustmentRow(null)} className="rounded border px-4 py-2 text-sm font-semibold">Hủy</button><button disabled={adjustmentBusy} className="rounded bg-orange-700 px-4 py-2 text-sm font-semibold text-white">Lưu điều chỉnh</button></div></div></form></div> : null}
          {leaveModalOpen ? <div className="mobile-dialog-overlay fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4" role="dialog" aria-modal="true" aria-labelledby="leave-dialog-title">
            <form onSubmit={submitLeave} className="w-full max-w-xl rounded-2xl bg-white p-5 shadow-2xl">
              <div className="flex items-center justify-between"><h2 id="leave-dialog-title" className="text-lg font-semibold">Gửi đơn xin nghỉ</h2><button type="button" onClick={() => setLeaveModalOpen(false)} className="rounded px-2 py-1 text-slate-500 hover:bg-slate-100" aria-label="Đóng">×</button></div>
              <p className="mt-1 text-sm text-slate-600">Chọn đầy đủ từ ngày đến ngày. Đơn nghỉ từ 3 ngày trở lên bắt buộc Tổng biên tập phê duyệt.</p>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                <label className="text-sm font-medium">Từ ngày<input type="date" required value={leaveForm.startDate} onChange={(e) => { const startDate = e.target.value; setLeaveForm({ ...leaveForm, startDate, endDate: leaveForm.endDate < startDate ? startDate : leaveForm.endDate }); }} className="mt-1 min-h-11 w-full rounded border px-3 py-2" /></label>
                <label className="text-sm font-medium">Đến ngày<input type="date" required min={leaveForm.startDate} value={leaveForm.endDate} onChange={(e) => setLeaveForm({ ...leaveForm, endDate: e.target.value })} className="mt-1 min-h-11 w-full rounded border px-3 py-2" /></label>
                <label className="text-sm">Loại nghỉ<select value={leaveForm.leaveType} onChange={(e) => setLeaveForm({ ...leaveForm, leaveType: e.target.value })} className="mt-1 w-full rounded border px-3 py-2"><option value="annual">Phép năm</option><option value="sick">Nghỉ ốm</option><option value="unpaid">Không lương</option><option value="personal">Việc riêng</option></select></label>
                <label className="text-sm">Thời gian<select value={leaveForm.startPeriod} onChange={(e) => setLeaveForm({ ...leaveForm, startPeriod: e.target.value, endPeriod: e.target.value })} className="mt-1 w-full rounded border px-3 py-2"><option value="full">Cả ngày</option><option value="morning">Buổi sáng</option><option value="afternoon">Buổi chiều</option></select></label>
              </div>
              <div className={`mt-3 rounded-lg border px-3 py-2 text-sm ${leaveFormNeedsChief ? "border-amber-300 bg-amber-50 text-amber-900" : "border-slate-200 bg-slate-50 text-slate-700"}`} role="status">
                {leaveFormDays > 0 ? `Thời gian nghỉ: ${formatLeaveDays(leaveFormDays)} ngày. ${leaveFormNeedsChief ? "Đơn này sẽ chuyển Tổng biên tập phê duyệt." : "Đơn sẽ chuyển cấp quản lý có thẩm quyền phê duyệt."}` : "Vui lòng chọn khoảng ngày hợp lệ."}
              </div>
              <label className="mt-2 block text-sm">Lý do<textarea required minLength={3} maxLength={1000} value={leaveForm.reason} onChange={(e) => setLeaveForm({ ...leaveForm, reason: e.target.value })} className="mt-1 min-h-20 w-full rounded border px-3 py-2" /></label>
              {leaveError ? <p className="mt-2 text-sm font-medium text-red-700" role="alert">{leaveError}</p> : null}
              <div className="mt-4 flex justify-end gap-2"><button type="button" onClick={() => setLeaveModalOpen(false)} className="rounded border px-4 py-2 text-sm font-semibold">Hủy</button><button disabled={leaveBusy} className="rounded bg-orange-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{leaveBusy ? "Đang gửi..." : "Gửi đơn"}</button></div>
            </form>
          </div> : null}

        <section className="rounded-xl border bg-white p-4">
            {effectiveCanManage ? (
            <div className="mb-4 flex flex-col gap-3 rounded-xl border border-orange-200 bg-orange-50/70 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-sm font-bold text-slate-900">Đồng bộ máy chấm công</p>
                <p className="mt-1 text-xs leading-5 text-slate-600">
                  Máy 1 · realtime 07:30–09:30 và 16:30–18:30 · đối soát lúc 18:30.
                </p>
                <p className="mt-1 text-xs leading-5 text-slate-500">
                  Nút “Đồng bộ ngay” được máy Windows xử lý nền trong ít giây, kể cả ngoài khung realtime.
                </p>
                <p className="mt-1 text-xs font-semibold text-slate-700" role="status" aria-live="polite">
                  {syncMessage || (syncRequests[0]
                    ? `Lần gần nhất: ${syncRequests[0].status === "succeeded" ? "Thành công" : syncRequests[0].status === "failed" ? "Thất bại" : syncRequests[0].status === "completing" ? "Đang chốt dữ liệu" : syncRequests[0].status === "running" ? "Đang đọc dữ liệu" : "Đang chờ máy Windows"}`
                    : "Chưa có lần đồng bộ nào.")}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void requestSync()}
                disabled={syncBusy || syncRequests[0]?.status === "pending" || syncRequests[0]?.status === "running" || syncRequests[0]?.status === "completing"}
                className="min-h-11 shrink-0 rounded-lg bg-orange-700 px-4 py-2 text-sm font-bold text-white transition hover:bg-orange-800 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {syncBusy ? "Đang gửi..." : syncRequests[0]?.status === "completing" ? "Đang chốt dữ liệu..." : syncRequests[0]?.status === "running" ? "Đang đồng bộ..." : "Đồng bộ ngay"}
              </button>
              {isOrganizationView && period === "month" ? <a href={`/api/attendance/export?${new URLSearchParams({ month: selectedDate.slice(0, 7), ...(departmentFilter ? { departmentId: departmentFilter } : {}), ...(staffFilter ? { staffId: staffFilter } : {}), ...(statusFilter ? { status: statusFilter } : {}) }).toString()}`} className="min-h-11 rounded-lg border border-emerald-300 bg-white px-4 py-2 text-sm font-bold text-emerald-800">Xuất Excel</a> : null}
              {isOrganizationView && effectiveCanManage ? <button type="button" onClick={() => setAnomalyReviewOpen(true)} className="min-h-11 rounded-lg border border-orange-300 bg-white px-4 py-2 text-sm font-bold text-orange-800">Rà soát bất thường</button> : null}
            </div>
          ) : null}
          <div className="grid gap-2 md:grid-cols-4"><MobileFilters label="Bộ lọc thời gian">
            <div className="text-sm md:col-span-1">
              <label htmlFor="attendance-period">Khoảng xem</label>
              <select id="attendance-period" value={period} onChange={(e) => setPeriod(e.target.value as "day" | "week" | "month")} className="mt-1 min-h-11 w-full rounded border px-3 py-2">
                <option value="day">Theo ngày</option>
                <option value="week">Theo tuần</option>
                <option value="month">Theo tháng</option>
              </select>
            </div>
            <label className="text-sm md:col-span-1">
              Ngày làm mốc
              <input
                type="date"
                value={selectedDate}
                max={today}
                onChange={(e) => setSelectedDate(e.target.value > today ? today : e.target.value)}
                className="mt-1 w-full rounded border px-3 py-2"
              />
            </label>
            </MobileFilters><div className="md:col-span-3 grid grid-cols-3 gap-2">
              <div className="rounded border bg-slate-50 p-3">
                <p className="text-xs text-slate-500">Tổng bản ghi</p>
                <p className="text-xl font-bold">{stats.total}</p>
              </div>
              <div className="rounded border bg-emerald-50 p-3">
                <p className="text-xs text-emerald-700">Đã chấm vào</p>
                <p className="text-xl font-bold text-emerald-700">{stats.checkedIn}</p>
              </div>
              <div className="rounded border bg-sky-50 p-3">
                <p className="text-xs text-sky-700">Đã chấm ra</p>
                <p className="text-xl font-bold text-sky-700">{stats.checkedOut}</p>
              </div>
            </div>
          </div>
          {message.startsWith("Đang tải") ? <LoadingState label={message} /> : <p className="mt-2 text-sm text-slate-600">{message}</p>}
          {isOrganizationView ? <MobileFilters label="Bộ lọc nhân sự"><div className="mt-3 grid gap-2 rounded-lg border bg-slate-50 p-3 sm:grid-cols-4">
            <label className="text-sm font-semibold">Phòng ban<select value={departmentFilter} onChange={(event) => changeDepartmentFilter(event.target.value)} className="mt-1 min-h-10 w-full rounded border px-3 py-2 font-normal"><option value="">Tất cả phòng ban</option>{filterOptions.departments.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
            <label className="text-sm font-semibold">Nhân viên<input list="attendance-staff-options" value={staffQuery} onChange={(event) => { const query = event.target.value; setStaffQuery(query); const match = filterOptions.staff.find((item) => item.full_name === query && (!departmentFilter || item.department_id === departmentFilter)); if (match || query === "") { const nextStaff = match?.id ?? ""; setStaffFilter(nextStaff); updateQuery({ staffId: nextStaff }); refreshAfterFilterChange({ staffFilter: nextStaff }); } }} className="mt-1 min-h-10 w-full rounded border px-3 py-2 font-normal" placeholder="Tìm nhân viên" /><datalist id="attendance-staff-options">{filterOptions.staff.filter((item) => !departmentFilter || item.department_id === departmentFilter).map((item) => <option key={item.id} value={item.full_name} />)}</datalist></label>
            <label className="text-sm font-semibold">Trạng thái<select value={statusFilter} onChange={(event) => { const nextStatus = event.target.value; setStatusFilter(nextStatus); updateQuery({ status: nextStatus }); refreshAfterFilterChange({ statusFilter: nextStatus }); }} className="mt-1 min-h-10 w-full rounded border px-3 py-2 font-normal"><option value="">Tất cả trạng thái</option><option value="present">Đi làm</option><option value="incomplete">Đi làm (thiếu giờ/đi muộn/về sớm)</option><option value="absent">Nghỉ không phép</option><option value="leave">Nghỉ phép</option><option value="online">Làm việc online</option><option value="business">{"Công tác/Sự kiện"}</option><option value="forgot">Quên thẻ/quẹt thẻ</option></select></label>
            <button type="button" className="self-end min-h-10 rounded border bg-white px-3 py-2 text-sm font-semibold" onClick={() => { setStaffFilter(""); setStaffQuery(""); setDepartmentFilter(""); setStatusFilter(""); updateQuery({ staffId: "", departmentId: "", status: "" }); refreshAfterFilterChange({ staffFilter: "", departmentFilter: "", statusFilter: "" }); }}>Xóa lọc</button>
          </div></MobileFilters> : null}
          {isOrganizationView ? <div className="mt-3 flex gap-2"><button type="button" className={`rounded border px-3 py-2 text-sm font-semibold ${view === "list" ? "bg-slate-900 text-white" : "bg-white"}`} onClick={() => { setView("list"); updateQuery({ view: "" }); }}>Danh sách</button><button type="button" className={`rounded border px-3 py-2 text-sm font-semibold ${view === "grid" ? "bg-slate-900 text-white" : "bg-white"}`} onClick={() => { setView("grid"); updateQuery({ view: "grid" }); }}>Lưới</button></div> : null}
        </section>

        <section className="mt-4 rounded-xl border bg-white p-4">
          <h2 className="mb-2 text-lg font-semibold">Bảng chấm công theo {period === "day" ? "ngày" : period === "week" ? "tuần" : "tháng"}</h2>
          {isOrganizationView && view === "grid" && grid ? <AttendanceMonthGrid days={grid.days} rows={grid.rows} onCellClick={(staffId, workDate) => { const gridStaff = grid.rows.find((item) => item.staffId === staffId); const row = rows.find((item) => item.user_id === staffId && item.work_date === workDate) ?? { id: `grid-${staffId}-${workDate}`, user_id: staffId, work_date: workDate, check_in: null, check_out: null, note: null, status: "absent", staff_users: { full_name: gridStaff?.name ?? "" }, workday: 0 }; setSelectedAttendanceRow(row); setAdminNoteText(row.admin_note ?? ""); setAdminNoteError(""); }} /> : <>
          <div className="md:hidden"><MobileCardList ariaLabel="Danh sách chấm công" empty="Chưa có dữ liệu chấm công trong khoảng đã chọn.">
            {visibleAttendanceRows.map((r) => <MobileCard key={r.id} title={<>{r.staff_users?.full_name ?? "-"}<span className="block text-sm font-normal text-text-muted">{filterOptions.staff.find((person) => person.id === r.user_id)?.department_name}</span></>} status={<MobileCardBadge tone={r.has_attendance_log === false ? "neutral" : r.status === "present" ? "success" : r.status === "absent" ? "danger" : "warning"}>{r.has_attendance_log === false ? "Không có dữ liệu chấm công" : r.late_exception_status === "approved" ? "Đi muộn do việc phát sinh" : r.late_exception_status === "pending" ? "Đi muộn (chờ duyệt lý do phát sinh)" : attendanceStatusLabel[(r.status ?? "").toLowerCase()] ?? r.status ?? "-"}</MobileCardBadge>} meta={[{ label: "Ngày", value: formatAttendanceDate(r.work_date) }, { label: "Giờ vào / giờ ra", value: `${r.check_in ?? "-"} / ${r.check_out ?? "-"}` }, { label: "Ghi chú", value: r.note || "-" }, { label: "Ghi chú Admin", value: r.admin_note || "-" }]} footer={<button type="button" className="min-h-11 rounded-[var(--radius-control)] border border-border px-3 py-2 text-sm font-semibold text-brand-ink" onClick={() => { setSelectedAttendanceRow(r); setAdminNoteText(r.admin_note ?? ""); setAdminNoteError(""); }}>Xem chi tiết</button>} />)}
          </MobileCardList></div>
<div className={`${isOrganizationView ? "max-h-[65vh] overflow-y-auto" : ""} hidden md:block table-scroll min-w-0 max-w-full rounded-lg border border-slate-200`} tabIndex={0} aria-label={isOrganizationView ? "Danh sách chấm công toàn cơ quan, cuộn dọc và ngang để xem thêm" : "Bảng chấm công theo ngày, cuộn ngang để xem thêm"}>
          <table className={`data-table attendance-day-table ${isOrganizationView ? "attendance-organization-table" : "attendance-personal-table"} table-fixed text-left text-sm`}>
            <thead className="sticky top-0 z-10 bg-slate-50">
              <tr>
                <th scope="col" className="whitespace-nowrap px-3 py-2">Nhân sự</th>
                <th scope="col" className="px-3 py-2">Ngày</th>
                <th scope="col" className="whitespace-nowrap px-3 py-2">Giờ vào</th>
                <th scope="col" className="whitespace-nowrap px-3 py-2">Giờ ra</th>
                <th scope="col" className="whitespace-nowrap px-3 py-2">Trạng thái</th>
                <th scope="col" className="px-3 py-2">Ghi chú</th>
              </tr>
            </thead>
            <tbody>
              {visibleAttendanceRows.map((r) => (
                <tr key={r.id} className="cursor-pointer border-t hover:bg-orange-50 focus:bg-orange-50" tabIndex={0} role="button" aria-label={`Xem chi tiết ${r.staff_users?.full_name ?? "nhân sự"} ngày ${formatAttendanceDate(r.work_date)}`} onClick={() => { setSelectedAttendanceRow(r); setAdminNoteText(r.admin_note ?? ""); setAdminNoteError(""); }} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setSelectedAttendanceRow(r); setAdminNoteText(r.admin_note ?? ""); setAdminNoteError(""); } }}>
                  <td className="px-3 py-2 font-semibold">{r.staff_users?.full_name ?? "-"}</td>
                  <td className="px-3 py-2">{formatAttendanceDate(r.work_date)}</td>
                  <td className="whitespace-nowrap px-3 py-2">{r.check_in ?? "-"}</td>
                  <td className="whitespace-nowrap px-3 py-2">{r.check_out ?? "-"}</td>
                  <td className="attendance-status-cell px-3 py-2"><span className={`table-status ${r.status === "present" ? "table-status-success" : r.status === "late" || r.status === "leave" ? "table-status-warning" : r.status === "absent" ? "table-status-danger" : "table-status-neutral"}`}>{r.has_attendance_log === false ? "Không có dữ liệu chấm công" : r.late_exception_status === "approved" ? "Đi muộn do việc phát sinh" : r.late_exception_status === "pending" ? "Đi muộn (chờ duyệt lý do phát sinh)" : attendanceStatusLabel[(r.status ?? "").toLowerCase()] ?? r.status ?? "-"}</span></td>
                  <td className="attendance-note-cell px-3 py-2"><div className="line-clamp-2 whitespace-pre-wrap break-words">{r.note ?? ""}</div>{r.admin_note ? <div className="attendance-admin-note mt-1 line-clamp-2 rounded bg-orange-50 px-2 py-1 text-xs text-orange-900"><strong>Ghi chú Admin:</strong> {r.admin_note}</div> : null}</td>
                </tr>
              ))}
              {visibleAttendanceRows.length === 0 ? (
                <tr><td className="px-2 py-6 text-center text-slate-500" colSpan={6}>Chưa có dữ liệu chấm công trong khoảng đã chọn.</td></tr>
              ) : null}
            </tbody>
          </table>
          </div></>}
          <div className="mt-3 flex justify-center">
            {period === "day" ? <button type="button" onClick={() => void loadOlderAttendance()} disabled={recentLoading} className="min-h-11 rounded border px-4 py-2 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
              {recentLoading ? "Đang tải…" : "Tải thêm 10 ngày cũ hơn"}
            </button> : null}
          </div>
        </section>

        <section className="mt-4 rounded-xl border bg-white p-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="mb-1 text-lg font-semibold">Đơn nghỉ / công tác của tôi</h2>
              <p className="text-sm text-slate-600">Danh sách các đơn bạn đã gửi, kèm trạng thái xử lý. Mặc định hiển thị các đơn giao với tháng hiện tại.</p>
            </div>
            <MobileFilters><div className="grid gap-2 sm:grid-cols-3">
              <label className="text-xs font-semibold text-slate-600">Phạm vi thời gian
                <select id="leaveTimeScope" value={leaveTimeScope} onChange={(e) => setLeaveTimeScope(e.target.value as "month" | "all")} className="mt-1 min-h-10 w-full rounded border px-3 py-2 text-sm font-normal text-slate-900">
                  <option value="month">Theo tháng</option>
                  <option value="all">Tất cả thời gian</option>
                </select>
              </label>
              <label className="text-xs font-semibold text-slate-600">Tháng
                <input id="leaveMonth" type="month" value={leaveMonth} disabled={leaveTimeScope === "all"} onChange={(e) => setLeaveMonth(e.target.value)} className="mt-1 min-h-10 w-full rounded border px-3 py-2 text-sm font-normal text-slate-900 disabled:bg-slate-100" />
              </label>
              <label className="text-xs font-semibold text-slate-600">Trạng thái
                <select id="leaveStatus" value={leaveStatus} onChange={(e) => setLeaveStatus(e.target.value as "all" | "pending" | "approved" | "rejected" | "cancelled")} className="mt-1 min-h-10 w-full rounded border px-3 py-2 text-sm font-normal text-slate-900">
                  <option value="all">Tất cả trạng thái</option>
                  <option value="pending">Chờ duyệt</option>
                  <option value="approved">Đã duyệt</option>
                  <option value="rejected">Từ chối</option>
                  <option value="cancelled">Đã hủy</option>
                </select>
              </label>
            </div></MobileFilters>
          </div>
          <div className="space-y-2 text-sm">
            {visibleLeaveRequests.map((item) => <div key={item.id} className="rounded border p-3"><div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-semibold"><span>{leaveTypeLabel[item.leave_type] ?? "Đơn nghỉ"}</span><span>·</span><span>{leavePeriodLabel(item)}</span><span className={`rounded-full px-2 py-0.5 text-xs ${item.status === "approved" ? "bg-emerald-100 text-emerald-800" : item.status === "rejected" ? "bg-red-100 text-red-800" : item.status === "cancelled" ? "bg-slate-200 text-slate-700" : "bg-amber-100 text-amber-800"}`}>{item.status === "pending" ? "Chờ duyệt" : item.status === "approved" ? "Đã duyệt" : item.status === "rejected" ? "Từ chối" : "Đã hủy"}</span></div>{leaveDurationDays(item.start_date, item.end_date) >= 3 ? <div className="mt-1 text-xs font-semibold text-amber-700">Cấp duyệt: Tổng biên tập</div> : null}<div className="mt-1 text-slate-600">Lý do: {item.reason}</div>{canMutateLeave(item) ? <div className="mt-2 flex gap-2"><button type="button" className="rounded border border-orange-300 px-2 py-1 text-xs font-semibold text-orange-700" onClick={() => { setEditingLeaveId(item.id); setLeaveForm({ startDate: item.start_date, endDate: item.end_date, startPeriod: item.start_period, endPeriod: item.end_period, leaveType: item.leave_type, reason: item.reason }); setLeaveModalOpen(true); }}>Sửa đơn</button><button type="button" disabled={leaveBusy} className="rounded border border-red-300 px-2 py-1 text-xs font-semibold text-red-700" onClick={() => void cancelLeave(item)}>Hủy đơn</button></div> : null}{item.reviewer?.full_name ? <div className="mt-1 text-xs text-slate-500">Người xử lý: {item.reviewer.full_name}{item.reviewed_at ? ` · ${new Date(item.reviewed_at).toLocaleString("vi-VN")}` : ""}</div> : null}{item.review_note ? <div className="mt-1 text-xs text-slate-500">Ghi chú duyệt: {item.review_note}</div> : null}</div>)}
            {!visibleLeaveRequests.length ? <p className="text-slate-500">Không có đơn nghỉ hoặc công tác phù hợp bộ lọc.</p> : null}
          </div>
        </section>

        {visibleLeaveApprovals.length ? <section className="mt-4 rounded-xl border bg-white p-4"><h2 className="mb-2 text-lg font-semibold">Duyệt đơn nghỉ / công tác</h2><p className="mb-3 text-sm text-slate-600">Đơn nghỉ hoặc công tác từ 3 ngày trở lên chỉ hiển thị cho Tổng biên tập duyệt.</p><div className="space-y-2 text-sm">{visibleLeaveApprovals.map((item) => <div key={item.id} className="flex flex-col gap-2 rounded border p-3 sm:flex-row sm:items-center sm:justify-between"><div><div className="font-semibold">{item.requester?.full_name ?? "Nhân viên"} · {leaveTypeLabel[item.leave_type] ?? "Đơn nghỉ"} · {leavePeriodLabel(item)}</div>{leaveDurationDays(item.start_date, item.end_date) >= 3 ? <div className="mt-1 text-xs font-semibold text-amber-700">Yêu cầu Tổng biên tập phê duyệt</div> : null}<div className="text-slate-600">{item.reason}</div></div><div className="flex gap-2"><button type="button" disabled={leaveBusy} onClick={() => void reviewLeave(item, "approve")} className="min-h-11 rounded bg-emerald-700 px-3 py-2 font-semibold text-white disabled:opacity-50">Duyệt</button><button type="button" disabled={leaveBusy} onClick={() => void reviewLeave(item, "reject")} className="min-h-11 rounded border border-red-300 px-3 py-2 font-semibold text-red-700 disabled:opacity-50">Từ chối</button></div></div>)}</div></section> : null}

        {isOrganizationView ? <section className="mt-4 rounded-xl border bg-white p-4"><h2 className="mb-2 text-lg font-semibold">Quản lý đơn nghỉ / công tác</h2><p className="mb-3 text-sm text-slate-600">Admin xem toàn bộ đơn; đơn nghỉ hoặc công tác từ 3 ngày trở lên do Tổng biên tập phê duyệt.</p><div className="md:hidden"><MobileCardList ariaLabel="Quản lý đơn nghỉ / công tác" empty="Không có đơn nghỉ hoặc công tác trong khoảng này.">{leaveManagement.map((item) => <MobileCard key={item.id} title={<>{item.requester?.full_name ?? "-"}<span className="block text-sm font-normal text-text-muted">{filterOptions.staff.find((person) => person.id === item.requester_id)?.department_name}</span></>} status={<MobileCardBadge tone={item.status === "approved" ? "success" : item.status === "pending" ? "warning" : item.status === "rejected" ? "danger" : "neutral"}>{item.status === "pending" ? "Chờ duyệt" : item.status === "approved" ? "Đã duyệt" : item.status === "rejected" ? "Từ chối" : "Đã hủy"}</MobileCardBadge>} meta={[{ label: "Loại đơn", value: leaveTypeLabel[item.leave_type] ?? "Đơn nghỉ" }, { label: "Thời gian", value: leavePeriodLabel(item) }, { label: "Cấp duyệt", value: leaveNeedsChiefApproval(item) ? "Tổng biên tập" : "Quản lý có thẩm quyền" }, { label: "Lý do", value: item.reason }]} footer={canMutateLeave(item) ? <><button type="button" className="min-h-11 rounded-[var(--radius-control)] border border-border px-3 py-2 text-sm text-brand-ink" onClick={() => { setEditingLeaveId(item.id); setLeaveForm({ startDate: item.start_date, endDate: item.end_date, startPeriod: item.start_period, endPeriod: item.end_period, leaveType: item.leave_type, reason: item.reason }); setLeaveModalOpen(true); }}>Sửa</button><button type="button" disabled={leaveBusy} className="min-h-11 rounded-[var(--radius-control)] border border-danger px-3 py-2 text-sm text-danger disabled:opacity-50" onClick={() => void cancelLeave(item)}>Hủy</button></> : null} />)}</MobileCardList></div><div className="hidden md:block table-scroll rounded-lg border border-slate-200"><table className="data-table min-w-[820px] text-left text-sm"><thead className="bg-slate-50"><tr><th className="px-3 py-2">Nhân sự</th><th className="px-3 py-2">Loại đơn</th><th className="px-3 py-2">Thời gian</th><th className="px-3 py-2">Số ngày</th><th className="px-3 py-2">Cấp duyệt</th><th className="px-3 py-2">Trạng thái</th><th className="px-3 py-2">Lý do</th><th className="px-3 py-2">Thao tác</th></tr></thead><tbody>{leaveManagement.map((item) => { const days = leaveItemDays(item); const needsChief = leaveNeedsChiefApproval(item); return <tr key={item.id} className="border-t"><td className="px-3 py-2 font-semibold">{item.requester?.full_name ?? "-"}</td><td className="px-3 py-2">{leaveTypeLabel[item.leave_type] ?? "Đơn nghỉ"}</td><td className="whitespace-nowrap px-3 py-2">{item.start_date} → {item.end_date}</td><td className="px-3 py-2 text-center font-semibold">{formatLeaveDays(days)}</td><td className="px-3 py-2">{needsChief ? "Tổng biên tập" : "Quản lý có thẩm quyền"}</td><td className="px-3 py-2">{item.status === "pending" ? "Chờ duyệt" : item.status === "approved" ? "Đã duyệt" : item.status === "rejected" ? "Từ chối" : "Đã hủy"}</td><td className="px-3 py-2">{item.reason}</td><td className="px-3 py-2">{canMutateLeave(item) ? <div className="flex gap-2"><button type="button" className="rounded border border-orange-300 px-2 py-1 text-xs font-semibold text-orange-700" onClick={() => { setEditingLeaveId(item.id); setLeaveForm({ startDate: item.start_date, endDate: item.end_date, startPeriod: item.start_period, endPeriod: item.end_period, leaveType: item.leave_type, reason: item.reason }); setLeaveModalOpen(true); }}>Sửa</button><button type="button" disabled={leaveBusy} className="rounded border border-red-300 px-2 py-1 text-xs font-semibold text-red-700" onClick={() => void cancelLeave(item)}>Hủy</button></div> : "—"}</td></tr>; })}{!leaveManagement.length ? <tr><td colSpan={8} className="px-3 py-6 text-center text-slate-500">Không có đơn nghỉ hoặc công tác trong khoảng này.</td></tr> : null}</tbody></table></div></section> : null}

        <section className="mt-4 rounded-xl border bg-white p-4">
          <h2 className="mb-2 text-lg font-semibold">Tổng công {period === "month" ? "trong tháng đã chọn" : period === "week" ? "trong tuần đã chọn" : "từ đầu tháng đến ngày hiện tại"}</h2>
          <div className="md:hidden"><MobileCardList ariaLabel="Tổng công" empty="Chưa có dữ liệu tổng công.">{(isOrganizationView ? monthlySummary.filter((r) => isAttendanceListedStaff({ full_name: r.name, roleCode: "employee" })) : monthlySummary).map((r) => <MobileCard key={r.userId} title={<>{r.name}<span className="block text-sm font-normal text-text-muted">{filterOptions.staff.find((person) => person.id === r.userId)?.department_name}</span></>} meta={[{ label: "Số ngày có công", value: formatLeaveDays(r.daysPresent) }, { label: "Nghỉ có phép", value: formatLeaveDays(r.leaveWithPermission) }, { label: "Nghỉ không phép", value: r.leaveWithoutPermission }, { label: "Số ngày công tác", value: r.businessDays }]} footer={<button type="button" className="min-h-11 rounded-[var(--radius-control)] border border-border px-3 py-2 text-sm font-semibold text-brand-ink" onClick={() => setSelectedSummaryEmployee({ userId: r.userId, name: r.name })}>Xem chi tiết</button>} />)}</MobileCardList></div>
          <div className="hidden md:block table-scroll rounded-lg border border-slate-200" tabIndex={0} aria-label="Bảng tổng công theo tháng, cuộn ngang để xem thêm">
          <table className="data-table min-w-[760px] text-left text-sm">
            <thead className="bg-slate-50">
              <tr>
                <th scope="col" className="px-3 py-2">Nhân sự</th>
                <th scope="col" className="px-3 py-2 text-right">Số ngày có công</th>
                <th scope="col" className="px-3 py-2 text-right">Nghỉ có phép</th>
                <th scope="col" className="px-3 py-2 text-right">Nghỉ không phép</th>
                <th scope="col" className="px-3 py-2 text-right">Số ngày công tác</th>
              </tr>
            </thead>
            <tbody>
              {(isOrganizationView ? monthlySummary.filter((r) => isAttendanceListedStaff({ full_name: r.name, roleCode: "employee" })) : monthlySummary).map((r) => (
                <tr key={`sum-${r.userId}`} className="border-t cursor-pointer" onClick={() => setSelectedSummaryEmployee({ userId: r.userId, name: r.name })} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setSelectedSummaryEmployee({ userId: r.userId, name: r.name }); } }} tabIndex={0} aria-label={`Xem chi tiết chấm công của ${r.name}`}>
                  <td className="px-3 py-2 font-semibold text-orange-700 underline-offset-2 hover:underline">{r.name}</td>
                  <td className="px-3 py-2 text-right">{formatLeaveDays(r.daysPresent)}</td>
                  <td className="px-3 py-2 text-right">{formatLeaveDays(r.leaveWithPermission)}</td>
                  <td className="px-3 py-2 text-right">{r.leaveWithoutPermission}</td>
                  <td className="px-3 py-2 text-right">{r.businessDays}</td>
                </tr>
              ))}
              {(isOrganizationView ? monthlySummary.filter((r) => isAttendanceListedStaff({ full_name: r.name, roleCode: "employee" })) : monthlySummary).length === 0 ? (
                <tr><td className="px-2 py-6 text-center text-slate-500" colSpan={5}>Chưa có dữ liệu tổng công.</td></tr>
              ) : null}
            </tbody>
          </table>
          </div>
        </section>

        {selectedSummaryEmployee ? <div className="mobile-dialog-overlay fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4" role="dialog" aria-modal="true" aria-labelledby="attendance-detail-title" onClick={(event) => { if (event.target === event.currentTarget) setSelectedSummaryEmployee(null); }}>
          <section className="max-h-[85vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl">
            <div className="flex items-start justify-between gap-4"><div><h2 id="attendance-detail-title" className="text-lg font-semibold">Chi tiết chấm công</h2><p className="mt-1 text-sm text-slate-600">{selectedSummaryEmployee.name} · {summaryDetailRange.start} đến {summaryDetailRange.end}</p></div><button type="button" onClick={() => setSelectedSummaryEmployee(null)} className="rounded px-2 py-1 text-slate-500 hover:bg-slate-100" aria-label="Đóng">×</button></div>
            <div className="mt-4 grid gap-2 sm:grid-cols-4"><div className="rounded border bg-slate-50 p-3"><p className="text-xs text-slate-500">Có công</p><p className="text-lg font-bold">{selectedSummaryDetails.filter((row) => row.workday === 1 && !row.attendance_sources?.business && !row.attendance_sources?.leave).length}</p></div><div className="rounded border bg-emerald-50 p-3"><p className="text-xs text-emerald-700">Nghỉ có phép</p><p className="text-lg font-bold text-emerald-700">{selectedSummaryDetails.filter((row) => row.attendance_sources?.leave).length}</p></div><div className="rounded border bg-red-50 p-3"><p className="text-xs text-red-700">Nghỉ không phép</p><p className="text-lg font-bold text-red-700">{selectedSummaryDetails.filter((row) => row.has_attendance_log !== false && row.status === "absent").length}</p></div><div className="rounded border bg-sky-50 p-3"><p className="text-xs text-sky-700">Công tác</p><p className="text-lg font-bold text-sky-700">{selectedSummaryDetails.filter((row) => row.attendance_sources?.business).length}</p></div></div>
            <div className="mt-4 md:hidden"><MobileCardList ariaLabel="Chi tiết chấm công" empty="Không có dữ liệu trong khoảng thời gian này.">{selectedSummaryDetails.map((row) => <MobileCard key={row.id} title={`${selectedSummaryEmployee.name} · ${formatAttendanceDate(row.work_date)}`} status={<MobileCardBadge tone={row.status === "present" ? "success" : row.status === "absent" ? "danger" : "warning"}>{row.late_exception === "sudden_work" ? "Đi muộn do việc phát sinh" : attendanceStatusLabel[(row.status ?? "").toLowerCase()] ?? row.status ?? "-"}</MobileCardBadge>} meta={[{ label: "Giờ vào", value: row.check_in ?? "-" }, { label: "Giờ ra", value: row.check_out ?? "-" }, { label: "Ngày công", value: row.workday ?? 0 }, { label: "Ghi chú", value: row.note || "-" }]} />)}</MobileCardList></div><div className="mt-4 hidden md:block table-scroll rounded-lg border border-slate-200"><table className="data-table min-w-[720px] text-left text-sm"><thead className="bg-slate-50"><tr><th className="px-3 py-2">Ngày</th><th className="px-3 py-2">Giờ vào</th><th className="px-3 py-2">Giờ ra</th><th className="px-3 py-2">Ngày công</th><th className="px-3 py-2">Trạng thái</th><th className="px-3 py-2">Ghi chú</th></tr></thead><tbody>{selectedSummaryDetails.map((row) => <tr key={row.id} className="border-t"><td className="whitespace-nowrap px-3 py-2">{row.work_date}</td><td className="whitespace-nowrap px-3 py-2">{row.check_in ?? "-"}</td><td className="whitespace-nowrap px-3 py-2">{row.check_out ?? "-"}</td><td className="px-3 py-2 text-right font-semibold">{row.workday ?? 0}</td><td className="px-3 py-2">{row.late_exception === "sudden_work" ? "Đi muộn do việc phát sinh" : attendanceStatusLabel[(row.status ?? "").toLowerCase()] ?? row.status ?? "-"}</td><td className="px-3 py-2">{row.note ?? ""}</td></tr>)}{selectedSummaryDetails.length === 0 ? <tr><td colSpan={6} className="px-3 py-6 text-center text-slate-500">Không có dữ liệu trong khoảng thời gian này.</td></tr> : null}</tbody></table></div>
          </section>
        </div> : null}
        </div>
      </div>
    </main>
  );
}

export default function AttendancePage() {
  return <Suspense fallback={<main className="min-h-screen bg-slate-50 p-6 text-slate-600">Đang tải chấm công…</main>}><AttendancePageContent /></Suspense>;
}




