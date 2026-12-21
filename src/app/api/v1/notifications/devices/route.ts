import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";

const registerDeviceSchema = z.object({
  token: z.string().min(8).max(512),
  platform: z.enum(["ios", "android", "web"]),
});

const unregisterDeviceSchema = z.object({
  token: z.string().min(8).max(512),
});

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "notifications:read");
    if (!ctx.userId) {
      throw new HttpError(403, "USER_CONTEXT_REQUIRED", "Device registration requires a signed-in user.");
    }

    const devices = await prisma.pushDeviceToken.findMany({
      where: {
        organizationId: ctx.organization.id,
        userId: ctx.userId,
        active: true,
      },
      select: {
        id: true,
        platform: true,
        active: true,
        createdAt: true,
        updatedAt: true,
      },
      orderBy: { updatedAt: "desc" },
    });

    return NextResponse.json({ devices });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "notifications:read");
    if (!ctx.userId) {
      throw new HttpError(403, "USER_CONTEXT_REQUIRED", "Device registration requires a signed-in user.");
    }

    const body = registerDeviceSchema.parse(await req.json());
    const device = await prisma.pushDeviceToken.upsert({
      where: { token: body.token },
      update: {
        organizationId: ctx.organization.id,
        userId: ctx.userId,
        platform: body.platform,
        active: true,
      },
      create: {
        organizationId: ctx.organization.id,
        userId: ctx.userId,
        token: body.token,
        platform: body.platform,
        active: true,
      },
      select: {
        id: true,
        platform: true,
        active: true,
        updatedAt: true,
      },
    });

    return NextResponse.json({ device }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "notifications:read");
    if (!ctx.userId) {
      throw new HttpError(403, "USER_CONTEXT_REQUIRED", "Device removal requires a signed-in user.");
    }

    const body = unregisterDeviceSchema.parse(await req.json());
    await prisma.pushDeviceToken.updateMany({
      where: {
        token: body.token,
        organizationId: ctx.organization.id,
        userId: ctx.userId,
      },
      data: { active: false },
    });

    return NextResponse.json({ deactivated: true });
  } catch (err) {
    return handleApiError(err);
  }
}
