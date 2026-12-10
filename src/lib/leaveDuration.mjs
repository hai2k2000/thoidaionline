// Số ngày nghỉ của một đơn, tính theo buổi giống hệt cách chấm công
// (src/app/api/attendance/route.ts: leavePeriodsForDate): ngày đầu theo
// start_period, ngày cuối theo end_period, các ngày giữa là cả ngày; một buổi
// (sáng/chiều) = 0,5 ngày.
const DAY_MS = 86_400_000;

/** Số ngày lịch từ ngày bắt đầu đến ngày kết thúc (tính cả hai đầu). */
export const leaveCalendarDays = (startDate, endDate) => {
  if (!startDate || !endDate || endDate < startDate) return 0;
  return Math.floor((Date.parse(`${endDate}T12:00:00Z`) - Date.parse(`${startDate}T12:00:00Z`)) / DAY_MS) + 1;
};

const portion = (period) => (period === "morning" || period === "afternoon" ? 0.5 : 1);

/** Số ngày nghỉ thực tế, có tính nửa ngày. */
export const leaveDurationDays = (startDate, endDate, startPeriod = "full", endPeriod = "full") => {
  const calendarDays = leaveCalendarDays(startDate, endDate);
  if (!calendarDays) return 0;
  if (calendarDays === 1) return portion(startPeriod) === 1 && portion(endPeriod) === 1 ? 1 : 0.5;
  return calendarDays - 2 + portion(startPeriod) + portion(endPeriod);
};

/** Hiển thị số ngày kiểu Việt Nam: 0,5 / 1 / 2,5. */
export const formatLeaveDays = (days) => String(days).replace(".", ",");
