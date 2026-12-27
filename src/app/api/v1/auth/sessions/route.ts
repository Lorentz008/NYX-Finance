import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { recordAuditLog } from "@/lib/audit";

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "org:read");
    if (!ctx.userId) {
      throw new HttpError(
        403,
        "USER_SESSION_REQUIRED",
        "Device sessions can only be inspected from a user login session."
      );
    }

    const [sessions, pushDevices] = await Promise.all([
      prisma.mobileSession.findMany({
        where: {
          userId: ctx.userId,
          revokedAt: null,
          expiresAt: { gt: new Date() },
        },
        select: {
          id: true,
          deviceName: true,
          platform: true,
          lastUsedAt: true,
          expiresAt: true,
          createdAt: true,
          organizationId: true,
        },
        orderBy: { lastUsedAt: "desc" },
        take: 25,
      }),
      prisma.pushDeviceToken.findMany({
        where: {
          userId: ctx.userId,
          active: true,
        },
        select: {
          id: true,
          platform: true,
          organizationId: true,
          createdAt: true,
        },
      }),
    ]);

    return NextResponse.json({
      sessions: sessions.map((s) => ({
        ...s,
        lastUsedAt: s.lastUsedAt.toISOString(),
        expiresAt: s.expiresAt.toISOString(),
        createdAt: s.createdAt.toISOString(),
      })),
      pushDevicesCount: pushDevices.length,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "org:read");
    if (!ctx.userId) {
      throw new HttpError(
        403,
        "USER_SESSION_REQUIRED",
        "Device sessions can only be revoked from a user login session."
      );
    }

    const parsed = z
      .object({
        sessionId: z.string().min(1).optional(),
        revokeAll: z.boolean().optional(),
      })
      .refine((v) => Boolean(v.sessionId || v.revokeAll), {
        message: "Provide sessionId or set revokeAll=true.",
      })
      .parse(await req.json());

    const now = new Date();
    const res = await prisma.mobileSession.updateMany({
      where: {
        userId: ctx.userId,
        revokedAt: null,
        ...(parsed.revokeAll ? {} : { id: parsed.sessionId }),
      },
      data: { revokedAt: now },
    });

    if (parsed.sessionId && !parsed.revokeAll && res.count === 0) {
      throw new HttpError(404, "SESSION_NOT_FOUND", "Active mobile session not found.");
    }

    if (parsed.revokeAll) {
      await prisma.pushDeviceToken.updateMany({
        where: { userId: ctx.userId, active: true },
        data: { active: false },
      });
    }

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "auth.mobile_session_revoked",
      resourceType: "MobileSession",
      resourceId: parsed.sessionId ?? "all",
      metadata: { revokedCount: res.count, revokeAll: Boolean(parsed.revokeAll) },
      ipAddress: getClientIp(req),
    });

    return NextResponse.json({ revokedCount: res.count });
  } catch (err) {
    return handleApiError(err);
  }
}
