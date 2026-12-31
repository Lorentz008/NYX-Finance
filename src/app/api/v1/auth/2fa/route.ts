import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import {
  confirmAndEnableUserTwoFactor,
  disableUserTwoFactor,
  getUserTwoFactorStatus,
  startUserTwoFactorSetup,
  verifyUserTwoFactorChallenge,
} from "@/lib/security/totp";
import { recordAuditLog } from "@/lib/audit";

const postSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("start_setup") }),
  z.object({
    action: z.literal("confirm_setup"),
    code: z.string().trim().min(6).max(16),
  }),
]);

const disableSchema = z.object({
  password: z.string().optional(),
  code: z.string().trim().optional(),
});

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "org:read");
    if (!ctx.userEmail) {
      throw new HttpError(400, "USER_EMAIL_MISSING", "User email unavailable on session.");
    }
    const status = await getUserTwoFactorStatus(ctx.userEmail);
    return NextResponse.json({ twoFactor: status });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "org:read");
    if (!ctx.userEmail) {
      throw new HttpError(400, "USER_EMAIL_MISSING", "User email unavailable on session.");
    }
    const rl = await enforceRateLimitPolicy("auth_login_email", ctx.userEmail);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const parsed = postSchema.parse(await req.json());
    if (parsed.action === "start_setup") {
      const setup = await startUserTwoFactorSetup(ctx.userEmail);
      return NextResponse.json({
        otpauthUri: setup.otpauthUri,
        secret: setup.secret,
      });
    }

    const result = await confirmAndEnableUserTwoFactor({
      email: ctx.userEmail,
      code: parsed.code,
    });
    if (!result.enabled) {
      throw new HttpError(
        400,
        "INVALID_TOTP_CODE",
        "Authenticator code is invalid or expired. Start setup again if needed."
      );
    }

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "security.two_factor_enabled",
      resourceType: "User",
      resourceId: ctx.userId,
      ipAddress: getClientIp(req),
    });

    const status = await getUserTwoFactorStatus(ctx.userEmail);
    return NextResponse.json({
      enabled: true,
      recoveryCodes: result.recoveryCodes,
      twoFactor: status,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "org:read");
    if (!ctx.userEmail || !ctx.userId) {
      throw new HttpError(400, "USER_EMAIL_MISSING", "User identity unavailable on session.");
    }

    const parsed = disableSchema.parse(await req.json().catch(() => ({})));
    const user = await prisma.user.findUnique({
      where: { id: ctx.userId },
      select: { passwordHash: true, email: true },
    });
    if (!user) {
      throw new HttpError(404, "USER_NOT_FOUND", "User not found.");
    }

    let verified = false;
    if (parsed.code) {
      const check = await verifyUserTwoFactorChallenge({
        email: user.email,
        code: parsed.code,
      });
      verified = check.verified;
    } else if (parsed.password && user.passwordHash) {
      verified = await bcrypt.compare(parsed.password, user.passwordHash);
    }

    if (!verified) {
      throw new HttpError(
        403,
        "VERIFICATION_REQUIRED",
        "Enter a valid 6-digit authenticator/recovery code or your password to disable 2FA."
      );
    }

    await disableUserTwoFactor(user.email);
    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "security.two_factor_disabled",
      resourceType: "User",
      resourceId: ctx.userId,
      ipAddress: getClientIp(req),
    });

    const status = await getUserTwoFactorStatus(user.email);
    return NextResponse.json({ disabled: true, twoFactor: status });
  } catch (err) {
    return handleApiError(err);
  }
}
