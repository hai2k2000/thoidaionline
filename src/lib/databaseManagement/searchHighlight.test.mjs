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

test("search covers every metadata field, external links and file names", () => {
  const sql = readFileSync(new URL("../../../supabase/migrations/20261130120000_database_management_v1_search_all_fields.sql", import.meta.url), "utf8");
  assert.doesNotMatch(sql, /f\.searchable = true/);
  assert.match(sql, /from public\.db_record_external_links l where l\.record_id = c\.id/);
  assert.match(sql, /from public\.db_record_files fl where fl\.record_id = c\.id/);
  assert.match(sql, /case when not c\.metadata_denied then/);
});
