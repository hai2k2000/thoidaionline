export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.PUSH_DISPATCH_ENABLED !== "1"
    || process.env.NEXT_PHASE === "phase-production-build" || process.env.NEXT_PRIVATE_BUILD_WORKER === "1"
    || process.argv.some(arg => arg === "build")) return;
  const { startPushDispatcher } = await import("@/lib/push/runtime");
  startPushDispatcher();
}

export async function onRequestError(
  error: unknown,
  request: { path: string; method: string },
  context: { routePath: string; routeType: string; renderSource?: string },
) {
  try {
    const { formatRequestError } = await import("@/lib/requestErrorLog.mjs");
    console.error(formatRequestError(error, request, context));
  } catch {
    // Logging must never turn into a second failure.
  }
}
