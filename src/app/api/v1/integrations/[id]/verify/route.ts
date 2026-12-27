import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { loadTenantConnectionAdapter } from "@/lib/integrations/registry";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { recordAuditLog } from "@/lib/audit";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireTenantContext(req, "integrations:write");
    const rl = await enforceRateLimitPolicy("integrations_sync_org", ctx.organization.id);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const { id } = await context.params;
    const { connection, adapter } = await loadTenantConnectionAdapter(
      ctx.organization.id,
      id
    );

    if (!adapter.verifyCredentials) {
      return NextResponse.json({
        verified: true,
        connectionStatus: connection.connectionStatus,
        note: "Keyless adapter requires no remote credential handshake.",
      });
    }

    const result = await adapter.verifyCredentials();
    if (!result.valid) {
      await prisma.providerConnection.update({
        where: { id: connection.id },
        data: {
          connectionStatus: "ERROR",
          lastSyncError: result.error || "Credential verification failed.",
        },
      });
      throw new HttpError(
        400,
        "INVALID_PROVIDER_CREDENTIALS",
        result.error || "Provider rejected the stored credentials."
      );
    }

    const updated = await prisma.providerConnection.update({
      where: { id: connection.id },
      data: {
        connectionStatus: "CONNECTED",
        lastSyncError: null,
        ...(result.accountId && !connection.providerAccountId
          ? { providerAccountId: result.accountId }
          : {}),
      },
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "integration.credentials_verified",
      resourceType: "ProviderConnection",
      resourceId: updated.id,
      metadata: {
        provider: updated.provider,
        discoveredAccountId: result.accountId ?? null,
        country: result.country ?? null,
      },
      ipAddress: getClientIp(req),
    });

    return NextResponse.json({
      verified: true,
      connectionStatus: updated.connectionStatus,
      accountId: result.accountId ?? updated.providerAccountId,
      accountName: result.accountName ?? null,
      country: result.country ?? null,
      defaultCurrency: result.defaultCurrency ?? null,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
