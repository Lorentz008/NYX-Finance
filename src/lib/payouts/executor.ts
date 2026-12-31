import { decryptJson } from "@/lib/security/encryption";
import { HttpError } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import type { DecryptedProviderCredentials } from "@/lib/integrations/base/types";

export interface LivePayoutExecutionInput {
  organizationId: string;
  rail: "RAZORPAYX" | "STRIPE";
  providerConnectionId?: string | null;
  amountMinor: number;
  currency: string;
  mode: "IMPS" | "NEFT" | "RTGS" | "UPI";
  purpose: string;
  beneficiary: {
    id: string;
    name: string;
    email?: string | null;
    phone?: string | null;
    accountType: "BANK_ACCOUNT" | "UPI_VPA";
    accountMask: string;
    ifscCode?: string | null;
  };
  razorpayxAccountNumber?: string;
  razorpayxFundAccountId?: string;
  accountNumberOrVpa?: string;
  stripeDestinationAccountId?: string;
  idempotencyKey?: string | null;
}

export interface LivePayoutExecutionResult {
  provider: "razorpayx" | "stripe";
  providerPayoutId: string;
  utr: string | null;
  status: "QUEUED" | "PROCESSING" | "PROCESSED" | "FAILED";
  feeMinor: number;
  failureReason: string | null;
  isSimulated: false;
}

function resolveRazorpayAuthHeader(creds?: DecryptedProviderCredentials | null): string | null {
  const keyId = creds?.apiKeyId?.trim() || process.env.RAZORPAY_KEY_ID?.trim();
  const keySecret = creds?.apiSecret?.trim() || process.env.RAZORPAY_KEY_SECRET?.trim();
  if (!keyId || !keySecret) return null;
  return `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString("base64")}`;
}

export async function executeLiveVendorPayout(
  input: LivePayoutExecutionInput,
  fetchImpl: typeof fetch = fetch
): Promise<LivePayoutExecutionResult> {
  if (input.rail === "STRIPE") {
    let secretKey = process.env.STRIPE_SECRET_KEY?.trim() || "";
    if (input.providerConnectionId) {
      const conn = await prisma.providerConnection.findFirst({
        where: {
          id: input.providerConnectionId,
          organizationId: input.organizationId,
          provider: "STRIPE",
          connectionStatus: { not: "DISCONNECTED" },
        },
      });
      if (conn?.encryptedCredentials) {
        const creds = decryptJson<DecryptedProviderCredentials>(conn.encryptedCredentials);
        secretKey = creds.apiSecret?.trim() || secretKey;
      }
    }

    if (!secretKey) {
      throw new HttpError(
        400,
        "STRIPE_PAYOUT_CREDENTIALS_MISSING",
        "Connect a Stripe account or configure STRIPE_SECRET_KEY before initiating live Stripe payouts."
      );
    }

    const headers: Record<string, string> = {
      Authorization: `Bearer ${secretKey}`,
      "Content-Type": "application/x-www-form-urlencoded",
    };
    if (input.idempotencyKey) {
      headers["Idempotency-Key"] = `nyx_payout_${input.idempotencyKey}`;
    }

    // Transfer to connected vendor/campus Stripe account if provided, else initiate standard bank payout
    const isTransfer = Boolean(input.stripeDestinationAccountId?.trim());
    const endpoint = isTransfer
      ? "https://api.stripe.com/v1/transfers"
      : "https://api.stripe.com/v1/payouts";

    const form = new URLSearchParams();
    form.set("amount", String(input.amountMinor));
    form.set("currency", input.currency.toLowerCase());
    form.set("description", `NYX Payout (${input.purpose}) to ${input.beneficiary.name}`);
    form.set("metadata[nyxOrgId]", input.organizationId);
    form.set("metadata[beneficiaryId]", input.beneficiary.id);
    if (isTransfer) {
      form.set("destination", input.stripeDestinationAccountId!.trim());
    }

    const res = await fetchImpl(endpoint, {
      method: "POST",
      headers,
      body: form.toString(),
      signal: AbortSignal.timeout(12_000),
    });

    const data = (await res.json().catch(() => ({}))) as {
      id?: string;
      status?: string;
      balance_transaction?: string;
      failure_message?: string;
      error?: { message?: string };
    };

    if (!res.ok || !data.id) {
      throw new HttpError(
        400,
        "STRIPE_PAYOUT_FAILED",
        data.error?.message || `Stripe returned HTTP ${res.status} while creating payout.`
      );
    }

    const mappedStatus: LivePayoutExecutionResult["status"] =
      data.status === "failed" || data.status === "canceled"
        ? "FAILED"
        : data.status === "paid" || isTransfer
          ? "PROCESSED"
          : "PROCESSING";

    return {
      provider: "stripe",
      providerPayoutId: data.id,
      utr: data.id,
      status: mappedStatus,
      feeMinor: 0,
      failureReason: data.failure_message || null,
      isSimulated: false,
    };
  }

  // RazorpayX Live Payout flow
  let creds: DecryptedProviderCredentials | null = null;
  if (input.providerConnectionId) {
    const conn = await prisma.providerConnection.findFirst({
      where: {
        id: input.providerConnectionId,
        organizationId: input.organizationId,
        provider: "RAZORPAY",
        connectionStatus: { not: "DISCONNECTED" },
      },
    });
    if (conn?.encryptedCredentials) {
      creds = decryptJson<DecryptedProviderCredentials>(conn.encryptedCredentials);
    }
  }

  const authHeader = resolveRazorpayAuthHeader(creds);
  const accountNumber =
    input.razorpayxAccountNumber?.trim() || process.env.RAZORPAYX_ACCOUNT_NUMBER?.trim();
  if (!authHeader || !accountNumber) {
    throw new HttpError(
      400,
      "RAZORPAYX_CONFIG_MISSING",
      "RazorpayX requires connected Razorpay keys and a RazorpayX Business Account Number."
    );
  }

  let fundAccountId = input.razorpayxFundAccountId?.trim() || "";
  if (!fundAccountId) {
    const rawTarget = input.accountNumberOrVpa?.trim();
    if (!rawTarget) {
      throw new HttpError(
        400,
        "RAZORPAYX_FUND_ACCOUNT_REQUIRED",
        "Provide either a RazorpayX Fund Account ID (fa_...) or full account number / UPI VPA for this disbursement."
      );
    }

    const contactRes = await fetchImpl("https://api.razorpay.com/v1/contacts", {
      method: "POST",
      headers: { Authorization: authHeader, "Content-Type": "application/json" },
      body: JSON.stringify({
        name: input.beneficiary.name,
        email: input.beneficiary.email || undefined,
        contact: input.beneficiary.phone || undefined,
        type: "vendor",
        reference_id: input.beneficiary.id,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const contactJson = (await contactRes.json().catch(() => ({}))) as {
      id?: string;
      error?: { description?: string };
    };
    if (!contactRes.ok || !contactJson.id) {
      throw new HttpError(
        400,
        "RAZORPAYX_CONTACT_FAILED",
        contactJson.error?.description || "Could not create RazorpayX contact."
      );
    }

    const faBody =
      input.beneficiary.accountType === "UPI_VPA"
        ? {
            contact_id: contactJson.id,
            account_type: "vpa",
            vpa: { address: rawTarget },
          }
        : {
            contact_id: contactJson.id,
            account_type: "bank_account",
            bank_account: {
              name: input.beneficiary.name,
              ifsc: input.beneficiary.ifscCode || "",
              account_number: rawTarget,
            },
          };

    const faRes = await fetchImpl("https://api.razorpay.com/v1/fund_accounts", {
      method: "POST",
      headers: { Authorization: authHeader, "Content-Type": "application/json" },
      body: JSON.stringify(faBody),
      signal: AbortSignal.timeout(10_000),
    });
    const faJson = (await faRes.json().catch(() => ({}))) as {
      id?: string;
      error?: { description?: string };
    };
    if (!faRes.ok || !faJson.id) {
      throw new HttpError(
        400,
        "RAZORPAYX_FUND_ACCOUNT_FAILED",
        faJson.error?.description || "Could not register RazorpayX fund account."
      );
    }
    fundAccountId = faJson.id;
  }

  const payoutHeaders: Record<string, string> = {
    Authorization: authHeader,
    "Content-Type": "application/json",
  };
  if (input.idempotencyKey) {
    payoutHeaders["X-Payout-Idempotency"] = input.idempotencyKey;
  }

  const rpxRes = await fetchImpl("https://api.razorpay.com/v1/payouts", {
    method: "POST",
    headers: payoutHeaders,
    body: JSON.stringify({
      account_number: accountNumber,
      fund_account_id: fundAccountId,
      amount: input.amountMinor,
      currency: input.currency.toUpperCase(),
      mode: input.mode,
      purpose: input.purpose,
      queue_if_low_balance: true,
      reference_id: input.idempotencyKey || `nyx_${Date.now()}`,
    }),
    signal: AbortSignal.timeout(12_000),
  });

  const rpxJson = (await rpxRes.json().catch(() => ({}))) as {
    id?: string;
    status?: string;
    utr?: string | null;
    fees?: number;
    failure_reason?: string | null;
    error?: { description?: string };
  };

  if (!rpxRes.ok || !rpxJson.id) {
    throw new HttpError(
      400,
      "RAZORPAYX_PAYOUT_FAILED",
      rpxJson.error?.description || `RazorpayX returned HTTP ${rpxRes.status}.`
    );
  }

  const statusUpper = (rpxJson.status || "").toLowerCase();
  const mappedStatus: LivePayoutExecutionResult["status"] =
    statusUpper === "processed"
      ? "PROCESSED"
      : statusUpper === "rejected" || statusUpper === "cancelled" || statusUpper === "reversed"
        ? "FAILED"
        : statusUpper === "processing"
          ? "PROCESSING"
          : "QUEUED";

  return {
    provider: "razorpayx",
    providerPayoutId: rpxJson.id,
    utr: rpxJson.utr || rpxJson.id,
    status: mappedStatus,
    feeMinor: typeof rpxJson.fees === "number" ? rpxJson.fees : input.mode === "UPI" ? 0 : 500,
    failureReason: rpxJson.failure_reason || null,
    isSimulated: false,
  };
}
