import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api-utils";
import { runScheduledJobs } from "@/lib/jobs/scheduled-runner";

function isAuthorizedCronRequest(req: NextRequest): { ok: true } | { ok: false; status: 401 | 503; code: string; message: string } {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) {
    return {
      ok: false,
      status: 503,
      code: "CRON_NOT_CONFIGURED",
      message: "CRON_SECRET is not configured on this server.",
    };
  }

  const authHeader = req.headers.get("authorization") || "";
  if (!authHeader.startsWith("Bearer ")) {
    return {
      ok: false,
      status: 401,
      code: "UNAUTHORIZED",
      message: "Missing cron authorization token.",
    };
  }

  const provided = Buffer.from(authHeader.slice("Bearer ".length).trim(), "utf8");
  const expected = Buffer.from(secret, "utf8");
  if (provided.length !== expected.length || !crypto.timingSafeEqual(provided, expected)) {
    return {
      ok: false,
      status: 401,
      code: "UNAUTHORIZED",
      message: "Invalid cron authorization token.",
    };
  }

  return { ok: true };
}

async function handleCron(req: NextRequest) {
  try {
    const auth = isAuthorizedCronRequest(req);
    if (!auth.ok) {
      return NextResponse.json(
        { error: { code: auth.code, message: auth.message } },
        { status: auth.status }
      );
    }

    const summary = await runScheduledJobs();
    return NextResponse.json({
      ok: true,
      executedAt: new Date().toISOString(),
      summary,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function GET(req: NextRequest) {
  return handleCron(req);
}

export async function POST(req: NextRequest) {
  return handleCron(req);
}
