import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validateExternalLinkRows } from "./externalLinks.mjs";
import { validateDatabaseRecordInput } from "./validation.ts";

const row = (label, url, provider = "web") => ({ label, url, provider });

test("client names the row and enforces the server limits", () => {
  const errors = validateExternalLinkRows([row("Ổn", "https://drive.google.com/drive/folders/abc"), row("x".repeat(201), "https://drive.google.com/a"), row("Sai", "http://a.b"), row("Có mật khẩu", "https://u:p@a.b/")]);
  assert.deepEqual(errors.map((error) => error.index), [1, 2, 3]);
  assert.match(errors[0].message, /^Liên kết dòng 2: tiêu đề dài 201 ký tự, tối đa 200/);
  assert.match(errors[1].message, /^Liên kết dòng 3: địa chỉ phải bắt đầu bằng https:\/\//);
  assert.equal(validateExternalLinkRows([row("Ổn", "https://drive.google.com/drive/folders/abc")]).length, 0);
});

test("server reports which link it rejected", () => {
  const base = { categoryId: "00000000-0000-4000-8000-000000000001", recordTypeId: "00000000-0000-4000-8000-000000000002", title: "T", metadata: {} };
  const result = validateDatabaseRecordInput({ ...base, externalLinks: [{ provider: "web", url: "https://a.b/", label: "ok" }, { provider: "web", url: "https://a.b/", label: "x".repeat(201) }] });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((error) => error.field === "externalLinks"));
  assert.ok(result.errors.some((error) => error.field === "externalLinks.1"));
  assert.ok(!result.errors.some((error) => error.field === "externalLinks.0"));
});

test("form caps input length and marks rejected rows", () => {
  const form = readFileSync(new URL("../../components/DatabaseRecordForm.tsx", import.meta.url), "utf8");
  assert.match(form, /maxLength=\{EXTERNAL_LINK_LABEL_MAX\}/);
  assert.match(form, /maxLength=\{EXTERNAL_LINK_URL_MAX\}/);
  assert.match(form, /serverLinkRows/);
});
