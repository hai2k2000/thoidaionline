import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { formatRequestError } from "./requestErrorLog.mjs";

test("server errors are logged as one JSON line without query, headers or cookies", () => {
  const error = Object.assign(new Error("boom"), { digest: "123abc" });
  const line = formatRequestError(error, { path: "/tasks?q=secret&token=x", method: "GET", headers: { cookie: "thoidai_work_session=abc" } }, { routePath: "/tasks", routeType: "render", renderSource: "server-rendering" }, new Date("2026-12-08T00:00:00Z"));
  assert.ok(!line.includes("\n"));
  const entry = JSON.parse(line);
  assert.equal(entry.event, "request_error");
  assert.equal(entry.digest, "123abc");
  assert.equal(entry.path, "/tasks");
  assert.equal(entry.route, "/tasks");
  assert.equal(entry.message, "boom");
  assert.doesNotMatch(line, /secret|token=|thoidai_work_session/);
});

test("non-Error values are logged as text", () => {
  const entry = JSON.parse(formatRequestError("plain", { path: "/api/x", method: "POST" }, { routePath: "/api/x", routeType: "route" }));
  assert.equal(entry.message, "plain");
  assert.equal(entry.stack, undefined);
});

test("instrumentation exports onRequestError and the app has error and not-found pages", async () => {
  const source = await readFile(new URL("../instrumentation.ts", import.meta.url), "utf8");
  assert.match(source, /export async function onRequestError/);
  for (const file of ["error.tsx", "global-error.tsx", "not-found.tsx"]) {
    const page = await readFile(new URL(`../app/${file}`, import.meta.url), "utf8");
    assert.match(page, /Về trang chủ|Thử lại/);
  }
});
