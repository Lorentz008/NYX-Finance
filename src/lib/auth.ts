import type { NextAuthOptions } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import GoogleProvider from "next-auth/providers/google";
import bcrypt from "bcryptjs";
import { getServerSession } from "next-auth";
import { prisma } from "@/lib/prisma";
import { enforceRateLimitPolicy } from "@/lib/rate-limit";
import { getClientIpFromHeaders } from "@/lib/api-utils";
import { logStructured } from "@/lib/audit";
import { getUserTwoFactorStatus, verifyUserTwoFactorChallenge } from "@/lib/security/totp";

export async function activatePendingInvites(userId: string, email: string) {
  const pendingInvites = await prisma.organizationMember.findMany({
    where: {
      invitedEmail: email.toLowerCase(),
      status: "INVITED",
      userId: null,
    },
  });

  for (const invite of pendingInvites) {
    await prisma.organizationMember.update({
      where: { id: invite.id },
      data: {
        userId,
        status: "ACTIVE",
      },
    });
  }
}

export async function ensureUserHasActiveOrganization(params: {
  userId: string;
  email: string;
  name?: string | null;
}): Promise<string> {
  const existingMembership = await prisma.organizationMember.findFirst({
    where: {
      userId: params.userId,
      status: "ACTIVE",
      organization: { deletedAt: null },
    },
    orderBy: { createdAt: "asc" },
    select: { organizationId: true },
  });

  if (existingMembership) {
    await prisma.user.updateMany({
      where: { id: params.userId, activeOrganizationId: null },
      data: { activeOrganizationId: existingMembership.organizationId },
    });
    return existingMembership.organizationId;
  }

  const label = params.name?.trim()?.split(/\s+/)[0] || "NYX";
  const orgName = `${label}'s Workspace`;
  const slugBase =
    orgName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "nyx-org";

  const org = await prisma.organization.create({
    data: {
      name: orgName,
      slug: `${slugBase}-${Date.now().toString(36)}`,
      supportEmail: params.email.toLowerCase(),
      mode: "TEST",
      isDemo: false,
      members: {
        create: {
          userId: params.userId,
          role: "OWNER",
          status: "ACTIVE",
        },
      },
    },
  });

  await prisma.user.update({
    where: { id: params.userId },
    data: { activeOrganizationId: org.id },
  });

  return org.id;
}

const providers: NextAuthOptions["providers"] = [
  CredentialsProvider({
    name: "Credentials",
    credentials: {
      email: { label: "Email", type: "email" },
      password: { label: "Password", type: "password" },
      totpCode: { label: "2FA Code", type: "text" },
    },
    async authorize(credentials, req) {
      const email = credentials?.email?.trim().toLowerCase();
      const password = credentials?.password;
      if (!email || !password) {
        return null;
      }

      // Brute-force protection per email and IP
      const ip = getClientIpFromHeaders(req?.headers);

      const [emailLimit, ipLimit] = await Promise.all([
        enforceRateLimitPolicy("auth_login_email", email),
        enforceRateLimitPolicy("auth_login_ip", ip),
      ]);

      if (!emailLimit.allowed || !ipLimit.allowed) {
        if (emailLimit.backendUnavailable || ipLimit.backendUnavailable) {
          throw new Error("RATE_LIMIT_UNAVAILABLE");
        }
        logStructured("warn", "login_rate_limited", { ip });
        throw new Error("TOO_MANY_ATTEMPTS");
      }

      const user = await prisma.user.findUnique({
        where: { email },
        include: {
          memberships: {
            where: { status: "ACTIVE", organization: { deletedAt: null } },
            orderBy: { createdAt: "asc" },
            take: 1,
          },
        },
      });

      if (!user || !user.passwordHash) {
        logStructured("warn", "login_failed_unknown_user", { email, ip });
        return null;
      }

      const valid = await bcrypt.compare(password, user.passwordHash);
      if (!valid) {
        logStructured("warn", "login_failed_bad_password", { email, ip });
        return null;
      }

      const twoFactor = await getUserTwoFactorStatus(user.email);
      if (twoFactor.enabled) {
        const providedTotp = credentials?.totpCode?.trim();
        if (!providedTotp) {
          throw new Error("TOTP_REQUIRED");
        }
        const challenge = await verifyUserTwoFactorChallenge({
          email: user.email,
          code: providedTotp,
        });
        if (!challenge.verified) {
          logStructured("warn", "login_failed_bad_totp", { email, ip });
          throw new Error("INVALID_TOTP_CODE");
        }
      }

      await activatePendingInvites(user.id, user.email);

      const defaultOrgId =
        user.activeOrganizationId ?? user.memberships[0]?.organizationId ?? null;

      return {
        id: user.id,
        email: user.email,
        name: user.name,
        image: user.image,
        activeOrganizationId: defaultOrgId,
      };
    },
  }),
];

if (process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET) {
  providers.push(
    GoogleProvider({
      clientId: process.env.GOOGLE_CLIENT_ID,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET,
    })
  );
}

export const authOptions: NextAuthOptions = {
  session: {
    strategy: "jwt",
    maxAge: 60 * 60 * 24 * 7, // 7 days
  },
  pages: {
    signIn: "/login",
  },
  secret: process.env.NEXTAUTH_SECRET,
  providers,
  callbacks: {
    async signIn({ user, account, profile }) {
      if (account?.provider === "google") {
        if (!user.email) return false;
        const emailVerified = (profile as { email_verified?: boolean } | undefined)?.email_verified;
        if (emailVerified === false) return false;

        const email = user.email.toLowerCase();
        let dbUser = await prisma.user.findUnique({ where: { email } });
        if (!dbUser) {
          dbUser = await prisma.user.create({
            data: {
              email,
              name: user.name || email.split("@")[0] || "NYX User",
              image: user.image,
              emailVerified: new Date(),
            },
          });
        } else if (!dbUser.emailVerified || (!dbUser.image && user.image)) {
          dbUser = await prisma.user.update({
            where: { id: dbUser.id },
            data: {
              emailVerified: dbUser.emailVerified ?? new Date(),
              ...(user.image && !dbUser.image ? { image: user.image } : {}),
            },
          });
        }

        await activatePendingInvites(dbUser.id, dbUser.email);
        await ensureUserHasActiveOrganization({
          userId: dbUser.id,
          email: dbUser.email,
          name: dbUser.name,
        });
      }
      return true;
    },
    async jwt({ token, user, trigger, session }) {
      if (user) {
        const dbUser = await prisma.user.findUnique({
          where: { email: (user.email ?? "").toLowerCase() },
          include: {
            memberships: {
              where: { status: "ACTIVE", organization: { deletedAt: null } },
              orderBy: { createdAt: "asc" },
              take: 1,
            },
          },
        });
        if (dbUser) {
          token.userId = dbUser.id;
          token.emailVerified = Boolean(dbUser.emailVerified);
          token.activeOrganizationId =
            dbUser.activeOrganizationId ?? dbUser.memberships[0]?.organizationId ?? null;
        }
      }

      if (trigger === "update" && session && typeof session === "object") {
        const nextOrgId = (session as { activeOrganizationId?: string }).activeOrganizationId;
        if (nextOrgId && token.userId) {
          const membership = await prisma.organizationMember.findFirst({
            where: {
              userId: token.userId as string,
              organizationId: nextOrgId,
              status: "ACTIVE",
              organization: { deletedAt: null },
            },
          });
          if (membership) {
            token.activeOrganizationId = nextOrgId;
            await prisma.user.update({
              where: { id: token.userId as string },
              data: { activeOrganizationId: nextOrgId },
            });
          }
        }
      }

      return token;
    },
    async session({ session, token }) {
      if (session.user) {
        session.user.id = (token.userId as string) ?? "";
        session.user.activeOrganizationId = (token.activeOrganizationId as string | null) ?? null;
      }
      return session;
    },
  },
};

export function getAuthSession() {
  return getServerSession(authOptions);
}
