import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { extractWhitelabelConfigFromAddress } from "@/lib/branding/whitelabel";
import { verifyCustomerPortalToken } from "@/lib/portal/portal-token";

export async function GET(req: NextRequest) {
  try {
    const rl = await enforceRateLimitPolicy("public_paylink_pay_ip", getClientIp(req));
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const token = new URL(req.url).searchParams.get("token") || "";
    const claims = verifyCustomerPortalToken(token);
    if (!claims) {
      throw new HttpError(
        401,
        "INVALID_PORTAL_TOKEN",
        "Portal session link is invalid or has expired. Request a fresh link."
      );
    }

    const [org, customer, invoices, recentTxs] = await Promise.all([
      prisma.organization.findFirst({
        where: { id: claims.oid, deletedAt: null },
        select: { id: true, name: true, slug: true, supportEmail: true, address: true, currency: true },
      }),
      prisma.customer.findFirst({
        where: {
          id: claims.cid,
          organizationId: claims.oid,
          email: claims.em,
          deletedAt: null,
        },
        select: { id: true, name: true, email: true, phone: true, metadata: true },
      }),
      prisma.invoice.findMany({
        where: {
          organizationId: claims.oid,
          customerId: claims.cid,
        },
        include: {
          items: { select: { description: true, lineTotalMinor: true } },
        },
        orderBy: { issueDate: "desc" },
        take: 100,
      }),
      prisma.externalTransaction.findMany({
        where: {
          organizationId: claims.oid,
          customerId: claims.cid,
        },
        select: {
          id: true,
          externalTransactionId: true,
          provider: true,
          paymentMethod: true,
          grossAmountMinor: true,
          currency: true,
          status: true,
          transactionDate: true,
          invoiceId: true,
        },
        orderBy: { transactionDate: "desc" },
        take: 100,
      }),
    ]);

    if (!org || !customer) {
      throw new HttpError(404, "PORTAL_CUSTOMER_NOT_FOUND", "Customer record not found.");
    }

    const linkIds = invoices
      .map((i) => i.paymentLinkId)
      .filter((id): id is string => Boolean(id));
    const links = linkIds.length
      ? await prisma.paymentLink.findMany({
          where: { organizationId: claims.oid, id: { in: linkIds } },
          select: { id: true, shortCode: true, status: true },
        })
      : [];
    const linkMap = new Map(links.map((l) => [l.id, l]));

    const branding = extractWhitelabelConfigFromAddress(org.address);
    const meta =
      customer.metadata && typeof customer.metadata === "object"
        ? (customer.metadata as Record<string, unknown>)
        : {};

    return NextResponse.json({
      organization: {
        name: branding.brandDisplayName || org.name,
        slug: org.slug,
        supportEmail: org.supportEmail,
        branding: {
          primaryColorHex: branding.primaryColorHex,
          logoUrl: branding.logoUrl,
          receiptFooterNote: branding.receiptFooterNote,
        },
      },
      customer: {
        id: customer.id,
        name: customer.name,
        email: customer.email,
        phone: customer.phone,
        rollNumber: typeof meta.rollNumber === "string" ? meta.rollNumber : null,
        program: typeof meta.program === "string" ? meta.program : null,
        batch: typeof meta.batch === "string" ? meta.batch : null,
      },
      invoices: invoices.map((inv) => {
        const link = inv.paymentLinkId ? linkMap.get(inv.paymentLinkId) : null;
        const snap =
          inv.billingSnapshot &&
          typeof inv.billingSnapshot === "object" &&
          !Array.isArray(inv.billingSnapshot)
            ? (inv.billingSnapshot as Record<string, unknown>)
            : {};
        return {
          id: inv.id,
          invoiceNumber: inv.invoiceNumber,
          currency: inv.currency,
          subtotalMinor: inv.subtotalMinor,
          discountMinor: inv.discountMinor,
          taxMinor: inv.taxMinor,
          amountMinor: inv.amountMinor,
          amountPaidMinor: inv.amountPaidMinor,
          pendingMinor: Math.max(0, inv.amountMinor - inv.amountPaidMinor),
          storeCreditMinor:
            typeof snap.storeCreditMinor === "number" ? snap.storeCreditMinor : 0,
          invoiceStatus: inv.invoiceStatus,
          issueDate: inv.issueDate.toISOString(),
          dueAt: inv.dueAt ? inv.dueAt.toISOString() : null,
          paidAt: inv.paidAt ? inv.paidAt.toISOString() : null,
          items: inv.items,
          payShortCode: link?.shortCode || null,
          pdfUrl: `/api/portal/invoices/${inv.id}/pdf?token=${encodeURIComponent(token)}`,
        };
      }),
      transactions: recentTxs.map((t) => ({
        ...t,
        transactionDate: t.transactionDate.toISOString(),
      })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
