/**
 * Phạm vi xem kế hoạch cá nhân của người khác (quyền schedule.view_all).
 * @param {string[] | undefined | null} scopes
 * @returns {"all" | "department" | null}
 */
export function personalPlanViewScope(scopes) {
  if (!Array.isArray(scopes)) return null;
  if (scopes.includes("all")) return "all";
  if (scopes.includes("department")) return "department";
  return null;
}
