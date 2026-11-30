import test from "node:test";
import assert from "node:assert/strict";
import { classifyAttendanceDay } from "./attendanceDayStatus.mjs";
import { calculateAttendance } from "./attendanceWorkday.ts";
import { exportCellValue } from "./attendanceExport.mjs";

const base = { workDate: "2026-10-05", today: "2026-10-28", isBusinessDate: true };

test("classifies every attendance day status with precedence", () => {
  assert.equal(classifyAttendanceDay({ ...base, workDate: "2026-10-29" }).code, "future");
  assert.equal(classifyAttendanceDay({ ...base, isBusinessDate: false }).code, "weekend");
  assert.equal(classifyAttendanceDay({ ...base, leave: { full: true }, log: { check_in: "08:00", check_out: "17:00" } }).code, "leave_full");
  assert.equal(classifyAttendanceDay({ ...base, leave: { full: false } }).code, "leave_half");
  assert.equal(classifyAttendanceDay({ ...base, business: true }).code, "business");
  assert.deepEqual(classifyAttendanceDay({ ...base, event: true }), { code: "event", symbol: "SK", label: "Đi sự kiện", workday: 1 });
  assert.equal(classifyAttendanceDay({ ...base, business: true, event: true }).code, "business");
  assert.equal(classifyAttendanceDay({ ...base, online: true }).code, "online");
  assert.equal(classifyAttendanceDay({ ...base, log: { check_in: "08:00", check_out: "17:00" } }).code, "present");
  assert.equal(classifyAttendanceDay({ ...base, log: { check_in: "08:20", check_out: null }, calculation: { workday: 0 } }).code, "incomplete");
  assert.equal(classifyAttendanceDay(base).code, "absent");
});

test("uses Vietnam today boundary and adjustment workday", () => {
  const result = classifyAttendanceDay({ ...base, adjustment: { workday: 0.5 }, log: { check_in: "08:00", check_out: "17:00" } });
  assert.equal(result.code, "present");
  assert.equal(result.workday, 0.5);
  assert.match(result.label, /điều chỉnh/);
  assert.equal(classifyAttendanceDay({ ...base, workDate: "2026-10-28", today: "2026-10-28" }).code, "absent");
});

test("detects forgot-card notes with QQ taking precedence over QT", () => {
  const forgotSwipe = classifyAttendanceDay({ ...base, adminNote: "Đã xác nhận: QUÊN QUẸT THẺ" });
  assert.deepEqual({ code: forgotSwipe.code, symbol: forgotSwipe.symbol, label: forgotSwipe.label, workday: forgotSwipe.workday }, {
    code: "forgot_swipe", symbol: "QQ", label: "Quên quẹt thẻ", workday: 1,
  });
  assert.equal(classifyAttendanceDay({ ...base, note: "Nhân sự quên thẻ" }).code, "forgot_card");
});

test("leave beats forgot marks while forgot marks beat presence and absence", () => {
  assert.equal(classifyAttendanceDay({ ...base, leave: { full: true }, adminNote: "Quên thẻ" }).code, "leave_full");
  assert.equal(classifyAttendanceDay({ ...base, adminNote: "Quên thẻ", log: { check_in: "08:00", check_out: "17:00" } }).code, "forgot_card");
  assert.equal(classifyAttendanceDay({ ...base, adminNote: "Quên quẹt thẻ" }).code, "forgot_swipe");
});

test("forgot marks count one workday unless an adjustment overrides them", () => {
  assert.equal(classifyAttendanceDay({ ...base, note: "Quên thẻ" }).workday, 1);
  assert.equal(classifyAttendanceDay({ ...base, note: "Quên thẻ", calculation: { workday: 0 } }).workday, 1);
  assert.equal(classifyAttendanceDay({ ...base, note: "Quên thẻ", adjustment: { workday: 0.5 } }).workday, 0.5);
});

test("late, early, and combined punches get dedicated marks", () => {
  assert.deepEqual(classifyAttendanceDay({ ...base, log: { check_in: "08:30", check_out: "17:00" }, calculation: { workday: 1, late: true, early: false } }), { code: "late", symbol: "M", label: "Đi muộn", workday: 1 });
  assert.deepEqual(classifyAttendanceDay({ ...base, log: { check_in: "07:50", check_out: "16:00" }, calculation: { workday: 1, late: false, early: true } }), { code: "early", symbol: "S", label: "Về sớm", workday: 1 });
  assert.deepEqual(classifyAttendanceDay({ ...base, log: { check_in: "08:30", check_out: "16:00" }, calculation: { workday: 1, late: true, early: true } }), { code: "late_early", symbol: "S.M", label: "Đi muộn và về sớm", workday: 1 });
});

test("missing punch remains incomplete and approved late exception is present", () => {
  assert.equal(classifyAttendanceDay({ ...base, log: { check_in: "08:30", check_out: null }, calculation: { workday: 0, late: true, early: false } }).code, "incomplete");
  assert.equal(classifyAttendanceDay({ ...base, log: { check_in: "08:30", check_out: "17:00", late_exception: "sudden_work", late_exception_status: "approved" }, calculation: calculateAttendance({ checkIn: "08:30", checkOut: "17:00", lateException: true, lateExceptionStatus: "approved" }) }).code, "present");
  assert.equal(classifyAttendanceDay({ ...base, leave: { full: true }, log: { check_in: "08:30", check_out: "16:00" }, calculation: { workday: 1, late: true, early: true } }).code, "leave_full");
});

for (const [checkIn, checkOut, code, symbol] of [["08:30", "17:00", "late", "M"], ["07:50", "16:00", "early", "S"], ["08:30", "16:00", "late_early", "S.M"], ["08:15", "16:30", "present", "✓"]]) {
  test(`real calculation classifies ${checkIn}/${checkOut} as ${code}`, () => {
    const result = classifyAttendanceDay({ ...base, log: { check_in: checkIn, check_out: checkOut }, calculation: calculateAttendance({ checkIn, checkOut }) });
    assert.equal(result.code, code);
    assert.equal(result.symbol, symbol);
    assert.equal(result.workday, 1);
    assert.notEqual(exportCellValue(result), "");
  });
}

test("late flags without a workday no longer fall back to incomplete zero and blank export", () => {
  const result = classifyAttendanceDay({ ...base, log: { check_in: "08:30", check_out: "17:00" }, calculation: { late: true, early: false } });
  assert.notEqual(exportCellValue(result), "");
  assert.equal(result.workday, 1);
});

test("incomplete zero workday exports TG while preserving its screen symbol and numeric overrides", () => {
  for (const log of [{ check_in: "08:30" }, { check_out: "17:00" }]) {
    const result = classifyAttendanceDay({ ...base, log, calculation: calculateAttendance({ checkIn: log.check_in, checkOut: log.check_out }) });
    assert.equal(result.code, "incomplete"); assert.equal(result.symbol, "✓"); assert.equal(result.workday, 0);
    assert.equal(exportCellValue(result), "TG");
    assert.equal(exportCellValue(classifyAttendanceDay({ ...base, log, adjustment: { workday: 0.5 } })), 0.5);
  }
});


test("approval removes only the late mark, pending/rejected and note text do not", () => {
  for (const status of ["approved", "pending", "rejected", null]) {
    const log = { check_in: "08:30", check_out: "16:00", late_exception: "sudden_work", late_exception_status: status, note: "Đi muộn do việc phát sinh" };
    const calculation = calculateAttendance({ checkIn: log.check_in, checkOut: log.check_out, lateException: true, lateExceptionStatus: status });
    const result = classifyAttendanceDay({ ...base, log, calculation });
    assert.equal(result.code, status === "approved" ? "early" : "late_early");
    assert.equal(result.workday, 1);
    assert.equal(calculation.late, true);
    assert.equal(calculation.early, true);
  }
});

test("existing precedence and adjustments survive late and early marks", () => {
  const input = { ...base, log: { check_in: "08:30", check_out: "16:00" }, calculation: calculateAttendance({ checkIn: "08:30", checkOut: "16:00" }) };
  for (const [extra, code] of [[{ leave: { full: true } }, "leave_full"], [{ adminNote: "Quên thẻ" }, "forgot_card"], [{ adminNote: "Quên quẹt thẻ" }, "forgot_swipe"], [{ business: true }, "business"], [{ event: true }, "event"]]) {
    assert.equal(classifyAttendanceDay({ ...input, ...extra }).code, code);
  }
  assert.equal(classifyAttendanceDay({ ...base, online: true }).code, "online");
  const adjusted = classifyAttendanceDay({ ...input, adjustment: { workday: 0.5 } });
  assert.equal(adjusted.code, "late_early"); assert.equal(adjusted.workday, 0.5);
  assert.match(adjusted.label, /điều chỉnh/);
});
