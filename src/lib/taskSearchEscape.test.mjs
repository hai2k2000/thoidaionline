import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("task title search treats % and _ as plain characters", async () => {
  const source = await readFile(new URL("./taskRepository.ts", import.meta.url), "utf8");
  assert.match(source, /ilike\("title", `%\$\{escapeIlikeLiteral\(query\.search\)\}%`\)/);
  const lookup = await readFile(new URL("./staffIdentifierLookup.ts", import.meta.url), "utf8");
  const body = lookup.match(/escapeIlikeLiteral\(value: string\): string \{\s*return (.+);/)[1];
  const escape = new Function("value", `return ${body};`);
  assert.equal(escape("50%_a\\b"), "50\\%\\_a\\\\b");
});
