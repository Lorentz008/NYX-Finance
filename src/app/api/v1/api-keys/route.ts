import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { generateApiKey } from "@/lib/crypto";
import { recordAuditLog } from "@/lib/audit";

const createKeySchema = z.object({
  name: z.string().min(2).max(80),
  mode: z.enum(["TEST", "LIVE"]).default("TEST"),
  scopes: z.array(z.string()).optional(),
});

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "developers:read");
    const keys = await prisma.apiKey.findMany({
      where: { organizationId: ctx.organization.id },
      select: {
        id: true,
        name: true,
        keyPrefix: true,
        mode: true,
        scopes: true,
        lastUsedAt: true,
        revokedAt: true,
        createdAt: true,
      },
      orderBy: { createdAt: "desc" },
    });
    return NextResponse.json({ apiKeys: keys });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "developers:write");
    const rl = await enforceRateLimitPolicy("developers_manage_org", ctx.organization.id);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const parsed = createKeySchema.parse(await req.json());

    const generated = generateApiKey(parsed.mode);
    const created = await prisma.apiKey.create({
      data: {
        organizationId: ctx.organization.id,
        createdById: ctx.userId,
        name: parsed.name.trim(),
        keyPrefix: generated.keyPrefix,
        keyHash: generated.keyHash,
        mode: parsed.mode,
        scopes: parsed.scopes ?? ["payments:read", "payments:write", "orders:write"],
      },
      select: {
        id: true,
        name: true,
        keyPrefix: true,
        mode: true,
        scopes: true,
        createdAt: true,
      },
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "api_key.created",
      resourceType: "ApiKey",
      resourceId: created.id,
      metadata: { mode: created.mode, keyPrefix: created.keyPrefix },
    });

    // rawKey is returned ONCE upon creation and never stored in plaintext
    return NextResponse.json(
      {
        apiKey: created,
        rawKey: generated.rawKey,
      },
      { status: 201 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
