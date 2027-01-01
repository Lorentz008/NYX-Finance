import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { decryptString } from "@/lib/security/encryption";
import { verifyRazorpayWebhookSignature } from "@/lib/payment-engine/razorpay-provider";
import { upsertExternalTransaction } from "@/lib/payments/unified-sync";
import { logStructured } from "@/lib/audit";
import {
  getClientIp,
  handleApiError,
  isPrismaUniqueConstraintError,
  readRawBodyWithLimit,
} from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";

interface RazorpayTenantPayload {
  event: string;
  payload?: {
    payment?: {
      entity?: {
        id: string;
        order_id?: string;
        amount?: number;
        fee?: number;
        tax?: number;
        currency?: string;
        status?: string;
        method?: string;
        email?: string;
        created_at?: number;
      };
    };
    payment_link?: {
      entity?: {
        id: string;
        status?: string;
      };
    };
    qr_code?: {
      entity?: {
        id: string;
        status?: string;
      };
    };
    refund?: {
      entity?: {
        id: string;
        payment_id?: string;
        amount?: number;
        currency?: string;
        created_at?: number;
      };
    };
    subscription?: {
      entity?: {
        id: string;
        status?: string;
        current_start?: number;
        current_end?: number;
        charge_at?: number;
      };
    };
    virtual_account?: {
      entity?: {
        id: string;
        status?: string;
        amount_paid?: number;
        notes?: Record<string, string>;
      };
    };
  };
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ connectionId: string }> }
) {
  const { connectionId } = await context.params;
  const ipRl = await enforceRateLimitPolicy("webhook_inbound_ip", getClientIp(req));
  if (!ipRl.allowed) return rateLimitExceededResponse(ipRl);
  const connRl = await enforceRateLimitPolicy("webhook_inbound_conn", connectionId);
  if (!connRl.allowed) return rateLimitExceededResponse(connRl);

  const connection = await prisma.providerConnection.findFirst({
    where: { id: connectionId, provider: "RAZORPAY" },
  });

  if (!connection || connection.connectionStatus === "DISCONNECTED") {
    return NextResponse.json(
      { error: { code: "CONNECTION_NOT_ACTIVE", message: "Provider connection unavailable." } },
      { status: 404 }
    );
  }

  if (!connection.webhookSecretEncrypted) {
    return NextResponse.json(
      { error: { code: "WEBHOOK_SECRET_NOT_SET", message: "Webhook secret not configured." } },
      { status: 503 }
    );
  }

  const signature = req.headers.get("x-razorpay-signature");
  if (!signature) {
    return NextResponse.json(
      { error: { code: "MISSING_SIGNATURE", message: "Missing X-Razorpay-Signature header." } },
      { status: 400 }
    );
  }

  let rawBody: string;
  try {
    rawBody = await readRawBodyWithLimit(req);
  } catch (err) {
    return handleApiError(err);
  }

  const webhookSecret = decryptString(connection.webhookSecretEncrypted);
  const valid = verifyRazorpayWebhookSignature({
    rawBody,
    signatureHeader: signature,
    webhookSecret,
  });

  if (!valid) {
    logStructured("warn", "tenant_razorpay_webhook_invalid_signature", {
      connectionId,
      organizationId: connection.organizationId,
    });
    return NextResponse.json(
      { error: { code: "INVALID_SIGNATURE", message: "Invalid Razorpay webhook signature." } },
      { status: 401 }
    );
  }

  let parsed: RazorpayTenantPayload;
  try {
    parsed = JSON.parse(rawBody) as RazorpayTenantPayload;
  } catch {
    return NextResponse.json(
      { error: { code: "INVALID_JSON", message: "Invalid webhook payload." } },
      { status: 400 }
    );
  }

  const bodyDigest = crypto.createHash("sha256").update(rawBody).digest("hex").slice(0, 24);
  const baseEventId =
    req.headers.get("x-razorpay-event-id") ||
    `${parsed.event}:${parsed.payload?.payment?.entity?.id || parsed.payload?.refund?.entity?.id || bodyDigest}`;
  const scopedEventId = `${connection.id}:${baseEventId}`;

  const existingEvent = await prisma.incomingProviderEvent.findUnique({
    where: {
      provider_externalEventId: {
        provider: "razorpay",
        externalEventId: scopedEventId,
      },
    },
  });

  if (existingEvent) {
    return NextResponse.json({ received: true, duplicate: true });
  }

  try {
    await prisma.incomingProviderEvent.create({
      data: {
        organizationId: connection.organizationId,
        providerConnectionId: connection.id,
        provider: "razorpay",
        externalEventId: scopedEventId,
        eventType: parsed.event,
        payload: parsed as unknown as Prisma.InputJsonValue,
      },
    });
  } catch (err) {
    if (isPrismaUniqueConstraintError(err)) {
      return NextResponse.json({ received: true, duplicate: true });
    }
    throw err;
  }

  const pay = parsed.payload?.payment?.entity;
  const linkEntity = parsed.payload?.payment_link?.entity;
  const qrEntity = parsed.payload?.qr_code?.entity;
  const vaEntity = parsed.payload?.virtual_account?.entity;
  const refund = parsed.payload?.refund?.entity;
  const subEntity = parsed.payload?.subscription?.entity;

  if (subEntity?.id) {
    const existingSub = await prisma.subscription.findFirst({
      where: {
        organizationId: connection.organizationId,
        providerSubscriptionId: subEntity.id,
      },
    });
    if (existingSub) {
      const nextStatus =
        parsed.event === "subscription.cancelled" || subEntity.status === "cancelled"
          ? "CANCELLED"
          : parsed.event === "subscription.halted" || subEntity.status === "halted"
            ? "PAST_DUE"
            : parsed.event === "subscription.completed" || subEntity.status === "completed"
              ? "COMPLETED"
              : "ACTIVE";

      await prisma.subscription.update({
        where: { id: existingSub.id },
        data: {
          status: nextStatus,
          ...(subEntity.current_start
            ? { currentPeriodStart: new Date(subEntity.current_start * 1000) }
            : {}),
          ...(subEntity.current_end
            ? { currentPeriodEnd: new Date(subEntity.current_end * 1000) }
            : {}),
          ...(subEntity.charge_at ? { nextBillingAt: new Date(subEntity.charge_at * 1000) } : {}),
        },
      });
    }
  }

  if (pay?.id && pay.amount) {
    let matchedLinkId: string | null = null;
    if (linkEntity?.id) {
      const link = await prisma.paymentLink.findFirst({
        where: { organizationId: connection.organizationId, providerLinkId: linkEntity.id },
      });
      matchedLinkId = link?.id ?? null;
    }

    if (!matchedLinkId && pay.order_id) {
      const ord = await prisma.order.findFirst({
        where: { organizationId: connection.organizationId, providerOrderId: pay.order_id },
      });
      const ordNotes = ord?.notes as { shortCode?: string } | null;
      if (ordNotes?.shortCode) {
        const linkByCode = await prisma.paymentLink.findFirst({
          where: { organizationId: connection.organizationId, shortCode: ordNotes.shortCode },
        });
        matchedLinkId = linkByCode?.id ?? null;
      }
    }

    if (!matchedLinkId && vaEntity?.notes?.nyx_short_code) {
      const linkByVaCode = await prisma.paymentLink.findFirst({
        where: {
          organizationId: connection.organizationId,
          shortCode: vaEntity.notes.nyx_short_code,
        },
      });
      matchedLinkId = linkByVaCode?.id ?? null;
    }

    let matchedQrId: string | null = null;
    let matchedQrInvoiceId: string | null = null;
    let matchedQrUsageMode: string | null = null;
    if (qrEntity?.id) {
      const qr = await prisma.qRCode.findFirst({
        where: { organizationId: connection.organizationId, providerQrId: qrEntity.id },
      });
      matchedQrId = qr?.id ?? null;
      matchedQrInvoiceId = qr?.invoiceId ?? null;
      matchedQrUsageMode = qr?.usageMode ?? null;
    }

    const txStatus =
      parsed.event === "payment.captured" ||
      parsed.event === "payment_link.paid" ||
      parsed.event === "qr_code.credited" ||
      parsed.event === "virtual_account.credited"
        ? "SUCCESSFUL"
        : parsed.event === "payment.failed"
          ? "FAILED"
          : "PENDING";

    const upsertedTx = await upsertExternalTransaction({
      organizationId: connection.organizationId,
      providerConnectionId: connection.id,
      paymentLinkId: matchedLinkId,
      qrCodeId: matchedQrId,
      invoiceId: matchedQrInvoiceId,
      provider: "razorpay",
      sourceType: "WEBHOOK",
      externalTransactionId: pay.id,
      externalPaymentId: pay.id,
      externalOrderId: pay.order_id || null,
      transactionType: "PAYMENT",
      paymentMethod: (pay.method || "OTHER").toUpperCase(),
      grossAmountMinor: pay.amount,
      feeMinor: pay.fee ?? 0,
      taxMinor: pay.tax ?? 0,
      netAmountMinor: pay.amount - (pay.fee ?? 0),
      currency: (pay.currency || "INR").toUpperCase(),
      status: txStatus,
      transactionDate: pay.created_at ? new Date(pay.created_at * 1000) : new Date(),
      isSimulated: connection.mode === "TEST",
      rawData: parsed as unknown as Record<string, unknown>,
    });

    if (txStatus === "SUCCESSFUL" && (matchedLinkId || matchedQrId)) {
      const amountMinorPay = pay.amount;
      const currencyPay = (pay.currency || "INR").toUpperCase();
      await prisma.$transaction(async (tx) => {
        if (matchedQrId && matchedQrUsageMode === "SINGLE_USE") {
          await tx.qRCode.updateMany({
            where: {
              id: matchedQrId,
              organizationId: connection.organizationId,
              status: "ACTIVE",
            },
            data: { status: "PAID" },
          });
        }

        let targetInvoiceId = matchedQrInvoiceId;
        if (matchedLinkId) {
          const existingOrderPaid = pay.order_id
            ? await tx.order.findFirst({
                where: {
                  organizationId: connection.organizationId,
                  providerOrderId: pay.order_id,
                  status: "PAID",
                },
              })
            : null;

          if (!existingOrderPaid) {
            await tx.$queryRaw`
              SELECT id FROM "PaymentLink"
              WHERE id = ${matchedLinkId} AND "organizationId" = ${connection.organizationId}
              FOR UPDATE
            `;
            const link = await tx.paymentLink.findUnique({ where: { id: matchedLinkId } });
            if (link && link.status !== "CANCELLED" && link.status !== "EXPIRED") {
              targetInvoiceId =
                targetInvoiceId ||
                link.invoiceId ||
                (
                  await tx.invoice.findFirst({
                    where: {
                      organizationId: connection.organizationId,
                      paymentLinkId: link.id,
                    },
                    select: { id: true },
                  })
                )?.id ||
                null;
              const applied = Math.min(
                amountMinorPay,
                Math.max(0, link.amountMinor - link.amountPaidMinor)
              );
              if (applied > 0) {
                const nextPaid = link.amountPaidMinor + applied;
                await tx.paymentLink.update({
                  where: { id: link.id },
                  data: {
                    amountPaidMinor: nextPaid,
                    status: nextPaid >= link.amountMinor ? "PAID" : "PARTIALLY_PAID",
                  },
                });
              }
            }
          }
        }

        if (targetInvoiceId) {
          const alreadyAllocated = await tx.invoicePayment.findFirst({
            where: {
              organizationId: connection.organizationId,
              invoiceId: targetInvoiceId,
              externalTransactionId: upsertedTx.id,
            },
          });
          if (!alreadyAllocated) {
            const inv = await tx.invoice.findUnique({ where: { id: targetInvoiceId } });
            if (inv && inv.invoiceStatus !== "CANCELLED") {
              const appliedInv = Math.min(
                amountMinorPay,
                Math.max(0, inv.amountMinor - inv.amountPaidMinor)
              );
              if (appliedInv > 0) {
                const nextInvPaid = inv.amountPaidMinor + appliedInv;
                const nextInvStatus = nextInvPaid >= inv.amountMinor ? "PAID" : "PARTIALLY_PAID";
                await tx.invoicePayment.create({
                  data: {
                    organizationId: connection.organizationId,
                    invoiceId: inv.id,
                    externalTransactionId: upsertedTx.id,
                    allocatedMinor: appliedInv,
                    currency: currencyPay,
                    note: `Razorpay Webhook confirmed (${pay.id})`,
                  },
                });
                await tx.invoice.update({
                  where: { id: inv.id },
                  data: {
                    amountPaidMinor: nextInvPaid,
                    invoiceStatus: nextInvStatus,
                    paidAt: nextInvStatus === "PAID" ? new Date() : inv.paidAt,
                  },
                });
              }
            }
          }
        }
      });
    }

    await prisma.notification.create({
      data: {
        organizationId: connection.organizationId,
        eventType: txStatus === "SUCCESSFUL" ? "payment.received" : "payment.failed",
        title: txStatus === "SUCCESSFUL" ? "Razorpay Payment Received" : "Razorpay Payment Failed",
        message: `Webhook verified (${pay.id}) via ${connection.displayName}.`,
        type: txStatus === "SUCCESSFUL" ? "SUCCESS" : "DANGER",
        link: "/dashboard/payments",
      },
    });
  } else if (refund?.id && refund.amount) {
    await upsertExternalTransaction({
      organizationId: connection.organizationId,
      providerConnectionId: connection.id,
      provider: "razorpay",
      sourceType: "WEBHOOK",
      externalTransactionId: refund.id,
      externalPaymentId: refund.payment_id || null,
      transactionType: "REFUND",
      paymentMethod: "OTHER",
      grossAmountMinor: refund.amount,
      feeMinor: 0,
      taxMinor: 0,
      netAmountMinor: -refund.amount,
      currency: (refund.currency || "INR").toUpperCase(),
      status: "REFUNDED",
      transactionDate: refund.created_at ? new Date(refund.created_at * 1000) : new Date(),
      isSimulated: connection.mode === "TEST",
      rawData: parsed as unknown as Record<string, unknown>,
    });
  }

  return NextResponse.json({ received: true, processed: true });
}
