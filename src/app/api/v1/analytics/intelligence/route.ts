import { NextRequest, NextResponse } from "next/server";
import { computeFinancialIntelligence } from "@/lib/finance/intelligence";
import { requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "analytics:read");
    const url = new URL(req.url);

    const report = await computeFinancialIntelligence({
      organizationId: ctx.organization.id,
      defaultCurrency: ctx.organization.currency,
      range: url.searchParams.get("range") || "30d",
      startDate: url.searchParams.get("startDate"),
      endDate: url.searchParams.get("endDate"),
      provider: url.searchParams.get("provider"),
      currency: url.searchParams.get("currency"),
    });

    return NextResponse.json({
      organization: {
        id: ctx.organization.id,
        name: ctx.organization.name,
        currency: ctx.organization.currency,
        timezone: ctx.organization.timezone,
        mode: ctx.organization.mode,
        isDemo: ctx.organization.isDemo,
      },
      ...report,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
