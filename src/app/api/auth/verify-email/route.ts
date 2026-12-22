import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { sha256Hex } from "@/lib/crypto";
import { getAuthSession } from "@/lib/auth";
import { HttpError } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { sendTransactionalEmail } from "@/lib/email";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";

export async function POST(req: NextRequest) {
  try {
    const ipLimit = await enforceRateLimitPolicy("auth_verify_token_ip", getClientIp(req));
    if (!ipLimit.allowed) return rateLimitExceededResponse(ipLimit);

    const { token } = z.object({ token: z.string().min(10) }).parse(await req.json());
    const tokenHash = sha256Hex(token);

    const record = await prisma.verificationToken.findUnique({
      where: { tokenHash },
    });

    if (
      !record ||
      record.type !== "EMAIL_VERIFY" ||
      record.usedAt ||
      record.expiresAt < new Date()
    ) {
      throw new HttpError(400, "INVALID_TOKEN", "Verification link is invalid or expired.");
    }

    await prisma.$transaction([
      prisma.user.updateMany({
        where: { email: record.email },
        data: { emailVerified: new Date() },
      }),
      prisma.verificationToken.update({
        where: { id: record.id },
        data: { usedAt: new Date() },
      }),
    ]);

    return NextResponse.json({ verified: true, email: record.email });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PUT() {
  try {
    const session = await getAuthSession();
    if (!session?.user?.email) {
      throw new HttpError(401, "UNAUTHORIZED", "Authentication required.");
    }
    const email = session.user.email.toLowerCase();
    const rl = await enforceRateLimitPolicy("auth_verify_resend_email", email);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const rawToken = crypto.randomBytes(32).toString("hex");
    await prisma.verificationToken.create({
      data: {
        email,
        tokenHash: sha256Hex(rawToken),
        type: "EMAIL_VERIFY",
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      },
    });

    const appUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
    const verifyUrl = `${appUrl}/verify-email?token=${rawToken}`;
    const emailRes = await sendTransactionalEmail({
      to: email,
      subject: "Verify your NYX account email",
      html: `<p>Click to verify your email: <a href="${verifyUrl}">${verifyUrl}</a></p>`,
      previewUrl: verifyUrl,
    });

    return NextResponse.json({
      sent: true,
      ...(process.env.NODE_ENV !== "production" && !emailRes.delivered
        ? { verificationPreviewUrl: verifyUrl }
        : {}),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
