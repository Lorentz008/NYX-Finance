import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { currencyCodeSchema } from "@nyx/validation";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { generateShortCode } from "@/lib/crypto";
import { loadTenantConnectionAdapter } from "@/lib/integrations/registry";
import { extractReceivingProfileFromAddress } from "@/lib/payments/upi-and-bank";
import {
  computeStripeConnectFeeSplit,
  extractStripeSplitConfigFromAddress,
} from "@/lib/integrations/stripe/connect-splits";
import { recordAuditLog } from "@/lib/audit";

const createLinkSchema = z.object({
  title: z.string().min(2).max(120),
  description: z.string().max(500).optional(),
  channel: z.enum(["PROVIDER", "DIRECT_BANK_UPI", "SANDBOX"]).optional(),
  amountMinor: z.number().int().positive().max(1_000_000_000),
  currency: currencyCodeSchema.optional(),
  allowPartial: z.boolean().optional().default(false),
  providerConnectionId: z.string().optional(),
  referenceId: z.string().max(80).optional(),
  invoiceId: z.string().optional(),
  customerName: z.string().max(100).optional(),
  customerEmail: z.string().email().or(z.literal("")).optional(),
  customerPhone: z.string().max(24).optional(),
  expiresAt: z.string().optional(),
});

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "payments:read");
    const links = await prisma.paymentLink.findMany({
      where: { organizationId: ctx.organization.id },
      include: {
        providerConnection: {
          select: { id: true, displayName: true, provider: true, mode: true },
        },
        payments: {
          select: { id: true, amountMinor: true, status: true, method: true, createdAt: true },
          orderBy: { createdAt: "desc" },
        },
      },
      orderBy: { createdAt: "desc" },
    });
    return NextResponse.json({ paymentLinks: links });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "payments:write");
    const rl = await enforceRateLimitPolicy("payment_links_write_org", ctx.organization.id);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const parsed = createLinkSchema.parse(await req.json());
    const currency = parsed.currency || ctx.organization.currency;

    let customerId: string | null = null;
    const email = parsed.customerEmail?.trim().toLowerCase();
    if (email) {
      const existing = await prisma.customer.findUnique({
        where: {
          organizationId_email: {
            organizationId: ctx.organization.id,
            email,
          },
        },
      });
      if (existing) {
        customerId = existing.id;
      } else {
        const created = await prisma.customer.create({
          data: {
            organizationId: ctx.organization.id,
            name: parsed.customerName?.trim() || email.split("@")[0] || "Customer",
            email,
            phone: parsed.customerPhone || null,
          },
        });
        customerId = created.id;
      }
    }

    let providerName = "mock";
    let providerConnectionId: string | null = null;
    let providerLinkId: string | null = null;
    let providerUrl: string | null = null;
    let mode = ctx.organization.mode;
    let isSimulated = true;
    const expiresAtDate = parsed.expiresAt ? new Date(parsed.expiresAt) : undefined;

    if (parsed.providerConnectionId) {
      const { connection, adapter } = await loadTenantConnectionAdapter(
        ctx.organization.id,
        parsed.providerConnectionId
      );
      let connectSplit: { destinationAccountId: string; applicationFeeMinor: number } | undefined;
      if (connection.provider === "STRIPE") {
        const splitCfg = extractStripeSplitConfigFromAddress(ctx.organization.address);
        const split = computeStripeConnectFeeSplit({
          grossAmountMinor: parsed.amountMinor,
          config: splitCfg,
        });
        if (split.shouldSplit && splitCfg.destinationAccountId) {
          connectSplit = {
            destinationAccountId: splitCfg.destinationAccountId,
            applicationFeeMinor: split.applicationFeeMinor,
          };
        }
      }
      const remote = await adapter.createPaymentLink({
        title: parsed.title.trim(),
        description: parsed.description?.trim(),
        amountMinor: parsed.amountMinor,
        currency,
        allowPartial: parsed.allowPartial,
        referenceId: parsed.referenceId,
        customerName: parsed.customerName?.trim(),
        customerEmail: email,
        customerPhone: parsed.customerPhone?.trim(),
        expiresAt: expiresAtDate,
        connectSplit,
      });
      providerName = adapter.providerName;
      providerConnectionId = connection.id;
      providerLinkId = remote.providerLinkId;
      providerUrl = remote.providerUrl;
      mode = connection.mode;
      isSimulated = remote.isSimulated;
    } else if (parsed.channel === "DIRECT_BANK_UPI") {
      const profile = extractReceivingProfileFromAddress(ctx.organization.address);
      const upiOk = profile.upiEnabled && Boolean(profile.upiVpa) && currency.toUpperCase() === "INR";
      const bankOk = profile.bankTransferEnabled && Boolean(profile.bankName);
      if (!upiOk && !bankOk) {
        throw new HttpError(
          400,
          "RECEIVING_ACCOUNT_REQUIRED",
          "Configure your business UPI ID (for INR) or receiving bank account under Integrations / Settings first."
        );
      }
      providerName = "direct_bank_upi";
      isSimulated = false;
    } else if (ctx.organization.mode === "LIVE") {
      throw new HttpError(
        400,
        "PROVIDER_REQUIRED",
        "Select Direct Bank/UPI Receiving or a connected Razorpay/Stripe provider when creating LIVE payment links."
      );
    }

    const link = await prisma.paymentLink.create({
      data: {
        organizationId: ctx.organization.id,
        customerId,
        providerConnectionId,
        shortCode: generateShortCode("pay"),
        provider: providerName,
        providerLinkId,
        providerUrl,
        referenceId: parsed.referenceId?.trim() || null,
        invoiceId: parsed.invoiceId || null,
        mode,
        title: parsed.title.trim(),
        description: parsed.description?.trim() || null,
        amountMinor: parsed.amountMinor,
        currency,
        allowPartial: parsed.allowPartial,
        customerName: parsed.customerName?.trim() || null,
        customerEmail: email || null,
        customerPhone: parsed.customerPhone?.trim() || null,
        expiresAt: expiresAtDate || null,
        isSimulated,
      },
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "payment_link.created",
      resourceType: "PaymentLink",
      resourceId: link.id,
      metadata: { provider: link.provider, mode: link.mode, isSimulated: link.isSimulated },
    });

    return NextResponse.json({ paymentLink: link }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
