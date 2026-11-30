export function isSafeExternalUrl(value, allowHttp = false) {
  if (typeof value !== "string" || !(allowHttp ? /^https?:\/\//i : /^https:\/\//i).test(value)) return false;
  try {
    const url = new URL(value);
    return Boolean(url.hostname) && (url.protocol === "https:" || allowHttp && url.protocol === "http:");
  } catch {
    return false;
  }
}

// Same limits as the server (validation.ts) and the db_record_external_links constraints.
export const EXTERNAL_LINK_LABEL_MAX = 200;
export const EXTERNAL_LINK_URL_MAX = 2000;

function urlProblem(url, provider) {
  if (!isSafeExternalUrl(url)) return "địa chỉ phải bắt đầu bằng https:// và là URL hợp lệ.";
  if (url.length > EXTERNAL_LINK_URL_MAX) return `địa chỉ dài ${url.length} ký tự, tối đa ${EXTERNAL_LINK_URL_MAX}.`;
  const parsed = new URL(url);
  if (parsed.username || parsed.password) return "địa chỉ không được chứa tên đăng nhập hoặc mật khẩu.";
  if (provider === "google_drive" && !["drive.google.com", "docs.google.com"].includes(parsed.hostname.toLowerCase())) return "liên kết Google Drive phải thuộc drive.google.com hoặc docs.google.com.";
  return "";
}

export function validateExternalLinkRows(rows) {
  const errors = [];
  if (buildExternalLinksPayload(rows).length > 30) errors.push({ index: -1, message: "Chỉ được thêm tối đa 30 liên kết." });
  rows.forEach((row, index) => {
    const label = row.label.trim(), url = row.url.trim();
    if (!label && !url) return;
    const line = `Liên kết dòng ${index + 1}`;
    if (!label || !url) { errors.push({ index, message: `${line}: vui lòng nhập cả tiêu đề và địa chỉ liên kết.` }); return; }
    if (label.length > EXTERNAL_LINK_LABEL_MAX) errors.push({ index, message: `${line}: tiêu đề dài ${label.length} ký tự, tối đa ${EXTERNAL_LINK_LABEL_MAX}. Vui lòng rút gọn.` });
    const problem = urlProblem(url, row.provider || "web");
    if (problem) errors.push({ index, message: `${line}: ${problem}` });
  });
  return errors;
}

export function buildExternalLinksPayload(rows) {
  return rows.filter((row) => row.label.trim() || row.url.trim()).map((row) => ({ provider: row.provider || "web", url: row.url.trim(), label: row.label.trim() }));
}
