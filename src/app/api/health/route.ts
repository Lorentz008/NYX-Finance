import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { inspectEnvironment } from "@/lib/env";

const VERSION = process.env.npm_package_version || "0.0.0";
const COMMIT = process.env.VERCEL_GIT_COMMIT_SHA || process.env.GIT_COMMIT_SHA || "unknown";

export async function GET(req: Request) {
  const probe = new URL(req.url).searchParams.get("probe");
  // Liveness: process is up — no dependencies. Readiness (default): DB reachable.
  if (probe === "liveness") {
    return NextResponse.json({
      status: "alive",
      service: "nyx-platform",
      version: VERSION,
      commit: COMMIT,
      timestamp: new Date().toISOString(),
    });
  }

  const env = inspectEnvironment();
  try {
    await prisma.$queryRaw`SELECT 1`;
    return NextResponse.json({
      status: env.valid ? "healthy" : "degraded",
      service: "nyx-platform",
      version: VERSION,
      commit: COMMIT,
      database: "connected",
      environmentValid: env.valid,
      capabilities: env.capabilities,
      timestamp: new Date().toISOString(),
    });
  } catch {
    return NextResponse.json(
      {
        status: "unhealthy",
        service: "nyx-platform",
        version: VERSION,
        commit: COMMIT,
        database: "unreachable",
        environmentValid: env.valid,
      },
      { status: 503 }
    );
  }
}
