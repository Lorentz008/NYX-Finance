import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";
import { recordAuditLog } from "@/lib/audit";

const updateSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  phone: z.string().max(24).optional(),
  segment: z.enum(["Enterprise", "Growth", "Startup", "Standard"]).optional(),
  notes: z.string().max(500).optional(),
  taxId: z.string().trim().max(64).optional(),
  taxCountry: z.string().trim().max(4).optional(),
  billingAddress: z
    .object({
      line1: z.string().trim().max(160).optional().or(z.literal("")),
      city: z.string().trim().max(80).optional().or(z.literal("")),
      state: z.string().trim().max(80).optional().or(z.literal("")),
      postalCode: z.string().trim().max(24).optional().or(z.literal("")),
      country: z.string().trim().max(4).optional().or(z.literal("")),
    })
    .optional(),
});

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireTenantContext(req, "customers:read");
    const { id } = await context.params;

    const customer = await prisma.customer.findFirst({
      where: { id, organizationId: ctx.organization.id, deletedAt: null },
      include: {
        payments: {
          include: { refunds: true },
          orderBy: { createdAt: "desc" },
        },
        externalTransactions: {
          orderBy: { transactionDate: "desc" },
          take: 50,
        },
        invoices: {
          orderBy: { createdAt: "desc" },
          take: 50,
        },
        paymentLinks: {
          orderBy: { createdAt: "desc" },
          take: 50,
        },
        subscriptions: {
          include: { plan: true },
          orderBy: { createdAt: "desc" },
        },
      },
    });

    if (!customer) {
      throw new HttpError(404, "CUSTOMER_NOT_FOUND", "Customer not found.");
    }

    const refunds = customer.payments.flatMap((p) =>
      p.refunds.map((r) => ({ ...r, paymentMethod: p.method }))
    );

    const legacySpent = customer.payments
      .filter(
        (p) =>
          p.status === "CAPTURED" ||
          p.status === "PARTIALLY_REFUNDED" ||
          p.status === "REFUNDED"
      )
      .reduce((acc, p) => acc + p.amountMinor, 0);

    const extSpent = customer.externalTransactions
      .filter((t) => t.status === "SUCCESSFUL")
      .reduce((acc, t) => acc + t.grossAmountMinor, 0);

    const totalOutstandingMinor = customer.invoices
      .filter((inv) =>
        ["ISSUED", "PARTIALLY_PAID", "OVERDUE"].includes(inv.invoiceStatus)
      )
      .reduce((acc, inv) => acc + Math.max(0, inv.amountMinor - inv.amountPaidMinor), 0);

    return NextResponse.json({
      customer,
      refunds,
      summary: {
        totalSpentMinor: Math.max(legacySpent, extSpent),
        totalOutstandingMinor,
        transactionCount: Math.max(
          customer.payments.length,
          customer.externalTransactions.length
        ),
        invoiceCount: customer.invoices.length,
        paymentLinkCount: customer.paymentLinks.length,
        refundCount: refunds.length,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireTenantContext(req, "customers:write");
    const { id } = await context.params;
    const parsed = updateSchema.parse(await req.json());

    const existing = await prisma.customer.findFirst({
      where: { id, organizationId: ctx.organization.id, deletedAt: null },
    });
    if (!existing) {
      throw new HttpError(404, "CUSTOMER_NOT_FOUND", "Customer not found.");
    }

    const customer = await prisma.customer.update({
      where: { id },
      data: {
        ...(parsed.name ? { name: parsed.name.trim() } : {}),
        ...(parsed.phone !== undefined ? { phone: parsed.phone || null } : {}),
        ...(parsed.segment ? { segment: parsed.segment } : {}),
        ...(parsed.notes !== undefined ? { notes: parsed.notes || null } : {}),
        ...(parsed.taxId !== undefined ? { taxId: parsed.taxId || null } : {}),
        ...(parsed.taxCountry !== undefined
          ? { taxCountry: parsed.taxCountry?.toUpperCase() || null }
          : {}),
        ...(parsed.billingAddress !== undefined
          ? { billingAddress: parsed.billingAddress as Prisma.InputJsonValue }
          : {}),
      },
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "customer.updated",
      resourceType: "Customer",
      resourceId: id,
    });

    return NextResponse.json({ customer });
  } catch (err) {
    return handleApiError(err);
  }
}
