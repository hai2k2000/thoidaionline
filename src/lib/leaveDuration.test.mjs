import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { formatLeaveDays, leaveCalendarDays, leaveDurationDays } from "./leaveDuration.mjs";

test("đơn nghỉ một buổi trong ngày tính 0,5 ngày", () => {
  assert.equal(leaveDurationDays("2026-12-11", "2026-12-11", "afternoon", "afternoon"), 0.5);
  assert.equal(leaveDurationDays("2026-12-11", "2026-12-11", "morning", "morning"), 0.5);
  assert.equal(leaveDurationDays("2026-12-11", "2026-12-11", "full", "full"), 1);
  assert.equal(leaveDurationDays("2026-12-11", "2026-12-11"), 1);
});

test("đơn nhiều ngày: ngày đầu/cuối theo buổi, ngày giữa cả ngày (khớp chấm công)", () => {
  assert.equal(leaveDurationDays("2026-12-10", "2026-12-12", "full", "full"), 3);
  assert.equal(leaveDurationDays("2026-12-10", "2026-12-12", "afternoon", "morning"), 2);
  assert.equal(leaveDurationDays("2026-12-10", "2026-12-11", "afternoon", "full"), 1.5);
  assert.equal(leaveDurationDays("2026-12-11", "2026-12-10", "full", "full"), 0);
  assert.equal(leaveCalendarDays("2026-12-10", "2026-12-12"), 3);
});

test("hiển thị dấu phẩy thập phân", () => {
  assert.equal(formatLeaveDays(0.5), "0,5");
  assert.equal(formatLeaveDays(2), "2");
});

test("form, danh sách đơn và tổng công dùng số ngày theo buổi", () => {
  const page = readFileSync("src/app/attendance/page.tsx", "utf8");
  assert.match(page, /leaveDurationDays\(leaveForm\.startDate, leaveForm\.endDate, leaveForm\.startPeriod, leaveForm\.endPeriod\)/);
  assert.match(page, /leaveDurationDays\(item\.start_date, item\.end_date, item\.start_period, item\.end_period\)/);
  assert.match(page, /r\.day_status\?\.code === "leave_half"/);
  assert.match(page, /leaveWithPermission\.set\(r\.work_date, halfLeave \? 0\.5 : 1\)/);
});
