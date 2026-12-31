import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { currencyCodeSchema } from "@nyx/validation";
import { prisma } from "@/lib/prisma";
import {
  getClientIp,
  handleApiError,
  isPrismaUniqueConstraintError,
  readRawBodyWithLimit,
} from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { decryptString } from "@/lib/security/encryption";
import {
  extractBankFeedConfigFromAddress,
  verifyBankFeedSignature,
} from "@/lib/banking/bank-feed";
import { confirmCustomerUtrFromBankCredit } from "@/lib/reconciliation/utr-matcher";
import { logStructured } from "@/lib/audit";

const bankFeedEventSchema = z.object({
  eventId: z.string().trim().min(2).max(120).optional(),
  reference: z.string().trim().min(3).max(80),
  amountMinor: z.number().int().positive().max(1_000_000_000),
  currency: currencyCodeSchema.default("INR"),
  remark: z.string().trim().max(300).optional(),
  timestamp: z.string().optional(),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ orgSlug: string }> }
) {
  const { orgSlug } = await context.params;
  const ipRl = await enforceRateLimitPolicy("webhook_inbound_ip", getClientIp(req));
  if (!ipRl.allowed) return rateLimitExceededResponse(ipRl);

  const org = await prisma.organization.findFirst({
    where: { slug: orgSlug, deletedAt: null },
    select: { id: true, slug: true, address: true },
  });
  if (!org) {
    return NextResponse.json(
      { error: { code: "ORGANIZATION_NOT_FOUND", message: "Workspace not found." } },
      { status: 404 }
    );
  }

  const cfg = extractBankFeedConfigFromAddress(org.address);
  if (!cfg.enabled || !cfg.webhookSecretEncrypted) {
    return NextResponse.json(
      { error: { code: "BANK_FEED_DISABLED", message: "Live Bank Feed webhook is not enabled." } },
      { status: 503 }
    );
  }

  const signature = req.headers.get("x-nyx-bank-signature");
  if (!signature) {
    return NextResponse.json(
      { error: { code: "MISSING_SIGNATURE", message: "Missing X-Nyx-Bank-Signature header." } },
      { status: 400 }
    );
  }

  let rawBody: string;
  try {
    rawBody = await readRawBodyWithLimit(req);
  } catch (err) {
    return handleApiError(err);
  }

  const secret = decryptString(cfg.webhookSecretEncrypted);
  if (!verifyBankFeedSignature({ rawBody, signatureHeader: signature, secret })) {
    logStructured("warn", "bank_feed_invalid_signature", { organizationId: org.id });
    return NextResponse.json(
      { error: { code: "INVALID_SIGNATURE", message: "Invalid bank feed signature." } },
      { status: 401 }
    );
  }

  let parsedPayload: z.infer<typeof bankFeedEventSchema>;
  try {
    parsedPayload = bankFeedEventSchema.parse(JSON.parse(rawBody));
  } catch (err) {
    return handleApiError(err);
  }

  const bodyHash = crypto.createHash("sha256").update(rawBody).digest("hex").slice(0, 24);
  const scopedEventId = `${org.id}:${parsedPayload.eventId || parsedPayload.reference}:${bodyHash}`;

  const existing = await prisma.incomingProviderEvent.findUnique({
    where: {
      provider_externalEventId: {
        provider: "bank_feed",
        externalEventId: scopedEventId,
      },
    },
  });
  if (existing) {
    return NextResponse.json({ received: true, duplicate: true });
  }

  try {
    await prisma.incomingProviderEvent.create({
      data: {
        organizationId: org.id,
        provider: "bank_feed",
        externalEventId: scopedEventId,
        eventType: "bank.credit.received",
        payload: parsedPayload as unknown as Prisma.InputJsonValue,
      },
    });
  } catch (err) {
    if (isPrismaUniqueConstraintError(err)) {
      return NextResponse.json({ received: true, duplicate: true });
    }
    throw err;
  }

  const bankDate = parsedPayload.timestamp ? new Date(parsedPayload.timestamp) : new Date();
  const safeDate = Number.isNaN(bankDate.getTime()) ? new Date() : bankDate;

  const match = await confirmCustomerUtrFromBankCredit({
    organizationId: org.id,
    bankRef: parsedPayload.reference,
    creditedMinor: parsedPayload.amountMinor,
    currency: parsedPayload.currency,
    bankDate: safeDate,
    remark: parsedPayload.remark,
  });

  return NextResponse.json({
    received: true,
    matched: match.matched,
    detail: match.detail || null,
  });
}
