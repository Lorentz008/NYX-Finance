import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";
import { dispatchWebhookEvent } from "@/lib/payment-engine/webhooks";

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireTenantContext(req, "developers:write");
    const { id } = await context.params;
    const { active } = z.object({ active: z.boolean() }).parse(await req.json());

    const existing = await prisma.webhook.findFirst({
      where: { id, organizationId: ctx.organization.id },
    });
    if (!existing) throw new HttpError(404, "WEBHOOK_NOT_FOUND", "Webhook not found.");

    const updated = await prisma.webhook.update({
      where: { id },
      data: { active },
      select: { id: true, url: true, active: true, events: true, secretPreview: true },
    });

    return NextResponse.json({ webhook: updated });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireTenantContext(req, "developers:write");
    const { id } = await context.params;

    const existing = await prisma.webhook.findFirst({
      where: { id, organizationId: ctx.organization.id },
    });
    if (!existing) throw new HttpError(404, "WEBHOOK_NOT_FOUND", "Webhook not found.");

    const deliveries = await dispatchWebhookEvent({
      organizationId: ctx.organization.id,
      eventType: existing.events[0] || "payment.captured",
      payload: {
        testPing: true,
        webhookId: existing.id,
        message: "NYX simulated webhook verification event",
      },
    });

    return NextResponse.json({ deliveries });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireTenantContext(req, "developers:write");
    const { id } = await context.params;

    const existing = await prisma.webhook.findFirst({
      where: { id, organizationId: ctx.organization.id },
    });
    if (!existing) throw new HttpError(404, "WEBHOOK_NOT_FOUND", "Webhook not found.");

    await prisma.webhook.delete({ where: { id } });
    return NextResponse.json({ deleted: true });
  } catch (err) {
    return handleApiError(err);
  }
}
