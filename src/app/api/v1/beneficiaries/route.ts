import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { recordAuditLog } from "@/lib/audit";

const beneficiarySchema = z.object({
  name: z.string().min(2).max(120),
  email: z.string().email().or(z.literal("")).optional(),
  phone: z.string().max(24).optional(),
  accountType: z.enum(["BANK_ACCOUNT", "UPI_VPA"]),
  accountNumberOrVpa: z.string().min(4).max(60),
  ifscCode: z.string().max(16).optional(),
  bankName: z.string().max(80).optional(),
});

function maskAccount(type: "BANK_ACCOUNT" | "UPI_VPA", raw: string): string {
  const trimmed = raw.trim();
  if (type === "UPI_VPA") {
    const [handle, domain] = trimmed.split("@");
    const maskedHandle = handle ? `${handle.slice(0, 3)}***` : "user***";
    return domain ? `${maskedHandle}@${domain}` : maskedHandle;
  }
  const last4 = trimmed.slice(-4);
  return `XXXX XXXX ${last4}`;
}

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "payouts:read");
    const beneficiaries = await prisma.beneficiary.findMany({
      where: { organizationId: ctx.organization.id, deletedAt: null },
      orderBy: { createdAt: "desc" },
    });
    return NextResponse.json({ beneficiaries });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "payouts:write");
    const rl = await enforceRateLimitPolicy("payouts_write_org", ctx.organization.id);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const parsed = beneficiarySchema.parse(await req.json());

    const beneficiary = await prisma.beneficiary.create({
      data: {
        organizationId: ctx.organization.id,
        name: parsed.name.trim(),
        email: parsed.email || null,
        phone: parsed.phone || null,
        accountType: parsed.accountType,
        // Never persist raw full account numbers — mask immediately
        accountMask: maskAccount(parsed.accountType, parsed.accountNumberOrVpa),
        ifscCode: parsed.ifscCode?.toUpperCase() || null,
        bankName: parsed.bankName || (parsed.accountType === "UPI_VPA" ? "UPI Rail" : "Partner Bank"),
        verified: true,
      },
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "beneficiary.created",
      resourceType: "Beneficiary",
      resourceId: beneficiary.id,
    });

    return NextResponse.json({ beneficiary }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
