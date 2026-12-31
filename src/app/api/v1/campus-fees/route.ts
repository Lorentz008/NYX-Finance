import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";
import { extractReceivingProfileFromAddress } from "@/lib/payments/upi-and-bank";
import {
  buildCampusFeeSummary,
  buildWhatsAppFeeReminderUrl,
} from "@/lib/campus/fee-campaigns";

interface CampusSnapshot {
  kind?: string;
  campaignId?: string;
  campaignTitle?: string;
  academicTerm?: string;
  rollNumber?: string;
  program?: string;
  batch?: string;
  feeChannel?: string;
}

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "invoices:read");
    const url = new URL(req.url);
    const campaignIdFilter = url.searchParams.get("campaignId")?.trim() || "ALL";
    const statusFilter = url.searchParams.get("status")?.trim() || "ALL";
    const search = url.searchParams.get("search")?.trim().toLowerCase() || "";
    const appOrigin =
      process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") || url.origin;

    const invoices = await prisma.invoice.findMany({
      where: {
        organizationId: ctx.organization.id,
        billingSnapshot: {
          path: ["kind"],
          equals: "CAMPUS_FEE",
        } as Prisma.JsonFilter,
      },
      include: {
        customer: {
          select: { id: true, name: true, email: true, phone: true, metadata: true },
        },
        items: {
          select: {
            id: true,
            description: true,
            lineTotalMinor: true,
          },
        },
      },
      orderBy: { createdAt: "desc" },
      take: 500,
    });

    const linkIds = invoices
      .map((i) => i.paymentLinkId)
      .filter((id): id is string => Boolean(id));
    const invoiceIds = invoices.map((i) => i.id);

    const [links, pendingUtrTxs, connections] = await Promise.all([
      linkIds.length > 0
        ? prisma.paymentLink.findMany({
            where: {
              organizationId: ctx.organization.id,
              id: { in: linkIds },
            },
            select: {
              id: true,
              shortCode: true,
              provider: true,
              status: true,
              allowPartial: true,
              amountMinor: true,
              amountPaidMinor: true,
              isSimulated: true,
            },
          })
        : Promise.resolve([]),
      invoiceIds.length > 0
        ? prisma.externalTransaction.findMany({
            where: {
              organizationId: ctx.organization.id,
              invoiceId: { in: invoiceIds },
              status: "PENDING",
            },
            select: {
              id: true,
              invoiceId: true,
              externalTransactionId: true,
              grossAmountMinor: true,
              paymentMethod: true,
            },
          })
        : Promise.resolve([]),
      prisma.providerConnection.findMany({
        where: {
          organizationId: ctx.organization.id,
          connectionStatus: "CONNECTED",
        },
        select: {
          id: true,
          provider: true,
          displayName: true,
          mode: true,
        },
      }),
    ]);

    const linkMap = new Map(links.map((l) => [l.id, l]));
    const pendingUtrByInvoice = new Map<
      string,
      Array<{ id: string; utr: string; amountMinor: number; method: string | null }>
    >();
    for (const tx of pendingUtrTxs) {
      if (!tx.invoiceId) continue;
      const arr = pendingUtrByInvoice.get(tx.invoiceId) || [];
      arr.push({
        id: tx.id,
        utr: tx.externalTransactionId,
        amountMinor: tx.grossAmountMinor,
        method: tx.paymentMethod,
      });
      pendingUtrByInvoice.set(tx.invoiceId, arr);
    }

    const campaignMap = new Map<
      string,
      {
        campaignId: string;
        campaignTitle: string;
        academicTerm: string;
        studentCount: number;
        totalBilledMinor: number;
        totalCollectedMinor: number;
        currency: string;
        createdAt: string;
      }
    >();

    const allMapped = invoices.map((inv) => {
      const snap = (inv.billingSnapshot || {}) as CampusSnapshot;
      const custMeta =
        inv.customer?.metadata && typeof inv.customer.metadata === "object"
          ? (inv.customer.metadata as Record<string, unknown>)
          : {};
      const rollNumber =
        snap.rollNumber ||
        (typeof custMeta.rollNumber === "string" ? custMeta.rollNumber : "") ||
        "—";
      const program =
        snap.program ||
        (typeof custMeta.program === "string" ? custMeta.program : "") ||
        "";
      const batch =
        snap.batch ||
        (typeof custMeta.batch === "string" ? custMeta.batch : "") ||
        "";
      const campaignId = snap.campaignId || "default";
      const campaignTitle = snap.campaignTitle || "Campus Fee Drive";
      const academicTerm = snap.academicTerm || "2026-27";

      const existingCampaign = campaignMap.get(campaignId);
      if (existingCampaign) {
        existingCampaign.studentCount += 1;
        existingCampaign.totalBilledMinor += inv.amountMinor;
        existingCampaign.totalCollectedMinor += Math.min(inv.amountMinor, inv.amountPaidMinor);
      } else {
        campaignMap.set(campaignId, {
          campaignId,
          campaignTitle,
          academicTerm,
          studentCount: 1,
          totalBilledMinor: inv.amountMinor,
          totalCollectedMinor: Math.min(inv.amountMinor, inv.amountPaidMinor),
          currency: inv.currency,
          createdAt: inv.createdAt.toISOString(),
        });
      }

      const link = inv.paymentLinkId ? linkMap.get(inv.paymentLinkId) || null : null;
      const payUrl = link ? `${appOrigin}/pay/${link.shortCode}` : null;
      const pendingMinor = Math.max(0, inv.amountMinor - inv.amountPaidMinor);
      const isOverdue =
        pendingMinor > 0 &&
        Boolean(inv.dueAt && inv.dueAt.getTime() < Date.now()) &&
        inv.invoiceStatus !== "CANCELLED";

      return {
        id: inv.id,
        invoiceNumber: inv.invoiceNumber,
        campaignId,
        campaignTitle,
        academicTerm,
        rollNumber,
        program,
        batch,
        feeChannel: snap.feeChannel || link?.provider || "direct_bank_upi",
        studentName: inv.customer?.name || "Student",
        studentEmail: inv.customer?.email || "",
        studentPhone: inv.customer?.phone || "",
        currency: inv.currency,
        subtotalMinor: inv.subtotalMinor,
        discountMinor: inv.discountMinor,
        amountMinor: inv.amountMinor,
        amountPaidMinor: inv.amountPaidMinor,
        pendingMinor,
        invoiceStatus: inv.invoiceStatus,
        isOverdue,
        isSimulated: inv.isSimulated,
        dueAt: inv.dueAt ? inv.dueAt.toISOString() : null,
        paidAt: inv.paidAt ? inv.paidAt.toISOString() : null,
        createdAt: inv.createdAt.toISOString(),
        items: inv.items,
        paymentLink: link,
        payUrl,
        whatsappReminderUrl:
          payUrl && pendingMinor > 0
            ? buildWhatsAppFeeReminderUrl({
                phone: inv.customer?.phone,
                studentName: inv.customer?.name || "Student",
                rollNumber,
                campaignTitle,
                pendingMinor,
                currency: inv.currency,
                dueDateIso: inv.dueAt ? inv.dueAt.toISOString() : null,
                payUrl,
                orgName: ctx.organization.name,
              })
            : null,
        pendingUtrs: pendingUtrByInvoice.get(inv.id) || [],
      };
    });

    const filtered = allMapped.filter((r) => {
      if (campaignIdFilter !== "ALL" && r.campaignId !== campaignIdFilter) return false;
      if (statusFilter === "OVERDUE" && !r.isOverdue) return false;
      if (
        statusFilter !== "ALL" &&
        statusFilter !== "OVERDUE" &&
        r.invoiceStatus !== statusFilter
      ) {
        return false;
      }
      if (search) {
        const hay =
          `${r.rollNumber} ${r.studentName} ${r.studentEmail} ${r.invoiceNumber} ${r.program} ${r.batch}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    const receivingProfile = extractReceivingProfileFromAddress(
      ctx.organization.address
    );

    return NextResponse.json({
      campaigns: Array.from(campaignMap.values()),
      records: filtered,
      summaryByCurrency: buildCampusFeeSummary(filtered),
      receivingReadiness: {
        upiReady: receivingProfile.upiEnabled && Boolean(receivingProfile.upiVpa),
        upiVpa: receivingProfile.upiVpa,
        bankReady:
          receivingProfile.bankTransferEnabled && Boolean(receivingProfile.bankName),
        bankName: receivingProfile.bankName,
        connectedProviders: connections,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
