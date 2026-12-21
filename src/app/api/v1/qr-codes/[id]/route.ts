import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { loadTenantConnectionAdapter } from "@/lib/integrations/registry";
import { recordAuditLog } from "@/lib/audit";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireTenantContext(req, "qr:read");
    const { id } = await context.params;
    const qrCode = await prisma.qRCode.findFirst({
      where: { id, organizationId: ctx.organization.id },
      include: {
        providerConnection: {
          select: { id: true, displayName: true, provider: true, mode: true },
        },
        customer: { select: { id: true, name: true, email: true } },
        externalTransactions: {
          orderBy: { transactionDate: "desc" },
          take: 50,
        },
      },
    });

    if (!qrCode) {
      throw new HttpError(404, "QR_NOT_FOUND", "QR code not found.");
    }

    return NextResponse.json({ qrCode });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireTenantContext(req, "qr:write");
    const { id } = await context.params;
    const { status } = z.object({ status: z.enum(["CLOSED"]) }).parse(await req.json());

    const existing = await prisma.qRCode.findFirst({
      where: { id, organizationId: ctx.organization.id },
    });
    if (!existing) {
      throw new HttpError(404, "QR_NOT_FOUND", "QR code not found.");
    }

    if (existing.providerConnectionId && existing.providerQrId) {
      const { adapter } = await loadTenantConnectionAdapter(
        ctx.organization.id,
        existing.providerConnectionId
      );
      await adapter.closeQrCode(existing.providerQrId);
    }

    const updated = await prisma.qRCode.update({
      where: { id: existing.id },
      data: { status },
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "qr_code.closed",
      resourceType: "QRCode",
      resourceId: updated.id,
      ipAddress: getClientIp(req),
    });

    return NextResponse.json({ qrCode: updated });
  } catch (err) {
    return handleApiError(err);
  }
}
