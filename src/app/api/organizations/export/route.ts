import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { recordAuditLog } from "@/lib/audit";

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "org:read");
    if (ctx.role !== "OWNER" && ctx.role !== "ADMIN") {
      throw new HttpError(
        403,
        "INSUFFICIENT_PERMISSIONS",
        "Only workspace Owners or Admins can export full organization records."
      );
    }

    const rl = await enforceRateLimitPolicy("reports_export_org", ctx.organization.id);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const orgId = ctx.organization.id;
    const [
      customers,
      invoices,
      expenses,
      payments,
      externalTransactions,
      externalPayouts,
      paymentLinks,
      qrCodes,
      reconciliationRuns,
      providerConnections,
      webhooks,
      auditLogs,
    ] = await Promise.all([
      prisma.customer.findMany({ where: { organizationId: orgId } }),
      prisma.invoice.findMany({ where: { organizationId: orgId }, include: { items: true } }),
      prisma.expense.findMany({ where: { organizationId: orgId } }),
      prisma.payment.findMany({ where: { organizationId: orgId } }),
      prisma.externalTransaction.findMany({ where: { organizationId: orgId } }),
      prisma.externalPayout.findMany({ where: { organizationId: orgId } }),
      prisma.paymentLink.findMany({ where: { organizationId: orgId } }),
      prisma.qRCode.findMany({ where: { organizationId: orgId } }),
      prisma.reconciliationRun.findMany({ where: { organizationId: orgId } }),
      prisma.providerConnection.findMany({
        where: { organizationId: orgId },
        select: {
          id: true,
          provider: true,
          displayName: true,
          mode: true,
          providerAccountId: true,
          connectionStatus: true,
          lastSyncedAt: true,
          createdAt: true,
        },
      }),
      prisma.webhook.findMany({
        where: { organizationId: orgId },
        select: {
          id: true,
          url: true,
          events: true,
          active: true,
          mode: true,
          secretPreview: true,
          createdAt: true,
        },
      }),
      prisma.auditLog.findMany({
        where: { organizationId: orgId },
        orderBy: { createdAt: "desc" },
        take: 1000,
      }),
    ]);

    await recordAuditLog({
      organizationId: orgId,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "organization.data_exported",
      resourceType: "Organization",
      resourceId: orgId,
      ipAddress: getClientIp(req),
    });

    const bundle = {
      exportedAt: new Date().toISOString(),
      organization: {
        id: ctx.organization.id,
        name: ctx.organization.name,
        slug: ctx.organization.slug,
        country: ctx.organization.country,
        currency: ctx.organization.currency,
        timezone: ctx.organization.timezone,
        planTier: ctx.organization.planTier,
        createdAt: ctx.organization.createdAt,
      },
      providerConnections,
      webhooks,
      customers,
      invoices,
      expenses,
      payments,
      externalTransactions,
      externalPayouts,
      paymentLinks,
      qrCodes,
      reconciliationRuns,
      auditLogs,
    };

    const dateStamp = new Date().toISOString().slice(0, 10);
    return new NextResponse(JSON.stringify(bundle, null, 2), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="nyx-workspace-export-${ctx.organization.slug}-${dateStamp}.json"`,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
