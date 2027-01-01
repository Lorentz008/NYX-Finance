// Minimal error tracking: forward unhandled request errors to the existing
// operational-alert webhook (ALERT_WEBHOOK_URL) instead of adding a Sentry dependency.
export async function onRequestError(
  err: { digest: string } & Error,
  request: { path: string; method: string },
  context: { routerKind: string; routePath: string; routeType: string }
): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { sendOperationalAlert } = await import("@/lib/monitoring/alerts");
    await sendOperationalAlert({
      event: "unhandled_request_error",
      severity: "critical",
      title: "Unhandled request error",
      message: err.message || "unknown error",
      metadata: {
        digest: err.digest,
        path: request.path,
        method: request.method,
        routerKind: context.routerKind,
        routePath: context.routePath,
        routeType: context.routeType,
      },
    });
  }
}
