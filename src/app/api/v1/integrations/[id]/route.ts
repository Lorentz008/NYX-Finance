import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { recordAuditLog } from "@/lib/audit";

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireTenantContext(req, "integrations:write");
    const { id } = await context.params;
    const body = (await req.json()) as { action?: "disconnect" | "reconnect" };

    const existing = await prisma.providerConnection.findFirst({
      where: { id, organizationId: ctx.organization.id },
    });
    if (!existing) {
      throw new HttpError(404, "NOT_FOUND", "Provider connection not found.");
    }

    const nextStatus =
      body.action === "disconnect"
        ? "DISCONNECTED"
        : existing.encryptedCredentials || existing.provider === "CSV" || existing.provider === "MOCK"
          ? "CONNECTED"
          : "PENDING";

    const updated = await prisma.providerConnection.update({
      where: { id: existing.id },
      data: {
        connectionStatus: nextStatus,
      },
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action:
        body.action === "disconnect"
          ? "integration.disconnected"
          : "integration.updated",
      resourceType: "ProviderConnection",
      resourceId: updated.id,
      metadata: {
        provider: updated.provider,
        connectionStatus: updated.connectionStatus,
      },
      ipAddress: getClientIp(req),
    });

    return NextResponse.json({
      connection: {
        id: updated.id,
        provider: updated.provider,
        displayName: updated.displayName,
        mode: updated.mode,
        connectionStatus: updated.connectionStatus,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
