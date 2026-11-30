import { readSheet } from "read-excel-file/node";
import ExcelJS from "exceljs";

export async function readSheetWithMergedCells(buffer) {
  const rows = await readSheet(buffer);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const worksheet = workbook.worksheets[0];
  if (!worksheet) return rows;

  let width = rows[0]?.length ?? 0;
  for (const range of worksheet.model.merges ?? []) {
    const [start, end] = range.split(":");
    const { row: top, col: left } = worksheet.getCell(start);
    const { row: bottom, col: right } = worksheet.getCell(end ?? start);
    // Keep readSheet's conversions (including dates and cached formula values).
    const value = rows[top - 1]?.[left - 1];
    if (value == null) continue;
    width = Math.max(width, right);
    for (let rowIndex = top - 1; rowIndex < bottom; rowIndex += 1) {
      rows[rowIndex] ??= [];
      for (let columnIndex = left - 1; columnIndex < right; columnIndex += 1) {
        rows[rowIndex][columnIndex] = value;
      }
    }
  }
  // Non-empty merges can extend beyond the trailing rows/columns readSheet trims.
  for (const row of rows) {
    for (let column = 0; column < width; column += 1) row[column] ??= null;
  }
  return rows;
}
