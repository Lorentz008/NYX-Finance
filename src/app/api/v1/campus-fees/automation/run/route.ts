import { NextRequest, NextResponse } from "next/server";
import { requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { runOrganizationFeeAutomation } from "@/lib/campus/automation-rules";

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "invoices:write");
    const rl = await enforceRateLimitPolicy("invoices_write_org", ctx.organization.id);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const summary = await runOrganizationFeeAutomation({
      organizationId: ctx.organization.id,
      triggeredById: ctx.userId,
    });

    return NextResponse.json(summary);
  } catch (err) {
    return handleApiError(err);
  }
}
