import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import { HttpError } from "@/lib/rbac";
import { logStructured } from "@/lib/audit";
import { sendOperationalAlert } from "@/lib/monitoring/alerts";

function firstIpFromHeaderValue(value: string | null | undefined): string | null {
  if (!value) return null;
  const candidate = value.split(",")[0]?.trim();
  return candidate && candidate.length > 0 && candidate.length <= 64 ? candidate : null;
}

/**
 * Extracts client IP from proxy headers according to `TRUSTED_PROXY_PROVIDER`:
 * - "vercel" (default): trusts Vercel edge headers (`x-vercel-forwarded-for`, `x-real-ip`, `x-forwarded-for`).
 * - "cloudflare": trusts Cloudflare edge header (`cf-connecting-ip`), ignoring spoofable `x-vercel-forwarded-for`.
 * - "standard": trusts `x-real-ip` and `x-forwarded-for` only.
 */
export function getClientIpFromHeaders(
  headers?: Headers | Record<string, string | string[] | undefined> | null
): string {
  if (!headers) return "127.0.0.1";
  const readHeader = (name: string): string | null => {
    if (typeof (headers as Headers).get === "function") {
      return (headers as Headers).get(name);
    }
    const raw = (headers as Record<string, string | string[] | undefined>)[name];
    return Array.isArray(raw) ? raw[0] ?? null : raw ?? null;
  };

  const proxyProvider = (process.env.TRUSTED_PROXY_PROVIDER || "vercel").toLowerCase();

  if (proxyProvider === "cloudflare") {
    return (
      firstIpFromHeaderValue(readHeader("cf-connecting-ip")) ||
      firstIpFromHeaderValue(readHeader("x-real-ip")) ||
      firstIpFromHeaderValue(readHeader("x-forwarded-for")) ||
      "127.0.0.1"
    );
  }

  if (proxyProvider === "standard") {
    return (
      firstIpFromHeaderValue(readHeader("x-real-ip")) ||
      firstIpFromHeaderValue(readHeader("x-forwarded-for")) ||
      "127.0.0.1"
    );
  }

  return (
    firstIpFromHeaderValue(readHeader("x-vercel-forwarded-for")) ||
    firstIpFromHeaderValue(readHeader("x-real-ip")) ||
    firstIpFromHeaderValue(readHeader("x-forwarded-for")) ||
    "127.0.0.1"
  );
}

export function getClientIp(req: NextRequest | Request): string {
  return getClientIpFromHeaders(req.headers);
}

export const MAX_WEBHOOK_BODY_BYTES = 1024 * 1024; // 1 MiB

/**
 * Reads a request body as UTF-8 text while enforcing a strict maximum byte bound
 * both before buffering (`Content-Length`) and while streaming chunks.
 */
export async function readRawBodyWithLimit(
  req: NextRequest | Request,
  maxBytes: number = MAX_WEBHOOK_BODY_BYTES
): Promise<string> {
  const contentLengthHeader = req.headers.get("content-length");
  if (contentLengthHeader) {
    const declaredBytes = Number(contentLengthHeader);
    if (Number.isFinite(declaredBytes) && declaredBytes > maxBytes) {
      throw new HttpError(
        413,
        "PAYLOAD_TOO_LARGE",
        `Webhook payload exceeds maximum allowed size (${maxBytes} bytes).`
      );
    }
  }

  if (!req.body) {
    const raw = await req.text();
    if (Buffer.byteLength(raw, "utf8") > maxBytes) {
      throw new HttpError(
        413,
        "PAYLOAD_TOO_LARGE",
        `Webhook payload exceeds maximum allowed size (${maxBytes} bytes).`
      );
    }
    return raw;
  }

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new HttpError(
            413,
            "PAYLOAD_TOO_LARGE",
            `Webhook payload exceeds maximum allowed size (${maxBytes} bytes).`
          );
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }

  return Buffer.concat(chunks).toString("utf8");
}

export function isPrismaUniqueConstraintError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: unknown }).code === "P2002"
  );
}

export function handleApiError(err: unknown) {
  if (err instanceof HttpError) {
    return NextResponse.json(
      { error: { code: err.code, message: err.message } },
      { status: err.status }
    );
  }
  if (err instanceof ZodError) {
    return NextResponse.json(
      {
        error: {
          code: "VALIDATION_ERROR",
          message: err.issues[0]?.message || "Invalid input parameters.",
          issues: err.issues.map((i) => ({
            path: i.path.join("."),
            message: i.message,
          })),
        },
      },
      { status: 400 }
    );
  }

  const errMessage = err instanceof Error ? err.message : "Unknown internal error";
  logStructured("error", "unhandled_api_error", {
    message: errMessage,
  });

  void sendOperationalAlert({
    event: "api.unhandled_error",
    severity: "critical",
    title: "Unhandled API 500 Error",
    message: errMessage,
  });

  return NextResponse.json(
    {
      error: {
        code: "INTERNAL_ERROR",
        message: "An unexpected server error occurred.",
      },
    },
    { status: 500 }
  );
}
