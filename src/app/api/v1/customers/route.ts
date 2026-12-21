import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";
import { recordAuditLog } from "@/lib/audit";

const addressSchema = z
  .object({
    line1: z.string().trim().max(160).optional().or(z.literal("")),
    city: z.string().trim().max(80).optional().or(z.literal("")),
    state: z.string().trim().max(80).optional().or(z.literal("")),
    postalCode: z.string().trim().max(24).optional().or(z.literal("")),
    country: z.string().trim().max(4).optional().or(z.literal("")),
  })
  .optional();

const customerSchema = z.object({
  name: z.string().min(2).max(120),
  email: z.string().email().max(160),
  phone: z.string().max(24).optional(),
  segment: z.enum(["Enterprise", "Growth", "Startup", "Standard"]).optional().default("Standard"),
  notes: z.string().max(500).optional(),
  taxId: z.string().trim().max(64).optional(),
  taxCountry: z.string().trim().max(4).optional(),
  billingAddress: addressSchema,
});

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "customers:read");
    const url = new URL(req.url);
    const search = url.searchParams.get("search")?.trim() || "";
    const segment = url.searchParams.get("segment") || "ALL";

    const customers = await prisma.customer.findMany({
      where: {
        organizationId: ctx.organization.id,
        deletedAt: null,
        ...(segment !== "ALL" ? { segment } : {}),
        ...(search
          ? {
              OR: [
                { name: { contains: search, mode: "insensitive" } },
                { email: { contains: search, mode: "insensitive" } },
                { phone: { contains: search, mode: "insensitive" } },
                { taxId: { contains: search, mode: "insensitive" } },
              ],
            }
          : {}),
      },
      include: {
        payments: {
          select: { amountMinor: true, refundedMinor: true, status: true, createdAt: true },
        },
        externalTransactions: {
          where: { status: "SUCCESSFUL" },
          select: { grossAmountMinor: true, transactionDate: true },
        },
        invoices: {
          where: { invoiceStatus: { in: ["ISSUED", "PARTIALLY_PAID", "OVERDUE"] } },
          select: { amountMinor: true, amountPaidMinor: true },
        },
        _count: { select: { subscriptions: true, invoices: true, paymentLinks: true } },
      },
      orderBy: { createdAt: "desc" },
    });

    const enriched = customers.map((c) => {
      const captured = c.payments.filter(
        (p) =>
          p.status === "CAPTURED" ||
          p.status === "PARTIALLY_REFUNDED" ||
          p.status === "REFUNDED"
      );
      const legacySpent = captured.reduce((acc, p) => acc + p.amountMinor, 0);
      const extSpent = c.externalTransactions.reduce(
        (acc, t) => acc + t.grossAmountMinor,
        0
      );
      const totalSpentMinor = Math.max(legacySpent, extSpent);
      const totalOutstandingMinor = c.invoices.reduce(
        (acc, inv) => acc + Math.max(0, inv.amountMinor - inv.amountPaidMinor),
        0
      );

      const dates = [
        ...captured.map((p) => p.createdAt.getTime()),
        ...c.externalTransactions.map((t) => t.transactionDate.getTime()),
      ];
      const lastPaymentDate = dates.length > 0 ? new Date(Math.max(...dates)).toISOString() : null;

      return {
        id: c.id,
        name: c.name,
        email: c.email,
        phone: c.phone,
        segment: c.segment,
        notes: c.notes,
        taxId: c.taxId,
        taxCountry: c.taxCountry,
        billingAddress: c.billingAddress,
        createdAt: c.createdAt,
        transactionCount: Math.max(c.payments.length, c.externalTransactions.length),
        totalSpentMinor,
        totalOutstandingMinor,
        lastPaymentDate,
        subscriptionCount: c._count.subscriptions,
        invoiceCount: c._count.invoices,
        paymentLinkCount: c._count.paymentLinks,
      };
    });

    return NextResponse.json({ customers: enriched });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "customers:write");
    const parsed = customerSchema.parse(await req.json());
    const email = parsed.email.trim().toLowerCase();
    const phone = parsed.phone?.trim() || null;

    const existing = await prisma.customer.findUnique({
      where: {
        organizationId_email: {
          organizationId: ctx.organization.id,
          email,
        },
      },
    });
    if (existing && !existing.deletedAt) {
      return NextResponse.json(
        { error: { code: "CUSTOMER_EXISTS", message: "Customer with this email already exists." } },
        { status: 409 }
      );
    }

    if (phone) {
      const phoneDup = await prisma.customer.findFirst({
        where: {
          organizationId: ctx.organization.id,
          phone,
          deletedAt: null,
          ...(existing ? { id: { not: existing.id } } : {}),
        },
      });
      if (phoneDup) {
        return NextResponse.json(
          {
            error: {
              code: "CUSTOMER_PHONE_EXISTS",
              message: `Another active customer (${phoneDup.name}) already uses this phone number.`,
            },
          },
          { status: 409 }
        );
      }
    }

    const customer = existing
      ? await prisma.customer.update({
          where: { id: existing.id },
          data: {
            name: parsed.name.trim(),
            phone,
            segment: parsed.segment,
            notes: parsed.notes || null,
            taxId: parsed.taxId || null,
            taxCountry: parsed.taxCountry?.toUpperCase() || null,
            billingAddress: (parsed.billingAddress ?? undefined) as Prisma.InputJsonValue | undefined,
            deletedAt: null,
          },
        })
      : await prisma.customer.create({
          data: {
            organizationId: ctx.organization.id,
            name: parsed.name.trim(),
            email,
            phone,
            segment: parsed.segment,
            notes: parsed.notes || null,
            taxId: parsed.taxId || null,
            taxCountry: parsed.taxCountry?.toUpperCase() || null,
            billingAddress: (parsed.billingAddress ?? undefined) as Prisma.InputJsonValue | undefined,
          },
        });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "customer.created",
      resourceType: "Customer",
      resourceId: customer.id,
    });

    return NextResponse.json({ customer }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
