import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { sha256Hex } from "@/lib/crypto";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { sendTransactionalEmail } from "@/lib/email";

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const rl = await enforceRateLimitPolicy("auth_forgot_password_ip", ip);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const { email } = z.object({ email: z.string().email() }).parse(await req.json());
    const normalized = email.trim().toLowerCase();

    const user = await prisma.user.findUnique({ where: { email: normalized } });
    let previewUrl: string | undefined;

    if (user) {
      const rawToken = crypto.randomBytes(32).toString("hex");
      await prisma.verificationToken.create({
        data: {
          email: user.email,
          tokenHash: sha256Hex(rawToken),
          type: "PASSWORD_RESET",
          expiresAt: new Date(Date.now() + 60 * 60 * 1000), // 1 hour
        },
      });

      const appUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
      const resetUrl = `${appUrl}/reset-password?token=${rawToken}`;
      const res = await sendTransactionalEmail({
        to: user.email,
        subject: "Reset your NYX password",
        html: `<p>Reset your NYX password by visiting <a href="${resetUrl}">${resetUrl}</a>. This link expires in 1 hour.</p>`,
        previewUrl: resetUrl,
      });
      if (process.env.NODE_ENV !== "production" && !res.delivered) {
        previewUrl = resetUrl;
      }
    }

    // Always return generic success message to prevent email enumeration
    return NextResponse.json({
      message: "If an account exists for that email, a password reset link has been generated.",
      ...(previewUrl ? { resetPreviewUrl: previewUrl } : {}),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
