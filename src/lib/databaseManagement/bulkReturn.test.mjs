import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { returnSelection, runBulkReturn } from "./bulkApprove.mjs";

const item = (id, status = "approved", updated_at = "t1") => ({ id, record_code: `HS-${id}`, title: id, status, updated_at });

test("only approved rows are offered for a bulk return", () => {
  const rows = [item("a"), item("b", "pending_review"), item("c")];
  assert.deepEqual(returnSelection(rows).map((row) => row.id), ["a", "c"]);
  assert.deepEqual(returnSelection(rows, "pending_review"), []);
});

test("bulk return re-checks every record and skips the ones that changed", async () => {
  const details = {
    a: { record: { record: { status: "approved", updated_at: "t1" }, canUnapprove: true } },
    b: { record: { record: { status: "draft", updated_at: "t1" }, canUnapprove: true } },
    c: { record: { record: { status: "approved", updated_at: "t2" }, canUnapprove: true } },
    d: { record: { record: { status: "approved", updated_at: "t1" }, canUnapprove: false } },
    e: { record: { record: { status: "approved", updated_at: "t1" }, canUnapprove: true } },
  };
  const returned = [];
  const result = await runBulkReturn(["a", "b", "c", "d", "e"].map((id) => item(id)), {
    getRecord: async (id) => details[id],
    unapprove: async (id) => { returned.push(id); return id === "e" ? { ok: false, error: "Lỗi máy chủ" } : { ok: true }; },
  });
  assert.deepEqual(returned, ["a", "e"]);
  assert.deepEqual(result.succeeded.map((entry) => entry.id), ["a"]);
  assert.deepEqual(result.skipped.map((entry) => entry.item.id), ["b", "c", "d"]);
  assert.deepEqual(result.failed.map((entry) => [entry.item.id, entry.reason]), [["e", "Lỗi máy chủ"]]);
});

test("list page asks one reason and sends the unapprove action", () => {
  const page = readFileSync(new URL("../../app/database/records/page.tsx", import.meta.url), "utf8");
  assert.match(page, /hasPermission\("record\.sensitive\.access"\) \? returnSelection\(rows, filters\.status\)/);
  assert.match(page, /validateReturnReason\(reason\)/);
  assert.match(page, /action: "unapprove", reason: reason\.trim\(\)/);
  assert.match(page, /Trả lại \(\$\{selectedReturnRows\.length\}\)/);
});

test("one select-all and one action bar drive both approve and return", () => {
  const page = readFileSync(new URL("../../app/database/records/page.tsx", import.meta.url), "utf8");
  assert.match(page, /const actionableRows = \[\.\.\.approvableRows, \.\.\.returnableRows\];/);
  assert.match(page, /aria-label="Chọn tất cả hồ sơ trên trang"/);
  assert.match(page, /aria-label="Thao tác hàng loạt"/);
  assert.match(page, /Duyệt \(\$\{selectedRows\.length\}\)/);
  assert.match(page, /Bỏ chọn/);
  assert.doesNotMatch(page, /returnIds/);
});
