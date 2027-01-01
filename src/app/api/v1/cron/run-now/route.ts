import { NextRequest, NextResponse } from "next/server";
import { requireTenantContext } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { runScheduledJobs } from "@/lib/jobs/scheduled-runner";
import { recordAuditLog } from "@/lib/audit";

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "org:write");
    const rl = await enforceRateLimitPolicy("integrations_sync_org", ctx.organization.id);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const summary = await runScheduledJobs({
      organizationId: ctx.organization.id,
      syncCooldownMs: 30_000,
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "organization.manual_cron_sweep",
      resourceType: "Organization",
      resourceId: ctx.organization.id,
      metadata: {
        recordsSynced: summary.providerSyncs.recordsSynced,
        webhooksDelivered: summary.webhookRetries.delivered,
        remindersSent: summary.feeAutomations.remindersSent,
      },
      ipAddress: getClientIp(req),
    });

    return NextResponse.json({
      ok: true,
      executedAt: new Date().toISOString(),
      summary,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
