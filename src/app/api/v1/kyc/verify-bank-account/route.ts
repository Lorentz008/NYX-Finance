import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError, requireTenantContext } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-utils";
import { enforceRateLimitPolicy, rateLimitExceededResponse } from "@/lib/rate-limit";
import { decryptJson } from "@/lib/security/encryption";
import {
  lookupIfscDirectory,
  validateIfscFormat,
  validateIndianBankAccount,
} from "@/lib/security/kyc-validation";
import type { DecryptedProviderCredentials } from "@/lib/integrations/base/types";
import { recordAuditLog } from "@/lib/audit";
import { maskBankAccountNumber } from "@/lib/payments/upi-and-bank";

const verifyBankSchema = z.object({
  accountNumber: z.string().trim().min(6).max(30),
  ifscCode: z.string().trim().min(11).max(16),
  expectedHolderName: z.string().trim().max(120).optional(),
  razorpayxAccountNumber: z.string().trim().max(40).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantContext(req, "org:write");
    const rl = await enforceRateLimitPolicy("integrations_sync_org", ctx.organization.id);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const parsed = verifyBankSchema.parse(await req.json());

    const acctCheck = validateIndianBankAccount(parsed.accountNumber);
    if (!acctCheck.valid) {
      throw new HttpError(400, "INVALID_BANK_ACCOUNT", acctCheck.error!);
    }

    const ifscFmt = validateIfscFormat(parsed.ifscCode);
    if (!ifscFmt.valid) {
      throw new HttpError(400, "INVALID_IFSC_FORMAT", ifscFmt.error!);
    }

    const ifscLookup = await lookupIfscDirectory(ifscFmt.normalized);
    if (!ifscLookup.found && ifscLookup.notInDirectory) {
      throw new HttpError(404, "IFSC_NOT_FOUND", ifscLookup.error);
    }

    const bankDetails = ifscLookup.found ? ifscLookup.details : null;

    // Optional live NPCI Penny-Drop (RazorpayX Fund Account Validation) if Razorpay + RazorpayX Business Account configured
    const rzpConn = await prisma.providerConnection.findFirst({
      where: {
        organizationId: ctx.organization.id,
        provider: "RAZORPAY",
        connectionStatus: { not: "DISCONNECTED" },
      },
      orderBy: { createdAt: "desc" },
    });

    const sourceAccountNumber =
      parsed.razorpayxAccountNumber?.trim() || process.env.RAZORPAYX_ACCOUNT_NUMBER?.trim() || "";

    let pennyDropVerified = false;
    let registeredName: string | null = null;
    let accountStatus: string | null = null;
    let pennyDropMessage: string | null = null;

    if (rzpConn?.encryptedCredentials && sourceAccountNumber) {
      const creds = decryptJson<DecryptedProviderCredentials>(rzpConn.encryptedCredentials);
      if (creds.apiKeyId && creds.apiSecret) {
        const auth = `Basic ${Buffer.from(`${creds.apiKeyId}:${creds.apiSecret}`).toString("base64")}`;
        try {
          const favRes = await fetch("https://api.razorpay.com/v1/fund_accounts/validations", {
            method: "POST",
            headers: {
              Authorization: auth,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              account_number: sourceAccountNumber,
              fund_account: {
                account_type: "bank_account",
                bank_account: {
                  name: parsed.expectedHolderName?.trim() || ctx.organization.name,
                  ifsc: ifscFmt.normalized,
                  account_number: acctCheck.normalized,
                },
              },
              amount: 100, // ₹1.00 IMPS penny-drop
              currency: "INR",
              notes: {
                source: "nyx_bank_kyc",
                organization_id: ctx.organization.id,
              },
            }),
            signal: AbortSignal.timeout(12_000),
          });
          const favJson = (await favRes.json()) as {
            status?: string;
            results?: {
              account_status?: string;
              registered_name?: string | null;
            };
            error?: { description?: string };
          };

          if (favRes.ok) {
            accountStatus = favJson.results?.account_status || favJson.status || null;
            registeredName = favJson.results?.registered_name || null;
            pennyDropVerified = Boolean(
              registeredName &&
                (accountStatus === "active" || favJson.status === "completed")
            );
            pennyDropMessage = registeredName
              ? `NPCI Penny-Drop verified registered account holder: ${registeredName}.`
              : "Penny-drop initiated; waiting for bank response.";
          } else {
            pennyDropMessage =
              favJson.error?.description ||
              `RazorpayX Fund Account Validation returned HTTP ${favRes.status}.`;
          }
        } catch {
          pennyDropMessage = "RazorpayX Penny-Drop request timed out; IFSC remains verified.";
        }
      }
    }

    await recordAuditLog({
      organizationId: ctx.organization.id,
      actorId: ctx.userId,
      actorEmail: ctx.userEmail,
      action: "organization.bank_account_verified",
      resourceType: "Organization",
      resourceId: ctx.organization.id,
      metadata: {
        ifsc: ifscFmt.normalized,
        bankName: bankDetails?.bank || null,
        branch: bankDetails?.branch || null,
        accountMask: maskBankAccountNumber(acctCheck.normalized),
        ifscDirectoryVerified: Boolean(bankDetails),
        pennyDropVerified,
      },
    });

    return NextResponse.json({
      verified: Boolean(bankDetails) || pennyDropVerified,
      ifscVerified: Boolean(bankDetails),
      pennyDropVerified,
      status: pennyDropVerified
        ? "PENNY_DROP_VERIFIED"
        : bankDetails
          ? "IFSC_VERIFIED_AWAITING_PENNY_DROP"
          : "FORMAT_VERIFIED",
      accountNumberMasked: maskBankAccountNumber(acctCheck.normalized),
      bankDetails,
      registeredName,
      accountStatus,
      message:
        pennyDropMessage ||
        (bankDetails
          ? `Verified ${bankDetails.bank} — ${bankDetails.branch} (${bankDetails.city}, ${bankDetails.state}). Connect RazorpayX Fund Account Validation in Integrations to auto-fetch NPCI Account Holder Name via ₹1 Penny-Drop.`
          : "Account & IFSC format valid; RBI IFSC directory lookup unavailable offline."),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
