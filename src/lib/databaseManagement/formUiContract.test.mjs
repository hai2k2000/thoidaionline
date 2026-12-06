import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const page = readFileSync(new URL("../../components/DatabaseRecordForm.tsx", import.meta.url), "utf8");
const listPage = readFileSync(new URL("../../app/database/records/page.tsx", import.meta.url), "utf8");

test("dynamic record form renders typed controls instead of one universal text input", () => {
  for (const type of ["long_text", "select", "country", "department", "multi_select", "date", "datetime", "number", "url"]) assert.match(page, new RegExp(`data_type === \"${type}\"`));
  assert.match(page, /selectedOptions/);
  assert.match(page, /type=\{inputType\}/);
});

test("record form explains field validation failures returned by the API", () => {
  assert.match(page, /fields\?: FieldError\[\]/);
  assert.match(page, /invalid_url/);
  assert.match(page, /https:\/\//);
});

test("record form hides configured fields and renders field help text", () => {
  assert.match(page, /field\.hidden/);
  assert.match(page, /validation\?\.help|validation\.help/);
  assert.match(page, /text-slate-500/);
});

test("create form supports drag and drop, removing selected files, and retry messaging", () => {
  assert.match(page, /onDragOver/);
  assert.match(page, /onDrop/);
  assert.match(page, /Xóa tệp/);
  assert.match(page, /Tổng số tệp/);
  assert.match(page, /Xem hồ sơ đã lưu/);
});

test("record form recovers from network failures and focuses local validation errors", () => {
  assert.match(page, /catch \{/);
  assert.match(page, /Không thể kết nối máy chủ/);
  assert.match(page, /focusField\(clientErrors\[0\]\.field\)/);
  assert.match(page, /data-field-key/);
});

test("record list translates status values for staff", () => {
  assert.match(listPage, /statusLabels/);
  assert.match(listPage, /statusLabels\[row\.status\]/);
});

test("record detail uses friendly export and history labels", () => {
  const detail = readFileSync(new URL("../../app/database/records/[id]/page.tsx", import.meta.url), "utf8");
  assert.match(detail, /Xuất thông tin hồ sơ/);
  assert.match(detail, /historyLabels/);
  assert.doesNotMatch(detail, />Xuất metadata</);
});

test("record detail exposes delete and restore controls from API capabilities", () => {
  const detail = readFileSync(new URL("../../app/database/records/[id]/page.tsx", import.meta.url), "utf8");
  assert.match(detail, /canDelete\?: boolean/);
  assert.match(detail, /canRestore\?: boolean/);
  assert.match(detail, /Xóa hồ sơ/);
  assert.match(detail, /Khôi phục hồ sơ/);
  assert.match(detail, /requestConfirmation\(/);
});

test("record detail keeps hidden fields only when legacy metadata has a value", () => {
  const detail = readFileSync(new URL("../../app/database/records/[id]/page.tsx", import.meta.url), "utf8");
  assert.match(detail, /hidden/);
  assert.match(detail, /Object\.entries\(detail\.record\.metadata\)/);
  assert.match(detail, /value.*undefined|undefined.*value/);
});

test("record form only lists child categories that contain record types", () => {
  assert.match(page, /recordTypes\.some\(\(type\) => type\.category_id === category\.id\)/);
});

test("record list separates root categories from their child selector", () => {
  assert.match(listPage, /selectableCategories\(categories\)\.filter\(\(category\) => !category\.parent_id\)/);
  assert.match(listPage, /resolved\.mode === "children"/);
  assert.match(listPage, /value=\{resolved\.rootId\}/);
  assert.match(listPage, /value=\{resolved\.subId\}/);
  assert.ok(!listPage.includes("— $" + "{"));
});
