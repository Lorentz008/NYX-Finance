import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { currencyCodeSchema } from "@nyx/validation";
import { prisma } from "@/lib/prisma";
import { requireTenantContext } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { recordAuditLog } from "@/lib/audit";

const createProductSchema = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(400).optional(),
  sku: z.string().trim().max(64).optional(),
  type: z.enum(["SERVICE", "PRODUCT"]).default("SERVICE"),
  unitPriceMinor: z.number().int().nonnegative().max(1_000_000_000),
  currency: currencyCodeSchema.optional(),
  taxRateBps: z.number().int().min(0).max(5000).default(0),
  taxCode: z.string().trim().max(40).optional(),
  imageUrl: z.string().url().optional().or(z.literal("")),
  inventoryQuantity: z.number().int().min(0).max(1_000_000).optional(),
  active: z.boolean().optional().default(true),
});

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "products:read");
    const url = new URL(req.url);
    const search = url.searchParams.get("search")?.trim() || "";
    const activeOnly = url.searchParams.get("activeOnly") === "true";

    const products = await prisma.product.findMany({
      where: {
        organizationId: ctx.organization.id,
        deletedAt: null,
        ...(activeOnly ? { active: true } : {}),
        ...(search
          ? {
              OR: [
                { name: { contains: search, mode: "insensitive" } },
                { sku: { contains: search, mode: "insensitive" } },
                { taxCode: { contains: search, mode: "insensitive" } },
              ],
            }
          : {}),
      },
      orderBy: { createdAt: "desc" },
    });

    return NextResponse.json({ products });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "products:write");
    const parsed = createProductSchema.parse(await req.json());

    const product = await prisma.product.create({
      data: {
        organizationId: ctx.organization.id,
        name: parsed.name,
        description: parsed.description || null,
        sku: parsed.sku || null,
        type: parsed.type,
        unitPriceMinor: parsed.unitPriceMinor,
        currency: parsed.currency || ctx.organization.currency,
        taxRateBps: parsed.taxRateBps,
        taxCode: parsed.taxCode || null,
        imageUrl: parsed.imageUrl || null,
        inventoryQuantity: parsed.inventoryQuantity ?? null,
        active: parsed.active,
      },
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "product.created",
      resourceType: "Product",
      resourceId: product.id,
      metadata: { name: product.name, unitPriceMinor: product.unitPriceMinor, currency: product.currency },
      ipAddress: getClientIp(req),
    });

    return NextResponse.json({ product }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
