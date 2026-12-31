import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { formatMoney, getCurrencyDecimals } from "@nyx/financial-core";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { generateShortCode } from "@/lib/crypto";
import { recordAuditLog } from "@/lib/audit";
import { extractWhitelabelConfigFromAddress } from "@/lib/branding/whitelabel";
import { extractWhatsAppConfigFromAddress, sendWhatsAppCloudMessage } from "@/lib/notifications/whatsapp";
import { sendTransactionalEmail } from "@/lib/email";
import { computeCoutureUnitEconomics } from "@/lib/finance/couture-runway";

const PRODUCTION_STAGES = [
  "CONSULTATION",
  "BOOKING_ADVANCE",
  "EMBROIDERY",
  "TRIAL_FITTING",
  "READY_TO_DISPATCH",
  "DELIVERED",
  "STORE_CREDIT_ISSUED",
] as const;

const SALES_CHANNELS = [
  "DIRECT_STUDIO",
  "WHATSAPP_CONCIERGE",
  "TRUNK_SHOW",
  "SHOPIFY_D2C",
  "MULTI_DESIGNER_RESELLER",
] as const;

type ProductionStage = (typeof PRODUCTION_STAGES)[number];

interface CoutureSnapshot {
  kind?: string;
  garmentTitle?: string;
  skuReference?: string | null;
  productionStage?: ProductionStage;
  stylistName?: string | null;
  studioLocation?: string | null;
  measurementsNote?: string | null;
  advancePercent?: number;
  deliveryDate?: string | null;
  cogsMinor?: number | null;
  salesChannel?: string | null;
  resellerCommissionBps?: number | null;
  trunkShowTag?: string | null;
  storeCreditMinor?: number | null;
}

const createBridalOrderSchema = z.object({
  clientName: z.string().trim().min(2).max(120),
  clientEmail: z.string().trim().toLowerCase().email(),
  clientPhone: z.string().trim().max(32).optional(),
  garmentTitle: z.string().trim().min(2).max(160),
  skuReference: z.string().trim().max(64).optional(),
  stylistName: z.string().trim().max(80).optional(),
  studioLocation: z.string().trim().max(120).optional(),
  measurementsNote: z.string().trim().max(500).optional(),
  currency: z.enum(["INR", "USD", "GBP", "EUR", "AED", "SGD"]).default("INR"),
  totalAmountMinor: z.number().int().positive().max(1_000_000_000),
  cogsMinor: z.number().int().nonnegative().max(1_000_000_000).optional(),
  salesChannel: z.enum(SALES_CHANNELS).optional().default("WHATSAPP_CONCIERGE"),
  resellerCommissionBps: z.number().int().min(0).max(6000).optional(),
  trunkShowTag: z.string().trim().max(80).optional(),
  advancePercent: z.number().int().min(10).max(100).default(50),
  taxRateBps: z.number().int().min(0).max(2800).default(1800),
  channel: z.enum(["DIRECT_BANK_UPI", "PROVIDER", "SANDBOX"]).default("DIRECT_BANK_UPI"),
  providerConnectionId: z.string().optional(),
  deliveryDate: z.string().optional(),
  sendWhatsAppNow: z.boolean().optional().default(false),
});

const patchBridalOrderSchema = z.object({
  invoiceId: z.string().min(1),
  action: z
    .enum(["update_stage", "convert_to_store_credit", "record_installment"])
    .optional()
    .default("update_stage"),
  productionStage: z.enum(PRODUCTION_STAGES).optional(),
  measurementsNote: z.string().trim().max(500).optional(),
  stylistName: z.string().trim().max(80).optional(),
  cogsMinor: z.number().int().nonnegative().max(1_000_000_000).optional(),
  storeCreditMinor: z.number().int().positive().max(1_000_000_000).optional(),
  paymentAmountMinor: z.number().int().positive().max(1_000_000_000).optional(),
  paymentMethod: z.enum(["UPI", "BANK_TRANSFER", "POS_CARD", "CASH"]).optional().default("BANK_TRANSFER"),
  referenceNumber: z.string().trim().max(80).optional(),
  paymentNote: z.string().trim().max(200).optional(),
  notifyClient: z.boolean().optional().default(false),
});

function buildBoutiqueWhatsAppUrl(params: {
  phone?: string | null;
  clientName: string;
  brandName: string;
  garmentTitle: string;
  stageLabel: string;
  pendingMinor: number;
  currency: string;
  payUrl: string;
}): string {
  const digits = (params.phone || "").replace(/[^\d]/g, "");
  const formattedDue = formatMoney(params.pendingMinor, params.currency);
  const text = `Hi ${params.clientName}, thank you for ordering ${params.garmentTitle} with ${params.brandName}. Stage: ${params.stageLabel}. Balance due: ${formattedDue}. Pay via Bank NEFT / UPI (0% fee) or Card/PayPal here: ${params.payUrl}`;
  const base = digits.length >= 8 ? `https://wa.me/${digits}` : "https://wa.me/";
  return `${base}?text=${encodeURIComponent(text)}`;
}

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "invoices:read");
    const url = new URL(req.url);
    const stageFilter = url.searchParams.get("stage")?.trim() || "ALL";
    const search = url.searchParams.get("search")?.trim().toLowerCase() || "";
    const branding = extractWhitelabelConfigFromAddress(ctx.organization.address);
    const appOrigin =
      branding.enabled && branding.customDomain
        ? `https://${branding.customDomain}`
        : process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") || url.origin;
    const brandName = branding.brandDisplayName || ctx.organization.name;

    const invoices = await prisma.invoice.findMany({
      where: {
        organizationId: ctx.organization.id,
        billingSnapshot: {
          path: ["kind"],
          equals: "BESPOKE_COUTURE",
        } as Prisma.JsonFilter,
      },
      include: {
        customer: { select: { id: true, name: true, email: true, phone: true } },
        items: { select: { id: true, description: true, lineTotalMinor: true, taxRateBps: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 300,
    });

    const linkIds = invoices.map((i) => i.paymentLinkId).filter((id): id is string => Boolean(id));
    const links =
      linkIds.length > 0
        ? await prisma.paymentLink.findMany({
            where: { organizationId: ctx.organization.id, id: { in: linkIds } },
            select: { id: true, shortCode: true, provider: true, status: true },
          })
        : [];
    const linkMap = new Map(links.map((l) => [l.id, l]));

    const orders = invoices
      .map((inv) => {
        const snap = (inv.billingSnapshot || {}) as CoutureSnapshot;
        const link = inv.paymentLinkId ? linkMap.get(inv.paymentLinkId) || null : null;
        const payUrl = link ? `${appOrigin}/pay/${link.shortCode}` : null;
        const pendingMinor = Math.max(0, inv.amountMinor - inv.amountPaidMinor);
        const stage = snap.productionStage || "BOOKING_ADVANCE";
        const advanceTargetMinor = Math.round(
          (inv.amountMinor * (snap.advancePercent ?? 50)) / 100
        );
        const econ = computeCoutureUnitEconomics({
          totalMinor: inv.amountMinor,
          taxMinor: inv.taxMinor,
          cogsMinor: snap.cogsMinor ?? 0,
          salesChannel: snap.salesChannel ?? "WHATSAPP_CONCIERGE",
          resellerCommissionBps: snap.resellerCommissionBps ?? null,
        });

        return {
          id: inv.id,
          invoiceNumber: inv.invoiceNumber,
          clientName: inv.customer?.name || "Client",
          clientEmail: inv.customer?.email || "",
          clientPhone: inv.customer?.phone || "",
          garmentTitle: snap.garmentTitle || inv.items[0]?.description || "Bespoke Couture Order",
          skuReference: snap.skuReference || null,
          productionStage: stage,
          stylistName: snap.stylistName || null,
          studioLocation: snap.studioLocation || null,
          measurementsNote: snap.measurementsNote || null,
          advancePercent: snap.advancePercent ?? 50,
          advanceTargetMinor,
          deliveryDate: snap.deliveryDate || null,
          currency: inv.currency,
          amountMinor: inv.amountMinor,
          amountPaidMinor: inv.amountPaidMinor,
          pendingMinor,
          cogsMinor: econ.cogsMinor,
          cogsPercent: econ.cogsPercent,
          exceedsCogsCeiling: econ.exceedsCogsCeiling,
          salesChannel: snap.salesChannel || "WHATSAPP_CONCIERGE",
          resellerCommissionMinor: econ.resellerCommissionMinor,
          resellerSavingsMinor: econ.resellerSavingsMinor,
          trunkShowTag: snap.trunkShowTag || null,
          storeCreditMinor: snap.storeCreditMinor ?? 0,
          invoiceStatus: inv.invoiceStatus,
          payShortCode: link?.shortCode || null,
          payUrl,
          provider: link?.provider || "direct_bank_upi",
          whatsappUrl: payUrl
            ? buildBoutiqueWhatsAppUrl({
                phone: inv.customer?.phone,
                clientName: inv.customer?.name || "Client",
                brandName,
                garmentTitle: snap.garmentTitle || "Couture Order",
                stageLabel: stage.replace(/_/g, " "),
                pendingMinor,
                currency: inv.currency,
                payUrl,
              })
            : null,
          createdAt: inv.createdAt.toISOString(),
        };
      })
      .filter((row) => {
        if (stageFilter !== "ALL" && row.productionStage !== stageFilter) return false;
        if (search) {
          const hay = `${row.clientName} ${row.clientEmail} ${row.garmentTitle} ${row.invoiceNumber} ${row.skuReference || ""}`.toLowerCase();
          if (!hay.includes(search)) return false;
        }
        return true;
      });

    return NextResponse.json({ orders });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "invoices:write");
    const rl = await enforceRateLimitPolicy("invoices_write_org", ctx.organization.id);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const parsed = createBridalOrderSchema.parse(await req.json());
    if (parsed.channel === "PROVIDER" && !parsed.providerConnectionId) {
      throw new HttpError(
        400,
        "CONNECTION_REQUIRED",
        "Select a connected Razorpay, Stripe, or PayPal gateway."
      );
    }

    let providerLabel = "direct_bank_upi";
    let isSimulated = ctx.organization.mode === "TEST" && parsed.channel === "SANDBOX";
    if (parsed.channel === "SANDBOX") {
      providerLabel = "mock";
      isSimulated = true;
    } else if (parsed.channel === "PROVIDER" && parsed.providerConnectionId) {
      const conn = await prisma.providerConnection.findFirst({
        where: {
          id: parsed.providerConnectionId,
          organizationId: ctx.organization.id,
          connectionStatus: { not: "DISCONNECTED" },
        },
        select: { provider: true, mode: true },
      });
      if (!conn) throw new HttpError(404, "CONNECTION_NOT_FOUND", "Gateway connection not found.");
      providerLabel = conn.provider.toLowerCase();
      isSimulated = conn.mode === "TEST";
    }

    const totalMinor = parsed.totalAmountMinor;
    const taxDivisor = 10_000 + parsed.taxRateBps;
    const subtotalMinor = Math.round((totalMinor * 10_000) / taxDivisor);
    const taxMinor = Math.max(0, totalMinor - subtotalMinor);
    const advanceMinor = Math.round((totalMinor * parsed.advancePercent) / 100);
    const invoiceNumber = `CTR-${Date.now().toString(36).toUpperCase()}`;
    const shortCode = generateShortCode();

    const created = await prisma.$transaction(async (tx) => {
      const customer = await tx.customer.upsert({
        where: {
          organizationId_email: {
            organizationId: ctx.organization.id,
            email: parsed.clientEmail,
          },
        },
        update: {
          name: parsed.clientName,
          ...(parsed.clientPhone ? { phone: parsed.clientPhone } : {}),
          deletedAt: null,
        },
        create: {
          organizationId: ctx.organization.id,
          name: parsed.clientName,
          email: parsed.clientEmail,
          phone: parsed.clientPhone || null,
          segment: "VIP Couture",
        },
      });

      const link = await tx.paymentLink.create({
        data: {
          organizationId: ctx.organization.id,
          customerId: customer.id,
          providerConnectionId:
            parsed.channel === "PROVIDER" ? parsed.providerConnectionId : null,
          title: `${parsed.garmentTitle} (${parsed.advancePercent}% Advance Milestone)`,
          description: [
            parsed.studioLocation ? `Studio: ${parsed.studioLocation}` : null,
            parsed.stylistName ? `Stylist: ${parsed.stylistName}` : null,
            `Recommended booking advance: ${formatMoney(advanceMinor, parsed.currency)}`,
          ]
            .filter(Boolean)
            .join(" · "),
          shortCode,
          amountMinor: totalMinor,
          currency: parsed.currency,
          allowPartial: true,
          status: "ACTIVE",
          customerName: customer.name,
          customerEmail: customer.email,
          customerPhone: customer.phone,
          referenceId: parsed.skuReference || invoiceNumber,
          provider: providerLabel,
          isSimulated,
        },
      });

      const invoice = await tx.invoice.create({
        data: {
          organizationId: ctx.organization.id,
          customerId: customer.id,
          paymentLinkId: link.id,
          invoiceNumber,
          currency: parsed.currency,
          subtotalMinor,
          taxMinor,
          amountMinor: totalMinor,
          invoiceStatus: "ISSUED",
          dueAt: parsed.deliveryDate ? new Date(parsed.deliveryDate) : null,
          isSimulated,
          billingSnapshot: {
            kind: "BESPOKE_COUTURE",
            garmentTitle: parsed.garmentTitle,
            skuReference: parsed.skuReference || null,
            productionStage: "BOOKING_ADVANCE",
            stylistName: parsed.stylistName || null,
            studioLocation: parsed.studioLocation || null,
            measurementsNote: parsed.measurementsNote || null,
            advancePercent: parsed.advancePercent,
            deliveryDate: parsed.deliveryDate || null,
            cogsMinor: parsed.cogsMinor ?? 0,
            salesChannel: parsed.salesChannel,
            resellerCommissionBps:
              parsed.salesChannel === "MULTI_DESIGNER_RESELLER"
                ? parsed.resellerCommissionBps ?? 3500
                : 0,
            trunkShowTag: parsed.trunkShowTag || null,
            storeCreditMinor: 0,
            rollNumber: parsed.skuReference || invoiceNumber,
            program: parsed.studioLocation || "Couture Atelier",
            batch: parsed.stylistName || "Bespoke Order",
          } as Prisma.InputJsonValue,
          items: {
            create: {
              organizationId: ctx.organization.id,
              description: parsed.garmentTitle,
              quantityMilli: 1000,
              unitPriceMinor: subtotalMinor,
              taxRateBps: parsed.taxRateBps,
              taxMinor,
              lineTotalMinor: totalMinor,
            },
          },
        },
      });

      await tx.paymentLink.update({
        where: { id: link.id },
        data: { invoiceId: invoice.id },
      });

      return { customer, link, invoice };
    });

    const branding = extractWhitelabelConfigFromAddress(ctx.organization.address);
    const appOrigin =
      branding.enabled && branding.customDomain
        ? `https://${branding.customDomain}`
        : process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") || new URL(req.url).origin;
    const payUrl = `${appOrigin}/pay/${created.link.shortCode}`;
    const brandName = branding.brandDisplayName || ctx.organization.name;

    let whatsappDelivered = false;
    if (parsed.sendWhatsAppNow && parsed.clientPhone) {
      const waConfig = extractWhatsAppConfigFromAddress(ctx.organization.address);
      if (waConfig.enabled) {
        const waRes = await sendWhatsAppCloudMessage({
          config: waConfig,
          toPhone: parsed.clientPhone,
          bodyText: `Hi ${parsed.clientName}, your bespoke order for ${parsed.garmentTitle} (${invoiceNumber}) with ${brandName} is created! Suggested advance (${parsed.advancePercent}%): ${formatMoney(advanceMinor, parsed.currency)}. Pay via 0% fee UPI/Bank Transfer or Card/PayPal: ${payUrl}`,
        });
        whatsappDelivered = waRes.delivered;
      }
    }

    await sendTransactionalEmail({
      to: created.customer.email,
      subject: `Order & Advance Milestone — ${parsed.garmentTitle} (${brandName})`,
      fromOverride: branding.fromEmail,
      replyTo: branding.replyToEmail || ctx.organization.supportEmail,
      previewUrl: payUrl,
      html: `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 540px; margin: 0 auto; color: #172033;">
          <h2>${brandName} — Bespoke Couture Order</h2>
          <p>Dear ${created.customer.name},</p>
          <p>Thank you for choosing <strong>${brandName}</strong> for your custom <strong>${parsed.garmentTitle}</strong> (${invoiceNumber}).</p>
          <p><strong>Order Total:</strong> ${formatMoney(totalMinor, parsed.currency)}<br/>
          <strong>Recommended Booking Advance (${parsed.advancePercent}%):</strong> ${formatMoney(advanceMinor, parsed.currency)}</p>
          <p><a href="${payUrl}" style="display:inline-block;padding:12px 20px;background:${branding.primaryColorHex};color:#ffffff;text-decoration:none;border-radius:8px;font-weight:600;">Pay Booking Advance / View Details</a></p>
        </div>
      `,
    }).catch(() => {});

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "bridal_order.created",
      resourceType: "Invoice",
      resourceId: created.invoice.id,
      metadata: {
        invoiceNumber,
        garmentTitle: parsed.garmentTitle,
        totalMinor,
        currency: parsed.currency,
        advancePercent: parsed.advancePercent,
      },
      ipAddress: getClientIp(req),
    });

    return NextResponse.json(
      {
        order: {
          id: created.invoice.id,
          invoiceNumber,
          payUrl,
          payShortCode: created.link.shortCode,
          advanceTargetMinor: advanceMinor,
          whatsappDelivered,
        },
      },
      { status: 201 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "invoices:write");
    const rl = await enforceRateLimitPolicy("invoices_write_org", ctx.organization.id);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const parsed = patchBridalOrderSchema.parse(await req.json());
    const invoice = await prisma.invoice.findFirst({
      where: {
        id: parsed.invoiceId,
        organizationId: ctx.organization.id,
      },
      include: {
        customer: { select: { name: true, email: true, phone: true } },
      },
    });
    if (!invoice) {
      throw new HttpError(404, "ORDER_NOT_FOUND", "Bespoke order invoice not found.");
    }

    const snap =
      invoice.billingSnapshot &&
      typeof invoice.billingSnapshot === "object" &&
      !Array.isArray(invoice.billingSnapshot)
        ? { ...(invoice.billingSnapshot as Record<string, unknown>) }
        : {};

    if (parsed.action === "record_installment") {
      const amountMinor = parsed.paymentAmountMinor;
      if (!amountMinor || amountMinor <= 0) {
        throw new HttpError(400, "INVALID_PAYMENT_AMOUNT", "Payment amount must be greater than zero.");
      }

      const refId =
        parsed.referenceNumber?.trim() ||
        `STUDIO-${Date.now().toString(36).toUpperCase()}`;

      const txRes = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`
          SELECT id FROM "Invoice"
          WHERE id = ${invoice.id} AND "organizationId" = ${ctx.organization.id}
          FOR UPDATE
        `;
        const fresh = await tx.invoice.findUnique({ where: { id: invoice.id } });
        if (!fresh) {
          throw new HttpError(404, "ORDER_NOT_FOUND", "Bespoke order invoice not found.");
        }
        if (fresh.invoiceStatus === "CANCELLED" || fresh.invoiceStatus === "PAID") {
          throw new HttpError(
            400,
            "ORDER_NOT_PAYABLE",
            `Order is already ${fresh.invoiceStatus.toLowerCase()}.`
          );
        }

        const remainingMinor = Math.max(0, fresh.amountMinor - fresh.amountPaidMinor);
        if (amountMinor > remainingMinor) {
          throw new HttpError(
            400,
            "AMOUNT_EXCEEDS_BALANCE",
            `Installment exceeds remaining balance of ${formatMoney(remainingMinor, fresh.currency)}.`
          );
        }

        const nextPaidMinor = fresh.amountPaidMinor + amountMinor;
        const nextStatus = nextPaidMinor >= fresh.amountMinor ? "PAID" : "PARTIALLY_PAID";

        const freshSnap =
          fresh.billingSnapshot &&
          typeof fresh.billingSnapshot === "object" &&
          !Array.isArray(fresh.billingSnapshot)
            ? { ...(fresh.billingSnapshot as Record<string, unknown>) }
            : {};
        if (parsed.productionStage) {
          freshSnap.productionStage = parsed.productionStage;
        }

        const providerKey =
          parsed.paymentMethod === "UPI"
            ? "direct_upi"
            : parsed.paymentMethod === "BANK_TRANSFER"
              ? "bank_transfer"
              : parsed.paymentMethod === "POS_CARD"
                ? "studio_pos"
                : "studio_cash";

        const extTx = await tx.externalTransaction.create({
          data: {
            organizationId: ctx.organization.id,
            customerId: fresh.customerId,
            paymentLinkId: fresh.paymentLinkId,
            invoiceId: fresh.id,
            provider: providerKey,
            sourceType: "MANUAL_UTR",
            externalTransactionId: refId,
            externalPaymentId: refId,
            externalPayoutRef: parsed.referenceNumber?.trim() || refId,
            transactionType: "PAYMENT",
            paymentMethod: parsed.paymentMethod,
            grossAmountMinor: amountMinor,
            feeMinor: 0,
            taxMinor: 0,
            netAmountMinor: amountMinor,
            currency: fresh.currency,
            currencyDecimals: getCurrencyDecimals(fresh.currency),
            status: "SUCCESSFUL",
            transactionDate: new Date(),
            reconciliationStatus:
              parsed.paymentMethod === "CASH" ? "MATCHED" : "UNRECONCILED",
            isSimulated: fresh.isSimulated,
            rawData: {
              recordedByUserId: ctx.userId,
              paymentNote: parsed.paymentNote || null,
              source: "studio_installment",
            } as Prisma.InputJsonValue,
          },
        });

        await tx.invoicePayment.create({
          data: {
            organizationId: ctx.organization.id,
            invoiceId: fresh.id,
            externalTransactionId: extTx.id,
            allocatedMinor: amountMinor,
            currency: fresh.currency,
            note:
              parsed.paymentNote?.trim() ||
              `In-studio ${parsed.paymentMethod.replace(/_/g, " ")} (${refId})`,
          },
        });

        const updatedInv = await tx.invoice.update({
          where: { id: fresh.id },
          data: {
            amountPaidMinor: nextPaidMinor,
            invoiceStatus: nextStatus,
            paidAt: nextStatus === "PAID" ? new Date() : fresh.paidAt,
            billingSnapshot: freshSnap as Prisma.InputJsonValue,
          },
        });

        if (fresh.paymentLinkId) {
          const link = await tx.paymentLink.findUnique({ where: { id: fresh.paymentLinkId } });
          if (link) {
            const linkNextPaid = Math.min(link.amountMinor, link.amountPaidMinor + amountMinor);
            await tx.paymentLink.update({
              where: { id: link.id },
              data: {
                amountPaidMinor: linkNextPaid,
                status: linkNextPaid >= link.amountMinor ? "PAID" : "PARTIALLY_PAID",
              },
            });
          }
        }

        return { updatedInv, extTx, nextPaidMinor, nextStatus };
      });

      await recordAuditLog({
        organizationId: ctx.organization.id,
        actorId: ctx.userId,
        actorEmail: ctx.userEmail,
        action: "bridal_order.installment_recorded",
        resourceType: "Invoice",
        resourceId: invoice.id,
        metadata: {
          amountMinor,
          paymentMethod: parsed.paymentMethod,
          referenceNumber: refId,
          nextStatus: txRes.nextStatus,
        },
        ipAddress: getClientIp(req),
      });

      return NextResponse.json({
        updated: true,
        invoiceId: invoice.id,
        amountPaidMinor: txRes.nextPaidMinor,
        invoiceStatus: txRes.nextStatus,
        transactionId: txRes.extTx.id,
      });
    }

    if (parsed.action === "convert_to_store_credit") {
      const creditMinor = parsed.storeCreditMinor ?? invoice.amountPaidMinor;
      if (creditMinor <= 0) {
        throw new HttpError(
          400,
          "NO_PAID_BALANCE_FOR_CREDIT",
          "Cannot issue store credit when paid balance is zero."
        );
      }
      snap.storeCreditMinor = creditMinor;
      snap.productionStage = "STORE_CREDIT_ISSUED";
      await prisma.$transaction(async (tx) => {
        await tx.invoice.update({
          where: { id: invoice.id },
          data: {
            invoiceStatus: "CANCELLED",
            billingSnapshot: snap as Prisma.InputJsonValue,
          },
        });
        if (invoice.paymentLinkId) {
          await tx.paymentLink.update({
            where: { id: invoice.paymentLinkId },
            data: { status: "CANCELLED" },
          });
        }
      });

      await recordAuditLog({
        organizationId: ctx.organization.id,
        actorId: ctx.userId,
        actorEmail: ctx.userEmail,
        action: "bridal_order.store_credit_issued",
        resourceType: "Invoice",
        resourceId: invoice.id,
        metadata: { creditMinor, currency: invoice.currency },
        ipAddress: getClientIp(req),
      });

      return NextResponse.json({
        updated: true,
        invoiceId: invoice.id,
        storeCreditMinor: creditMinor,
        snapshot: snap,
      });
    }

    if (parsed.productionStage) snap.productionStage = parsed.productionStage;
    if (parsed.measurementsNote !== undefined) snap.measurementsNote = parsed.measurementsNote;
    if (parsed.stylistName !== undefined) snap.stylistName = parsed.stylistName;
    if (parsed.cogsMinor !== undefined) snap.cogsMinor = parsed.cogsMinor;

    const updated = await prisma.invoice.update({
      where: { id: invoice.id },
      data: { billingSnapshot: snap as Prisma.InputJsonValue },
    });

    if (parsed.notifyClient && invoice.customer?.email) {
      const stageLabel = String(snap.productionStage || "UPDATED").replace(/_/g, " ");
      const branding = extractWhitelabelConfigFromAddress(ctx.organization.address);
      const brandName = branding.brandDisplayName || ctx.organization.name;
      const pendingMinor = Math.max(0, invoice.amountMinor - invoice.amountPaidMinor);
      const link = invoice.paymentLinkId
        ? await prisma.paymentLink.findUnique({
            where: { id: invoice.paymentLinkId },
            select: { shortCode: true },
          })
        : null;
      const appOrigin =
        branding.enabled && branding.customDomain
          ? `https://${branding.customDomain}`
          : process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") || new URL(req.url).origin;
      const payUrl = link ? `${appOrigin}/pay/${link.shortCode}` : `${appOrigin}/portal`;

      if (invoice.customer.phone) {
        const waConfig = extractWhatsAppConfigFromAddress(ctx.organization.address);
        if (waConfig.enabled) {
          await sendWhatsAppCloudMessage({
            config: waConfig,
            toPhone: invoice.customer.phone,
            bodyText: `${brandName} Couture Update: Your ${String(snap.garmentTitle || "outfit")} (${invoice.invoiceNumber}) is now at stage: ${stageLabel}. Remaining balance: ${formatMoney(pendingMinor, invoice.currency)}. Pay or view receipt: ${payUrl}`,
          }).catch(() => {});
        }
      }
    }

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "bridal_order.stage_updated",
      resourceType: "Invoice",
      resourceId: invoice.id,
      metadata: {
        productionStage: snap.productionStage,
      },
      ipAddress: getClientIp(req),
    });

    return NextResponse.json({ updated: true, invoiceId: updated.id, snapshot: snap });
  } catch (err) {
    return handleApiError(err);
  }
}
