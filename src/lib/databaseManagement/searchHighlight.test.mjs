import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { foldSearchText, highlightRanges } from "./searchHighlight.mjs";

test("fold matches the server: lowercase, no accents, đ -> d", () => {
  assert.equal(foldSearchText("  Hợp Đồng   Nghiệp vụ "), "hop dong nghiep vu");
  assert.equal(foldSearchText("ĐẠI HỘI Chi bộ"), "dai hoi chi bo");
});

test("highlight finds partial, accent-free words", () => {
  const text = "Hợp đồng nghiệp vụ";
  const ranges = highlightRanges(text, "hop dong");
  assert.deepEqual(ranges.map(([start, end]) => text.slice(start, end)), ["Hợp", "đồng"]);
  assert.deepEqual(highlightRanges(text, "xyz"), []);
});

test("migration folds the same way and ranks by relevance", () => {
  const sql = readFileSync(new URL("../../../supabase/migrations/20261130100000_database_management_v1_search_fold_relevance.sql", import.meta.url), "utf8");
  assert.match(sql, /create or replace function public\.db_search_fold/);
  assert.match(sql, /'relevance'/);
  assert.doesNotMatch(sql, /websearch_to_tsquery/);
  const repo = readFileSync(new URL("./repository.ts", import.meta.url), "utf8");
  assert.match(repo, /\? "relevance" : filters\.sort \?\? "updated_at"/);
});
