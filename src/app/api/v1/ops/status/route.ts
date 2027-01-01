import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { decryptString, encryptString } from "@/lib/security/encryption";
import {
  resolveAndValidateWebhookHost,
  sanitizeWebhookUrlForLog,
  validateWebhookUrlSyntax,
} from "@/lib/security/outbound-webhook";
import { sendOperationalAlert } from "@/lib/monitoring/alerts";

function extractOpsAlertEncrypted(address: unknown): string | null {
  if (!address || typeof address !== "object" || Array.isArray(address)) return null;
  const cfg = (address as Record<string, unknown>).opsAlertConfig;
  if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) return null;
  const val = (cfg as Record<string, unknown>).webhookUrlEncrypted;
  return typeof val === "string" && val.trim() ? val.trim() : null;
}

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "org:read");
    const since24h = new Date(Date.now() - 24 * 3_600_000);
    const now = new Date();

    const [failedWebhooks24h, unreconciledTransactions, pendingCustomerUtrs, overdueInvoices] =
      await Promise.all([
        prisma.webhookEvent.count({
          where: {
            organizationId: ctx.organization.id,
            deliveryStatus: "FAILED",
            createdAt: { gte: since24h },
          },
        }),
        prisma.externalTransaction.count({
          where: {
            organizationId: ctx.organization.id,
            status: "SUCCESSFUL",
            reconciliationStatus: "UNRECONCILED",
          },
        }),
        prisma.externalTransaction.count({
          where: {
            organizationId: ctx.organization.id,
            sourceType: "CUSTOMER_UTR",
            status: "PENDING",
          },
        }),
        prisma.invoice.count({
          where: {
            organizationId: ctx.organization.id,
            invoiceStatus: { in: ["ISSUED", "PARTIALLY_PAID", "OVERDUE"] },
            dueAt: { lt: now },
          },
        }),
      ]);

    const encryptedAlert = extractOpsAlertEncrypted(ctx.organization.address);
    let maskedAlertUrl: string | null = null;
    if (encryptedAlert) {
      try {
        maskedAlertUrl = sanitizeWebhookUrlForLog(decryptString(encryptedAlert));
      } catch {
        maskedAlertUrl = "Configured (Encrypted)";
      }
    }

    return NextResponse.json({
      metrics: {
        failedWebhooks24h,
        unreconciledTransactions,
        pendingCustomerUtrs,
        overdueInvoices,
      },
      alerting: {
        orgWebhookConfigured: Boolean(encryptedAlert),
        orgWebhookMasked: maskedAlertUrl,
        globalAlertConfigured: Boolean(process.env.ALERT_WEBHOOK_URL?.trim()),
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PUT(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "org:write");
    const rl = await enforceRateLimitPolicy("integrations_sync_org", ctx.organization.id);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const parsed = z
      .object({
        alertWebhookUrl: z.string().trim().max(500).optional().nullable(),
      })
      .parse(await req.json());

    const existingAddr =
      ctx.organization.address &&
      typeof ctx.organization.address === "object" &&
      !Array.isArray(ctx.organization.address)
        ? { ...(ctx.organization.address as Record<string, unknown>) }
        : {};

    const rawUrl = parsed.alertWebhookUrl?.trim() || "";
    if (!rawUrl) {
      delete existingAddr.opsAlertConfig;
      await prisma.organization.update({
        where: { id: ctx.organization.id },
        data: { address: existingAddr as Prisma.InputJsonValue },
      });
      return NextResponse.json({ cleared: true });
    }

    let parsedUrl: URL;
    try {
      parsedUrl = validateWebhookUrlSyntax(rawUrl);
      await resolveAndValidateWebhookHost(parsedUrl);
    } catch (secErr) {
      throw new HttpError(
        400,
        "INVALID_ALERT_WEBHOOK_URL",
        secErr instanceof Error
          ? secErr.message
          : "Alert webhook must be a public HTTPS URL."
      );
    }

    existingAddr.opsAlertConfig = {
      webhookUrlEncrypted: encryptString(parsedUrl.toString()),
      updatedAt: new Date().toISOString(),
    };

    await prisma.organization.update({
      where: { id: ctx.organization.id },
      data: { address: existingAddr as Prisma.InputJsonValue },
    });

    return NextResponse.json({
      saved: true,
      orgWebhookMasked: sanitizeWebhookUrlForLog(parsedUrl.toString()),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "org:write");
    const rl = await enforceRateLimitPolicy("integrations_sync_org", ctx.organization.id);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const encryptedAlert = extractOpsAlertEncrypted(ctx.organization.address);
    const webhookUrlOverride = encryptedAlert ? decryptString(encryptedAlert) : undefined;
    if (!webhookUrlOverride && !process.env.ALERT_WEBHOOK_URL?.trim()) {
      throw new HttpError(
        400,
        "ALERT_WEBHOOK_NOT_CONFIGURED",
        "Save an HTTPS Slack/Discord/Webhook URL first before running an alert test."
      );
    }

    const res = await sendOperationalAlert({
      event: "ops.test_ping",
      severity: "info",
      title: `Ops Alert Test (${ctx.organization.name})`,
      message: "Verification ping from NYX Production Operations Diagnostics.",
      organizationId: ctx.organization.id,
      webhookUrlOverride,
      bypassThrottle: true,
    });

    return NextResponse.json(res);
  } catch (err) {
    return handleApiError(err);
  }
}
