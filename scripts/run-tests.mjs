import { readdir } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { spawn } from "node:child_process";

const roots = ["src", "scripts", "tests"];
const files = [];

async function collect(directory) {
  let entries;
  try { entries = await readdir(directory, { withFileTypes: true }); } catch { return; }
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) await collect(path);
    else if (entry.isFile() && entry.name.endsWith(".test.mjs") && !entry.name.endsWith(".browser.test.mjs")) files.push(path);
  }
}

for (const root of roots) await collect(root);
files.sort();
const child = spawn(process.execPath, ["--test", ...files.map((file) => relative(process.cwd(), file).split(sep).join("/"))], { stdio: "inherit" });
child.on("exit", (code, signal) => process.exit(signal ? 1 : code ?? 1));
