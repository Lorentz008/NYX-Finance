import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireTenantContext(req, "payments:read");
    const { id } = await context.params;

    const payment = await prisma.payment.findFirst({
      where: {
        id,
        organizationId: ctx.organization.id,
      },
      include: {
        customer: true,
        order: true,
        paymentLink: { select: { id: true, title: true, shortCode: true } },
        subscription: { include: { plan: true } },
        settlement: true,
        attempts: { orderBy: { createdAt: "asc" } },
        refunds: { orderBy: { createdAt: "desc" } },
        disputes: { orderBy: { createdAt: "desc" } },
      },
    });

    if (!payment) {
      throw new HttpError(404, "PAYMENT_NOT_FOUND", "Payment not found.");
    }

    const orgWebhookEvents = await prisma.webhookEvent.findMany({
      where: { organizationId: ctx.organization.id },
      include: { webhook: { select: { url: true } } },
      orderBy: { createdAt: "desc" },
      take: 50,
    });

    const relatedWebhooks = orgWebhookEvents.filter((ev) => {
      const serialized = JSON.stringify(ev.payload);
      return serialized.includes(payment.id);
    });

    return NextResponse.json({ payment, webhookEvents: relatedWebhooks });
  } catch (err) {
    return handleApiError(err);
  }
}
