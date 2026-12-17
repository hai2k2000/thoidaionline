import { isCollaboratorRole } from "../lib/collaboratorRole.mjs";
import { JOURNALISM_UI_HIDDEN } from "../lib/journalismUiHidden.mjs";
export type Phase2NavigationAccess = {
  roleCode: string;
  hasProjectMembership?: boolean;
  canCreateProject?: boolean;
  departmentCode?: string | null;
  canAccessJournalism?: boolean;
  canAssignTask: boolean;
  canEvaluateStep1: boolean;
  canEvaluateStep2: boolean;
  isDepartmentManager?: boolean;
  canManageRubrics: boolean;
  canManageUsers: boolean;
  canManagePermissions: boolean;
  canManageJournalismStructures?: boolean;
  canViewAssets?: boolean;
  canManageAssets?: boolean;
  canViewDatabase?: boolean;
  rbacPermissionScopes?: Record<string, string[]>;
};

export type Phase2NavigationItem = {
  id: "projects" | "assign" | "assistant" | "attendance" | "attendance-admin" | "duty-schedule" | "online-work" | "online-work-admin" | "duty-roster" | "tasks" | "assets" | "my-assets" | "asset-status-requests" | "evaluations" | "account" | "users" | "departments"
    | "department-plan" | "evaluation-summary" | "permissions" | "evaluation-rubrics" | "evaluation-cycles" | "work-schedule" | "work-schedule-leader" | "work-schedule-staff" | "work-schedule-admin" | "work-report" | "weekly-report" | "journalism-tasks" | "journalism-structures" | "journalism-reports" | "journalism-calendar" | "announcements" | "library" | "database" | "ai-assistant-admin" | "support-tickets";
  href: string;
};

export type Phase2Navigation = {
  primary: Phase2NavigationItem[];
  journalism: Phase2NavigationItem[];
  account: Phase2NavigationItem[];
  configuration: Phase2NavigationItem[];
  showEvaluationTab: boolean;
};

// @ts-expect-error Node source-text tests import this TypeScript module directly.
import { PAUSED_WORK_REPORT_NAV_IDS, WORK_REPORTS_PAUSED } from "../lib/workReportsPause.ts";

export function getPhase2Navigation(
  access: Phase2NavigationAccess,
): Phase2Navigation {
  if (isCollaboratorRole(access.roleCode)) {
    return { primary: [{ id: "tasks", href: "/my-tasks" }, ...(access.hasProjectMembership ? [{ id: "projects", href: "/projects" } as const] : [])], journalism: [], account: [{ id: "account", href: "/account" }], configuration: [], showEvaluationTab: false };
  }
  const canViewAllSchedules = access.isDepartmentManager === true || ["admin", "tong_bien_tap", "pho_tong_bien_tap", "truong_phong"].includes(access.roleCode);
  const canAccessDepartmentPlan = ["admin", "tong_bien_tap", "pho_tong_bien_tap"].includes(access.roleCode)
    || (access.isDepartmentManager === true && Boolean(access.departmentCode));
  const canAccessJournalism = access.canAccessJournalism === true
    && (["tong_bien_tap", "pho_tong_bien_tap"].includes(access.roleCode) || access.departmentCode === "editorial");
  const navigation: Phase2Navigation = {
    primary: [
      { id: "announcements", href: "/announcements" } as const,
      ...(access.canAssignTask || ["tong_bien_tap", "pho_tong_bien_tap"].includes(access.roleCode)
        ? [
            { id: "assign", href: "/tasks/assign" } as const,
          ]
        : []),
      ...(["tong_bien_tap", "admin"].includes(access.roleCode)
        ? [{ id: "assistant", href: "/assistant" } as const]
        : []),
      { id: "tasks", href: "/tasks" },
      ...(access.roleCode === "admin" || access.hasProjectMembership || access.canCreateProject ? [{ id: "projects", href: "/projects" } as const] : []),
      ...(access.isDepartmentManager || ["admin", "tong_bien_tap", "tbt_read_only"].includes(access.roleCode) ? [{ id: "work-report", href: "/reports/work" } as const] : []),
      ...(canAccessDepartmentPlan ? [{ id: "department-plan", href: "/planning/department" } as const] : []),
      { id: "weekly-report", href: "/reports/weekly" },
      ...((access.canEvaluateStep1 && access.isDepartmentManager)
        || (access.roleCode === "tong_bien_tap" && access.canEvaluateStep2)
        ? [{ id: "evaluations", href: "/evaluations" } as const]
        : []),
      { id: "evaluation-summary", href: "/evaluation-summary" },
      { id: "attendance", href: "/my-attendance" },
      ...(access.rbacPermissionScopes?.["attendance.view_all"]?.some((scope) => ["department", "all"].includes(scope)) ? [{ id: "attendance-admin", href: "/attendance" } as const] : []),
      { id: "work-schedule", href: "/work-schedule" },
      ...(canViewAllSchedules ? [{ id: "work-schedule-leader", href: "/work-schedule/leadership" } as const] : []),
      { id: "work-schedule-staff", href: "/work-schedule/staff" },
      { id: "duty-schedule", href: "/duty-schedule" },
      { id: "online-work", href: "/online-work" },
      { id: "my-assets", href: "/my-assets" },
      ...((access.canViewAssets || access.canManageAssets) ? [{ id: "assets", href: "/assets" } as const] : []),
      ...(access.canManageAssets ? [{ id: "asset-status-requests", href: "/assets/status-requests" } as const] : []),
      { id: "library", href: "/library" } as const,
      { id: "database", href: "/database/records" } as const,
    ],
    journalism: !JOURNALISM_UI_HIDDEN && canAccessJournalism ? [
      { id: "journalism-tasks", href: "/journalism/tasks" },
      { id: "journalism-calendar", href: "/journalism/calendar" },
      { id: "journalism-reports", href: "/journalism/reports" },
      ...(access.canManageJournalismStructures ? [{ id: "journalism-structures", href: "/journalism/structures" } as const] : []),
    ] : [],
    account: [{ id: "account", href: "/account" }, { id: "support-tickets", href: "/support-tickets" }],
    configuration: [
      ...(access.roleCode === "admin" ? [{ id: "duty-roster", href: "/configuration/duty-roster" } as const, { id: "online-work-admin", href: "/configuration/online-work" } as const, { id: "work-schedule-admin", href: "/configuration/work-schedule" } as const] : []),
      ...(access.roleCode === "admin" && access.canManageUsers
        ? [
            { id: "users", href: "/users" } as const,
            { id: "departments", href: "/departments" } as const,
          ]
        : []),
      ...(access.roleCode === "admin" && access.canManagePermissions
        ? [
            { id: "permissions", href: "/permissions" } as const,
            { id: "ai-assistant-admin", href: "/ai-assistant-admin" } as const,
          ]
        : []),
      ...(access.roleCode === "admin" && access.canManageRubrics
        ? [{
            id: "evaluation-rubrics",
            href: "/configuration/evaluation-rubrics",
          } as const,
          {
            id: "evaluation-cycles",
            href: "/configuration/evaluation-cycles",
          } as const]
        : []),
    ],
    showEvaluationTab:
      access.canEvaluateStep1 || access.canEvaluateStep2,
  };
  const filterPaused = (items: Phase2NavigationItem[]) => WORK_REPORTS_PAUSED
    ? items.filter((item) => !(PAUSED_WORK_REPORT_NAV_IDS as readonly string[]).includes(item.id))
    : items;
  return {
    ...navigation,
    primary: filterPaused(navigation.primary),
    journalism: filterPaused(navigation.journalism),
    account: filterPaused(navigation.account),
    configuration: filterPaused(navigation.configuration),
  };
}

export const LEGACY_TASK_REDIRECTS = {
  "/": {},
  "/tasks/active": { status: "active" },
  "/tasks/pending-review": { status: "pending_review" },
  "/tasks/done": { status: "done" },
  "/my-tasks": { type: "personal" },
  "/planning": { type: "personal" },
  "/planning/reports": { type: "personal", scope: "managed" },
  "/performance": { view: "evaluations" },
} as const;

export type LegacyTaskRoute = keyof typeof LEGACY_TASK_REDIRECTS;

export function buildLegacyTaskRedirect(
  path: LegacyTaskRoute,
  rawSearch = "",
): string {
  const search = new URLSearchParams(
    rawSearch.startsWith("?") ? rawSearch.slice(1) : rawSearch,
  );
  const canonical = LEGACY_TASK_REDIRECTS[path];

  for (const [key, value] of Object.entries(canonical)) {
    search.set(key, value);
  }

  const query = search.toString();
  return query ? `/tasks?${query}` : "/tasks";
}

export type LegacySearchParams = Record<
  string,
  string | string[] | undefined
>;

export function buildLegacyTaskRedirectFromParams(
  path: LegacyTaskRoute,
  params: LegacySearchParams,
): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (Array.isArray(value)) {
      value.forEach((item) => search.append(key, item));
    } else if (value !== undefined) {
      search.append(key, value);
    }
  }
  return buildLegacyTaskRedirect(path, search.toString());
}

// Navigation context only; route authorization continues to use the existing guards.
export function isNavigationActive(currentPath: string, href: string): boolean {
  const [pathname, rawSearch = ""] = currentPath.split("?");
  const search = new URLSearchParams(rawSearch.split("#")[0]);
  const journalismTask = (pathname === "/tasks" || pathname.startsWith("/tasks/") || pathname === "/journalism/tasks" || pathname.startsWith("/journalism/tasks/"))
    && (search.get("journalism") === "only" || pathname === "/journalism/tasks" || pathname.startsWith("/journalism/tasks/") || (pathname === "/tasks/assign" && search.get("kind") === "journalism"));
  if (href === "/journalism/tasks") return journalismTask;
  if (href === "/tasks?journalism=only") return journalismTask;
  if (href === "/tasks/assign") return pathname === href && !journalismTask;
  if (href === "/tasks") return (pathname === href || pathname.startsWith("/tasks/")) && pathname !== "/tasks/assign" && !journalismTask;
  return pathname === href || pathname.startsWith(href + "/");
}

