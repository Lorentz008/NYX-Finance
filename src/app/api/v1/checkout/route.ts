import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { currencyCodeSchema } from "@nyx/validation";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { generateShortCode } from "@/lib/crypto";
import { loadTenantConnectionAdapter } from "@/lib/integrations/registry";
import { extractReceivingProfileFromAddress } from "@/lib/payments/upi-and-bank";
import { recordAuditLog } from "@/lib/audit";

const createCheckoutSchema = z.object({
  amountMinor: z.number().int().positive().max(1_000_000_000),
  currency: currencyCodeSchema.optional(),
  channel: z.enum(["PROVIDER", "DIRECT_BANK_UPI", "SANDBOX"]).optional(),
  description: z.string().trim().max(240).optional(),
  customerEmail: z.string().email().optional().or(z.literal("")),
  customerName: z.string().trim().max(100).optional(),
  referenceId: z.string().trim().max(80).optional(),
  providerConnectionId: z.string().optional(),
  invoiceId: z.string().optional(),
});

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "payments:read");
    const paymentRequests = await prisma.paymentRequest.findMany({
      where: { organizationId: ctx.organization.id },
      include: {
        providerConnection: {
          select: { id: true, displayName: true, provider: true, mode: true },
        },
        customer: { select: { id: true, name: true, email: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 100,
    });

    return NextResponse.json({ paymentRequests });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "payments:write");
    const rl = await enforceRateLimitPolicy("checkout_write_org", ctx.organization.id);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const parsed = createCheckoutSchema.parse(await req.json());
    const currency = parsed.currency || ctx.organization.currency;
    const appUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";

    let customerId: string | null = null;
    const normalizedEmail = parsed.customerEmail?.trim().toLowerCase();
    if (normalizedEmail) {
      const cust = await prisma.customer.upsert({
        where: {
          organizationId_email: {
            organizationId: ctx.organization.id,
            email: normalizedEmail,
          },
        },
        update: {},
        create: {
          organizationId: ctx.organization.id,
          name: parsed.customerName?.trim() || normalizedEmail.split("@")[0] || "Customer",
          email: normalizedEmail,
        },
      });
      customerId = cust.id;
    }

    if (parsed.providerConnectionId) {
      const { connection, adapter } = await loadTenantConnectionAdapter(
        ctx.organization.id,
        parsed.providerConnectionId
      );

      const session = await adapter.createCheckoutSession({
        amountMinor: parsed.amountMinor,
        currency,
        description: parsed.description,
        referenceId: parsed.referenceId,
        customerEmail: normalizedEmail,
        successUrl: `${appUrl}/dashboard/payments?checkout=return`,
        cancelUrl: `${appUrl}/dashboard/checkout`,
      });

      const created = await prisma.paymentRequest.create({
        data: {
          organizationId: ctx.organization.id,
          providerConnectionId: connection.id,
          customerId,
          invoiceId: parsed.invoiceId || null,
          provider: adapter.providerName,
          providerSessionId: session.providerSessionId,
          checkoutUrl: session.checkoutUrl,
          amountMinor: parsed.amountMinor,
          currency,
          status: session.status,
          description: parsed.description || null,
          mode: connection.mode,
          isSimulated: session.isSimulated,
          metadata: session.rawData as Prisma.InputJsonValue,
        },
      });

      await recordAuditLog({
        organizationId: ctx.organization.id,
        actorId: ctx.userId,
        actorEmail: ctx.userEmail,
        action: "checkout.session_created",
        resourceType: "PaymentRequest",
        resourceId: created.id,
        metadata: { provider: created.provider, mode: created.mode },
        ipAddress: getClientIp(req),
      });

      return NextResponse.json({ paymentRequest: created }, { status: 201 });
    }

    if (parsed.channel === "DIRECT_BANK_UPI") {
      const profile = extractReceivingProfileFromAddress(ctx.organization.address);
      const upiOk =
        profile.upiEnabled && Boolean(profile.upiVpa) && currency.toUpperCase() === "INR";
      const bankOk = profile.bankTransferEnabled && Boolean(profile.bankName);
      if (!upiOk && !bankOk) {
        throw new HttpError(
          400,
          "RECEIVING_ACCOUNT_REQUIRED",
          "Configure your business UPI ID (for INR) or receiving bank account under Settings / Integrations first."
        );
      }

      const link = await prisma.paymentLink.create({
        data: {
          organizationId: ctx.organization.id,
          customerId,
          shortCode: generateShortCode("chk"),
          provider: "direct_bank_upi",
          mode: ctx.organization.mode,
          title: parsed.description || "Hosted Checkout Request",
          description: parsed.description || null,
          amountMinor: parsed.amountMinor,
          currency,
          customerName: parsed.customerName || null,
          customerEmail: normalizedEmail || null,
          referenceId: parsed.referenceId || null,
          invoiceId: parsed.invoiceId || null,
          isSimulated: false,
        },
      });

      const created = await prisma.paymentRequest.create({
        data: {
          organizationId: ctx.organization.id,
          customerId,
          invoiceId: parsed.invoiceId || null,
          provider: "direct_bank_upi",
          providerSessionId: link.id,
          checkoutUrl: `${appUrl}/pay/${link.shortCode}`,
          amountMinor: parsed.amountMinor,
          currency,
          status: "CREATED",
          description: parsed.description || null,
          mode: ctx.organization.mode,
          isSimulated: false,
        },
      });

      await recordAuditLog({
        organizationId: ctx.organization.id,
        actorId: ctx.userId,
        actorEmail: ctx.userEmail,
        action: "checkout.direct_bank_upi_created",
        resourceType: "PaymentRequest",
        resourceId: created.id,
        ipAddress: getClientIp(req),
      });

      return NextResponse.json({ paymentRequest: created }, { status: 201 });
    }

    if (ctx.organization.mode === "LIVE") {
      throw new HttpError(
        400,
        "PROVIDER_REQUIRED",
        "Select Direct Bank/UPI Receiving or a connected Stripe/Razorpay provider for LIVE checkout requests."
      );
    }

    // Create interactive TEST sandbox PaymentLink so /pay/[shortCode] works immediately
    const link = await prisma.paymentLink.create({
      data: {
        organizationId: ctx.organization.id,
        customerId,
        shortCode: generateShortCode("chk"),
        provider: "mock",
        mode: "TEST",
        title: parsed.description || "Hosted Checkout Request",
        description: parsed.description || null,
        amountMinor: parsed.amountMinor,
        currency,
        customerName: parsed.customerName || null,
        customerEmail: normalizedEmail || null,
        referenceId: parsed.referenceId || null,
        invoiceId: parsed.invoiceId || null,
        isSimulated: true,
      },
    });

    const created = await prisma.paymentRequest.create({
      data: {
        organizationId: ctx.organization.id,
        customerId,
        invoiceId: parsed.invoiceId || null,
        provider: "mock",
        providerSessionId: link.id,
        checkoutUrl: `${appUrl}/pay/${link.shortCode}`,
        amountMinor: parsed.amountMinor,
        currency,
        status: "CREATED",
        description: parsed.description || null,
        mode: "TEST",
        isSimulated: true,
      },
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "checkout.sandbox_created",
      resourceType: "PaymentRequest",
      resourceId: created.id,
      ipAddress: getClientIp(req),
    });

    return NextResponse.json({ paymentRequest: created }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
