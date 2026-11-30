import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const route = readFileSync(new URL("../app/api/attendance/route.ts", import.meta.url), "utf8");

// Filter choices must not shrink after a filter is applied, but grid rows must still honour the filters.
test("filter options use the scope-wide staff list while the grid uses filtered staff", () => {
  assert.match(route, /const optionStaff = staffRows;/);
  assert.match(route, /staff: optionStaff\.map\(/);
  assert.match(route, /const visibleStaff = staffRows\.filter\(\(staff\) => \(!staffId \|\| staff\.id === staffId\) && \(!departmentId \|\| staff\.department_id === departmentId\)\)/);
  assert.match(route, /rows: visibleStaff\.map\(/);
});


test("legacy incomplete filter includes all late and early codes", () => {
  const start = route.indexOf('      if (!statusFilter) return true;');
  const end = route.indexOf('    });', start);
  assert.ok(start >= 0 && end > start);
  const matches = new Function("row", "statusFilter", route.slice(start, end));
  for (const code of ["incomplete", "late", "early", "late_early"]) assert.equal(matches({ day_status: { code } }, "incomplete"), true);
  for (const code of ["present", "absent", "leave_full", "online", "business"]) assert.equal(matches({ day_status: { code } }, "incomplete"), false);
  assert.equal(matches({ day_status: { code: "leave_half" } }, "leave"), true);
  assert.equal(matches({ day_status: { code: "event" } }, "business"), true);
});
