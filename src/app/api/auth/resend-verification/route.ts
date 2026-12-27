import crypto from "crypto";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getAuthSession } from "@/lib/auth";
import { HttpError } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { sha256Hex } from "@/lib/crypto";
import { sendTransactionalEmail } from "@/lib/email";

export async function POST() {
  try {
    const session = await getAuthSession();
    if (!session?.user?.id || !session.user.email) {
      throw new HttpError(401, "UNAUTHORIZED", "Authentication required.");
    }

    const rl = await enforceRateLimitPolicy(
      "auth_verify_resend_email",
      session.user.email.toLowerCase()
    );
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const user = await prisma.user.findUnique({
      where: { id: session.user.id },
      select: { email: true, emailVerified: true },
    });
    if (!user) {
      throw new HttpError(401, "UNAUTHORIZED", "Account not found.");
    }

    if (user.emailVerified) {
      return NextResponse.json({
        alreadyVerified: true,
        sent: false,
      });
    }

    const rawToken = crypto.randomBytes(32).toString("hex");
    await prisma.verificationToken.create({
      data: {
        email: user.email,
        tokenHash: sha256Hex(rawToken),
        type: "EMAIL_VERIFY",
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      },
    });

    const appUrl = (process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(/\/+$/, "");
    const verifyUrl = `${appUrl}/verify-email?token=${rawToken}`;
    const emailRes = await sendTransactionalEmail({
      to: user.email,
      subject: "Verify your NYX Finance email address",
      html: `<p>Please verify your email address for NYX Finance by clicking <a href="${verifyUrl}">Verify Email</a>.</p>`,
      previewUrl: verifyUrl,
    });

    return NextResponse.json({
      sent: true,
      delivered: emailRes.delivered,
      mode: emailRes.mode,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
