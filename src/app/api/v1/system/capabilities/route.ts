import { NextResponse } from "next/server";
import { inspectEnvironment } from "@/lib/env";
import { requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";

export async function GET(req: Request) {
  try {
    await requireTenantContext(req, "org:read");
    const env = inspectEnvironment();
    return NextResponse.json({
      environmentValid: env.valid,
      environmentIssues: env.issues,
      capabilities: env.capabilities,
      // Key ID is safe to share with checkout clients; key secret is NEVER returned
      razorpayPublicKeyId: env.capabilities.liveRazorpayConfigured
        ? process.env.RAZORPAY_KEY_ID
        : null,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
