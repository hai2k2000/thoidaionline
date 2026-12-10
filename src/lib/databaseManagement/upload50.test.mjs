import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { MAX_FILES_PER_UPLOAD } from "./uploadClient.mjs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("one selection may add up to 50 files", () => {
  assert.equal(MAX_FILES_PER_UPLOAD, 50);
});

test("existing record page accepts several files and caps them at 50", () => {
  const detail = read("../../app/database/records/[id]/page.tsx");
  assert.match(detail, /type="file" multiple accept=\{DATABASE_RECORD_FILE_ACCEPT\}/);
  assert.match(detail, /picked\.slice\(0, MAX_FILES_PER_UPLOAD\)/);
});

test("new record form appends to the selection instead of replacing it", () => {
  const form = read("../../components/DatabaseRecordForm.tsx");
  assert.match(form, /setUploads\(\(current\) => \[\.\.\.current, \.\.\.selected/);
  assert.match(form, /MAX_FILES_PER_UPLOAD - uploads\.length/);
});
