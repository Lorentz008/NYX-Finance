import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { formatMoney } from "@nyx/financial-core";
import { prisma } from "@/lib/prisma";
import { requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";
import { toCsv } from "@/lib/csv";

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "invoices:read");
    const url = new URL(req.url);
    const campaignId = url.searchParams.get("campaignId")?.trim() || "ALL";
    const appOrigin =
      process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") || url.origin;

    const invoices = await prisma.invoice.findMany({
      where: {
        organizationId: ctx.organization.id,
        billingSnapshot: {
          path: ["kind"],
          equals: "CAMPUS_FEE",
        } as Prisma.JsonFilter,
        ...(campaignId !== "ALL"
          ? {
              billingSnapshot: {
                path: ["campaignId"],
                equals: campaignId,
              } as Prisma.JsonFilter,
            }
          : {}),
      },
      include: {
        customer: { select: { name: true, email: true, phone: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 2000,
    });

    const linkIds = invoices
      .map((i) => i.paymentLinkId)
      .filter((id): id is string => Boolean(id));
    const links = linkIds.length
      ? await prisma.paymentLink.findMany({
          where: { organizationId: ctx.organization.id, id: { in: linkIds } },
          select: { id: true, shortCode: true },
        })
      : [];
    const linkMap = new Map(links.map((l) => [l.id, l.shortCode]));

    const headers = [
      "Roll Number",
      "Student Name",
      "Email",
      "Phone",
      "Program",
      "Batch",
      "Fee Drive",
      "Academic Term",
      "Invoice Number",
      "Currency",
      "Subtotal",
      "Waiver / Scholarship",
      "Net Payable",
      "Amount Paid",
      "Balance Due",
      "Status",
      "Due Date",
      "Payment Link",
    ];

    const rows = invoices.map((inv) => {
      const snap = (inv.billingSnapshot || {}) as {
        rollNumber?: string;
        program?: string;
        batch?: string;
        campaignTitle?: string;
        academicTerm?: string;
      };
      const pending = Math.max(0, inv.amountMinor - inv.amountPaidMinor);
      const shortCode = inv.paymentLinkId ? linkMap.get(inv.paymentLinkId) : null;

      return [
        snap.rollNumber || "",
        inv.customer?.name || "",
        inv.customer?.email || "",
        inv.customer?.phone || "",
        snap.program || "",
        snap.batch || "",
        snap.campaignTitle || "",
        snap.academicTerm || "",
        inv.invoiceNumber,
        inv.currency,
        formatMoney(inv.subtotalMinor, inv.currency),
        formatMoney(inv.discountMinor, inv.currency),
        formatMoney(inv.amountMinor, inv.currency),
        formatMoney(inv.amountPaidMinor, inv.currency),
        formatMoney(pending, inv.currency),
        inv.invoiceStatus,
        inv.dueAt ? inv.dueAt.toISOString().slice(0, 10) : "",
        shortCode ? `${appOrigin}/pay/${shortCode}` : "",
      ];
    });

    const csv = toCsv(headers, rows);
    const filename = `nyx-campus-fee-register-${new Date().toISOString().slice(0, 10)}.csv`;

    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
