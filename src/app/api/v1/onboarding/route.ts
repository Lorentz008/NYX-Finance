import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { onboardingSchema } from "@nyx/validation";
import { COUNTRY_MARKET_PRESETS, SUPPORTED_CURRENCIES } from "@nyx/financial-core";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { getClientIp, handleApiError } from "@/lib/api-utils";
import { recordAuditLog } from "@/lib/audit";
import { encryptString } from "@/lib/security/encryption";
import {
  validateAadhaarNumber,
  validateGstin,
  validateIfscFormat,
  validateIndianBankAccount,
  validatePanNumber,
} from "@/lib/security/kyc-validation";
import {
  extractReceivingProfileFromAddress,
  mergeReceivingProfileIntoAddress,
  type ReceivingProfile,
} from "@/lib/payments/upi-and-bank";

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "org:read");
    const rawAddr =
      ctx.organization.address &&
      typeof ctx.organization.address === "object" &&
      !Array.isArray(ctx.organization.address)
        ? { ...(ctx.organization.address as Record<string, unknown>) }
        : null;
    if (rawAddr?.kycProfile && typeof rawAddr.kycProfile === "object") {
      const kyc = { ...(rawAddr.kycProfile as Record<string, unknown>) };
      delete kyc.aadhaarEncrypted;
      rawAddr.kycProfile = kyc;
    }
    return NextResponse.json({
      organization: {
        id: ctx.organization.id,
        name: ctx.organization.name,
        legalName: ctx.organization.legalName,
        businessStructure: ctx.organization.businessStructure,
        businessType: ctx.organization.businessType,
        industry: ctx.organization.industry,
        country: ctx.organization.country,
        currency: ctx.organization.currency,
        timezone: ctx.organization.timezone,
        defaultLocale: ctx.organization.defaultLocale,
        website: ctx.organization.website,
        supportEmail: ctx.organization.supportEmail,
        phone: ctx.organization.phone,
        address: rawAddr,
        taxIdLabel: ctx.organization.taxIdLabel,
        taxIdValue: ctx.organization.taxIdValue,
        preferredProviders: ctx.organization.preferredProviders,
        planTier: ctx.organization.planTier,
        onboardingCompletedAt: ctx.organization.onboardingCompletedAt?.toISOString() ?? null,
      },
      presets: {
        countries: COUNTRY_MARKET_PRESETS,
        currencies: Object.values(SUPPORTED_CURRENCIES),
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PUT(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "org:write");
    const body = await req.json();
    const parsed = onboardingSchema.parse(body);

    // Strict Indian KYC & Bank Checksum Verification (blocks invalid PAN / Aadhaar Verhoeff / GSTIN / IFSC / Account #)
    let normalizedPan: string | null = null;
    let panEntityType: string | null = null;
    if (parsed.panNumber?.trim()) {
      const panCheck = validatePanNumber(parsed.panNumber);
      if (!panCheck.valid) {
        throw new HttpError(400, "INVALID_PAN", panCheck.error!);
      }
      normalizedPan = panCheck.normalized;
      panEntityType = panCheck.entityType || null;
    } else if (parsed.strictKycRequired && parsed.country === "IN") {
      throw new HttpError(400, "PAN_REQUIRED", "Valid Business or Proprietor PAN card number is required for Indian registration.");
    }

    let aadhaarMasked: string | null = null;
    let aadhaarEncrypted: string | null = null;
    if (parsed.aadhaarNumber?.trim()) {
      const aadhCheck = validateAadhaarNumber(parsed.aadhaarNumber);
      if (!aadhCheck.valid) {
        throw new HttpError(400, "INVALID_AADHAAR", aadhCheck.error!);
      }
      aadhaarMasked = aadhCheck.masked;
      aadhaarEncrypted = encryptString(parsed.aadhaarNumber.replace(/[\s-]+/g, ""));
    } else if (parsed.strictKycRequired && parsed.country === "IN") {
      throw new HttpError(400, "AADHAAR_REQUIRED", "Valid 12-digit Authorized Signatory / Proprietor Aadhaar number is required.");
    }

    let normalizedGstin: string | null = null;
    if (parsed.gstin?.trim()) {
      const gstCheck = validateGstin(parsed.gstin, normalizedPan);
      if (!gstCheck.valid) {
        throw new HttpError(400, "INVALID_GSTIN", gstCheck.error!);
      }
      normalizedGstin = gstCheck.normalized;
    }

    let verifiedAccountNum: string | null = null;
    let verifiedIfsc: string | null = null;
    if (parsed.bankAccountNumber?.trim() || parsed.bankIfscCode?.trim()) {
      const acctCheck = validateIndianBankAccount(parsed.bankAccountNumber || "");
      if (!acctCheck.valid) {
        throw new HttpError(400, "INVALID_BANK_ACCOUNT", acctCheck.error!);
      }
      const ifscCheck = validateIfscFormat(parsed.bankIfscCode || "");
      if (!ifscCheck.valid) {
        throw new HttpError(400, "INVALID_IFSC", ifscCheck.error!);
      }
      if (!parsed.bankAccountHolderName?.trim() || !parsed.bankName?.trim()) {
        throw new HttpError(400, "BANK_HOLDER_REQUIRED", "Bank name and account holder name are required.");
      }
      verifiedAccountNum = acctCheck.normalized;
      verifiedIfsc = ifscCheck.normalized;
    } else if (parsed.strictKycRequired && parsed.country === "IN") {
      throw new HttpError(400, "BANK_DETAILS_REQUIRED", "Verified bank account number and IFSC code are required to complete Indian onboarding.");
    }

    const countryPreset = COUNTRY_MARKET_PRESETS.find((c) => c.code === parsed.country);
    const existingAddr =
      ctx.organization.address &&
      typeof ctx.organization.address === "object" &&
      !Array.isArray(ctx.organization.address)
        ? (ctx.organization.address as Record<string, unknown>)
        : {};

    const kycProfile =
      normalizedPan || aadhaarMasked || normalizedGstin
        ? {
            pan: normalizedPan,
            panEntityType,
            gstin: normalizedGstin,
            aadhaarMasked,
            ...(aadhaarEncrypted ? { aadhaarEncrypted } : {}),
            verifiedAt: new Date().toISOString(),
          }
        : existingAddr.kycProfile;

    let mergedAddress: Record<string, unknown> = {
      ...existingAddr,
      ...(parsed.address ? parsed.address : {}),
      ...(kycProfile ? { kycProfile } : {}),
    };

    if (verifiedAccountNum && verifiedIfsc && parsed.bankName && parsed.bankAccountHolderName) {
      const currentRecv = extractReceivingProfileFromAddress(mergedAddress);
      const nextRecv: ReceivingProfile = {
        ...currentRecv,
        bankTransferEnabled: true,
        bankName: parsed.bankName.trim(),
        bankBranch: parsed.bankBranch?.trim() || currentRecv.bankBranch || null,
        accountHolderName: parsed.bankAccountHolderName.trim(),
        accountNumber: verifiedAccountNum,
        ifscOrRoutingCode: verifiedIfsc,
        ifscVerified: Boolean(parsed.bankBranch?.trim()),
        bankCurrency: parsed.currency,
        updatedAt: new Date().toISOString(),
      };
      mergedAddress = mergeReceivingProfileIntoAddress(mergedAddress, nextRecv);
    }

    const updated = await prisma.organization.update({
      where: { id: ctx.organization.id },
      data: {
        name: parsed.name,
        legalName: parsed.legalName || null,
        businessStructure: parsed.businessStructure,
        businessType: parsed.businessType || parsed.industry || ctx.organization.businessType,
        industry: parsed.industry || null,
        country: parsed.country,
        currency: parsed.currency,
        timezone: parsed.timezone,
        defaultLocale: countryPreset?.defaultLocale || "en-US",
        website: parsed.website || null,
        supportEmail: parsed.supportEmail || null,
        phone: parsed.phone || null,
        address: mergedAddress as Prisma.InputJsonValue,
        taxIdLabel: parsed.taxIdLabel || (normalizedGstin ? "GSTIN" : normalizedPan ? "PAN" : null),
        taxIdValue: parsed.taxIdValue || normalizedGstin || normalizedPan || null,
        ...(normalizedPan ? { pan: normalizedPan } : {}),
        ...(normalizedGstin ? { gstin: normalizedGstin } : {}),
        preferredProviders: parsed.preferredProviders ?? ctx.organization.preferredProviders,
        onboardingCompletedAt: new Date(),
      },
    });

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "organization.onboarding_updated",
      resourceType: "Organization",
      resourceId: updated.id,
      metadata: {
        country: updated.country,
        currency: updated.currency,
        timezone: updated.timezone,
        businessStructure: updated.businessStructure,
      },
      ipAddress: getClientIp(req),
    });

    return NextResponse.json({
      organization: {
        id: updated.id,
        name: updated.name,
        legalName: updated.legalName,
        businessStructure: updated.businessStructure,
        country: updated.country,
        currency: updated.currency,
        timezone: updated.timezone,
        onboardingCompletedAt: updated.onboardingCompletedAt?.toISOString() ?? null,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
