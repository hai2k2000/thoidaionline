import assert from "node:assert/strict";
import test from "node:test";
import ExcelJS from "exceljs";
import { readSheet } from "read-excel-file/node";
import { readSheetWithMergedCells } from "./excelMergedCells.mjs";
import { readOnlineWorkWorkbook, parseOnlineWorkWorkbook } from "./onlineWorkExcel.mjs";
import { readDutyRosterWorkbook, parseDutyRosterWorkbook, DUTY_IMPORT_POSITIONS } from "./dutyRosterExcel.mjs";

async function workbookBuffer(configure) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Data");
  configure(sheet);
  return workbook.xlsx.writeBuffer();
}

test("fills horizontal and vertical merged ranges from the first worksheet", async () => {
  const buffer = await workbookBuffer((sheet) => {
    sheet.getCell("A1").value = "team";
    sheet.mergeCells("A1:B1");
    sheet.getCell("C1").value = "date";
    sheet.mergeCells("C1:C2");
    sheet.getCell("D2").value = "other";
  });
  const rows = await readSheetWithMergedCells(buffer);
  assert.equal(rows[0][1], "team");
  assert.equal(rows[1][2], "date");
  assert.equal(rows[1][3], "other");
});

test("keeps an empty merged top-left cell empty", async () => {
  const buffer = await workbookBuffer((sheet) => sheet.mergeCells("A1:B1"));
  const rows = await readSheetWithMergedCells(buffer);
  assert.deepEqual(rows, []);
});

const weekendTeam = "C\u00e1c t\u1ed5 l\u00e0m online";

async function onlineBuffer(merged) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("First");
  for (let week = 0; week < 5; week += 1) {
    const dates = Array(7).fill(null);
    const teams = Array(7).fill(null);
    for (let column = 0; column < 7; column += 1) {
      const day = week * 7 + column - 2;
      if (day >= 1 && day <= 31) {
        dates[column] = `${day}/10/2026`;
        teams[column] = column >= 5 ? weekendTeam : "Anh";
      }
    }
    sheet.addRow(dates);
    sheet.addRow(teams);
    if (merged && dates[5] && dates[6]) sheet.mergeCells(week * 2 + 2, 6, week * 2 + 2, 7);
  }
  workbook.addWorksheet("Ignored").getCell("A1").value = "not a schedule";
  return workbook.xlsx.writeBuffer();
}

test("online import fills every merged weekend in a 31-day month", async () => {
  const plain = await onlineBuffer(false);
  const expected = parseOnlineWorkWorkbook({ sheets: [{ rows: await readSheet(plain) }] });
  assert.deepEqual(await readOnlineWorkWorkbook(plain), expected);
  const actual = await readOnlineWorkWorkbook(await onlineBuffer(true));
  assert.deepEqual(actual, expected);
  assert.equal(actual.days.length, 31);
  for (const day of actual.days) {
    const weekday = new Date(`${day.date}T00:00:00Z`).getUTCDay();
    if (weekday === 0 || weekday === 6) assert.deepEqual(day.groups, [weekendTeam]);
  }
});

test("merged date cells retain Date values and count each date once per row", async () => {
  const buffer = await workbookBuffer((sheet) => {
    sheet.addRow([new Date("2026-10-01T00:00:00Z"), null, new Date("2026-10-02T00:00:00Z")]);
    sheet.addRow(["Anh", "Anh", "Anh"]);
    sheet.mergeCells("A1:B1");
  });
  const rows = await readSheetWithMergedCells(buffer);
  assert.ok(rows[0][1] instanceof Date);
  assert.equal(rows[0][1].toISOString(), "2026-10-01T00:00:00.000Z");
  const parsed = await readOnlineWorkWorkbook(buffer);
  assert.deepEqual(parsed.days.map((day) => day.date), ["2026-10-01", "2026-10-02"]);
});

test("a merged title cell holding one date is not treated as a date row", async () => {
  const plain = await onlineBuffer(false);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(plain);
  const sheet = workbook.worksheets[0];
  sheet.spliceRows(1, 0, [new Date("2026-10-01T00:00:00Z")]);
  sheet.mergeCells("A1:G1");
  const titled = await workbook.xlsx.writeBuffer();
  const expected = parseOnlineWorkWorkbook({ sheets: [{ rows: await readSheet(plain) }] });
  assert.deepEqual(await readOnlineWorkWorkbook(titled), expected);
});

test("a date repeated across separate date rows is still rejected as duplicate", async () => {
  const buffer = await workbookBuffer((sheet) => {
    sheet.addRow([new Date("2026-10-01T00:00:00Z"), new Date("2026-10-02T00:00:00Z")]);
    sheet.addRow(["Anh", "Anh"]);
    sheet.addRow([new Date("2026-10-02T00:00:00Z"), new Date("2026-10-03T00:00:00Z")]);
    sheet.addRow(["Anh", "Anh"]);
  });
  await assert.rejects(readOnlineWorkWorkbook(buffer), /2026-10-02.*l\u1eb7p/);
});

test("duty import fills merged staff assignments and preserves the non-merged result", async () => {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Duty");
  sheet.addRow(["Nh\u00e2n s\u1ef1/Ng\u00e0y"]);
  sheet.addRow([null, ...Array.from({ length: 31 }, (_, index) => new Date(Date.UTC(2026, 9, index + 1)))]);
  for (const position of DUTY_IMPORT_POSITIONS) sheet.addRow([position, ...Array(31).fill("Fixture Person")]);
  const plain = await workbook.xlsx.writeBuffer();
  const expected = parseDutyRosterWorkbook({ sheets: [{ rows: await readSheet(plain) }] });
  assert.deepEqual(await readDutyRosterWorkbook(plain), expected);
  sheet.mergeCells("B3:C3");
  sheet.mergeCells("D3:D5");
  const actual = await readDutyRosterWorkbook(await workbook.xlsx.writeBuffer());
  assert.deepEqual(actual, expected);
  assert.equal(actual.rows.length, 93);
});

test("preserves reader types, coordinates and ignores empty merges outside data", async () => {
  const buffer = await workbookBuffer((sheet) => {
    sheet.getCell("B3").value = 0;
    sheet.mergeCells("B3:C4");
    sheet.getCell("D3").value = false;
    sheet.mergeCells("D3:E3");
    sheet.getCell("F3").value = { formula: "1+2", result: 3 };
    sheet.mergeCells("F3:G3");
    sheet.mergeCells("Z100:AA101");
  });
  const rows = await readSheetWithMergedCells(buffer);
  assert.equal(rows[2][1], 0);
  assert.equal(rows[3][2], 0);
  assert.equal(rows[2][4], false);
  assert.equal(rows[2][6], 3);
  assert.equal(rows.length, 4);
});
