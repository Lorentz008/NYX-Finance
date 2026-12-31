import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { currencyCodeSchema } from "@nyx/validation";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";
import { loadTenantConnectionAdapter } from "@/lib/integrations/registry";
import { recordAuditLog } from "@/lib/audit";

const planSchema = z.object({
  name: z.string().min(2).max(100),
  description: z.string().max(400).optional(),
  amountMinor: z.number().int().positive().max(1_000_000_000),
  currency: currencyCodeSchema.optional(),
  interval: z.enum(["MONTHLY", "QUARTERLY", "ANNUAL"]),
  trialDays: z.number().int().min(0).max(90).optional().default(0),
  providerConnectionId: z.string().optional(),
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
    const currency = parsed.currency || ctx.organization.currency;

    let providerName = "mock";
    let providerConnectionId: string | null = null;
    let providerPlanId: string | null = null;
    let mode = ctx.organization.mode;

    if (parsed.providerConnectionId) {
      const { connection, adapter } = await loadTenantConnectionAdapter(
        ctx.organization.id,
        parsed.providerConnectionId
      );
      if (!adapter.createPlan) {
        throw new HttpError(
          400,
          "PROVIDER_PLAN_UNSUPPORTED",
          `Provider '${connection.provider}' does not support recurring plan creation in NYX.`
        );
      }
      const remotePlan = await adapter.createPlan({
        name: parsed.name.trim(),
        description: parsed.description?.trim(),
        amountMinor: parsed.amountMinor,
        currency,
        interval: parsed.interval,
      });
      providerName = connection.provider.toLowerCase();
      providerConnectionId = connection.id;
      providerPlanId = remotePlan.providerPlanId;
      mode = connection.mode;
    }

    const plan = await prisma.subscriptionPlan.create({
      data: {
        organizationId: ctx.organization.id,
        providerConnectionId,
        provider: providerName,
        providerPlanId,
        mode,
        name: parsed.name.trim(),
        description: parsed.description?.trim() || null,
        amountMinor: parsed.amountMinor,
        currency,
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
      metadata: {
        provider: providerName,
        providerPlanId,
      },
    });

    return NextResponse.json({ plan }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
