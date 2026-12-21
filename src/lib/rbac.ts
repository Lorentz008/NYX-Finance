import type { MemberRole, Organization, ApiKey, Prisma } from "@prisma/client";
import type { PermissionName } from "@nyx/shared-types";
import { NextRequest } from "next/server";
import { getAuthSession } from "@/lib/auth";
import { verifyMobileAccessToken } from "@/lib/auth-mobile";
import { prisma } from "@/lib/prisma";
import { sha256Hex } from "@/lib/crypto";

export type Permission = PermissionName;

const ALL_PERMISSIONS: Permission[] = [
  "org:read",
  "org:write",
  "payments:read",
  "payments:write",
  "qr:read",
  "qr:write",
  "invoices:read",
  "invoices:write",
  "products:read",
  "products:write",
  "expenses:read",
  "expenses:write",
  "refunds:read",
  "refunds:write",
  "payouts:read",
  "payouts:write",
  "reconciliation:read",
  "reconciliation:write",
  "integrations:read",
  "integrations:write",
  "customers:read",
  "customers:write",
  "subscriptions:read",
  "subscriptions:write",
  "disputes:read",
  "disputes:write",
  "analytics:read",
  "reports:export",
  "notifications:read",
  "notifications:write",
  "developers:read",
  "developers:write",
  "team:read",
  "team:write",
  "billing:read",
  "billing:write",
];

const ROLE_PERMISSIONS: Record<MemberRole, Set<Permission>> = {
  OWNER: new Set(ALL_PERMISSIONS),
  ADMIN: new Set(ALL_PERMISSIONS),
  FINANCE_MANAGER: new Set([
    "org:read",
    "payments:read",
    "payments:write",
    "qr:read",
    "qr:write",
    "invoices:read",
    "invoices:write",
    "products:read",
    "products:write",
    "expenses:read",
    "expenses:write",
    "refunds:read",
    "refunds:write",
    "payouts:read",
    "payouts:write",
    "reconciliation:read",
    "reconciliation:write",
    "integrations:read",
    "integrations:write",
    "customers:read",
    "customers:write",
    "subscriptions:read",
    "disputes:read",
    "disputes:write",
    "analytics:read",
    "reports:export",
    "notifications:read",
    "notifications:write",
    "team:read",
    "billing:read",
  ]),
  FINANCE: new Set([
    "org:read",
    "payments:read",
    "qr:read",
    "invoices:read",
    "invoices:write",
    "products:read",
    "expenses:read",
    "refunds:read",
    "refunds:write",
    "payouts:read",
    "payouts:write",
    "reconciliation:read",
    "reconciliation:write",
    "integrations:read",
    "customers:read",
    "subscriptions:read",
    "disputes:read",
    "disputes:write",
    "analytics:read",
    "reports:export",
    "notifications:read",
    "billing:read",
  ]),
  ACCOUNTANT: new Set([
    "org:read",
    "payments:read",
    "qr:read",
    "invoices:read",
    "invoices:write",
    "products:read",
    "expenses:read",
    "expenses:write",
    "refunds:read",
    "payouts:read",
    "reconciliation:read",
    "reconciliation:write",
    "integrations:read",
    "customers:read",
    "subscriptions:read",
    "analytics:read",
    "reports:export",
    "notifications:read",
  ]),
  SALES: new Set([
    "org:read",
    "payments:read",
    "payments:write",
    "qr:read",
    "qr:write",
    "invoices:read",
    "invoices:write",
    "products:read",
    "customers:read",
    "customers:write",
    "subscriptions:read",
    "notifications:read",
  ]),
  DEVELOPER: new Set([
    "org:read",
    "payments:read",
    "payments:write",
    "qr:read",
    "qr:write",
    "refunds:read",
    "customers:read",
    "customers:write",
    "subscriptions:read",
    "subscriptions:write",
    "integrations:read",
    "integrations:write",
    "analytics:read",
    "notifications:read",
    "developers:read",
    "developers:write",
  ]),
  VIEWER: new Set([
    "org:read",
    "payments:read",
    "qr:read",
    "invoices:read",
    "products:read",
    "expenses:read",
    "refunds:read",
    "payouts:read",
    "reconciliation:read",
    "integrations:read",
    "customers:read",
    "subscriptions:read",
    "disputes:read",
    "analytics:read",
    "notifications:read",
    "developers:read",
    "team:read",
    "billing:read",
  ]),
};

export class HttpError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export interface CustomPermissionsJson {
  allow?: string[];
  deny?: string[];
}

export function hasPermission(
  role: MemberRole,
  permission: Permission,
  customPermissions?: Prisma.JsonValue | null
): boolean {
  if (customPermissions && typeof customPermissions === "object" && !Array.isArray(customPermissions)) {
    const custom = customPermissions as CustomPermissionsJson;
    if (Array.isArray(custom.deny) && custom.deny.includes(permission)) {
      return false;
    }
    if (Array.isArray(custom.allow) && custom.allow.includes(permission)) {
      return true;
    }
  }
  return ROLE_PERMISSIONS[role]?.has(permission) ?? false;
}

export interface TenantContext {
  authType: "session" | "mobile_token" | "api_key";
  organization: Organization;
  role: MemberRole;
  userId: string | null;
  userEmail: string | null;
  userName: string | null;
  apiKey: ApiKey | null;
}

async function resolveUserMembershipContext(params: {
  userId: string;
  requestedOrgId: string | null | undefined;
  requiredPermission?: Permission;
  authType: "session" | "mobile_token";
}): Promise<TenantContext> {
  const user = await prisma.user.findUnique({ where: { id: params.userId } });
  if (!user) {
    throw new HttpError(401, "UNAUTHORIZED", "User account no longer exists.");
  }

  const membership = params.requestedOrgId
    ? await prisma.organizationMember.findFirst({
        where: {
          userId: user.id,
          organizationId: params.requestedOrgId,
          status: "ACTIVE",
          organization: { deletedAt: null },
        },
        include: { organization: true },
      })
    : await prisma.organizationMember.findFirst({
        where: {
          userId: user.id,
          status: "ACTIVE",
          organization: { deletedAt: null },
        },
        include: { organization: true },
        orderBy: { createdAt: "asc" },
      });

  if (!membership) {
    throw new HttpError(
      403,
      "NO_ORGANIZATION",
      "No active organization membership found for this account."
    );
  }

  if (
    params.requiredPermission &&
    !hasPermission(membership.role, params.requiredPermission, membership.customPermissions)
  ) {
    throw new HttpError(
      403,
      "INSUFFICIENT_PERMISSIONS",
      `Role '${membership.role}' lacks permission '${params.requiredPermission}'.`
    );
  }

  return {
    authType: params.authType,
    organization: membership.organization,
    role: membership.role,
    userId: user.id,
    userEmail: user.email,
    userName: user.name,
    apiKey: null,
  };
}

export async function requireTenantContext(
  req?: NextRequest | Request,
  requiredPermission?: Permission
): Promise<TenantContext> {
  const authHeader = req?.headers.get("authorization");

  // 1. Developer API key bearer auth (nyx_test_... / nyx_live_...)
  if (
    authHeader?.startsWith("Bearer nyx_") &&
    !authHeader.startsWith("Bearer nyx_rt_")
  ) {
    const rawToken = authHeader.slice("Bearer ".length).trim();
    const keyHash = sha256Hex(rawToken);
    const apiKey = await prisma.apiKey.findUnique({
      where: { keyHash },
      include: { organization: true },
    });

    if (!apiKey || apiKey.revokedAt || apiKey.organization.deletedAt) {
      throw new HttpError(401, "INVALID_API_KEY", "API key is invalid or revoked.");
    }

    const role: MemberRole = "DEVELOPER";
    if (requiredPermission && !hasPermission(role, requiredPermission)) {
      throw new HttpError(
        403,
        "FORBIDDEN",
        `API key scope does not permit '${requiredPermission}'.`
      );
    }

    await prisma.apiKey.update({
      where: { id: apiKey.id },
      data: { lastUsedAt: new Date() },
    });

    return {
      authType: "api_key",
      organization: apiKey.organization,
      role,
      userId: null,
      userEmail: null,
      userName: apiKey.name,
      apiKey,
    };
  }

  // 2. Native mobile user Bearer JWT access token
  if (authHeader?.startsWith("Bearer ") && !authHeader.startsWith("Bearer nyx_")) {
    const rawJwt = authHeader.slice("Bearer ".length).trim();
    const claims = verifyMobileAccessToken(rawJwt);
    if (!claims) {
      throw new HttpError(401, "INVALID_MOBILE_TOKEN", "Mobile session token is invalid or expired.");
    }

    const mobileSession = await prisma.mobileSession.findUnique({
      where: { id: claims.sid },
    });
    if (
      !mobileSession ||
      mobileSession.userId !== claims.sub ||
      mobileSession.revokedAt ||
      mobileSession.expiresAt <= new Date()
    ) {
      throw new HttpError(401, "SESSION_REVOKED", "Mobile session has expired or been revoked.");
    }

    return resolveUserMembershipContext({
      userId: claims.sub,
      requestedOrgId:
        req?.headers.get("x-organization-id") ||
        claims.orgId ||
        mobileSession.organizationId,
      requiredPermission,
      authType: "mobile_token",
    });
  }

  // 3. Web NextAuth cookie session
  const session = await getAuthSession();
  if (!session?.user?.id) {
    throw new HttpError(401, "UNAUTHORIZED", "Authentication required.");
  }

  return resolveUserMembershipContext({
    userId: session.user.id,
    requestedOrgId:
      req?.headers.get("x-organization-id") || session.user.activeOrganizationId,
    requiredPermission,
    authType: "session",
  });
}
