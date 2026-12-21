import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { inspectEnvironment } from "@/lib/env";

export async function GET() {
  const env = inspectEnvironment();
  try {
    await prisma.$queryRaw`SELECT 1`;
    return NextResponse.json({
      status: env.valid ? "healthy" : "degraded",
      service: "nyx-platform",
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
        database: "unreachable",
        environmentValid: env.valid,
      },
      { status: 503 }
    );
  }
}
