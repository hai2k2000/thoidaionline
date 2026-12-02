import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const navSource = fs.readFileSync(
  new URL("./AppNav.tsx", import.meta.url),
  "utf8",
);
const authSource = fs.readFileSync(
  new URL("../lib/auth.tsx", import.meta.url),
  "utf8",
);

test("sidebar consumes the canonical Phase-2 navigation policy", () => {
  assert.match(navSource, /getPhase2Navigation/);
  assert.match(navSource, /can_assign_task/);
  assert.match(navSource, /can_evaluate_step1/);
  assert.match(navSource, /can_evaluate_step2/);
  assert.match(navSource, /can_manage_rubrics/);
  assert.match(navSource, /can_manage_users/);
  assert.match(navSource, /can_manage_permissions/);
  assert.doesNotMatch(navSource, /groups\.map|tasks\/active|planning\/reports|href="\/performance"/);
});

test("sidebar renders labels for every restored legacy administration route", () => {
  assert.match(navSource, /users:\s*"Qu\\u1ea3n l\\u00fd nh\\u00e2n vi\\u00ean"/);
  assert.match(navSource, /departments:\s*"Ph\\u00f2ng ban"/);
  assert.match(navSource, /permissions:\s*"Ph\\u00e2n quy\\u1ec1n"/);
});

test("sidebar labels the Department Plan navigation entry", () => {
  assert.match(navSource, /"department-plan": "Kế hoạch phòng ban"/);
});

test("sidebar implements the required off-canvas accessibility contract", () => {
  assert.match(navSource, /role="dialog"/);
  assert.match(navSource, /aria-modal="true"/);
  assert.match(navSource, /Escape/);
  assert.match(navSource, /restoreMenuFocus/);
  assert.match(navSource, /lg:w-\[252px\]/);
});

test("client permission DTO includes every Phase-1 navigation permission", () => {
  assert.match(authSource, /PermissionSet/);
  assert.match(authSource, /can_assign_task/);
  assert.match(authSource, /can_evaluate_step1/);
  assert.match(authSource, /can_evaluate_step2/);
  assert.match(authSource, /can_manage_rubrics/);
});

test("both canonical route shells render the permission-driven sidebar", () => {
  const taskCenter = fs.readFileSync(
    new URL("./TaskCenterShell.tsx", import.meta.url),
    "utf8",
  );
  const taskAssign = fs.readFileSync(
    new URL("./TaskAssignShell.tsx", import.meta.url),
    "utf8",
  );

  assert.match(taskCenter, /<AppNav/);
  assert.match(taskCenter, /query\.journalism === "only" \? "\/tasks\?journalism=only" : basePath/);
  assert.match(taskAssign, /<AppNav/);
  assert.match(taskAssign, /currentPath=\{journalismMode \? "\/journalism\/tasks\/new"/);
});

test("shared desktop and mobile content renders one scoped Journalism section after work", () => {
  assert.match(navSource, /navigation\.journalism\.length > 0/);
  assert.match(navSource, /open=\{journalismOpen \|\| journalismActive\}/);
  assert.match(navSource, /NGHIỆP VỤ BÁO CHÍ/);
  assert.match(navSource, /"journalism-tasks": "Công việc nghiệp vụ báo chí"/);
  assert.match(navSource, /"journalism-structures": "Chủ đề \/ Loạt bài"/);
  assert.equal((navSource.match(/<NavContent/g) || []).length, 2);
  assert.ok(navSource.indexOf('navigation.primary.filter') < navSource.indexOf('navigation.journalism.length > 0'));
  assert.ok(navSource.indexOf('navigation.journalism.length > 0') < navSource.indexOf('navigation.configuration.length > 0'));
  const detail = fs.readFileSync(new URL('./TaskDetailShell.tsx', import.meta.url), 'utf8');
  assert.match(detail, /currentPath=\{task\.journalism/);
});

test("mobile shell keeps primary controls touch-friendly and context-rich", () => {
  assert.match(navSource, /data-testid="mobile-nav-trigger"/);
  assert.match(navSource, /min-h-\[48px\]/);
  assert.match(navSource, /data-testid="mobile-nav-title"/);
  assert.match(navSource, /aria-label="Mở menu chức năng"/);
  assert.match(navSource, /mobile-menu-sheet/);
  assert.match(navSource, /pb-\[env\(safe-area-inset-bottom\)\]/);
});

test("accordion groups and rail expose the required accessibility hooks", () => {
  assert.match(navSource, /aria-expanded=\{open\}/);
  assert.match(navSource, /role="tooltip"/);
  assert.match(fs.readFileSync(new URL("./appNavState.ts", import.meta.url), "utf8"), /thoidai\.appnav\.collapsed/);
});

test("AppNav keeps canonical Vietnamese labels and portal rail behavior", () => {
  assert.match(navSource, /Menu chính/);
  assert.match(navSource, /Công việc của tôi/);
  assert.match(navSource, /createPortal/);
  assert.match(navSource, /role="tooltip"/);
  assert.match(navSource, /event\.key === "Escape"/);
  assert.doesNotMatch(navSource, /group\.items\.length/);
  assert.match(navSource, /labels\[item\.id as keyof typeof labels\] \?\? item\.id/);
});

test("AppNav preserves the nested work schedule subgroup", () => {
  assert.match(navSource, /item\.id === "work-schedule" && item\.children/);
  assert.match(navSource, /work-schedule-leader/);
  assert.match(navSource, /work-schedule-staff/);
  assert.match(navSource, /duty-schedule/);
  assert.match(navSource, /online-work/);
});

test("shared responsive primitives protect mobile content without changing desktop tables", () => {
  const styles = fs.readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  assert.match(styles, /--mobile-gutter/);
  assert.match(styles, /\.mobile-page-shell/);
  assert.match(styles, /@media \(max-width: 1023px\)/);
  assert.match(styles, /touch-action: manipulation/);
  assert.match(styles, /\.data-table\s*\{[\s\S]*min-width: 680px/);
});
