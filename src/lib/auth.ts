import type { NextAuthOptions } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import GoogleProvider from "next-auth/providers/google";
import bcrypt from "bcryptjs";
import { getServerSession } from "next-auth";
import { prisma } from "@/lib/prisma";
import { enforceRateLimitPolicy } from "@/lib/rate-limit";
import { getClientIpFromHeaders } from "@/lib/api-utils";
import { logStructured } from "@/lib/audit";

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

const providers: NextAuthOptions["providers"] = [
  CredentialsProvider({
    name: "Credentials",
    credentials: {
      email: { label: "Email", type: "email" },
      password: { label: "Password", type: "password" },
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
    async signIn({ user, account }) {
      if (account?.provider === "google" && user.email) {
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
        }
        await activatePendingInvites(dbUser.id, dbUser.email);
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
