export function approvalSelection(rows, approvableIds, status = "") {
  if (status && status !== "pending_review") return [];
  const allowed = new Set(approvableIds);
  return rows.filter((row) => row.status === "pending_review" && allowed.has(row.id));
}

export async function runBulkApproval(items, { getRecord, approve, onProgress }) {
  const result = { succeeded: [], skipped: [], failed: [] };
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    onProgress?.(index + 1, items.length);
    try {
      const detail = await getRecord(item.id);
      const current = detail?.record?.record;
      if (!current || typeof current.status !== "string" || typeof current.updated_at !== "string") throw new Error("Không thể tải hồ sơ để kiểm tra.");
      if (current?.status !== "pending_review") { result.skipped.push({ item, reason: "không còn ở trạng thái chờ duyệt" }); continue; }
      if (current.updated_at !== item.updated_at) { result.skipped.push({ item, reason: "vừa được sửa, vui lòng xem lại" }); continue; }
      const response = await approve(item.id);
      if (!response.ok) throw new Error(response.error ?? "Không thể duyệt hồ sơ");
      result.succeeded.push(item);
    } catch (error) { result.failed.push({ item, reason: error instanceof Error ? error.message : "Không thể duyệt hồ sơ" }); }
  }
  return result;
}

export function summarizeApproval(result) { return { count: result.succeeded.length, issues: [...result.skipped, ...result.failed].map(({ item, reason }) => ({ code: item.record_code, reason })) }; }

export function createApprovalRunner() {
  let running = false;
  return async (operation) => {
    if (running) return null;
    running = true;
    try { return await operation(); } finally { running = false; }
  };
}

/** Approved rows on the current page that can be selected for a bulk return (unapprove). */
export function returnSelection(rows, status = "") {
  if (status && status !== "approved") return [];
  return rows.filter((row) => row.status === "approved");
}

/**
 * Return (unapprove) several approved records with one reason. Each record is re-read first:
 * it is skipped when no longer approved, edited since the list loaded, or not returnable by this user.
 */
export async function runBulkReturn(items, { getRecord, unapprove, onProgress }) {
  const result = { succeeded: [], skipped: [], failed: [] };
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    onProgress?.(index + 1, items.length);
    try {
      const detail = await getRecord(item.id);
      const current = detail?.record?.record;
      if (!current || typeof current.status !== "string" || typeof current.updated_at !== "string") throw new Error("Không thể tải hồ sơ để kiểm tra.");
      if (current.status !== "approved") { result.skipped.push({ item, reason: "không còn ở trạng thái đã duyệt" }); continue; }
      if (current.updated_at !== item.updated_at) { result.skipped.push({ item, reason: "vừa được sửa, vui lòng xem lại" }); continue; }
      if (!detail.record.canUnapprove) { result.skipped.push({ item, reason: "bạn không có quyền trả lại hồ sơ này" }); continue; }
      const response = await unapprove(item.id);
      if (!response.ok) throw new Error(response.error ?? "Không thể trả lại hồ sơ");
      result.succeeded.push(item);
    } catch (error) { result.failed.push({ item, reason: error instanceof Error ? error.message : "Không thể trả lại hồ sơ" }); }
  }
  return result;
}
