export type GroupKey = "work" | "planning" | "hr" | "assets" | "docs" | "admin";

export type AppNavGroupKey = "work" | "hr" | "assets" | "docs" | "journalism" | "configuration";
export type AppNavGroupItem = { id: string; href: string; label?: string; badge?: number; children?: AppNavGroupItem[] };
export type AppNavGroup = { key: AppNavGroupKey; label: string; items: AppNavGroupItem[]; iconId: string };

const APP_NAV_GROUPS: Array<{ key: AppNavGroupKey; label: string; iconId: string; ids: string[] }> = [
  { key: "work", label: "Công việc", iconId: "tasks", ids: ["assign", "tasks", "projects", "department-plan", "evaluation-summary", "work-report", "weekly-report", "evaluations"] },
  { key: "hr", label: "Nhân sự", iconId: "attendance", ids: ["attendance", "attendance-admin", "work-schedule", "work-schedule-leader", "work-schedule-staff", "duty-schedule", "online-work"] },
  { key: "assets", label: "Tài sản", iconId: "assets", ids: ["my-assets", "assets", "asset-status-requests"] },
  { key: "docs", label: "Tài liệu", iconId: "library", ids: ["library", "database"] },
];

export function groupPhase2Navigation(navigation: { primary: AppNavGroupItem[] }): AppNavGroup[] {
  return APP_NAV_GROUPS.map((definition) => ({
    key: definition.key,
    label: definition.label,
    iconId: definition.iconId,
    items: definition.ids.filter((id) => !["work-schedule-leader", "work-schedule-staff", "duty-schedule", "online-work"].includes(id)).flatMap((id) => navigation.primary.filter((item) => item.id === id).map((item) => ({
      ...item,
      label: item.label ?? item.id,
      ...(id === "work-schedule" ? { children: definition.ids.filter((childId) => ["work-schedule-leader", "work-schedule-staff", "duty-schedule", "online-work"].includes(childId)).flatMap((childId) => navigation.primary.filter((child) => child.id === childId).map((child) => ({ ...child, label: child.label ?? child.id }))) } : {}),
    }))),
  })).filter((group) => group.items.length > 0);
}

export const toggleAppNavGroup = (openGroup: AppNavGroupKey | null, nextGroup: AppNavGroupKey) =>
  openGroup === nextGroup ? null : nextGroup;

export function getInitialAppNavGroup(groups: AppNavGroup[], currentPath: string, isActive: (path: string, href: string) => boolean): AppNavGroupKey | null {
  return groups.find((group) => group.items.some((item) => isActive(currentPath, item.href) || item.children?.some((child) => isActive(currentPath, child.href))))?.key ?? null;
}

export function readAppNavCollapsed(getStorage: (() => Storage | null | undefined) | Storage | null | undefined): boolean {
  try { const storage = typeof getStorage === "function" ? getStorage() : getStorage; return storage?.getItem("thoidai.appnav.collapsed") === "true"; } catch { return false; }
}

export function writeAppNavCollapsed(storage: Storage | null | undefined, collapsed: boolean): void {
  try { storage?.setItem("thoidai.appnav.collapsed", String(collapsed)); } catch { /* unavailable storage is harmless */ }
}

type RoleAccessPolicy = {
  modules: Array<"work" | "hr" | "assets" | "documents" | "performance" | "admin">;
  readOnly: boolean;
  viewAllWorkHr: boolean;
  admin: boolean;
};

const DEFAULT_ACCESS_POLICY: RoleAccessPolicy = {
  modules: ["work", "hr", "assets", "documents", "performance", "admin"],
  readOnly: false,
  viewAllWorkHr: false,
  admin: false,
};

export const getRoleAccessPolicy = (roleCode: string): RoleAccessPolicy =>
  (roleCode === "tbt_read_only" || roleCode === "tong_bien_tap")
    ? { modules: ["work", "hr"], readOnly: true, viewAllWorkHr: true, admin: false }
    : DEFAULT_ACCESS_POLICY;

export const isGroupAllowedForRole = (roleCode: string, group: GroupKey) => {
  if (roleCode !== "tbt_read_only" && roleCode !== "tong_bien_tap") return true;
  return group === "work" || group === "hr";
};

export type Group = {
  key: GroupKey;
  label: string;
  items: { href: string; label: string }[];
};

export const groups: Group[] = [
  {
    key: "work",
    label: "Quản lý công việc",
    items: [
      { href: "/", label: "Giao việc" },
      { href: "/tasks/active", label: "CV đang triển khai" },
      { href: "/tasks/pending-review", label: "CV chờ duyệt" },
      { href: "/tasks/done", label: "CV hoàn thành" },
      { href: "/performance", label: "Đánh giá" },
    ],
  },
  {
    key: "planning",
    label: "Nhiệm vụ cá nhân",
    items: [
      { href: "/tasks/personal/new", label: "Tạo nhiệm vụ cá nhân" },
      { href: "/tasks?type=personal", label: "Danh sách nhiệm vụ cá nhân" },
    ],
  },
  {
    key: "hr",
    label: "Quản lý nhân sự",
    items: [
      { href: "/hr-profiles", label: "Hồ sơ nhân sự" },
      { href: "/attendance", label: "Chấm công" },
    ],
  },
  {
    key: "assets",
    label: "Quản lý tài sản",
    items: [
      { href: "/assets", label: "Danh sách tài sản" },
      { href: "/assets/new", label: "Thêm tài sản" },
    ],
  },
  {
    key: "docs",
    label: "Quản lý tài liệu",
    items: [
      { href: "/documents/common", label: "Tài liệu chung" },
      { href: "/documents", label: "Danh sách tài liệu" },
      { href: "/documents/new", label: "Thêm tài liệu" },
    ],
  },
  {
    key: "admin",
    label: "Cấu hình",
    items: [
      { href: "/users", label: "Quản lý nhân viên" },
      { href: "/job-titles", label: "Quản lý chức vụ" },
      { href: "/departments", label: "Phòng ban" },
      { href: "/permissions", label: "Phân quyền" },
    ],
  },
];

export const isActive = (currentPath: string, href: string) => {
  if (href === "/") return currentPath === "/";
  if (href === "/planning") return currentPath === "/planning" || currentPath === "/my-tasks";
  if (href === "/planning/reports") return currentPath === "/planning/reports";
  if (href === "/tasks/active") return currentPath === "/tasks/active";
  if (href === "/tasks/pending-review") return currentPath === "/tasks/pending-review";
  if (href === "/tasks/done") return currentPath === "/tasks/done";
  if (href === "/documents") return currentPath === "/documents";
  if (href === "/assets") return currentPath === "/assets";
  return currentPath === href;
};

export const isSidebarGroupVisible = (key: GroupKey) => !["planning", "assets", "docs"].includes(key);

export const toggleOpenGroup = (openGroup: GroupKey | null, nextGroup: GroupKey) =>
  openGroup === nextGroup ? null : nextGroup;

export const getInitialOpenGroup = (visibleGroups: Group[], currentPath: string): GroupKey | null =>
  visibleGroups.find((group) => group.key === "planning" && group.items.some((item) => isActive(currentPath, item.href)))?.key
    ?? visibleGroups.find((group) => group.key === "work")?.key
    ?? visibleGroups.find((group) => group.items.some((item) => isActive(currentPath, item.href)))?.key
    ?? null;
