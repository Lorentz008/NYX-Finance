import { NextRequest, NextResponse } from "next/server";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { loadTenantConnectionAdapter } from "@/lib/integrations/registry";
import { syncProviderConnectionIncremental } from "@/lib/integrations/sync-runner";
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

    if (connection.provider === "CSV") {
      throw new HttpError(
        400,
        "CSV_MANUAL_UPLOAD_REQUIRED",
        "CSV sources sync by uploading new export files."
      );
    }

    const result = await syncProviderConnectionIncremental({
      connection,
      adapter,
      maxPaymentPages: 3,
      maxPayoutPages: 2,
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "integration.synced",
      resourceType: "ProviderConnection",
      resourceId: connection.id,
      metadata: { syncedRecords: result.syncedCount, provider: connection.provider },
      ipAddress: getClientIp(req),
    });

    return NextResponse.json({
      syncedCount: result.syncedCount,
      hasMore: result.hasMore,
      lastSyncedAt: result.lastSyncedAt.toISOString(),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
