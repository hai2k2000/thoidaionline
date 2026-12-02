export function resolveAttendanceAccessFromScopes(scopes) {
  const viewScopes = scopes["attendance.view_all"] ?? [];
  return {
    orgScope: viewScopes.includes("all") ? "all" : viewScopes.includes("department") ? "department" : null,
    canManage: (scopes["attendance.manage"] ?? []).length > 0,
  };
}

export function resolveAnomalyStaffScope({ orgScope, departmentId }) {
  if (orgScope === "all") return "all";
  return departmentId ? "department" : "self";
}
