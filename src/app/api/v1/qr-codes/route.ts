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
import { MockCollectionAdapter } from "@/lib/integrations/mock/adapter";
import {
  buildUpiPaymentUri,
  extractReceivingProfileFromAddress,
} from "@/lib/payments/upi-and-bank";
import { recordAuditLog } from "@/lib/audit";

const createQrSchema = z.object({
  title: z.string().trim().min(2).max(100),
  description: z.string().trim().max(250).optional(),
  channel: z.enum(["PROVIDER", "DIRECT_UPI", "SANDBOX"]).optional(),
  qrType: z
    .enum([
      "STATIC",
      "DYNAMIC",
      "FIXED_AMOUNT",
      "CUSTOMER_SPECIFIC",
      "INVOICE_LINKED",
      "ORDER_LINKED",
    ])
    .default("DYNAMIC"),
  usageMode: z.enum(["SINGLE_USE", "MULTIPLE_USE"]).default("SINGLE_USE"),
  amountMinor: z.number().int().positive().max(1_000_000_000).optional(),
  currency: currencyCodeSchema.optional(),
  providerConnectionId: z.string().optional(),
  customerId: z.string().optional(),
  invoiceId: z.string().optional(),
  orderId: z.string().optional(),
  referenceId: z.string().trim().max(80).optional(),
  expiresAt: z.string().optional(),
});

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "qr:read");
    const qrCodes = await prisma.qRCode.findMany({
      where: { organizationId: ctx.organization.id },
      include: {
        providerConnection: {
          select: { id: true, displayName: true, provider: true, mode: true },
        },
        customer: { select: { id: true, name: true, email: true } },
        invoice: { select: { id: true, invoiceNumber: true } },
        _count: { select: { externalTransactions: true } },
      },
      orderBy: { createdAt: "desc" },
    });

    return NextResponse.json({ qrCodes });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "qr:write");
    const rl = await enforceRateLimitPolicy("qr_codes_write_org", ctx.organization.id);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const parsed = createQrSchema.parse(await req.json());
    const currency = parsed.currency || ctx.organization.currency;

    if (
      (parsed.qrType === "FIXED_AMOUNT" ||
        parsed.qrType === "INVOICE_LINKED" ||
        parsed.qrType === "ORDER_LINKED") &&
      !parsed.amountMinor
    ) {
      throw new HttpError(
        400,
        "AMOUNT_REQUIRED",
        `QR type '${parsed.qrType}' requires a positive amount.`
      );
    }

    // Validate tenant references if supplied
    if (parsed.customerId) {
      const cust = await prisma.customer.findFirst({
        where: { id: parsed.customerId, organizationId: ctx.organization.id, deletedAt: null },
      });
      if (!cust) throw new HttpError(404, "CUSTOMER_NOT_FOUND", "Customer not found.");
    }
    if (parsed.invoiceId) {
      const inv = await prisma.invoice.findFirst({
        where: { id: parsed.invoiceId, organizationId: ctx.organization.id },
      });
      if (!inv) throw new HttpError(404, "INVOICE_NOT_FOUND", "Invoice not found.");
    }

    const expiresAtDate = parsed.expiresAt ? new Date(parsed.expiresAt) : undefined;
    let providerName = "mock";
    let mode = ctx.organization.mode;
    let providerConnectionId: string | null = null;
    let checkoutUrlForQr: string | undefined;

    if (parsed.providerConnectionId) {
      const { connection, adapter } = await loadTenantConnectionAdapter(
        ctx.organization.id,
        parsed.providerConnectionId
      );
      providerName = adapter.providerName;
      mode = connection.mode;
      providerConnectionId = connection.id;

      // For Stripe (no native UPI QR), create an official Checkout Session URL to encode cleanly
      if (connection.provider === "STRIPE") {
        if (!parsed.amountMinor) {
          throw new HttpError(
            400,
            "STRIPE_QR_AMOUNT_REQUIRED",
            "Stripe Checkout URL QR codes require an explicit fixed amount."
          );
        }
        const appUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
        const session = await adapter.createCheckoutSession({
          amountMinor: parsed.amountMinor,
          currency,
          description: parsed.description || parsed.title,
          referenceId: parsed.referenceId,
          successUrl: `${appUrl}/dashboard/payments?checkout=return`,
          cancelUrl: `${appUrl}/dashboard/qr-codes`,
        });
        checkoutUrlForQr = session.checkoutUrl;
      }

      const result = await adapter.createQrCode({
        title: parsed.title,
        description: parsed.description,
        qrType: parsed.qrType,
        usageMode: parsed.usageMode,
        amountMinor: parsed.amountMinor,
        currency,
        referenceId: parsed.referenceId,
        expiresAt: expiresAtDate,
        checkoutUrl: checkoutUrlForQr,
      });

      const qr = await prisma.qRCode.create({
        data: {
          organizationId: ctx.organization.id,
          providerConnectionId,
          customerId: parsed.customerId || null,
          invoiceId: parsed.invoiceId || null,
          orderId: parsed.orderId || null,
          provider: providerName,
          providerQrId: result.providerQrId,
          qrType: parsed.qrType,
          usageMode: parsed.usageMode,
          mode,
          title: parsed.title,
          description: parsed.description || null,
          referenceId: parsed.referenceId || null,
          amountMinor: parsed.amountMinor ?? null,
          currency,
          status: result.status,
          qrImageUrl: result.qrImageUrl || null,
          qrPayload: result.qrPayload || null,
          providerShortUrl: result.providerShortUrl || null,
          expiresAt: expiresAtDate || null,
          isSimulated: result.isSimulated,
          rawData: result.rawData as Prisma.InputJsonValue,
        },
      });

      await recordAuditLog({
        organizationId: ctx.organization.id,
        actorId: ctx.userId,
        actorEmail: ctx.userEmail,
        action: "qr_code.created",
        resourceType: "QRCode",
        resourceId: qr.id,
        metadata: { provider: qr.provider, qrType: qr.qrType, isSimulated: qr.isSimulated },
        ipAddress: getClientIp(req),
      });

      return NextResponse.json({ qrCode: qr }, { status: 201 });
    }

    if (parsed.channel === "DIRECT_UPI") {
      if (currency.toUpperCase() !== "INR") {
        throw new HttpError(
          400,
          "UNSUPPORTED_QR_CURRENCY",
          "Direct Merchant UPI QR codes require INR currency."
        );
      }

      const profile = extractReceivingProfileFromAddress(ctx.organization.address);
      if (!profile.upiEnabled || !profile.upiVpa) {
        throw new HttpError(
          400,
          "UPI_VPA_NOT_CONFIGURED",
          "Save your business UPI ID (VPA) under Integrations or Workspace Settings before generating direct UPI QR codes."
        );
      }

      const refCode =
        parsed.referenceId?.replace(/[^a-zA-Z0-9_-]/g, "") ||
        generateShortCode("NYX").toUpperCase();
      const upiUri = buildUpiPaymentUri({
        upiVpa: profile.upiVpa,
        payeeName: profile.upiPayeeName || ctx.organization.name,
        amountMinor: parsed.amountMinor ?? null,
        currency: "INR",
        transactionRef: refCode,
        transactionNote: parsed.description || parsed.title,
      });

      const qr = await prisma.qRCode.create({
        data: {
          organizationId: ctx.organization.id,
          customerId: parsed.customerId || null,
          invoiceId: parsed.invoiceId || null,
          orderId: parsed.orderId || null,
          provider: "direct_upi",
          providerQrId: `upi_${refCode}`,
          qrType: parsed.qrType,
          usageMode: parsed.usageMode,
          mode: ctx.organization.mode,
          title: parsed.title,
          description: parsed.description || null,
          referenceId: refCode,
          amountMinor: parsed.amountMinor ?? null,
          currency: "INR",
          status: "ACTIVE",
          qrPayload: upiUri,
          expiresAt: expiresAtDate || null,
          isSimulated: false,
          rawData: {
            upiVpa: profile.upiVpa,
            upiPayeeName: profile.upiPayeeName || ctx.organization.name,
            upiUri,
            referenceCode: refCode,
          } as Prisma.InputJsonValue,
        },
      });

      await recordAuditLog({
        organizationId: ctx.organization.id,
        actorId: ctx.userId,
        actorEmail: ctx.userEmail,
        action: "qr_code.created_direct_upi",
        resourceType: "QRCode",
        resourceId: qr.id,
        metadata: {
          upiVpa: profile.upiVpa,
          qrType: qr.qrType,
          amountMinor: qr.amountMinor,
        },
        ipAddress: getClientIp(req),
      });

      return NextResponse.json({ qrCode: qr }, { status: 201 });
    }

    // Fallback: explicit TEST sandbox hosted-checkout QR (never allowed in LIVE mode, never fabricates UPI)
    if (ctx.organization.mode === "LIVE") {
      throw new HttpError(
        400,
        "PROVIDER_REQUIRED_FOR_LIVE_QR",
        "Connect and select an authorized payment provider (e.g. Razorpay or Stripe) to generate LIVE QR codes."
      );
    }

    if (parsed.qrType === "STATIC") {
      throw new HttpError(
        400,
        "UNSUPPORTED_SANDBOX_STATIC_QR",
        "NYX Test Sandbox never fabricates static UPI QR codes. Select Dynamic/Fixed Amount Checkout QR or connect a Razorpay merchant account."
      );
    }

    const shortCode = generateShortCode("qrpay");
    const appUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
    const sandboxLink = await prisma.paymentLink.create({
      data: {
        organizationId: ctx.organization.id,
        customerId: parsed.customerId || null,
        shortCode,
        provider: "mock",
        mode: "TEST",
        title: parsed.title,
        description: parsed.description || "Sandbox Checkout QR Payment",
        amountMinor: parsed.amountMinor ?? 10000,
        currency,
        status: "ACTIVE",
        isSimulated: true,
        expiresAt: expiresAtDate || null,
      },
    });

    const mockAdapter = new MockCollectionAdapter({ baseUrl: appUrl });
    const mockRes = await mockAdapter.createQrCode({
      title: parsed.title,
      description: parsed.description,
      qrType: parsed.qrType,
      usageMode: parsed.usageMode,
      amountMinor: parsed.amountMinor,
      currency,
      checkoutUrl: `${appUrl}/pay/${sandboxLink.shortCode}`,
    });

    const qr = await prisma.qRCode.create({
      data: {
        organizationId: ctx.organization.id,
        customerId: parsed.customerId || null,
        invoiceId: parsed.invoiceId || null,
        orderId: parsed.orderId || null,
        provider: "mock",
        providerQrId: mockRes.providerQrId,
        qrType: parsed.qrType,
        usageMode: parsed.usageMode,
        mode: "TEST",
        title: parsed.title,
        description: parsed.description || null,
        referenceId: parsed.referenceId || null,
        amountMinor: parsed.amountMinor ?? sandboxLink.amountMinor,
        currency,
        status: "ACTIVE",
        qrPayload: mockRes.qrPayload || null,
        providerShortUrl: mockRes.providerShortUrl || null,
        expiresAt: expiresAtDate || null,
        isSimulated: true,
        rawData: mockRes.rawData as Prisma.InputJsonValue,
      },
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "qr_code.created_sandbox",
      resourceType: "QRCode",
      resourceId: qr.id,
      ipAddress: getClientIp(req),
    });

    return NextResponse.json({ qrCode: qr }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
