import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { recordAuditLog } from "@/lib/audit";
import type { PromoRule } from "@/lib/payments/promo-and-rto";

const promoRuleSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2, "Promo code must be at least 2 characters")
    .max(24, "Promo code max 24 characters")
    .regex(/^[a-zA-Z0-9_-]+$/, "Promo code may only contain letters, numbers, - and _")
    .transform((v) => v.toUpperCase()),
  discountBps: z.number().int().min(0).max(5000).default(0),
  flatMinor: z.number().int().min(0).max(10_000_000).optional(),
  maxDiscountMinor: z.number().int().min(0).max(10_000_000).optional(),
  minOrderMinor: z.number().int().min(0).max(50_000_000).optional(),
  prepaidOnly: z.boolean().default(true),
  active: z.boolean().default(true),
});

function readAllPromoRules(address: unknown): PromoRule[] {
  if (!address || typeof address !== "object" || Array.isArray(address)) return [];
  const raw = (address as Record<string, unknown>).promoRules;
  if (!Array.isArray(raw)) return [];
  const out: PromoRule[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const code = typeof obj.code === "string" ? obj.code.trim().toUpperCase() : "";
    if (!code) continue;
    out.push({
      code,
      discountBps:
        typeof obj.discountBps === "number"
          ? Math.max(0, Math.min(5000, Math.trunc(obj.discountBps)))
          : 0,
      flatMinor:
        typeof obj.flatMinor === "number" && obj.flatMinor > 0
          ? Math.trunc(obj.flatMinor)
          : undefined,
      maxDiscountMinor:
        typeof obj.maxDiscountMinor === "number" && obj.maxDiscountMinor > 0
          ? Math.trunc(obj.maxDiscountMinor)
          : undefined,
      minOrderMinor:
        typeof obj.minOrderMinor === "number" && obj.minOrderMinor > 0
          ? Math.trunc(obj.minOrderMinor)
          : undefined,
      prepaidOnly: obj.prepaidOnly === true,
      active: obj.active !== false,
    });
  }
  return out;
}

function mergePromoRulesIntoAddress(
  existingAddress: unknown,
  rules: PromoRule[]
): Record<string, unknown> {
  const base =
    existingAddress && typeof existingAddress === "object" && !Array.isArray(existingAddress)
      ? { ...(existingAddress as Record<string, unknown>) }
      : {};
  base.promoRules = rules;
  return base;
}

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "org:read");
    const promos = readAllPromoRules(ctx.organization.address);
    return NextResponse.json({ promos });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "org:write");
    const rl = await enforceRateLimitPolicy("payments_write_org", ctx.organization.id);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const parsed = promoRuleSchema.parse(await req.json());
    if (parsed.discountBps === 0 && (!parsed.flatMinor || parsed.flatMinor <= 0)) {
      throw new HttpError(
        400,
        "PROMO_DISCOUNT_REQUIRED",
        "Specify a percentage discount (bps) or a flat discount amount."
      );
    }

    const existing = readAllPromoRules(ctx.organization.address);
    const nextRule: PromoRule = {
      code: parsed.code,
      discountBps: parsed.discountBps,
      flatMinor: parsed.flatMinor && parsed.flatMinor > 0 ? parsed.flatMinor : undefined,
      maxDiscountMinor:
        parsed.maxDiscountMinor && parsed.maxDiscountMinor > 0
          ? parsed.maxDiscountMinor
          : undefined,
      minOrderMinor:
        parsed.minOrderMinor && parsed.minOrderMinor > 0 ? parsed.minOrderMinor : undefined,
      prepaidOnly: parsed.prepaidOnly,
      active: parsed.active,
    };

    const nextRules = [
      ...existing.filter((r) => r.code !== nextRule.code),
      nextRule,
    ].slice(0, 50);

    const mergedAddress = mergePromoRulesIntoAddress(ctx.organization.address, nextRules);

    await prisma.organization.update({
      where: { id: ctx.organization.id },
      data: { address: mergedAddress as Prisma.InputJsonValue },
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "promos.upserted",
      resourceType: "Organization",
      resourceId: ctx.organization.id,
      metadata: {
        code: nextRule.code,
        discountBps: nextRule.discountBps,
        flatMinor: nextRule.flatMinor ?? 0,
        prepaidOnly: Boolean(nextRule.prepaidOnly),
        active: Boolean(nextRule.active),
      },
      ipAddress: getClientIp(req),
    });

    return NextResponse.json({ promo: nextRule, promos: nextRules }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "org:write");
    const rl = await enforceRateLimitPolicy("payments_write_org", ctx.organization.id);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const urlCode = new URL(req.url).searchParams.get("code");
    let code = urlCode?.trim().toUpperCase() || "";
    if (!code) {
      try {
        const body = (await req.json()) as { code?: string };
        code = typeof body.code === "string" ? body.code.trim().toUpperCase() : "";
      } catch {
        // ignore missing json body
      }
    }
    if (!code) {
      throw new HttpError(400, "PROMO_CODE_REQUIRED", "Specify promo code to delete.");
    }

    const existing = readAllPromoRules(ctx.organization.address);
    const nextRules = existing.filter((r) => r.code !== code);
    if (nextRules.length === existing.length) {
      throw new HttpError(404, "PROMO_NOT_FOUND", `Promo code ${code} not found.`);
    }

    const mergedAddress = mergePromoRulesIntoAddress(ctx.organization.address, nextRules);

    await prisma.organization.update({
      where: { id: ctx.organization.id },
      data: { address: mergedAddress as Prisma.InputJsonValue },
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "promos.deleted",
      resourceType: "Organization",
      resourceId: ctx.organization.id,
      metadata: { code },
      ipAddress: getClientIp(req),
    });

    return NextResponse.json({ deletedCode: code, promos: nextRules });
  } catch (err) {
    return handleApiError(err);
  }
}
