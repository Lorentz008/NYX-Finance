import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { sha256Hex } from "@/lib/crypto";
import { HttpError } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";

const resetSchema = z.object({
  token: z.string().min(10),
  password: z.string().min(8, "Password must be at least 8 characters").max(128),
});

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const rl = await enforceRateLimitPolicy("auth_reset_password_ip", ip);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const parsed = resetSchema.parse(await req.json());
    const tokenHash = sha256Hex(parsed.token);

    const record = await prisma.verificationToken.findUnique({
      where: { tokenHash },
    });

    if (
      !record ||
      record.type !== "PASSWORD_RESET" ||
      record.usedAt ||
      record.expiresAt < new Date()
    ) {
      throw new HttpError(400, "INVALID_TOKEN", "Password reset link is invalid or expired.");
    }

    const passwordHash = await bcrypt.hash(parsed.password, 12);

    await prisma.$transaction([
      prisma.user.updateMany({
        where: { email: record.email },
        data: { passwordHash },
      }),
      prisma.verificationToken.update({
        where: { id: record.id },
        data: { usedAt: new Date() },
      }),
    ]);

    return NextResponse.json({ reset: true });
  } catch (err) {
    return handleApiError(err);
  }
}
