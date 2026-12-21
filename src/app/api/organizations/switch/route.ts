import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getAuthSession } from "@/lib/auth";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";

export async function POST(req: NextRequest) {
  try {
    const session = await getAuthSession();
    if (!session?.user?.id) {
      throw new HttpError(401, "UNAUTHORIZED", "Authentication required.");
    }

    const { organizationId } = z
      .object({ organizationId: z.string().min(1) })
      .parse(await req.json());

    const membership = await prisma.organizationMember.findFirst({
      where: {
        userId: session.user.id,
        organizationId,
        status: "ACTIVE",
        organization: { deletedAt: null },
      },
      include: { organization: true },
    });

    if (!membership) {
      throw new HttpError(403, "FORBIDDEN", "Not a member of this organization.");
    }

    await prisma.user.update({
      where: { id: session.user.id },
      data: { activeOrganizationId: organizationId },
    });

    return NextResponse.json({
      activeOrganizationId: organizationId,
      organization: membership.organization,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "org:read");
    return NextResponse.json({
      organization: ctx.organization,
      role: ctx.role,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
