import { z } from "zod";
import { currencyCodeSchema } from "@nyx/validation";
import { validateIfscFormat, validateIndianBankAccount } from "@/lib/security/kyc-validation";

export const UPI_VPA_REGEX = /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z0-9.-]{2,64}$/;

export interface ReceivingProfile {
  upiEnabled: boolean;
  upiVpa: string | null;
  upiPayeeName: string | null;
  bankTransferEnabled: boolean;
  bankName: string | null;
  bankBranch?: string | null;
  accountHolderName: string | null;
  accountNumber: string | null;
  ifscOrRoutingCode: string | null;
  ifscVerified?: boolean;
  pennyDropVerifiedName?: string | null;
  swiftOrBic: string | null;
  iban: string | null;
  bankCurrency: string;
  instructions: string | null;
  updatedAt: string | null;
}

export const receivingProfileSchema = z
  .object({
    upiEnabled: z.boolean().default(false),
    upiVpa: z.string().trim().max(120).optional().nullable(),
    upiPayeeName: z.string().trim().max(100).optional().nullable(),
    bankTransferEnabled: z.boolean().default(false),
    bankName: z.string().trim().max(120).optional().nullable(),
    bankBranch: z.string().trim().max(140).optional().nullable(),
    accountHolderName: z.string().trim().max(120).optional().nullable(),
    accountNumber: z.string().trim().max(40).optional().nullable(),
    ifscOrRoutingCode: z.string().trim().max(32).optional().nullable(),
    ifscVerified: z.boolean().optional(),
    pennyDropVerifiedName: z.string().trim().max(120).optional().nullable(),
    swiftOrBic: z.string().trim().max(24).optional().nullable(),
    iban: z.string().trim().max(42).optional().nullable(),
    bankCurrency: currencyCodeSchema.default("INR"),
    instructions: z.string().trim().max(300).optional().nullable(),
  })
  .superRefine((val, ctx) => {
    if (val.upiEnabled) {
      const vpa = val.upiVpa?.trim() || "";
      if (!UPI_VPA_REGEX.test(vpa)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["upiVpa"],
          message: "Enter a valid UPI ID (VPA), such as merchant@okicici or business@ybl.",
        });
      }
      if (!val.upiPayeeName?.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["upiPayeeName"],
          message: "Payee display name is required for UPI QR payments.",
        });
      }
    }

    if (val.bankTransferEnabled) {
      if (!val.bankName?.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["bankName"],
          message: "Bank name is required when bank transfer receiving is enabled.",
        });
      }
      if (!val.accountHolderName?.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["accountHolderName"],
          message: "Account holder name is required.",
        });
      }
      if (!val.accountNumber?.trim() && !val.iban?.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["accountNumber"],
          message: "Provide an Account Number or IBAN.",
        });
      }
      if (val.bankCurrency?.toUpperCase() === "INR") {
        if (val.accountNumber?.trim()) {
          const acctCheck = validateIndianBankAccount(val.accountNumber);
          if (!acctCheck.valid) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: ["accountNumber"],
              message: acctCheck.error || "Invalid Indian bank account number.",
            });
          }
        }
        const ifscRes = validateIfscFormat(val.ifscOrRoutingCode || "");
        if (!ifscRes.valid) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["ifscOrRoutingCode"],
            message: ifscRes.error || "Valid 11-character IFSC code is required for INR accounts.",
          });
        }
      }
    }
  });

export function normalizeReceivingProfile(raw: unknown): ReceivingProfile {
  const obj =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const str = (key: string): string | null => {
    const v = obj[key];
    return typeof v === "string" && v.trim() ? v.trim() : null;
  };

  return {
    upiEnabled: Boolean(obj.upiEnabled && str("upiVpa")),
    upiVpa: str("upiVpa"),
    upiPayeeName: str("upiPayeeName"),
    bankTransferEnabled: Boolean(
      obj.bankTransferEnabled && str("bankName") && (str("accountNumber") || str("iban"))
    ),
    bankName: str("bankName"),
    bankBranch: str("bankBranch"),
    accountHolderName: str("accountHolderName"),
    accountNumber: str("accountNumber"),
    ifscOrRoutingCode: str("ifscOrRoutingCode"),
    ifscVerified: Boolean(obj.ifscVerified),
    pennyDropVerifiedName: str("pennyDropVerifiedName"),
    swiftOrBic: str("swiftOrBic"),
    iban: str("iban"),
    bankCurrency: str("bankCurrency")?.toUpperCase() || "INR",
    instructions: str("instructions"),
    updatedAt: str("updatedAt"),
  };
}

export function extractReceivingProfileFromAddress(addressJson: unknown): ReceivingProfile {
  if (!addressJson || typeof addressJson !== "object" || Array.isArray(addressJson)) {
    return normalizeReceivingProfile({});
  }
  const container = addressJson as Record<string, unknown>;
  return normalizeReceivingProfile(container.receivingProfile);
}

export function mergeReceivingProfileIntoAddress(
  existingAddress: unknown,
  profile: ReceivingProfile
): Record<string, unknown> {
  const base =
    existingAddress && typeof existingAddress === "object" && !Array.isArray(existingAddress)
      ? { ...(existingAddress as Record<string, unknown>) }
      : {};
  base.receivingProfile = profile;
  return base;
}

export function maskBankAccountNumber(value: string | null): string | null {
  if (!value) return null;
  const cleaned = value.trim();
  if (cleaned.length <= 4) return "••••";
  return `••••${cleaned.slice(-4)}`;
}

/**
 * Generates an official NPCI UPI Deep Link URI (`upi://pay?...`) suitable for direct
 * camera QR scanning via Google Pay, PhonePe, Paytm, BHIM, and all UPI apps.
 */
export function buildUpiPaymentUri(params: {
  upiVpa: string;
  payeeName: string;
  amountMinor?: number | null;
  currency?: string;
  transactionRef?: string | null;
  transactionNote?: string | null;
}): string {
  const vpa = params.upiVpa.trim();
  if (!UPI_VPA_REGEX.test(vpa)) {
    throw new Error("Invalid UPI VPA configured.");
  }

  const currency = (params.currency || "INR").trim().toUpperCase();
  if (currency !== "INR") {
    throw new Error("Direct UPI QR codes only support INR currency.");
  }

  const searchParams = new URLSearchParams();
  searchParams.set("pa", vpa);
  searchParams.set("pn", params.payeeName.trim().slice(0, 80));
  searchParams.set("cu", "INR");

  if (typeof params.amountMinor === "number" && params.amountMinor > 0) {
    const abs = Math.trunc(params.amountMinor);
    const rupees = Math.floor(abs / 100);
    const paise = String(abs % 100).padStart(2, "0");
    searchParams.set("am", `${rupees}.${paise}`);
  }

  if (params.transactionRef?.trim()) {
    searchParams.set("tr", params.transactionRef.trim().replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 35));
  }

  if (params.transactionNote?.trim()) {
    searchParams.set("tn", params.transactionNote.trim().slice(0, 50));
  }

  return `upi://pay?${searchParams.toString()}`;
}
