import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import { HttpError } from "@/lib/rbac";
import { logStructured } from "@/lib/audit";

function firstIpFromHeaderValue(value: string | null | undefined): string | null {
  if (!value) return null;
  const candidate = value.split(",")[0]?.trim();
  return candidate && candidate.length > 0 && candidate.length <= 64 ? candidate : null;
}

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

  return (
    firstIpFromHeaderValue(readHeader("x-vercel-forwarded-for")) ||
    firstIpFromHeaderValue(readHeader("cf-connecting-ip")) ||
    firstIpFromHeaderValue(readHeader("x-real-ip")) ||
    firstIpFromHeaderValue(readHeader("x-forwarded-for")) ||
    "127.0.0.1"
  );
}

export function getClientIp(req: NextRequest | Request): string {
  return getClientIpFromHeaders(req.headers);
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

  logStructured("error", "unhandled_api_error", {
    message: err instanceof Error ? err.message : "Unknown internal error",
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
