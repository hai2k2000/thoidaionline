import { test } from "node:test";
import assert from "node:assert/strict";
import { inflateRawSync } from "node:zlib";
import { buildAttendanceExportSheet, buildAttendanceExportXlsx, countBusinessDays } from "./attendanceExport.mjs";
function unzipLocalEntries(buffer) { const files = new Map(); let offset = 0; while (offset + 30 <= buffer.length && buffer.readUInt32LE(offset) === 0x04034b50) { const size = buffer.readUInt32LE(offset + 18); const nameLength = buffer.readUInt16LE(offset + 26); const extraLength = buffer.readUInt16LE(offset + 28); const start = offset + 30; const data = start + nameLength + extraLength; const name = buffer.subarray(start, start + nameLength).toString(); files.set(name, inflateRawSync(buffer.subarray(data, data + size)).toString()); offset = data + size; } return files; }
const days = Array.from({ length: 31 }, (_, i) => `2026-10-${String(i + 1).padStart(2, "0")}`);
const codes = new Map([["2026-10-01", ["present", 1]], ["2026-10-02", ["absent", 0]], ["2026-10-03", ["weekend", 0]], ["2026-10-05", ["business", 1]], ["2026-10-06", ["event", 1]], ["2026-10-07", ["online", 1]], ["2026-10-08", ["forgot_card", 1]], ["2026-10-09", ["forgot_swipe", 1]], ["2026-10-12", ["leave_full", 1]]]);
const grid = { days, rows: [{ staffId: "u1", name: "Nguyễn Văn A", departmentName: "Phòng Tổng hợp", jobTitleName: "Chuyên viên", cells: days.map((date) => ({ date, code: codes.get(date)?.[0] ?? "future", workday: codes.get(date)?.[1] ?? 0 })) }] };
test("October 2026 sheet matches the official attendance template model", () => { const sheet = buildAttendanceExportSheet("2026-10", grid); assert.equal(countBusinessDays("2026-10"), 22); assert.equal(sheet.name, "10"); assert.equal(sheet.rows[0].cells[0].value, "LIÊN HIỆP CÁC TỔ CHỨC"); assert.equal(sheet.rows[1].cells[0].value, "HỮU NGHỊ VIỆT NAM"); assert.equal(sheet.rows[3].cells[0].value, "TẠP CHÍ THỜI ĐẠI"); assert.equal(sheet.rows[3].cells[17].value, "Hà Nội, ngày 31 tháng 10 năm 2026"); assert.equal(sheet.rows[5].cells[0].value, "BẢNG CHẤM CÔNG"); assert.equal(sheet.rows[6].cells[0].value, "Tháng 10/2026"); assert.deepEqual(sheet.rows[8].cells.map((cell) => cell.value), ["TT", "HỌ & TÊN", "CHỨC VỤ", ...Array.from({ length: 31 }, (_, i) => i + 1), "TỔNG", "P", "N", "CL"]); const data = sheet.rows[9].cells; assert.equal(data[2].value, "Chuyên viên"); assert.deepEqual(data.slice(3, 15).map((cell) => cell.value), [1, "", "", "", "CT", "SK", "OL", "QT", "QQ", "", "", "P"]); assert.equal(data[34].value, 7); assert.equal(data[36].formula, "22-AI10"); assert.equal(data[37].formula, "AJ10-AK10"); const text = sheet.rows.flatMap((row) => row.cells.map((cell) => cell.value)).join("|"); for (const token of ["Đi sự kiện", "SK", "Làm việc online", "OL", "Quên thẻ", "QT", "Quên quẹt thẻ", "QQ", "NGƯỜI LẬP BẢNG", "TỔNG BIÊN TẬP"]) assert.match(text, new RegExp(token)); });
test("xlsx contains template merges, formulas, font, page setup, and month sheet name", () => { const files = unzipLocalEntries(buildAttendanceExportXlsx("2026-10", grid)); const sheet = files.get("xl/worksheets/sheet1.xml"); for (const merge of ["A1:C1", "R1:AL1", "A2:C2", "R2:AL2", "A4:C4", "R4:AL4", "A6:AL6", "A7:AL7"]) assert.match(sheet, new RegExp(`mergeCell ref="${merge}"`)); assert.match(sheet, /<f>22-AI10<\/f>/); assert.match(sheet, /orientation="landscape"/); assert.match(sheet, /paperSize="9"/); assert.match(sheet, /fitToWidth="1"/); assert.match(files.get("xl/styles.xml"), /Times New Roman/); assert.match(files.get("xl/workbook.xml"), /sheet name="10"/); });
test("attendance export builds a real xlsx buffer", () => { assert.ok(Buffer.isBuffer(buildAttendanceExportXlsx("2026-10", grid))); });

test("late and early marks export as visible cells and count in total", () => {
  const marked = { ...grid, rows: [{ ...grid.rows[0], cells: days.map((date, index) => ({ date, code: index === 0 ? "late" : index === 1 ? "early" : index === 2 ? "late_early" : "future", workday: index < 3 ? 1 : 0 })) }] };
  const sheet = buildAttendanceExportSheet("2026-10", marked);
  const data = sheet.rows[9].cells;
  assert.deepEqual(data.slice(3, 6).map((cell) => cell.value), ["M", "S", "S.M"]);
  assert.equal(data[34].value, 3);
  const text = sheet.rows.flatMap((row) => row.cells.map((cell) => cell.value)).join("|");
  assert.match(text, /Nghỉ mát:/); assert.match(text, /NM/); assert.doesNotMatch(text, /Nghỉ mát:\|M/);
  assert.match(text, /Đi muộn:.*M/); assert.match(text, /Về sớm:.*S/); assert.match(text, /Đi muộn và về sớm:.*S\.M/);
});


test("footer follows the template: legend in four pairs per row, signatures on one merged row", () => {
  const october = Array.from({ length: 31 }, (_, i) => `2026-10-${String(i + 1).padStart(2, "0")}`);
  const sheet = buildAttendanceExportSheet("2026-10", { days: october, rows: [] }, []);
  const values = sheet.rows.map((row) => row.cells.map((cell) => cell.value));
  const signatureIndex = values.findIndex((row) => row.includes("NGƯỜI LẬP BẢNG"));
  const signatureRow = values[signatureIndex];
  for (const title of ["TRƯỞNG PHÒNG TỔNG HỢP", "KẾ TOÁN TRƯỞNG", "TỔNG BIÊN TẬP"]) assert.ok(signatureRow.includes(title));
  assert.ok(sheet.merges.includes(`A${signatureIndex + 1}:B${signatureIndex + 1}`));
  assert.ok(sheet.merges.includes(`AD${signatureIndex + 1}:AL${signatureIndex + 1}`));
  const firstLegend = values.find((row) => row.includes("Nghỉ phép:"));
  assert.deepEqual([firstLegend[1], firstLegend[2], firstLegend[3], firstLegend[9]], ["Nghỉ phép:", "P", "Con ốm:", "C.ô"]);
  assert.ok(values.some((row) => row.includes("Quên quẹt thẻ:") && row.includes("QQ")));
  assert.equal(sheet.rows[2].cells[0].style, "plain");
});

test("export rows follow the owner's order: TBT, Phó TBT, trưởng phòng, then Nội dung, Truyền thông, Tổng hợp", async () => {
  const { sortAttendanceExportRows } = await import("./attendanceExport.mjs");
  const rows = [
    { name: "TH1", departmentName: "Phòng Tổng hợp", jobTitleCode: "nhan_vien" },
    { name: "TP-TH", departmentName: "Phòng Tổng hợp", jobTitleCode: "truong_phong" },
    { name: "TT1", departmentName: "Phòng Truyền thông", jobTitleCode: "nhan_vien" },
    { name: "PTBT", departmentName: "Ban Biên tập", jobTitleCode: "pho_tong_bien_tap" },
    { name: "ND1", departmentName: "Phòng Nội dung", jobTitleCode: "phong_vien" },
    { name: "TP-ND", departmentName: "Phòng Nội dung", jobTitleCode: "truong_phong" },
    { name: "TBT", departmentName: "Ban Biên tập", jobTitleName: "Tổng biên tập" },
    { name: "ND2", departmentName: "Phòng Nội dung", jobTitleCode: "phong_vien" },
    { name: "X", departmentName: "Phòng khác", jobTitleCode: "nhan_vien" },
  ];
  assert.deepEqual(sortAttendanceExportRows(rows).map((row) => row.name), ["TBT", "PTBT", "TP-ND", "TP-TH", "ND1", "ND2", "TT1", "TH1", "X"]);
});

test("signature block shows the exporter and the template's default signers", () => {
  const october = Array.from({ length: 31 }, (_, i) => `2026-10-${String(i + 1).padStart(2, "0")}`);
  const sheet = buildAttendanceExportSheet("2026-10", { days: october, rows: [] }, [], { preparedBy: "Người Xuất" });
  const values = sheet.rows.map((row) => row.cells.map((cell) => cell.value));
  const titleIndex = values.findIndex((row) => row.includes("NGƯỜI LẬP BẢNG"));
  const names = values[titleIndex + 6];
  assert.deepEqual([names[0], names[3], names[16], names[29]], ["Người Xuất", "Nguyễn Duy Đông", "Lê Thị Bích Thuận", "Lê Quang Thiện"]);
  assert.ok(sheet.merges.includes(`D${titleIndex + 7}:O${titleIndex + 7}`));
});

test("unfiltered export appends the three default staff exactly like the template", () => {
  const sept = Array.from({ length: 30 }, (_, i) => `2026-09-${String(i + 1).padStart(2, "0")}`);
  const listed = [{ staffId: "u1", name: "Người A", departmentName: "Phòng Nội dung", jobTitleName: "Phóng viên", cells: [] }];
  const sheet = buildAttendanceExportSheet("2026-09", { days: sept, rows: listed }, [], { includeDefaultStaff: true, today: "2026-10-30" });
  const values = sheet.rows.map((row) => row.cells.map((cell) => cell.value));
  const linh = values.find((row) => row[1] === "Nguyễn Văn Linh");
  const khanh = values.find((row) => row[1] === "Nguyễn Hồng Khánh");
  const minh = values.find((row) => row[1] === "Đặng Quang Minh");
  assert.deepEqual([linh[0], khanh[0], minh[0]], [2, 3, 4]);
  assert.equal(linh[3], 1); assert.equal(linh[3 + 5], ""); // 01/09 Tue worked, 06/09 Sunday blank
  assert.equal(khanh[3 + 5], 1);
  assert.equal(minh[3], "Ro"); assert.equal(minh[3 + 5], "");
  assert.equal(linh[3 + 30], 22); assert.equal(khanh[3 + 30], 30); assert.equal(minh[3 + 30], 0);
  assert.deepEqual([minh[3 + 32], minh[3 + 33]], [0, 0]);
  const filtered = buildAttendanceExportSheet("2026-09", { days: sept, rows: listed }, [], { includeDefaultStaff: false });
  assert.ok(!filtered.rows.some((row) => row.cells.some((cell) => cell.value === "Nguyễn Văn Linh")));
});


test("workbook serializes marks and unambiguous legend pairs including KX", () => {
  const cells = ["late", "early", "late_early", "incomplete"].map((code, index) => ({ date: `2026-10-0${index + 1}`, code, workday: index < 3 ? 1 : 0 }));
  const marked = { days, rows: [{ ...grid.rows[0], cells }] };
  const sheet = buildAttendanceExportSheet("2026-10", marked);
  const text = sheet.rows.flatMap((row) => row.cells.map((cell) => cell.value)).join("|");
  for (const code of ["NM", "M", "S", "S.M", "KX"]) assert.ok(text.includes(code));
  const xml = unzipLocalEntries(buildAttendanceExportXlsx("2026-10", marked)).get("xl/worksheets/sheet1.xml");
  for (const [ref, mark] of [["D10", "M"], ["E10", "S"], ["F10", "S.M"], ["G10", "KX"]]) assert.ok(xml.includes(`r="${ref}"`) && xml.includes(`>${mark}</t>`));
  assert.match(xml, /<c r="AI10"[^>]*><v>3<\/v><\/c>/);
});
