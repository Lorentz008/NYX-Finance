import { logStructured } from "@/lib/audit";
import {
  defaultPinnedHttpsSender,
  resolveAndValidateWebhookHost,
  sanitizeWebhookUrlForLog,
  validateWebhookUrlSyntax,
  type WebhookDnsResolver,
  type WebhookHttpsSender,
} from "@/lib/security/outbound-webhook";

export type OperationalAlertSeverity = "info" | "warning" | "critical";

export interface OperationalAlertInput {
  event: string;
  severity: OperationalAlertSeverity;
  title: string;
  message: string;
  organizationId?: string;
  metadata?: Record<string, string | number | boolean | null | undefined>;
  webhookUrlOverride?: string;
  dnsResolver?: WebhookDnsResolver;
  httpsSender?: WebhookHttpsSender;
  bypassThrottle?: boolean;
}

const ALERT_COOLDOWN_MS = 60_000;
const recentAlertTimestamps = new Map<string, number>();

export function clearAlertThrottleForTesting() {
  recentAlertTimestamps.clear();
}

function redactSafeMetadata(
  meta?: Record<string, string | number | boolean | null | undefined>
): Record<string, string | number | boolean | null> {
  if (!meta) return {};
  const cleaned: Record<string, string | number | boolean | null> = {};
  for (const [k, v] of Object.entries(meta)) {
    if (v === undefined) continue;
    const lower = k.toLowerCase();
    if (
      lower.includes("secret") ||
      lower.includes("token") ||
      lower.includes("password") ||
      lower.includes("key") ||
      lower.includes("auth")
    ) {
      cleaned[k] = "[REDACTED]";
    } else if (typeof v === "string") {
      cleaned[k] = v.slice(0, 200);
    } else {
      cleaned[k] = v;
    }
  }
  return cleaned;
}

/**
 * Dispatches production operational alerts (unhandled 500s, cron failures, reconciliation
 * discrepancies) to an optional Slack / Discord / PagerDuty-compatible HTTPS webhook.
 * Enforces full SSRF / DNS-rebinding protection and never throws back into request handlers.
 */
export async function sendOperationalAlert(
  input: OperationalAlertInput
): Promise<{ sent: boolean; reason?: string }> {
  const targetRaw = (input.webhookUrlOverride ?? process.env.ALERT_WEBHOOK_URL ?? "").trim();
  if (!targetRaw) {
    return { sent: false, reason: "ALERT_WEBHOOK_URL_NOT_CONFIGURED" };
  }

  const dedupeKey = `${input.event}:${input.organizationId ?? "global"}`;
  const now = Date.now();
  if (!input.bypassThrottle) {
    const last = recentAlertTimestamps.get(dedupeKey) ?? 0;
    if (now - last < ALERT_COOLDOWN_MS) {
      return { sent: false, reason: "THROTTLED" };
    }
    recentAlertTimestamps.set(dedupeKey, now);
  }

  try {
    const url = validateWebhookUrlSyntax(targetRaw);
    const addresses = await resolveAndValidateWebhookHost(url, input.dnsResolver);
    const safeMetadata = redactSafeMetadata(input.metadata);

    const payload = {
      text: `[NYX Finance][${input.severity.toUpperCase()}] ${input.title}: ${input.message.slice(0, 300)}`,
      source: "nyx-finance",
      event: input.event,
      severity: input.severity,
      title: input.title,
      message: input.message.slice(0, 500),
      organizationId: input.organizationId ?? null,
      metadata: safeMetadata,
      timestamp: new Date(now).toISOString(),
    };

    const sender = input.httpsSender ?? defaultPinnedHttpsSender;
    const response = await sender({
      url,
      pinnedAddresses: addresses,
      headers: { "Content-Type": "application/json" },
      bodyJson: JSON.stringify(payload),
      timeoutMs: 3000,
    });

    if (response.statusCode < 200 || response.statusCode >= 300) {
      logStructured("warn", "operational_alert_delivery_failed", {
        event: input.event,
        statusCode: response.statusCode,
        target: sanitizeWebhookUrlForLog(targetRaw),
      });
      return { sent: false, reason: `HTTP_${response.statusCode}` };
    }

    return { sent: true };
  } catch (err) {
    logStructured("warn", "operational_alert_blocked_or_errored", {
      event: input.event,
      target: sanitizeWebhookUrlForLog(targetRaw),
      error: err instanceof Error ? err.message.slice(0, 160) : "unknown",
    });
    return {
      sent: false,
      reason: err instanceof Error ? err.message : "ALERT_FAILED",
    };
  }
}
