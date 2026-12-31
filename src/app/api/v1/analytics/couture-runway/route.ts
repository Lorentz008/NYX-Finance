import { NextRequest, NextResponse } from "next/server";
import { requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";
import { computeCoutureRunwayReport } from "@/lib/finance/couture-runway";

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "analytics:read");
    const report = await computeCoutureRunwayReport({
      organizationId: ctx.organization.id,
      currency: ctx.organization.currency,
    });
    return NextResponse.json({ runway: report });
  } catch (err) {
    return handleApiError(err);
  }
}
