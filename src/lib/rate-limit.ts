import { NextResponse } from "next/server";
import { sha256Hex } from "@/lib/crypto";
import { logStructured } from "@/lib/audit";

export type RateLimitScopeType = "ip" | "email" | "org" | "user" | "conn" | "custom";
export type RateLimitFailureMode = "fail_closed" | "fail_open";

export interface RateLimitPolicy {
  name: string;
  limit: number;
  windowMs: number;
  scopeType: RateLimitScopeType;
  failureMode: RateLimitFailureMode;
}

export const RATE_LIMIT_POLICIES = {
  // Authentication & identity endpoints (strict fail-closed brute-force defense)
  auth_login_email: {
    name: "auth_login_email",
    limit: 10,
    windowMs: 15 * 60_000,
    scopeType: "email",
    failureMode: "fail_closed",
  },
  auth_login_ip: {
    name: "auth_login_ip",
    limit: 30,
    windowMs: 15 * 60_000,
    scopeType: "ip",
    failureMode: "fail_closed",
  },
  auth_mobile_login_email: {
    name: "auth_mobile_login_email",
    limit: 10,
    windowMs: 15 * 60_000,
    scopeType: "email",
    failureMode: "fail_closed",
  },
  auth_mobile_login_ip: {
    name: "auth_mobile_login_ip",
    limit: 30,
    windowMs: 15 * 60_000,
    scopeType: "ip",
    failureMode: "fail_closed",
  },
  auth_mobile_refresh_ip: {
    name: "auth_mobile_refresh_ip",
    limit: 30,
    windowMs: 15 * 60_000,
    scopeType: "ip",
    failureMode: "fail_closed",
  },
  auth_mobile_logout_ip: {
    name: "auth_mobile_logout_ip",
    limit: 30,
    windowMs: 15 * 60_000,
    scopeType: "ip",
    failureMode: "fail_closed",
  },
  auth_register_ip: {
    name: "auth_register_ip",
    limit: 10,
    windowMs: 60_000,
    scopeType: "ip",
    failureMode: "fail_closed",
  },
  auth_verify_resend_email: {
    name: "auth_verify_resend_email",
    limit: 3,
    windowMs: 15 * 60_000,
    scopeType: "email",
    failureMode: "fail_closed",
  },
  auth_verify_token_ip: {
    name: "auth_verify_token_ip",
    limit: 20,
    windowMs: 15 * 60_000,
    scopeType: "ip",
    failureMode: "fail_closed",
  },
  auth_forgot_password_ip: {
    name: "auth_forgot_password_ip",
    limit: 5,
    windowMs: 15 * 60_000,
    scopeType: "ip",
    failureMode: "fail_closed",
  },
  auth_reset_password_ip: {
    name: "auth_reset_password_ip",
    limit: 10,
    windowMs: 15 * 60_000,
    scopeType: "ip",
    failureMode: "fail_closed",
  },

  // Tenant-scoped financial mutations (fail-closed, isolated per verified organizationId)
  payments_write_org: {
    name: "payments_write_org",
    limit: 120,
    windowMs: 60_000,
    scopeType: "org",
    failureMode: "fail_closed",
  },
  orders_write_org: {
    name: "orders_write_org",
    limit: 120,
    windowMs: 60_000,
    scopeType: "org",
    failureMode: "fail_closed",
  },
  refunds_write_org: {
    name: "refunds_write_org",
    limit: 60,
    windowMs: 60_000,
    scopeType: "org",
    failureMode: "fail_closed",
  },
  payouts_write_org: {
    name: "payouts_write_org",
    limit: 60,
    windowMs: 60_000,
    scopeType: "org",
    failureMode: "fail_closed",
  },
  checkout_write_org: {
    name: "checkout_write_org",
    limit: 120,
    windowMs: 60_000,
    scopeType: "org",
    failureMode: "fail_closed",
  },
  payment_links_write_org: {
    name: "payment_links_write_org",
    limit: 60,
    windowMs: 60_000,
    scopeType: "org",
    failureMode: "fail_closed",
  },
  qr_codes_write_org: {
    name: "qr_codes_write_org",
    limit: 60,
    windowMs: 60_000,
    scopeType: "org",
    failureMode: "fail_closed",
  },
  integrations_sync_org: {
    name: "integrations_sync_org",
    limit: 20,
    windowMs: 60_000,
    scopeType: "org",
    failureMode: "fail_closed",
  },
  payments_verify_org: {
    name: "payments_verify_org",
    limit: 60,
    windowMs: 60_000,
    scopeType: "org",
    failureMode: "fail_closed",
  },
  invoices_write_org: {
    name: "invoices_write_org",
    limit: 60,
    windowMs: 60_000,
    scopeType: "org",
    failureMode: "fail_closed",
  },
  invoices_send_org: {
    name: "invoices_send_org",
    limit: 30,
    windowMs: 60_000,
    scopeType: "org",
    failureMode: "fail_closed",
  },
  billing_write_org: {
    name: "billing_write_org",
    limit: 20,
    windowMs: 60_000,
    scopeType: "org",
    failureMode: "fail_closed",
  },
  developers_manage_org: {
    name: "developers_manage_org",
    limit: 20,
    windowMs: 60_000,
    scopeType: "org",
    failureMode: "fail_closed",
  },
  team_write_org: {
    name: "team_write_org",
    limit: 30,
    windowMs: 60_000,
    scopeType: "org",
    failureMode: "fail_closed",
  },
  org_create_user: {
    name: "org_create_user",
    limit: 10,
    windowMs: 15 * 60_000,
    scopeType: "user",
    failureMode: "fail_closed",
  },

  // Outbound webhook administration, test delivery & verification (fail-closed per org)
  webhooks_manage_org: {
    name: "webhooks_manage_org",
    limit: 30,
    windowMs: 60_000,
    scopeType: "org",
    failureMode: "fail_closed",
  },
  webhooks_test_dispatch_org: {
    name: "webhooks_test_dispatch_org",
    limit: 30,
    windowMs: 60_000,
    scopeType: "org",
    failureMode: "fail_closed",
  },
  webhooks_retry_org: {
    name: "webhooks_retry_org",
    limit: 30,
    windowMs: 60_000,
    scopeType: "org",
    failureMode: "fail_closed",
  },
  webhooks_verify_org: {
    name: "webhooks_verify_org",
    limit: 60,
    windowMs: 60_000,
    scopeType: "org",
    failureMode: "fail_closed",
  },

  // Uploads & heavy CSV import ingestion (fail-closed per org)
  imports_write_org: {
    name: "imports_write_org",
    limit: 20,
    windowMs: 60_000,
    scopeType: "org",
    failureMode: "fail_closed",
  },
  uploads_write_org: {
    name: "uploads_write_org",
    limit: 30,
    windowMs: 60_000,
    scopeType: "org",
    failureMode: "fail_closed",
  },
  reports_export_org: {
    name: "reports_export_org",
    limit: 30,
    windowMs: 60_000,
    scopeType: "org",
    failureMode: "fail_closed",
  },

  // Public unauthenticated endpoints (fail-closed per IP)
  public_paylink_view_ip: {
    name: "public_paylink_view_ip",
    limit: 120,
    windowMs: 60_000,
    scopeType: "ip",
    failureMode: "fail_closed",
  },
  public_paylink_pay_ip: {
    name: "public_paylink_pay_ip",
    limit: 30,
    windowMs: 60_000,
    scopeType: "ip",
    failureMode: "fail_closed",
  },
  public_contact_ip: {
    name: "public_contact_ip",
    limit: 8,
    windowMs: 60_000,
    scopeType: "ip",
    failureMode: "fail_closed",
  },

  // Signed inbound payment-provider webhooks (narrow fail-open exception: HMAC signature
  // verification and IncomingProviderEvent deduplication still enforce authenticity).
  webhook_inbound_conn: {
    name: "webhook_inbound_conn",
    limit: 600,
    windowMs: 60_000,
    scopeType: "conn",
    failureMode: "fail_open",
  },
  webhook_inbound_ip: {
    name: "webhook_inbound_ip",
    limit: 300,
    windowMs: 60_000,
    scopeType: "ip",
    failureMode: "fail_open",
  },
} as const satisfies Record<string, RateLimitPolicy>;

export type RateLimitPolicyName = keyof typeof RATE_LIMIT_POLICIES;

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAt: number;
  backend: "upstash_rest" | "local_memory" | "custom_test" | "unavailable";
  backendUnavailable?: boolean;
  bypassedFailOpen?: boolean;
}

export interface DistributedRateLimitStore {
  readonly backendName: "upstash_rest" | "local_memory" | "custom_test";
  incrementWindow(key: string, windowMs: number): Promise<{ count: number; ttlMs: number }>;
}

export class RateLimitBackendError extends Error {
  readonly code: "REDIS_NOT_CONFIGURED" | "REDIS_REQUEST_FAILED" | "REDIS_INVALID_RESPONSE";
  constructor(
    code: "REDIS_NOT_CONFIGURED" | "REDIS_REQUEST_FAILED" | "REDIS_INVALID_RESPONSE",
    message: string
  ) {
    super(message);
    this.name = "RateLimitBackendError";
    this.code = code;
  }
}

/**
 * Atomic single-round-trip fixed-window increment + expiry script.
 * Guarantees concurrency safety and self-heals keys missing TTL.
 */
const ATOMIC_FIXED_WINDOW_LUA = `
local current = redis.call("INCR", KEYS[1])
if current == 1 then
  redis.call("PEXPIRE", KEYS[1], ARGV[1])
end
local pttl = redis.call("PTTL", KEYS[1])
if pttl < 0 then
  redis.call("PEXPIRE", KEYS[1], ARGV[1])
  pttl = tonumber(ARGV[1])
end
return { current, pttl }
`.trim();

export class UpstashRestRateLimitStore implements DistributedRateLimitStore {
  readonly backendName = "upstash_rest" as const;
  private readonly endpointUrl: string;
  private readonly token: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(params: {
    url: string;
    token: string;
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
  }) {
    const trimmedUrl = params.url.trim().replace(/\/+$/, "");
    let parsed: URL;
    try {
      parsed = new URL(trimmedUrl);
    } catch {
      throw new RateLimitBackendError(
        "REDIS_NOT_CONFIGURED",
        "Distributed rate-limit store URL is malformed."
      );
    }
    if (process.env.NODE_ENV === "production" && parsed.protocol !== "https:") {
      throw new RateLimitBackendError(
        "REDIS_NOT_CONFIGURED",
        "Distributed rate-limit store must use HTTPS in production."
      );
    }
    if (!params.token.trim()) {
      throw new RateLimitBackendError(
        "REDIS_NOT_CONFIGURED",
        "Distributed rate-limit store token is missing."
      );
    }

    this.endpointUrl = parsed.toString().replace(/\/+$/, "");
    this.token = params.token.trim();
    this.timeoutMs = params.timeoutMs ?? 2500;
    this.fetchImpl = params.fetchImpl ?? fetch;
  }

  async incrementWindow(
    key: string,
    windowMs: number
  ): Promise<{ count: number; ttlMs: number }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await this.fetchImpl(this.endpointUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(["EVAL", ATOMIC_FIXED_WINDOW_LUA, "1", key, String(windowMs)]),
        cache: "no-store",
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new RateLimitBackendError(
          "REDIS_REQUEST_FAILED",
          `Rate-limit backend returned HTTP ${response.status}.`
        );
      }

      const json = (await response.json()) as { result?: unknown; error?: unknown };
      if (json.error || !Array.isArray(json.result) || json.result.length < 2) {
        throw new RateLimitBackendError(
          "REDIS_INVALID_RESPONSE",
          "Rate-limit backend returned an unexpected payload."
        );
      }

      const count = Number(json.result[0]);
      const ttlMs = Number(json.result[1]);
      if (!Number.isFinite(count) || count < 1 || !Number.isFinite(ttlMs)) {
        throw new RateLimitBackendError(
          "REDIS_INVALID_RESPONSE",
          "Rate-limit backend returned invalid counter metrics."
        );
      }

      return {
        count,
        ttlMs: ttlMs > 0 ? ttlMs : windowMs,
      };
    } catch (err) {
      if (err instanceof RateLimitBackendError) throw err;
      throw new RateLimitBackendError(
        "REDIS_REQUEST_FAILED",
        "Unable to reach distributed rate-limit store."
      );
    } finally {
      clearTimeout(timer);
    }
  }
}

interface LocalBucket {
  count: number;
  resetAt: number;
}

class LocalMemoryRateLimitStore implements DistributedRateLimitStore {
  readonly backendName = "local_memory" as const;
  private readonly buckets = new Map<string, LocalBucket>();

  incrementSync(key: string, windowMs: number): { count: number; ttlMs: number } {
    const now = Date.now();
    const existing = this.buckets.get(key);

    if (!existing || existing.resetAt <= now) {
      const next: LocalBucket = { count: 1, resetAt: now + windowMs };
      this.buckets.set(key, next);
      if (this.buckets.size > 5000) {
        for (const [k, v] of this.buckets.entries()) {
          if (v.resetAt <= now) this.buckets.delete(k);
        }
      }
      return { count: 1, ttlMs: windowMs };
    }

    existing.count += 1;
    return {
      count: existing.count,
      ttlMs: Math.max(1, existing.resetAt - now),
    };
  }

  async incrementWindow(
    key: string,
    windowMs: number
  ): Promise<{ count: number; ttlMs: number }> {
    return this.incrementSync(key, windowMs);
  }

  clear() {
    this.buckets.clear();
  }
}

const localFallbackStore = new LocalMemoryRateLimitStore();
let customTestStore: DistributedRateLimitStore | null = null;

export function setRateLimitStoreForTests(store: DistributedRateLimitStore | null) {
  customTestStore = store;
}

export function resetLocalRateLimitStore() {
  localFallbackStore.clear();
}

export function isDistributedRateLimitConfigured(): boolean {
  return Boolean(
    process.env.UPSTASH_REDIS_REST_URL?.trim() &&
      process.env.UPSTASH_REDIS_REST_TOKEN?.trim()
  );
}

function getConfiguredRateLimitStore(): DistributedRateLimitStore {
  if (customTestStore) {
    return customTestStore;
  }

  const url = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();

  if (url || token) {
    if (!url || !token) {
      throw new RateLimitBackendError(
        "REDIS_NOT_CONFIGURED",
        "Both UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN must be set together."
      );
    }
    return new UpstashRestRateLimitStore({ url, token });
  }

  if (process.env.NODE_ENV === "production") {
    throw new RateLimitBackendError(
      "REDIS_NOT_CONFIGURED",
      "Distributed Redis rate limiting is not configured for production."
    );
  }

  return localFallbackStore;
}

export function buildRateLimitKey(
  policyName: string,
  scopeType: RateLimitScopeType,
  scopeValue: string
): string {
  const rawPrefix = process.env.RATE_LIMIT_REDIS_KEY_PREFIX?.trim() || "nyx";
  const prefix = rawPrefix.replace(/[^a-zA-Z0-9_-]/g, "") || "nyx";
  const safePolicy = policyName.replace(/[^a-zA-Z0-9_-]/g, "_");
  const normalizedScope =
    scopeType === "email" ? scopeValue.trim().toLowerCase() : scopeValue.trim();
  const scopeDigest = sha256Hex(`${scopeType}:${normalizedScope}`).slice(0, 32);
  return `${prefix}:rl:${safePolicy}:${scopeType}:${scopeDigest}`;
}

export async function checkDistributedRateLimit(params: {
  policyName: string;
  scopeType: RateLimitScopeType;
  scopeValue: string;
  limit: number;
  windowMs: number;
  failureMode?: RateLimitFailureMode;
  store?: DistributedRateLimitStore;
}): Promise<RateLimitResult> {
  const failureMode = params.failureMode ?? "fail_closed";
  const key = buildRateLimitKey(params.policyName, params.scopeType, params.scopeValue);
  const now = Date.now();

  try {
    const store = params.store ?? getConfiguredRateLimitStore();
    const { count, ttlMs } = await store.incrementWindow(key, params.windowMs);
    const resetAt = now + Math.max(1, ttlMs);
    const remaining = Math.max(0, params.limit - count);

    return {
      allowed: count <= params.limit,
      limit: params.limit,
      remaining,
      resetAt,
      backend: store.backendName,
    };
  } catch (err) {
    const reason = err instanceof RateLimitBackendError ? err.code : "REDIS_UNAVAILABLE";
    logStructured("error", "rate_limit_backend_unavailable", {
      policy: params.policyName,
      failureMode,
      reason,
    });

    if (failureMode === "fail_open") {
      return {
        allowed: true,
        limit: params.limit,
        remaining: params.limit,
        resetAt: now + params.windowMs,
        backend: "unavailable",
        backendUnavailable: true,
        bypassedFailOpen: true,
      };
    }

    return {
      allowed: false,
      limit: params.limit,
      remaining: 0,
      resetAt: now + 30_000,
      backend: "unavailable",
      backendUnavailable: true,
    };
  }
}

export async function enforceRateLimitPolicy(
  policyName: RateLimitPolicyName,
  scopeValue: string,
  options?: { store?: DistributedRateLimitStore }
): Promise<RateLimitResult> {
  const policy = RATE_LIMIT_POLICIES[policyName];
  return checkDistributedRateLimit({
    policyName: policy.name,
    scopeType: policy.scopeType,
    scopeValue,
    limit: policy.limit,
    windowMs: policy.windowMs,
    failureMode: policy.failureMode,
    store: options?.store,
  });
}

/**
 * Legacy synchronous helper kept only for backward-compatible unit tests in non-production.
 * Production route handlers must use async `enforceRateLimitPolicy` / `checkDistributedRateLimit`.
 */
export function checkRateLimit(
  identifier: string,
  limit: number = 60,
  windowMs: number = 60_000
): RateLimitResult {
  if (process.env.NODE_ENV === "production") {
    throw new RateLimitBackendError(
      "REDIS_NOT_CONFIGURED",
      "Synchronous in-memory rate limiting is prohibited in production."
    );
  }
  const key = buildRateLimitKey("legacy", "custom", identifier);
  const { count, ttlMs } = localFallbackStore.incrementSync(key, windowMs);
  return {
    allowed: count <= limit,
    limit,
    remaining: Math.max(0, limit - count),
    resetAt: Date.now() + ttlMs,
    backend: "local_memory",
  };
}

export function rateLimitExceededResponse(input: RateLimitResult | number) {
  const isResultObj = typeof input === "object" && input !== null;
  const resetAt = isResultObj ? input.resetAt : input;
  const retryAfter = Math.max(1, Math.ceil((resetAt - Date.now()) / 1000));

  if (isResultObj && input.backendUnavailable) {
    return NextResponse.json(
      {
        error: {
          code: "SERVICE_UNAVAILABLE",
          message: "Rate-limit protection is temporarily unavailable. Please retry shortly.",
          retryAfterSeconds: retryAfter,
        },
      },
      {
        status: 503,
        headers: {
          "Retry-After": String(retryAfter),
        },
      }
    );
  }

  const headers: Record<string, string> = {
    "Retry-After": String(retryAfter),
  };
  if (isResultObj) {
    headers["X-RateLimit-Limit"] = String(input.limit);
    headers["X-RateLimit-Remaining"] = String(input.remaining);
    headers["X-RateLimit-Reset"] = String(Math.ceil(input.resetAt / 1000));
  }

  return NextResponse.json(
    {
      error: {
        code: "RATE_LIMIT_EXCEEDED",
        message: "Too many requests. Please retry after a brief pause.",
        retryAfterSeconds: retryAfter,
      },
    },
    {
      status: 429,
      headers,
    }
  );
}
