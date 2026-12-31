import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import type { InvoiceStatus, Prisma } from "@prisma/client";
import { z } from "zod";
import { currencyCodeSchema } from "@nyx/validation";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { computeInvoiceTotals } from "@/lib/invoices/calculations";
import { generateShortCode } from "@/lib/crypto";
import { extractReceivingProfileFromAddress } from "@/lib/payments/upi-and-bank";
import { recordAuditLog } from "@/lib/audit";

const invoiceLineSchema = z.object({
  productId: z.string().optional().nullable(),
  description: z.string().trim().min(1).max(200),
  quantityMilli: z.number().int().positive().max(1_000_000_000),
  unitPriceMinor: z.number().int().nonnegative().max(1_000_000_000),
  discountMinor: z.number().int().nonnegative().max(1_000_000_000).optional().default(0),
  taxRateBps: z.number().int().min(0).max(5000).optional().default(0),
});

const createInvoiceSchema = z.object({
  customerId: z.string().min(1),
  currency: currencyCodeSchema.optional(),
  issueDate: z.string().optional(),
  dueAt: z.string().optional(),
  discountMinor: z.number().int().nonnegative().max(1_000_000_000).optional().default(0),
  paymentTerms: z.string().trim().max(120).optional(),
  notes: z.string().trim().max(600).optional(),
  issueImmediately: z.boolean().optional().default(false),
  attachPaymentLink: z.boolean().optional().default(true),
  items: z.array(invoiceLineSchema).min(1).max(50),
});

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "invoices:read");
    const url = new URL(req.url);
    const status = url.searchParams.get("status") || "ALL";
    const search = url.searchParams.get("search")?.trim() || "";
    const customerId = url.searchParams.get("customerId") || "";

    const where: Prisma.InvoiceWhereInput = {
      organizationId: ctx.organization.id,
      ...(status !== "ALL" ? { invoiceStatus: status as InvoiceStatus } : {}),
      ...(customerId ? { customerId } : {}),
      ...(search
        ? {
            OR: [
              { invoiceNumber: { contains: search, mode: "insensitive" } },
              { customer: { name: { contains: search, mode: "insensitive" } } },
              { customer: { email: { contains: search, mode: "insensitive" } } },
            ],
          }
        : {}),
    };

    const invoices = await prisma.invoice.findMany({
      where,
      include: {
        customer: { select: { id: true, name: true, email: true } },
        _count: { select: { items: true, invoicePayments: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 200,
    });

    return NextResponse.json({ invoices });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "invoices:write");
    const parsed = createInvoiceSchema.parse(await req.json());

    const customer = await prisma.customer.findFirst({
      where: {
        id: parsed.customerId,
        organizationId: ctx.organization.id,
        deletedAt: null,
      },
    });
    if (!customer) {
      throw new HttpError(404, "CUSTOMER_NOT_FOUND", "Customer not found.");
    }

    const currency = parsed.currency || ctx.organization.currency;
    const computed = computeInvoiceTotals(parsed.items, parsed.discountMinor);
    const year = new Date().getUTCFullYear();
    const invoiceNumber = `INV-${year}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
    const initialStatus: InvoiceStatus = parsed.issueImmediately ? "ISSUED" : "DRAFT";

    const receivingProfile = extractReceivingProfileFromAddress(ctx.organization.address);
    const directUpiOrBankReady =
      (receivingProfile.upiEnabled &&
        Boolean(receivingProfile.upiVpa) &&
        currency.toUpperCase() === "INR") ||
      (receivingProfile.bankTransferEnabled && Boolean(receivingProfile.bankName));

    const activePsp =
      parsed.attachPaymentLink && !directUpiOrBankReady
        ? await prisma.providerConnection.findFirst({
            where: {
              organizationId: ctx.organization.id,
              provider: { in: ["RAZORPAY", "STRIPE", "PAYPAL"] },
              connectionStatus: { not: "DISCONNECTED" },
            },
            orderBy: { createdAt: "asc" },
            select: { id: true, provider: true, mode: true },
          })
        : null;

    const created = await prisma.$transaction(async (tx) => {
      let paymentLinkId: string | null = null;

      if (parsed.attachPaymentLink && computed.totalMinor > 0) {
        const link = await tx.paymentLink.create({
          data: {
            organizationId: ctx.organization.id,
            customerId: customer.id,
            providerConnectionId: activePsp?.id || null,
            shortCode: generateShortCode("inv"),
            provider: directUpiOrBankReady
              ? "direct_bank_upi"
              : activePsp
                ? activePsp.provider.toLowerCase()
                : "mock",
            mode: activePsp ? activePsp.mode : ctx.organization.mode,
            title: `Invoice ${invoiceNumber}`,
            description: `Payment for ${invoiceNumber}`,
            amountMinor: computed.totalMinor,
            currency,
            allowPartial: true,
            status: "ACTIVE",
            customerName: customer.name,
            customerEmail: customer.email,
            customerPhone: customer.phone,
            expiresAt: parsed.dueAt ? new Date(parsed.dueAt) : null,
            isSimulated: directUpiOrBankReady || activePsp ? false : ctx.organization.mode === "TEST",
          },
        });
        paymentLinkId = link.id;
      }

      const invoice = await tx.invoice.create({
        data: {
          organizationId: ctx.organization.id,
          customerId: customer.id,
          paymentLinkId,
          invoiceNumber,
          subtotalMinor: computed.subtotalMinor,
          discountMinor: computed.discountMinor,
          taxMinor: computed.taxMinor,
          amountMinor: computed.totalMinor,
          amountPaidMinor: 0,
          currency,
          status: initialStatus,
          invoiceStatus: initialStatus,
          issueDate: parsed.issueDate ? new Date(parsed.issueDate) : new Date(),
          dueAt: parsed.dueAt ? new Date(parsed.dueAt) : null,
          paymentTerms: parsed.paymentTerms || "Due on receipt",
          notes: parsed.notes || null,
          taxConfig: {
            taxIdLabel: ctx.organization.taxIdLabel || ctx.organization.gstin ? "GSTIN" : "Tax ID",
            taxIdValue: ctx.organization.taxIdValue || ctx.organization.gstin || null,
            country: ctx.organization.country,
          },
          billingSnapshot: {
            businessName: ctx.organization.legalName || ctx.organization.name,
            customerName: customer.name,
            customerEmail: customer.email,
            customerTaxId: customer.taxId,
            billingAddress: customer.billingAddress,
          },
          isSimulated: ctx.organization.mode === "TEST",
        },
      });

      await tx.invoiceItem.createMany({
        data: computed.items.map((item) => ({
          organizationId: ctx.organization.id,
          invoiceId: invoice.id,
          productId: item.productId || null,
          description: item.description,
          quantityMilli: item.quantityMilli,
          unitPriceMinor: item.unitPriceMinor,
          discountMinor: item.discountMinor,
          taxRateBps: item.taxRateBps,
          taxMinor: item.taxMinor,
          lineTotalMinor: item.lineTotalMinor,
        })),
      });

      if (paymentLinkId) {
        await tx.paymentLink.update({
          where: { id: paymentLinkId },
          data: { invoiceId: invoice.id },
        });
      }

      return invoice;
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "invoice.created",
      resourceType: "Invoice",
      resourceId: created.id,
      metadata: {
        invoiceNumber: created.invoiceNumber,
        amountMinor: created.amountMinor,
        currency: created.currency,
        invoiceStatus: created.invoiceStatus,
      },
      ipAddress: getClientIp(req),
    });

    return NextResponse.json({ invoice: created }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
