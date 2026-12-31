import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { generateShortCode } from "@/lib/crypto";
import { recordAuditLog } from "@/lib/audit";
import { loadTenantConnectionAdapter } from "@/lib/integrations/registry";
import { extractReceivingProfileFromAddress } from "@/lib/payments/upi-and-bank";
import {
  buildCampusFeeLineItems,
  campusRolloutRequestSchema,
} from "@/lib/campus/fee-campaigns";

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "invoices:write");
    const rl = await enforceRateLimitPolicy("invoices_write_org", ctx.organization.id);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const parsed = campusRolloutRequestSchema.parse(await req.json());
    const currency = parsed.currency || ctx.organization.currency;
    const dueAtDate = parsed.dueAt ? new Date(parsed.dueAt) : null;
    if (dueAtDate && Number.isNaN(dueAtDate.getTime())) {
      throw new HttpError(400, "INVALID_DUE_DATE", "Invalid fee due date provided.");
    }

    const receivingProfile = extractReceivingProfileFromAddress(
      ctx.organization.address
    );
    const upiReady = receivingProfile.upiEnabled && Boolean(receivingProfile.upiVpa);
    const bankReady =
      receivingProfile.bankTransferEnabled && Boolean(receivingProfile.bankName);

    let providerName = "mock";
    let providerConnectionId: string | null = null;
    let mode = ctx.organization.mode;
    let isSimulated = true;
    let loadedProvider: Awaited<ReturnType<typeof loadTenantConnectionAdapter>> | null = null;

    if (parsed.feeChannel === "DIRECT_BANK_UPI") {
      if (!upiReady && !bankReady) {
        throw new HttpError(
          400,
          "RECEIVING_ACCOUNT_REQUIRED",
          "Configure your business UPI ID (VPA) or Bank Account under Integrations before launching Direct Bank/UPI campus fee collection."
        );
      }
      providerName = "direct_bank_upi";
      isSimulated = false;
    } else if (parsed.feeChannel === "PROVIDER") {
      if (!parsed.providerConnectionId) {
        throw new HttpError(
          400,
          "PROVIDER_CONNECTION_REQUIRED",
          "Select a connected Stripe or Razorpay integration for Gateway collection."
        );
      }
      loadedProvider = await loadTenantConnectionAdapter(
        ctx.organization.id,
        parsed.providerConnectionId
      );
      providerName = loadedProvider.connection.provider.toLowerCase();
      providerConnectionId = loadedProvider.connection.id;
      mode = loadedProvider.connection.mode;
      isSimulated = mode === "TEST";
    } else {
      providerName = "mock";
      mode = "TEST";
      isSimulated = true;
    }

    const campaignId = `cmp_${crypto
      .createHash("sha256")
      .update(`${ctx.organization.id}:${parsed.academicTerm.toLowerCase()}:${parsed.campaignTitle.toLowerCase()}`)
      .digest("hex")
      .slice(0, 14)}`;

    // Prevent accidental double billing if the same student roll number already has an active invoice in this campaign
    const existingCampaignInvoices = await prisma.invoice.findMany({
      where: {
        organizationId: ctx.organization.id,
        invoiceStatus: { not: "CANCELLED" },
        billingSnapshot: {
          path: ["campaignId"],
          equals: campaignId,
        } as Prisma.JsonFilter,
      },
      select: { billingSnapshot: true },
    });
    const existingRolls = new Set<string>();
    for (const inv of existingCampaignInvoices) {
      const snap = inv.billingSnapshot as { rollNumber?: string } | null;
      if (snap?.rollNumber) existingRolls.add(snap.rollNumber.toUpperCase());
    }

    const createdRecords: Array<{
      invoiceId: string;
      invoiceNumber: string;
      rollNumber: string;
      studentName: string;
      shortCode: string;
      amountMinor: number;
    }> = [];
    const skippedDuplicates: Array<{ rollNumber: string; email: string }> = [];
    let totalBilledMinor = 0;

    const year = new Date().getUTCFullYear();

    for (const student of parsed.students) {
      if (existingRolls.has(student.rollNumber.toUpperCase())) {
        skippedDuplicates.push({ rollNumber: student.rollNumber, email: student.email });
        continue;
      }

      const computed = buildCampusFeeLineItems(student);
      let providerLinkId: string | null = null;
      let providerUrl: string | null = null;

      if (loadedProvider) {
        try {
          const remote = await loadedProvider.adapter.createPaymentLink({
            title: `${parsed.campaignTitle} — ${student.rollNumber}`,
            description: `${student.name}${student.program ? ` (${student.program})` : ""}`,
            amountMinor: computed.totalMinor,
            currency,
            allowPartial: parsed.allowPartial,
            referenceId: student.rollNumber,
            customerName: student.name,
            customerEmail: student.email,
            customerPhone: student.phone || undefined,
            expiresAt: dueAtDate || undefined,
          });
          providerLinkId = remote.providerLinkId;
          providerUrl = remote.providerUrl;
        } catch (err) {
          throw new HttpError(
            400,
            "PROVIDER_LINK_CREATION_FAILED",
            `Provider gateway rejected fee link for ${student.rollNumber}: ${err instanceof Error ? err.message : "unknown error"}`
          );
        }
      }

      const shortCode = generateShortCode("fee");
      const invoiceNumber = `FEE-${year}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;

      const res = await prisma.$transaction(async (tx) => {
        const existingCustomer = await tx.customer.findUnique({
          where: {
            organizationId_email: {
              organizationId: ctx.organization.id,
              email: student.email,
            },
          },
        });

        const nextMeta = {
          ...(existingCustomer?.metadata && typeof existingCustomer.metadata === "object"
            ? (existingCustomer.metadata as Record<string, unknown>)
            : {}),
          kind: "STUDENT",
          rollNumber: student.rollNumber,
          program: student.program || null,
          batch: student.batch || null,
        };

        const customer = existingCustomer
          ? await tx.customer.update({
              where: { id: existingCustomer.id },
              data: {
                name: student.name,
                phone: student.phone || existingCustomer.phone,
                segment: student.program ? `Student · ${student.program}` : existingCustomer.segment,
                metadata: nextMeta as Prisma.InputJsonValue,
              },
            })
          : await tx.customer.create({
              data: {
                organizationId: ctx.organization.id,
                name: student.name,
                email: student.email,
                phone: student.phone || null,
                segment: student.program ? `Student · ${student.program}` : "Student",
                metadata: nextMeta as Prisma.InputJsonValue,
              },
            });

        const link = await tx.paymentLink.create({
          data: {
            organizationId: ctx.organization.id,
            customerId: customer.id,
            providerConnectionId,
            shortCode,
            provider: providerName,
            providerLinkId,
            providerUrl,
            referenceId: student.rollNumber,
            mode,
            title: `${parsed.campaignTitle} — ${student.rollNumber}`,
            description: `${student.name} · ${student.program || parsed.academicTerm}`,
            amountMinor: computed.totalMinor,
            currency,
            allowPartial: parsed.allowPartial,
            customerName: student.name,
            customerEmail: student.email,
            customerPhone: student.phone || null,
            expiresAt: dueAtDate || undefined,
            isSimulated,
          },
        });

        const invoice = await tx.invoice.create({
          data: {
            organizationId: ctx.organization.id,
            customerId: customer.id,
            paymentLinkId: link.id,
            invoiceNumber,
            subtotalMinor: computed.subtotalMinor,
            discountMinor: computed.discountMinor,
            taxMinor: computed.taxMinor,
            amountMinor: computed.totalMinor,
            currency,
            status: "ISSUED",
            invoiceStatus: "ISSUED",
            issueDate: new Date(),
            dueAt: dueAtDate || undefined,
            paymentTerms: parsed.allowPartial
              ? "Installments / Partial Payment Allowed"
              : "Full Payment Due",
            notes: parsed.notes || `${parsed.campaignTitle} (${parsed.academicTerm})`,
            isSimulated,
            billingSnapshot: {
              kind: "CAMPUS_FEE",
              campaignId,
              campaignTitle: parsed.campaignTitle,
              academicTerm: parsed.academicTerm,
              rollNumber: student.rollNumber,
              program: student.program || null,
              batch: student.batch || null,
              feeChannel: parsed.feeChannel,
            } as Prisma.InputJsonValue,
            items: {
              create: computed.items.map((item) => ({
                organizationId: ctx.organization.id,
                description: item.description,
                quantityMilli: item.quantityMilli,
                unitPriceMinor: item.unitPriceMinor,
                discountMinor: item.discountMinor,
                taxRateBps: item.taxRateBps,
                taxMinor: item.taxMinor,
                lineTotalMinor: item.lineTotalMinor,
              })),
            },
          },
        });

        await tx.paymentLink.update({
          where: { id: link.id },
          data: { invoiceId: invoice.id },
        });

        return { invoice, link };
      });

      existingRolls.add(student.rollNumber.toUpperCase());
      totalBilledMinor += computed.totalMinor;
      createdRecords.push({
        invoiceId: res.invoice.id,
        invoiceNumber: res.invoice.invoiceNumber,
        rollNumber: student.rollNumber,
        studentName: student.name,
        shortCode: res.link.shortCode,
        amountMinor: computed.totalMinor,
      });
    }

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "campus_fee.rollout_completed",
      resourceType: "Invoice",
      resourceId: campaignId,
      metadata: {
        campaignId,
        campaignTitle: parsed.campaignTitle,
        academicTerm: parsed.academicTerm,
        feeChannel: parsed.feeChannel,
        createdCount: createdRecords.length,
        skippedCount: skippedDuplicates.length,
        totalBilledMinor,
        currency,
      },
      ipAddress: getClientIp(req),
    });

    return NextResponse.json(
      {
        campaignId,
        campaignTitle: parsed.campaignTitle,
        createdCount: createdRecords.length,
        skippedCount: skippedDuplicates.length,
        totalBilledMinor,
        currency,
        createdRecords,
        skippedDuplicates,
      },
      { status: 201 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
