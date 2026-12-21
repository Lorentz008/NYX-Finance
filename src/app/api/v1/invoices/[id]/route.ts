import { NextRequest, NextResponse } from "next/server";
import type { InvoiceStatus } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { generateShortCode } from "@/lib/crypto";
import { MockCollectionAdapter } from "@/lib/integrations/mock/adapter";
import { loadTenantConnectionAdapter } from "@/lib/integrations/registry";
import { recordAuditLog } from "@/lib/audit";

const patchInvoiceSchema = z.object({
  action: z.enum(["issue", "cancel", "mark_overdue", "attach_qr"]),
  providerConnectionId: z.string().optional(),
});

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireTenantContext(req, "invoices:read");
    const { id } = await context.params;

    const invoice = await prisma.invoice.findFirst({
      where: { id, organizationId: ctx.organization.id },
      include: {
        customer: true,
        items: { orderBy: { createdAt: "asc" } },
        invoicePayments: {
          include: {
            externalTransaction: {
              select: {
                id: true,
                provider: true,
                externalTransactionId: true,
                status: true,
                transactionDate: true,
              },
            },
          },
          orderBy: { recordedAt: "desc" },
        },
        qrCodes: { orderBy: { createdAt: "desc" } },
      },
    });

    if (!invoice) {
      throw new HttpError(404, "INVOICE_NOT_FOUND", "Invoice not found.");
    }

    const paymentLink = invoice.paymentLinkId
      ? await prisma.paymentLink.findFirst({
          where: { id: invoice.paymentLinkId, organizationId: ctx.organization.id },
        })
      : null;

    return NextResponse.json({
      invoice,
      paymentLink,
      organization: {
        name: ctx.organization.name,
        legalName: ctx.organization.legalName,
        supportEmail: ctx.organization.supportEmail,
        taxIdLabel: ctx.organization.taxIdLabel,
        taxIdValue: ctx.organization.taxIdValue,
        timezone: ctx.organization.timezone,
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
    const ctx = await requireTenantContext(req, "invoices:write");
    const { id } = await context.params;
    const parsed = patchInvoiceSchema.parse(await req.json());

    const invoice = await prisma.invoice.findFirst({
      where: { id, organizationId: ctx.organization.id },
      include: { customer: true },
    });
    if (!invoice) {
      throw new HttpError(404, "INVOICE_NOT_FOUND", "Invoice not found.");
    }

    if (parsed.action === "attach_qr") {
      const remaining = Math.max(0, invoice.amountMinor - invoice.amountPaidMinor);
      if (remaining <= 0) {
        throw new HttpError(400, "INVOICE_ALREADY_PAID", "Invoice has no unpaid balance.");
      }
      const appUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";

      if (parsed.providerConnectionId) {
        const { connection, adapter } = await loadTenantConnectionAdapter(
          ctx.organization.id,
          parsed.providerConnectionId
        );
        let checkoutUrl: string | undefined;
        if (connection.provider === "STRIPE") {
          const s = await adapter.createCheckoutSession({
            amountMinor: remaining,
            currency: invoice.currency,
            description: `Invoice ${invoice.invoiceNumber}`,
            referenceId: invoice.invoiceNumber,
            customerEmail: invoice.customer?.email,
            successUrl: `${appUrl}/dashboard/invoices/${invoice.id}`,
            cancelUrl: `${appUrl}/dashboard/invoices/${invoice.id}`,
          });
          checkoutUrl = s.checkoutUrl;
        }
        const qrRes = await adapter.createQrCode({
          title: `Invoice ${invoice.invoiceNumber}`,
          description: `Balance for ${invoice.invoiceNumber}`,
          qrType: "INVOICE_LINKED",
          usageMode: "SINGLE_USE",
          amountMinor: remaining,
          currency: invoice.currency,
          referenceId: invoice.invoiceNumber,
          checkoutUrl,
        });
        const qr = await prisma.qRCode.create({
          data: {
            organizationId: ctx.organization.id,
            providerConnectionId: connection.id,
            customerId: invoice.customerId,
            invoiceId: invoice.id,
            provider: adapter.providerName,
            providerQrId: qrRes.providerQrId,
            qrType: "INVOICE_LINKED",
            usageMode: "SINGLE_USE",
            mode: connection.mode,
            title: `Invoice ${invoice.invoiceNumber}`,
            amountMinor: remaining,
            currency: invoice.currency,
            status: qrRes.status,
            qrImageUrl: qrRes.qrImageUrl || null,
            qrPayload: qrRes.qrPayload || null,
            providerShortUrl: qrRes.providerShortUrl || null,
            isSimulated: qrRes.isSimulated,
          },
        });
        await prisma.invoice.update({
          where: { id: invoice.id },
          data: { qrCodeId: qr.id },
        });
        return NextResponse.json({ qrCode: qr });
      }

      if (ctx.organization.mode === "LIVE") {
        throw new HttpError(
          400,
          "PROVIDER_REQUIRED",
          "Connect a provider to generate LIVE invoice QR codes."
        );
      }

      const link =
        invoice.paymentLinkId
          ? await prisma.paymentLink.findUnique({ where: { id: invoice.paymentLinkId } })
          : await prisma.paymentLink.create({
              data: {
                organizationId: ctx.organization.id,
                customerId: invoice.customerId,
                invoiceId: invoice.id,
                shortCode: generateShortCode("inv"),
                title: `Invoice ${invoice.invoiceNumber}`,
                amountMinor: remaining,
                currency: invoice.currency,
                allowPartial: true,
                isSimulated: true,
              },
            });
      const mockAdapter = new MockCollectionAdapter({ baseUrl: appUrl });
      const qrRes = await mockAdapter.createQrCode({
        title: `Invoice ${invoice.invoiceNumber}`,
        qrType: "INVOICE_LINKED",
        usageMode: "SINGLE_USE",
        amountMinor: remaining,
        currency: invoice.currency,
        checkoutUrl: `${appUrl}/pay/${link!.shortCode}`,
      });
      const qr = await prisma.qRCode.create({
        data: {
          organizationId: ctx.organization.id,
          customerId: invoice.customerId,
          invoiceId: invoice.id,
          provider: "mock",
          providerQrId: qrRes.providerQrId,
          qrType: "INVOICE_LINKED",
          usageMode: "SINGLE_USE",
          mode: "TEST",
          title: `Invoice ${invoice.invoiceNumber}`,
          amountMinor: remaining,
          currency: invoice.currency,
          status: "ACTIVE",
          qrPayload: qrRes.qrPayload || null,
          providerShortUrl: qrRes.providerShortUrl || null,
          isSimulated: true,
        },
      });
      await prisma.invoice.update({
        where: { id: invoice.id },
        data: { qrCodeId: qr.id, paymentLinkId: link!.id },
      });
      return NextResponse.json({ qrCode: qr });
    }

    let nextStatus: InvoiceStatus = invoice.invoiceStatus;
    if (parsed.action === "issue") {
      if (invoice.invoiceStatus !== "DRAFT") {
        throw new HttpError(400, "INVALID_TRANSITION", "Only draft invoices can be issued.");
      }
      nextStatus = "ISSUED";
    } else if (parsed.action === "cancel") {
      if (invoice.amountPaidMinor > 0 || invoice.invoiceStatus === "PAID") {
        throw new HttpError(
          400,
          "CANNOT_CANCEL_PAID_INVOICE",
          "Invoices with recorded payments cannot be cancelled."
        );
      }
      nextStatus = "CANCELLED";
    } else if (parsed.action === "mark_overdue") {
      if (!["ISSUED", "PARTIALLY_PAID"].includes(invoice.invoiceStatus)) {
        throw new HttpError(400, "INVALID_TRANSITION", "Only unpaid issued invoices can be overdue.");
      }
      nextStatus = "OVERDUE";
    }

    const updated = await prisma.invoice.update({
      where: { id: invoice.id },
      data: {
        invoiceStatus: nextStatus,
        status: nextStatus,
      },
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: `invoice.${parsed.action}`,
      resourceType: "Invoice",
      resourceId: invoice.id,
      ipAddress: getClientIp(req),
    });

    return NextResponse.json({ invoice: updated });
  } catch (err) {
    return handleApiError(err);
  }
}
