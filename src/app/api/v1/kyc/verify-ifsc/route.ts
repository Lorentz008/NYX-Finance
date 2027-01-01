import { NextRequest, NextResponse } from "next/server";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { lookupIfscDirectory, validateIfscFormat } from "@/lib/security/kyc-validation";

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "org:read");
    const rl = await enforceRateLimitPolicy("integrations_sync_org", ctx.organization.id);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const ifsc = new URL(req.url).searchParams.get("ifsc") || "";
    const fmt = validateIfscFormat(ifsc);
    if (!fmt.valid) {
      throw new HttpError(400, "INVALID_IFSC_FORMAT", fmt.error!);
    }

    const res = await lookupIfscDirectory(fmt.normalized);
    if (!res.found) {
      throw new HttpError(
        res.notInDirectory ? 404 : 503,
        res.notInDirectory ? "IFSC_NOT_FOUND" : "IFSC_LOOKUP_UNAVAILABLE",
        res.error
      );
    }

    return NextResponse.json({
      verified: true,
      bankDetails: res.details,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
