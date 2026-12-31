import { NextRequest, NextResponse } from "next/server";
import { requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { autoMatchBankCsvUtrs } from "@/lib/reconciliation/utr-matcher";

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "reconciliation:write");
    const rl = await enforceRateLimitPolicy("integrations_sync_org", ctx.organization.id);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const result = await autoMatchBankCsvUtrs({
      organizationId: ctx.organization.id,
      triggeredById: ctx.userId,
    });

    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
