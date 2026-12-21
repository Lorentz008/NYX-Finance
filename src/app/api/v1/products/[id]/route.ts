import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { currencyCodeSchema } from "@nyx/validation";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { recordAuditLog } from "@/lib/audit";

const updateProductSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  description: z.string().trim().max(400).optional(),
  sku: z.string().trim().max(64).optional(),
  type: z.enum(["SERVICE", "PRODUCT"]).optional(),
  unitPriceMinor: z.number().int().nonnegative().max(1_000_000_000).optional(),
  currency: currencyCodeSchema.optional(),
  taxRateBps: z.number().int().min(0).max(5000).optional(),
  taxCode: z.string().trim().max(40).optional(),
  inventoryQuantity: z.number().int().min(0).max(1_000_000).nullable().optional(),
  active: z.boolean().optional(),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireTenantContext(req, "products:write");
    const { id } = await context.params;
    const parsed = updateProductSchema.parse(await req.json());

    const existing = await prisma.product.findFirst({
      where: { id, organizationId: ctx.organization.id, deletedAt: null },
    });
    if (!existing) {
      throw new HttpError(404, "PRODUCT_NOT_FOUND", "Product not found.");
    }

    const updated = await prisma.product.update({
      where: { id },
      data: {
        ...(parsed.name ? { name: parsed.name } : {}),
        ...(parsed.description !== undefined ? { description: parsed.description || null } : {}),
        ...(parsed.sku !== undefined ? { sku: parsed.sku || null } : {}),
        ...(parsed.type ? { type: parsed.type } : {}),
        ...(parsed.unitPriceMinor !== undefined ? { unitPriceMinor: parsed.unitPriceMinor } : {}),
        ...(parsed.currency ? { currency: parsed.currency } : {}),
        ...(parsed.taxRateBps !== undefined ? { taxRateBps: parsed.taxRateBps } : {}),
        ...(parsed.taxCode !== undefined ? { taxCode: parsed.taxCode || null } : {}),
        ...(parsed.inventoryQuantity !== undefined
          ? { inventoryQuantity: parsed.inventoryQuantity }
          : {}),
        ...(parsed.active !== undefined ? { active: parsed.active } : {}),
      },
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "product.updated",
      resourceType: "Product",
      resourceId: id,
      ipAddress: getClientIp(req),
    });

    return NextResponse.json({ product: updated });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireTenantContext(req, "products:write");
    const { id } = await context.params;

    const existing = await prisma.product.findFirst({
      where: { id, organizationId: ctx.organization.id, deletedAt: null },
    });
    if (!existing) {
      throw new HttpError(404, "PRODUCT_NOT_FOUND", "Product not found.");
    }

    await prisma.product.update({
      where: { id },
      data: { deletedAt: new Date(), active: false },
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "product.archived",
      resourceType: "Product",
      resourceId: id,
      ipAddress: getClientIp(req),
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
