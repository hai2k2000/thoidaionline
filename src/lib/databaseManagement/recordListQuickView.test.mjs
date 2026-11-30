import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isRecordListUrl, recordListReturnUrl, saveRecordListUrl } from "./recordListReturn.mjs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("back to list keeps the search URL and never leaves the records list", () => {
  const store = new Map();
  globalThis.window = { sessionStorage: { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) } };
  assert.equal(recordListReturnUrl(), "/database/records");
  saveRecordListUrl("/database/records?q=hop+dong&page=2");
  assert.equal(recordListReturnUrl(), "/database/records?q=hop+dong&page=2");
  saveRecordListUrl("https://evil.example/");
  assert.equal(recordListReturnUrl(), "/database/records?q=hop+dong&page=2");
  assert.equal(isRecordListUrl("/database/records/abc"), false);
  delete globalThis.window;
});

test("detail back button and suggestions use the saved list URL", () => {
  assert.match(read("../../app/database/records/[id]/page.tsx"), /router\.push\(recordListReturnUrl\(\)\)/);
  assert.match(read("../../components/RecordSearchSuggest.tsx"), /saveRecordListUrl\(listUrl\)/);
  assert.match(read("../../app/database/records/page.tsx"), /rememberRecordListUrl\(/);
});

test("list shows attachment icons and a quick view popup", () => {
  const page = read("../../app/database/records/page.tsx");
  assert.match(page, /<AttachmentBadges value=\{row\.attachments\} \/>/);
  assert.match(page, /setQuickViewId\(row\.id\)/);
  assert.match(page, /<RecordQuickView recordId=\{quickViewId\}/);
  const repo = read("./repository.ts");
  assert.match(repo, /attachments: attachments\.get\(row\.id\) \?\? emptyAttachments/);
  assert.match(repo, /startsWith\("image\/"\)\) item\.images \+= 1/);
  assert.match(read("../../components/RecordQuickView.tsx"), /role="dialog" aria-modal="true"/);
});

test("opening a record from a search carries the term and highlights it", async () => {
  const { recordDetailHref } = await import("./recordListReturn.mjs");
  assert.equal(recordDetailHref("abc", " hop dong "), "/database/records/abc?q=hop%20dong");
  assert.equal(recordDetailHref("abc", ""), "/database/records/abc");
  const detail = read("../../app/database/records/[id]/page.tsx");
  assert.match(detail, /<HighlightText text=\{detail\.record\.title\} query=\{searchQuery\} \/>/);
  assert.match(detail, /<HighlightText text=\{formatMetadataValue\(key, value\)\} query=\{searchQuery\} \/>/);
  assert.match(detail, /SearchHitBanner/);
  assert.match(read("../../app/database/records/page.tsx"), /router\.push\(recordDetailHref\(row\.id, filters\.q\)\)/);
  assert.match(read("../../components/HighlightText.tsx"), /bg-yellow-200/);
});
