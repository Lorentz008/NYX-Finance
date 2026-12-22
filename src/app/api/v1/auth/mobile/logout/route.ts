import { NextRequest, NextResponse } from "next/server";
import { mobileRefreshSchema } from "@nyx/validation";
import { revokeMobileSession } from "@/lib/auth-mobile";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";

export async function POST(req: NextRequest) {
  try {
    const ipLimit = await enforceRateLimitPolicy("auth_mobile_logout_ip", getClientIp(req));
    if (!ipLimit.allowed) return rateLimitExceededResponse(ipLimit);

    const body = await req.json();
    const parsed = mobileRefreshSchema.parse(body);
    await revokeMobileSession(parsed.refreshToken);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
