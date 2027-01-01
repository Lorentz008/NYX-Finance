import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireTenantContext } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { recordAuditLog } from "@/lib/audit";
import {
  extractReceivingProfileFromAddress,
  maskBankAccountNumber,
  mergeReceivingProfileIntoAddress,
  receivingProfileSchema,
  type ReceivingProfile,
} from "@/lib/payments/upi-and-bank";

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "org:read");
    const profile = extractReceivingProfileFromAddress(ctx.organization.address);

    return NextResponse.json({
      profile,
      upiReady: profile.upiEnabled && Boolean(profile.upiVpa),
      bankReady: profile.bankTransferEnabled && Boolean(profile.bankName),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PUT(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "org:write");
    const parsed = receivingProfileSchema.parse(await req.json());

    const nextProfile: ReceivingProfile = {
      upiEnabled: parsed.upiEnabled,
      upiVpa: parsed.upiVpa?.trim() || null,
      upiPayeeName: parsed.upiPayeeName?.trim() || ctx.organization.name,
      bankTransferEnabled: parsed.bankTransferEnabled,
      bankName: parsed.bankName?.trim() || null,
      bankBranch: parsed.bankBranch?.trim() || null,
      accountHolderName:
        parsed.pennyDropVerifiedName?.trim() || parsed.accountHolderName?.trim() || null,
      accountNumber: parsed.accountNumber?.trim() || null,
      ifscOrRoutingCode: parsed.ifscOrRoutingCode?.trim().toUpperCase() || null,
      ifscVerified: Boolean(parsed.ifscVerified),
      pennyDropVerifiedName: parsed.pennyDropVerifiedName?.trim() || null,
      swiftOrBic: parsed.swiftOrBic?.trim().toUpperCase() || null,
      iban: parsed.iban?.trim().toUpperCase().replace(/\s+/g, "") || null,
      bankCurrency: parsed.bankCurrency.toUpperCase(),
      instructions: parsed.instructions?.trim() || null,
      updatedAt: new Date().toISOString(),
    };

    const mergedAddress = mergeReceivingProfileIntoAddress(
      ctx.organization.address,
      nextProfile
    );

    await prisma.organization.update({
      where: { id: ctx.organization.id },
      data: {
        address: mergedAddress as Prisma.InputJsonValue,
      },
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "organization.receiving_profile_updated",
      resourceType: "Organization",
      resourceId: ctx.organization.id,
      metadata: {
        upiEnabled: nextProfile.upiEnabled,
        upiVpa: nextProfile.upiVpa,
        bankTransferEnabled: nextProfile.bankTransferEnabled,
        bankName: nextProfile.bankName,
        accountNumberMasked: maskBankAccountNumber(nextProfile.accountNumber),
        bankCurrency: nextProfile.bankCurrency,
      },
      ipAddress: getClientIp(req),
    });

    return NextResponse.json({
      profile: nextProfile,
      upiReady: nextProfile.upiEnabled && Boolean(nextProfile.upiVpa),
      bankReady: nextProfile.bankTransferEnabled && Boolean(nextProfile.bankName),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
