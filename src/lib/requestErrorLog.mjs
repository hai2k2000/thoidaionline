// One JSON line per server error, written to stderr so journald keeps it
// (journalctl -u thoidai-work.service | grep request_error).
// Headers, cookies and query strings are left out: they can carry session
// tokens or personal data.
const MAX_STACK = 4000;

export function formatRequestError(error, request, context, now = new Date()) {
  const err = error instanceof Error ? error : null;
  const digest = typeof error === "object" && error !== null && "digest" in error ? String(error.digest ?? "") : undefined;
  const rawPath = typeof request?.path === "string" ? request.path : "";
  return JSON.stringify({
    level: "error",
    event: "request_error",
    at: now.toISOString(),
    digest: digest || undefined,
    method: request?.method,
    path: rawPath.split("?")[0],
    route: context?.routePath,
    routeType: context?.routeType,
    renderSource: context?.renderSource,
    name: err?.name,
    message: err ? err.message : String(error),
    stack: err?.stack ? err.stack.slice(0, MAX_STACK) : undefined,
  });
}
