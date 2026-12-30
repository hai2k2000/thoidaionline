import { readSheetWithMergedCells } from "./excelMergedCells.mjs";

export const DUTY_IMPORT_POSITIONS = ["Xuất bản", "Biên tập", "Phóng viên"];

const normalizeText = (value) => String(value ?? "").normalize("NFC").replace(/\s+/g, " ").trim();

export function normalizeDutyRosterName(value) {
  return normalizeText(value).toLocaleLowerCase("vi-VN");
}

function asIsoDate(value) {
  if (value instanceof Date && !Number.isNaN(value.valueOf())) return value.toISOString().slice(0, 10);
  if (typeof value === "string") {
    const match = value.trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (match) {
      const candidate = `${match[1]}-${String(match[2]).padStart(2, "0")}-${String(match[3]).padStart(2, "0")}`;
      const parsed = new Date(`${candidate}T00:00:00Z`);
      if (!Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === candidate) return candidate;
    }
  }
  return null;
}

const daysInMonth = (month) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();

function fail(message) {
  throw new Error(message);
}

const WEEKDAY_HEADERS = new Map([["chủ nhật", 0], ["cn", 0], ["thứ 2", 1], ["thứ 3", 2], ["thứ 4", 3], ["thứ 5", 4], ["thứ 6", 5], ["thứ 7", 6]]);

function titleMonth(rows) {
  for (const row of rows) {
    for (const cell of row ?? []) {
      if (typeof cell !== "string") continue;
      const match = normalizeText(cell).match(/tháng\s*(\d{1,2})\s*(?:\/|-|\.|năm)\s*(\d{4})(?!\d)/i);
      if (match && Number(match[1]) >= 1 && Number(match[1]) <= 12) return `${match[2]}-${match[1].padStart(2, "0")}`;
    }
  }
  return null;
}

// Ô ngày hiển thị d/m nên năm gõ sai không nhìn thấy được. Khi năm ở tiêu đề khác năm trong ô,
// cột thứ quyết định năm nào đúng; không phân định được thì từ chối thay vì nhập nhầm tháng.
function resolveYear(rows, headerIndex, month, dateHeaders) {
  const title = titleMonth(rows.slice(0, headerIndex));
  if (!title || title === month || title.slice(5) !== month.slice(5)) return { month, warning: null };
  const titleYear = title.slice(0, 4);
  const cellYear = month.slice(0, 4);
  const weekdays = (rows[headerIndex] ?? []).map((cell) => WEEKDAY_HEADERS.get(normalizeDutyRosterName(cell)));
  const matches = (year) => daysInMonth(`${year}${month.slice(4)}`) === dateHeaders.size && [...dateHeaders].every(([date, column]) => weekdays[column] !== undefined && new Date(`${year}${date.slice(4)}T00:00:00Z`).getUTCDay() === weekdays[column]);
  const titleMatches = matches(titleYear);
  if (titleMatches === matches(cellYear)) fail(`Tiêu đề ghi năm ${titleYear} nhưng các ô ngày lưu năm ${cellYear}. Hãy sửa năm trong ô ngày rồi tải lại file.`);
  return titleMatches
    ? { month: title, warning: `Các ô ngày trong file lưu năm ${cellYear}; hệ thống đã dùng năm ${titleYear} theo tiêu đề và cột thứ.` }
    : { month, warning: `Tiêu đề file ghi năm ${titleYear}; hệ thống dùng năm ${cellYear} theo ô ngày và cột thứ.` };
}

export function parseDutyRosterWorkbook(workbook) {
  const sheet = workbook?.sheets?.find((item) => Array.isArray(item?.rows) && item.rows.some((row) => normalizeDutyRosterName(row?.[0]).includes("nhân sự/ngày")));
  if (!sheet) fail("Không tìm thấy sheet dữ liệu lịch trực.");
  const rows = sheet.rows;
  const headerIndex = rows.findIndex((row) => normalizeDutyRosterName(row?.[0]).includes("nhân sự/ngày"));
  if (headerIndex < 0) fail("Không nhận diện được dòng tiêu đề Nhân sự/Ngày.");

  const dateHeaders = new Map();
  let currentMonth = null;
  const assignments = [];
  let currentDates = null;
  for (let index = headerIndex + 1; index < rows.length; index += 1) {
    const row = rows[index] ?? [];
    const foundDates = new Map();
    for (let column = 1; column < row.length; column += 1) {
      const date = asIsoDate(row[column]);
      if (date) foundDates.set(column, date);
    }
    if (foundDates.size) {
      currentDates = foundDates;
      for (const [column, date] of foundDates) {
        const month = date.slice(0, 7);
        if (currentMonth && month !== currentMonth) fail("File chứa nhiều tháng khác nhau.");
        currentMonth = month;
        if (dateHeaders.has(date)) fail(`Ngày ${date} bị lặp trong file.`);
        dateHeaders.set(date, column);
      }
      continue;
    }
    const position = normalizeText(row[0]);
    if (!DUTY_IMPORT_POSITIONS.includes(position)) {
      const hasValues = row.some((cell) => cell != null && normalizeText(cell));
      if (currentDates && position && hasValues) fail(`Vị trí không hợp lệ: ${position}.`);
      continue;
    }
    if (!currentDates) fail(`Thiếu dòng ngày trước vị trí ${position}.`);
    for (const [column, date] of currentDates) {
      const name = normalizeText(row[column]);
      if (!name) fail(`Thiếu nhân sự ${position} ngày ${date}.`);
      assignments.push({ date, position, name });
    }
  }
  if (!currentMonth || !dateHeaders.size) fail("File không có ngày trực hợp lệ.");
  const expectedDays = daysInMonth(currentMonth);
  const expectedDates = new Set(Array.from({ length: expectedDays }, (_, index) => `${currentMonth}-${String(index + 1).padStart(2, "0")}`));
  if (dateHeaders.size !== expectedDays || [...expectedDates].some((date) => !dateHeaders.has(date))) fail(`File phải có đủ các ngày 01-${String(expectedDays).padStart(2, "0")} của tháng ${currentMonth}.`);
  const expectedRows = expectedDays * DUTY_IMPORT_POSITIONS.length;
  if (assignments.length !== expectedRows) fail(`File phải có đủ ${expectedRows} phân công cho tháng ${currentMonth}.`);
  const seen = new Set();
  for (const row of assignments) {
    const key = `${row.date}|${row.position}`;
    if (seen.has(key)) fail(`Phân công ${row.position} ngày ${row.date} bị lặp.`);
    seen.add(key);
  }
  assignments.sort((a, b) => a.date.localeCompare(b.date) || DUTY_IMPORT_POSITIONS.indexOf(a.position) - DUTY_IMPORT_POSITIONS.indexOf(b.position));
  const { month, warning } = resolveYear(rows, headerIndex, currentMonth, dateHeaders);
  return { month, rows: assignments.map((row) => ({ ...row, date: `${month}${row.date.slice(7)}` })), warning };
}

export async function readDutyRosterWorkbook(buffer) {
  const rows = await readSheetWithMergedCells(buffer);
  return parseDutyRosterWorkbook({ sheets: [{ name: "Sheet1", rows }] });
}
