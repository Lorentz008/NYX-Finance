import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { processPaymentLinkAttempt } from "@/lib/payments/payment-link-checkout";
import {
  buildUpiPaymentUri,
  extractReceivingProfileFromAddress,
} from "@/lib/payments/upi-and-bank";
import { extractWhitelabelConfigFromAddress } from "@/lib/branding/whitelabel";
import { extractPromoRulesFromAddress } from "@/lib/payments/promo-and-rto";
import { getGatewayHealthAdvisory } from "@/lib/integrations/failover-router";
import { decryptJson } from "@/lib/security/encryption";
import type { DecryptedProviderCredentials } from "@/lib/integrations/base/types";

const payLinkSchema = z.object({
  method: z.enum([
    "UPI",
    "CARD_CREDIT",
    "CARD_DEBIT",
    "NET_BANKING",
    "WALLET",
    "INTERNATIONAL",
  ]),
  amountMinor: z.number().int().positive().optional(),
  customerName: z.string().min(1).max(100).optional(),
  customerEmail: z.string().email().optional(),
  simulateOutcome: z.enum(["captured", "failed"]).optional().default("captured"),
});

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ shortCode: string }> }
) {
  try {
    const viewRl = await enforceRateLimitPolicy("public_paylink_view_ip", getClientIp(req));
    if (!viewRl.allowed) return rateLimitExceededResponse(viewRl);

    const { shortCode } = await context.params;
    const link = await prisma.paymentLink.findUnique({
      where: { shortCode },
      include: {
        organization: {
          select: { name: true, supportEmail: true, mode: true, isDemo: true, address: true },
        },
        providerConnection: {
          select: {
            id: true,
            provider: true,
            mode: true,
            connectionStatus: true,
            encryptedCredentials: true,
          },
        },
        payments: {
          select: { id: true, amountMinor: true, status: true, method: true, createdAt: true },
          orderBy: { createdAt: "desc" },
          take: 10,
        },
      },
    });

    if (!link) {
      throw new HttpError(404, "LINK_NOT_FOUND", "Payment link not found.");
    }

    // Auto-expire if past due
    let status = link.status;
    if (
      (status === "ACTIVE" || status === "PARTIALLY_PAID") &&
      link.expiresAt &&
      link.expiresAt < new Date()
    ) {
      await prisma.paymentLink.update({
        where: { id: link.id },
        data: { status: "EXPIRED" },
      });
      status = "EXPIRED";
    }

    await prisma.paymentLink.update({
      where: { id: link.id },
      data: { clicks: { increment: 1 } },
    });

    const profile = extractReceivingProfileFromAddress(link.organization.address);
    const branding = extractWhitelabelConfigFromAddress(link.organization.address);
    const remainingMinor = Math.max(0, link.amountMinor - link.amountPaidMinor);
    const canShowUpi =
      profile.upiEnabled &&
      Boolean(profile.upiVpa) &&
      link.currency.toUpperCase() === "INR" &&
      remainingMinor > 0;
    const directBankOrUpiReady =
      canShowUpi || (profile.bankTransferEnabled && Boolean(profile.bankName));

    const [railAdvisory] = await Promise.all([
      getGatewayHealthAdvisory({
        organizationId: link.organizationId,
        activeDirectBankOrUpi: directBankOrUpiReady,
      }),
    ]);
    const promoRules = extractPromoRulesFromAddress(link.organization.address);

    const upiUri = canShowUpi
      ? buildUpiPaymentUri({
          upiVpa: profile.upiVpa!,
          payeeName: profile.upiPayeeName || link.organization.name,
          amountMinor: remainingMinor,
          currency: "INR",
          transactionRef: link.shortCode.toUpperCase(),
          transactionNote: link.title,
        })
      : null;

    const { address: _omitAddress, ...safeOrg } = link.organization;
    const { providerConnection: conn, ...safeLink } = link;
    void _omitAddress;

    const razorpayCheckoutAvailable = Boolean(
      conn &&
        conn.provider === "RAZORPAY" &&
        conn.connectionStatus !== "DISCONNECTED" &&
        remainingMinor > 0
    );

    let stripeHasPublishableKey = false;
    if (conn && conn.provider === "STRIPE" && conn.encryptedCredentials) {
      try {
        const creds = decryptJson<DecryptedProviderCredentials>(conn.encryptedCredentials);
        stripeHasPublishableKey = Boolean(creds.apiKeyId?.trim().startsWith("pk_"));
      } catch {
        stripeHasPublishableKey = false;
      }
    }

    const stripeCheckoutAvailable = Boolean(
      conn &&
        conn.provider === "STRIPE" &&
        conn.connectionStatus !== "DISCONNECTED" &&
        remainingMinor > 0
    );

    const paypalCheckoutAvailable = Boolean(
      conn &&
        conn.provider === "PAYPAL" &&
        conn.connectionStatus !== "DISCONNECTED" &&
        remainingMinor > 0
    );

    let invoiceSummary: {
      kind: string | null;
      invoiceNumber: string;
      discountMinor: number;
      dueAt: string | null;
      rollNumber: string | null;
      skuReference: string | null;
      productionStage: string | null;
      program: string | null;
      batch: string | null;
      campaignTitle: string | null;
      items: Array<{ description: string; lineTotalMinor: number }>;
    } | null = null;

    if (link.invoiceId) {
      const inv = await prisma.invoice.findFirst({
        where: { id: link.invoiceId, organizationId: link.organizationId },
        select: {
          invoiceNumber: true,
          discountMinor: true,
          dueAt: true,
          billingSnapshot: true,
          items: { select: { description: true, lineTotalMinor: true } },
        },
      });
      if (inv) {
        const snap = (inv.billingSnapshot || {}) as {
          kind?: string;
          rollNumber?: string;
          skuReference?: string;
          productionStage?: string;
          program?: string;
          batch?: string;
          campaignTitle?: string;
        };
        invoiceSummary = {
          kind: snap.kind || null,
          invoiceNumber: inv.invoiceNumber,
          discountMinor: inv.discountMinor,
          dueAt: inv.dueAt ? inv.dueAt.toISOString() : null,
          rollNumber: snap.rollNumber || link.referenceId || null,
          skuReference: snap.skuReference || link.referenceId || null,
          productionStage: snap.productionStage || null,
          program: snap.program || null,
          batch: snap.batch || null,
          campaignTitle: snap.campaignTitle || null,
          items: inv.items,
        };
      }
    }

    return NextResponse.json({
      paymentLink: {
        ...safeLink,
        organization: {
          ...safeOrg,
          name: branding.enabled && branding.brandDisplayName ? branding.brandDisplayName : safeOrg.name,
        },
        branding: branding.enabled
          ? {
              brandDisplayName: branding.brandDisplayName || safeOrg.name,
              primaryColorHex: branding.primaryColorHex,
              logoUrl: branding.logoUrl,
              receiptFooterNote: branding.receiptFooterNote,
            }
          : null,
        status,
        invoiceSummary,
        razorpayCheckout: {
          available: razorpayCheckoutAvailable,
          mode: conn?.mode ?? link.mode,
        },
        stripeCheckout: {
          available: stripeCheckoutAvailable,
          hasPublishableKey: stripeHasPublishableKey,
          mode: conn?.mode ?? link.mode,
          hostedUrl: link.providerUrl,
        },
        paypalCheckout: {
          available: paypalCheckoutAvailable,
          mode: conn?.mode ?? link.mode,
        },
        highValueAdvisory: {
          upiCapExceeded: link.currency.toUpperCase() === "INR" && remainingMinor > 10_000_000,
          upiSingleTrancheLimitMinor: 10_000_000,
          recommendedSplitMinor: 9_500_000,
          estimatedGatewayFeeSavedMinor: Math.round(remainingMinor * 0.029),
        },
        railAdvisory,
        hasActivePromos: promoRules.length > 0,
        receivingChannels: {
          upiUri,
          upiVpa: canShowUpi ? profile.upiVpa : null,
          upiPayeeName: canShowUpi ? profile.upiPayeeName || link.organization.name : null,
          bankTransfer:
            profile.bankTransferEnabled && profile.bankName
              ? {
                  bankName: profile.bankName,
                  bankBranch: profile.bankBranch || null,
                  accountHolderName: profile.accountHolderName,
                  accountNumber: profile.accountNumber,
                  ifscOrRoutingCode: profile.ifscOrRoutingCode,
                  ifscVerified: Boolean(profile.ifscVerified),
                  pennyDropVerifiedName: profile.pennyDropVerifiedName || null,
                  swiftOrBic: profile.swiftOrBic,
                  iban: profile.iban,
                  bankCurrency: profile.bankCurrency,
                  instructions: profile.instructions,
                  referenceCode: link.shortCode.toUpperCase(),
                }
              : null,
        },
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ shortCode: string }> }
) {
  try {
    const ip = getClientIp(req);
    const rl = await enforceRateLimitPolicy("public_paylink_pay_ip", ip);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const { shortCode } = await context.params;
    const parsed = payLinkSchema.parse(await req.json());
    const idempotencyKey = req.headers.get("idempotency-key");

    const { payment, paymentLink, replayed } = await processPaymentLinkAttempt({
      shortCode,
      method: parsed.method,
      amountMinor: parsed.amountMinor,
      customerName: parsed.customerName,
      customerEmail: parsed.customerEmail,
      simulateOutcome: parsed.simulateOutcome,
      idempotencyKey,
    });

    return NextResponse.json(
      { payment, paymentLink },
      {
        status: replayed ? 200 : 201,
        ...(replayed ? { headers: { "X-Idempotent-Replay": "true" } } : {}),
      }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
