import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "notifications:read");
    const notifications = await prisma.notification.findMany({
      where: {
        organizationId: ctx.organization.id,
        ...(ctx.userId
          ? { OR: [{ userId: null }, { userId: ctx.userId }] }
          : { userId: null }),
      },
      orderBy: { createdAt: "desc" },
      take: 30,
    });
    return NextResponse.json({ notifications });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "org:read");
    const body = z
      .object({ id: z.string().optional(), markAll: z.boolean().optional() })
      .parse(await req.json());

    if (body.markAll) {
      await prisma.notification.updateMany({
        where: { organizationId: ctx.organization.id, read: false },
        data: { read: true },
      });
    } else if (body.id) {
      await prisma.notification.updateMany({
        where: { id: body.id, organizationId: ctx.organization.id },
        data: { read: true },
      });
    }

    return NextResponse.json({ updated: true });
  } catch (err) {
    return handleApiError(err);
  }
}
