import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getAuthSession } from "@/lib/auth";
import { HttpError } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";

export async function GET() {
  try {
    const session = await getAuthSession();
    if (!session?.user?.id) {
      throw new HttpError(401, "UNAUTHORIZED", "Authentication required.");
    }

    const user = await prisma.user.findUnique({
      where: { id: session.user.id },
      select: { email: true, emailVerified: true },
    });

    if (!user) {
      throw new HttpError(401, "UNAUTHORIZED", "User account no longer exists.");
    }

    return NextResponse.json({
      email: user.email,
      emailVerified: Boolean(user.emailVerified),
      verifiedAt: user.emailVerified?.toISOString() ?? null,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
