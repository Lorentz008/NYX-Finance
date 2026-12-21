import { NextRequest, NextResponse } from "next/server";
import { mobileRefreshSchema } from "@nyx/validation";
import { revokeMobileSession } from "@/lib/auth-mobile";
import { handleApiError } from "@/lib/api-utils";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = mobileRefreshSchema.parse(body);
    await revokeMobileSession(parsed.refreshToken);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
