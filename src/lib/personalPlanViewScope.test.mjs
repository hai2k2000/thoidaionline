import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { personalPlanViewScope } from "./personalPlanViewScope.mjs";
import { supportedScopesForPermission } from "./rbac/permissionScopes.mjs";
import { RBAC_PERMISSION_CODES } from "./rbac/permissionCatalog.ts";
import { groupPermissions } from "./approvalPermissionView.mjs";

test("schedule.view_all scope resolves to the widest grant", () => {
  assert.equal(personalPlanViewScope(undefined), null);
  assert.equal(personalPlanViewScope([]), null);
  assert.equal(personalPlanViewScope(["department"]), "department");
  assert.equal(personalPlanViewScope(["department", "all"]), "all");
});

test("schedule.view_all is a catalog permission limited to department/all in UI and DB", () => {
  assert.ok(RBAC_PERMISSION_CODES.includes("schedule.view_all"));
  assert.deepEqual(supportedScopesForPermission("schedule.view_all"), ["department", "all"]);
  const sql = readFileSync("supabase/migrations/20261211090000_schedule_view_all_permission.sql", "utf8");
  assert.match(sql, /when p_permission_code in \('attendance\.view_all', 'schedule\.view_all'\) then p_scope in \('department', 'all'\)/);
  const group = groupPermissions([{ code: "schedule.view_all", name: "x" }]).find((item) => item.label === "Lịch & kế hoạch");
  assert.ok(group);
});

test("organization schedule view adds others' personal plans only with schedule.view_all", () => {
  const route = readFileSync("src/app/api/work-schedule/route.ts", "utf8");
  assert.match(route, /personalPlanViewScope\(guard\.actor\.rbacPermissionScopes\?\.\["schedule\.view_all"\]\)/);
  const repository = readFileSync("src/lib/workScheduleRepository.ts", "utf8");
  assert.match(repository, /async listPersonalOfOthers[\s\S]*?\.eq\("schedule_scope", "personal"\)[\s\S]*?if \(scope === "department"\) query = query\.eq\("creator\.department_id"/);
});
