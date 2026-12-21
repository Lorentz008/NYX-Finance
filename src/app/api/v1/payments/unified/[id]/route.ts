import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { hasPermission, HttpError, requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";
import { redactSensitiveData } from "@/lib/crypto";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireTenantContext(req, "payments:read");
    const { id } = await context.params;

    const transaction = await prisma.externalTransaction.findFirst({
      where: { id, organizationId: ctx.organization.id },
      include: {
        customer: { select: { id: true, name: true, email: true, phone: true } },
        paymentLink: { select: { id: true, shortCode: true, title: true, status: true } },
        qrCode: { select: { id: true, title: true, qrType: true, providerQrId: true } },
        invoice: { select: { id: true, invoiceNumber: true, invoiceStatus: true } },
        providerConnection: {
          select: { id: true, displayName: true, provider: true, mode: true },
        },
        reconciliationMatches: {
          orderBy: { createdAt: "desc" },
          take: 5,
        },
      },
    });

    if (!transaction) {
      throw new HttpError(404, "TRANSACTION_NOT_FOUND", "Payment transaction not found.");
    }

    const canInspectRaw =
      hasPermission(ctx.role, "integrations:read") && ctx.role !== "VIEWER";

    return NextResponse.json({
      transaction: {
        ...transaction,
        rawData: canInspectRaw ? redactSensitiveData(transaction.rawData) : undefined,
      },
      timezone: ctx.organization.timezone,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
