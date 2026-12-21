import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "developers:read");
    const [requestLogs, webhookEvents] = await Promise.all([
      prisma.apiRequestLog.findMany({
        where: { organizationId: ctx.organization.id },
        include: { apiKey: { select: { name: true, keyPrefix: true, mode: true } } },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
      prisma.webhookEvent.findMany({
        where: { organizationId: ctx.organization.id },
        include: { webhook: { select: { url: true } } },
        orderBy: { createdAt: "desc" },
        take: 30,
      }),
    ]);

    return NextResponse.json({ requestLogs, webhookEvents });
  } catch (err) {
    return handleApiError(err);
  }
}
