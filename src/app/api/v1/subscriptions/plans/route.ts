import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";
import { recordAuditLog } from "@/lib/audit";

const planSchema = z.object({
  name: z.string().min(2).max(100),
  description: z.string().max(400).optional(),
  amountMinor: z.number().int().positive().max(1_000_000_000),
  currency: z.enum(["INR", "USD", "EUR", "GBP"]).optional(),
  interval: z.enum(["MONTHLY", "QUARTERLY", "ANNUAL"]),
  trialDays: z.number().int().min(0).max(90).optional().default(0),
});

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "subscriptions:read");
    const plans = await prisma.subscriptionPlan.findMany({
      where: { organizationId: ctx.organization.id },
      include: {
        _count: { select: { subscriptions: true } },
      },
      orderBy: { createdAt: "desc" },
    });
    return NextResponse.json({ plans });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "subscriptions:write");
    const parsed = planSchema.parse(await req.json());

    const plan = await prisma.subscriptionPlan.create({
      data: {
        organizationId: ctx.organization.id,
        name: parsed.name.trim(),
        description: parsed.description?.trim() || null,
        amountMinor: parsed.amountMinor,
        currency: parsed.currency || ctx.organization.currency,
        interval: parsed.interval,
        trialDays: parsed.trialDays,
        active: true,
      },
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "subscription_plan.created",
      resourceType: "SubscriptionPlan",
      resourceId: plan.id,
    });

    return NextResponse.json({ plan }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
