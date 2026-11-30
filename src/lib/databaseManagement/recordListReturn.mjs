// Remembers the records list URL (search term, filters, page) so "Quay lại danh sách" returns to it.
const KEY = "csdl:lastRecordListUrl";
const FALLBACK = "/database/records";

/** Only same-app list URLs are kept, so a stored value can never redirect elsewhere. */
export function isRecordListUrl(url) {
  return typeof url === "string" && (url === FALLBACK || url.startsWith(`${FALLBACK}?`));
}

/** @param {string} url */
export function saveRecordListUrl(url) {
  if (!isRecordListUrl(url)) return;
  try { window.sessionStorage.setItem(KEY, url); } catch { /* storage unavailable */ }
}

export function recordListReturnUrl() {
  try {
    const url = window.sessionStorage.getItem(KEY);
    return isRecordListUrl(url) ? url : FALLBACK;
  } catch {
    return FALLBACK;
  }
}
