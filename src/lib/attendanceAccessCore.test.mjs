import assert from "node:assert/strict";
import test from "node:test";
import { resolveAnomalyStaffScope } from "./attendanceAccessCore.mjs";

test("anomaly scope fails closed to department or self", () => {
  assert.equal(resolveAnomalyStaffScope({ orgScope: "all", departmentId: null }), "all");
  assert.equal(resolveAnomalyStaffScope({ orgScope: "department", departmentId: "dept-1" }), "department");
  assert.equal(resolveAnomalyStaffScope({ orgScope: null, departmentId: "dept-1" }), "department");
  assert.equal(resolveAnomalyStaffScope({ orgScope: null, departmentId: null }), "self");
  assert.equal(resolveAnomalyStaffScope({ orgScope: "department", departmentId: null }), "self");
});
