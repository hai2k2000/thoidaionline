import assert from "node:assert/strict";
import test from "node:test";
import { parseDutyRosterWorkbook } from "./dutyRosterExcel.mjs";

function dayNumberFor(week, day) {
  return week * 7 + day + 1;
}

function cellRows() {
  const rows = [
    ["Lịch trực tháng 10/2026"],
    ["Từ ngày 01-31/10/2026"],
    ["*Ghi chú"],
    ["Nhân sự/Ngày", "Thứ 2", "Thứ 3", "Thứ 4", "Thứ 5", "Thứ 6", "Thứ 7", "Chủ nhật"],
  ];
  for (let week = 0; week < 5; week += 1) {
    const header = Array(8).fill(null);
    for (let day = 0; day < 7; day += 1) {
      const dayNumber = dayNumberFor(week, day);
      if (dayNumber <= 31) header[day + 1] = new Date(Date.UTC(2026, 9, dayNumber));
    }
    rows.push(header);
    for (const position of ["Xuất bản", "Biên tập", "Phóng viên"]) {
      const row = [position];
      for (let day = 0; day < 7; day += 1) row.push(dayNumberFor(week, day) <= 31 ? `${position}-${week}-${day}` : null);
      rows.push(row);
    }
  }
  rows.push([], [], [], []);
  return rows;
}

test("parses the month matrix into one assignment per date and position", () => {
  const result = parseDutyRosterWorkbook({ sheets: [{ name: "Trang tính1", rows: cellRows() }] });
  assert.equal(result.month, "2026-10");
  assert.equal(result.rows.length, 93);
  assert.deepEqual(result.rows[0], { date: "2026-10-01", position: "Xuất bản", name: "Xuất bản-0-0" });
  assert.equal(result.rows.at(-1).date, "2026-10-31");
});

test("rejects a workbook without the required three duty positions", () => {
  const rows = cellRows();
  rows[6][0] = "Sai vị trí";
  assert.throws(() => parseDutyRosterWorkbook({ sheets: [{ name: "Trang tính1", rows }] }), /position|vị trí/i);
});

test("ignores formatted but empty rows after the template", () => {
  const result = parseDutyRosterWorkbook({ sheets: [{ name: "Trang tính1", rows: cellRows().concat(Array.from({ length: 900 }, () => [])) }] });
  assert.equal(result.rows.length, 93);
});

// Bố cục thật của tháng 1/2027: ngày 1 là thứ Sáu.
function januaryRows({ title = "Lịch trực tháng 1/2027", cellYear = 2026, weekdays = true, firstColumn = 5 } = {}) {
  const rows = [
    [title],
    weekdays ? ["Nhân sự/Ngày", "Thứ 2", "Thứ 3", "Thứ 4", "Thứ 5", "Thứ 6", "Thứ 7", "Chủ nhật"] : ["Nhân sự/Ngày"],
  ];
  for (let start = 1 - (firstColumn - 1); start <= 31; start += 7) {
    const days = Array.from({ length: 7 }, (_, index) => start + index).map((day) => (day >= 1 && day <= 31 ? day : null));
    rows.push([null, ...days.map((day) => (day ? new Date(Date.UTC(cellYear, 0, day)) : null))]);
    for (const position of ["Xuất bản", "Biên tập", "Phóng viên"]) rows.push([position, ...days.map((day) => (day ? `${position} ${day}` : null))]);
  }
  return rows;
}
const parseRows = (rows) => parseDutyRosterWorkbook({ sheets: [{ rows }] });

test("uses the title year when date cells carry the wrong year and the weekday columns confirm the title", () => {
  const result = parseRows(januaryRows());
  assert.equal(result.month, "2027-01");
  assert.equal(result.rows.length, 93);
  assert.deepEqual(result.rows[0], { date: "2027-01-01", position: "Xuất bản", name: "Xuất bản 1" });
  assert.equal(result.rows.at(-1).date, "2027-01-31");
  assert.match(result.warning, /2026.*2027/);
});

test("keeps the cell year without a warning when the title agrees", () => {
  const result = parseRows(januaryRows({ cellYear: 2027 }));
  assert.equal(result.month, "2027-01");
  assert.equal(result.warning, null);
});

test("keeps the cell year when only the title is stale", () => {
  const result = parseRows(januaryRows({ title: "Lịch trực tháng 1/2026", cellYear: 2027 }));
  assert.equal(result.month, "2027-01");
  assert.match(result.warning, /2026.*2027/);
});

test("rejects a year mismatch that the weekday columns cannot settle", () => {
  assert.throws(() => parseRows(januaryRows({ weekdays: false })), /2027.*2026/);
  assert.throws(() => parseRows(januaryRows({ firstColumn: 1 })), /2027.*2026/);
});

test("rejects a leap-year title over a 28-day February instead of importing an incomplete month", () => {
  const rows = [["Lịch trực tháng 2/2028"], ["Nhân sự/Ngày", "Thứ 2", "Thứ 3", "Thứ 4", "Thứ 5", "Thứ 6", "Thứ 7", "Chủ nhật"]];
  for (let start = 0; start <= 28; start += 7) {
    const days = Array.from({ length: 7 }, (_, index) => start + index).map((day) => (day >= 1 && day <= 28 ? day : null));
    rows.push([null, ...days.map((day) => (day ? new Date(Date.UTC(2027, 1, day)) : null))]);
    for (const position of ["Xuất bản", "Biên tập", "Phóng viên"]) rows.push([position, ...days.map((day) => (day ? "A" : null))]);
  }
  assert.throws(() => parseRows(rows), /2028.*2027/);
});
