import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";
import { computeConsolidatedGroupReport } from "@/lib/finance/group-consolidated";

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "analytics:read");

    let organizations = [
      {
        id: ctx.organization.id,
        name: ctx.organization.name,
        slug: ctx.organization.slug,
        gstin: ctx.organization.gstin,
        currency: ctx.organization.currency,
        mode: ctx.organization.mode,
      },
    ];

    if (ctx.authType !== "api_key" && ctx.userId) {
      const memberships = await prisma.organizationMember.findMany({
        where: {
          userId: ctx.userId,
          status: "ACTIVE",
          role: { in: ["OWNER", "ADMIN", "FINANCE_MANAGER", "FINANCE", "ACCOUNTANT"] },
          organization: { deletedAt: null },
        },
        include: {
          organization: {
            select: {
              id: true,
              name: true,
              slug: true,
              gstin: true,
              currency: true,
              mode: true,
            },
          },
        },
        orderBy: { createdAt: "asc" },
        take: 25,
      });

      if (memberships.length > 0) {
        organizations = memberships.map((m) => m.organization);
      }
    }

    const group = await computeConsolidatedGroupReport({
      organizations,
      groupCurrency: ctx.organization.currency,
    });

    return NextResponse.json({ group });
  } catch (err) {
    return handleApiError(err);
  }
}
