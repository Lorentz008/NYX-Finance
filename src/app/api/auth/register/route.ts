import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { provisionDemoOrganization } from "@/lib/demo-seed";
import { sha256Hex } from "@/lib/crypto";
import { sendTransactionalEmail } from "@/lib/email";
import { welcomeEmail } from "@/lib/email-templates";
import { activatePendingInvites } from "@/lib/auth";

const registerSchema = z.object({
  name: z.string().min(2, "Name must be at least 2 characters").max(80),
  email: z.string().email("Valid email address is required").max(160),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(128),
  organizationName: z.string().min(2).max(100).optional(),
  provisionDemo: z.boolean().optional(),
});

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const rl = await enforceRateLimitPolicy("auth_register_ip", ip);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const body = await req.json();
    const parsed = registerSchema.parse(body);
    const email = parsed.email.trim().toLowerCase();

    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) {
      return NextResponse.json(
        { error: { code: "EMAIL_IN_USE", message: "An account with this email already exists." } },
        { status: 409 }
      );
    }

    const passwordHash = await bcrypt.hash(parsed.password, 12);

    const user = await prisma.user.create({
      data: {
        name: parsed.name.trim(),
        email,
        passwordHash,
      },
    });

    await activatePendingInvites(user.id, user.email);

    const orgLabel =
      parsed.organizationName?.trim() || `${parsed.name.trim().split(" ")[0]}'s Workspace`;

    const demoModeEnabled = process.env.NEXT_PUBLIC_DEMO_MODE === "true";
    const shouldProvisionDemo = demoModeEnabled
      ? parsed.provisionDemo ?? true
      : process.env.NODE_ENV === "production"
        ? false
        : (parsed.provisionDemo ?? false);

    let organization;
    if (shouldProvisionDemo) {
      const demo = await provisionDemoOrganization({
        userId: user.id,
        userEmail: user.email,
        orgName: `${orgLabel} (Demo)`,
        slugPrefix: orgLabel,
      });
      organization = demo.organization;
    } else {
      const slugBase =
        orgLabel
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "") || "nyx-org";
      organization = await prisma.organization.create({
        data: {
          name: orgLabel,
          slug: `${slugBase}-${Date.now().toString(36)}`,
          supportEmail: email,
          mode: "TEST",
          isDemo: false,
          members: {
            create: {
              userId: user.id,
              role: "OWNER",
              status: "ACTIVE",
            },
          },
        },
      });
      await prisma.user.update({
        where: { id: user.id },
        data: { activeOrganizationId: organization.id },
      });
    }

    // Create email verification token (24h TTL)
    const rawToken = crypto.randomBytes(32).toString("hex");
    await prisma.verificationToken.create({
      data: {
        email: user.email,
        tokenHash: sha256Hex(rawToken),
        type: "EMAIL_VERIFY",
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      },
    });

    const appUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
    const verifyUrl = `${appUrl}/verify-email?token=${rawToken}`;
    const emailRes = await sendTransactionalEmail({
      to: user.email,
      subject: "Verify your NYX account email",
      html: `<p>Welcome to NYX. Verify your email address by visiting <a href="${verifyUrl}">${verifyUrl}</a>.</p>`,
      previewUrl: verifyUrl,
    });

    const welcome = welcomeEmail(user.name, `${appUrl}/dashboard`);
    await sendTransactionalEmail({ to: user.email, ...welcome });

    return NextResponse.json(
      {
        user: { id: user.id, name: user.name, email: user.email, emailVerified: false },
        organization: {
          id: organization.id,
          name: organization.name,
          slug: organization.slug,
          isDemo: organization.isDemo,
        },
        ...(process.env.NODE_ENV !== "production" && !emailRes.delivered
          ? { verificationPreviewUrl: verifyUrl }
          : {}),
      },
      { status: 201 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
