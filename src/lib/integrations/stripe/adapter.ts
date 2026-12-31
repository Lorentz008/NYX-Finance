import crypto from "crypto";
import type { ExternalTxStatus } from "@prisma/client";
import { HttpError } from "@/lib/rbac";
import { logStructured } from "@/lib/audit";
import { getDefaultCapabilities } from "@/lib/integrations/capabilities";
import type {
  CreateCheckoutInput,
  CreateCheckoutResult,
  CreateCollectionRefundInput,
  CreateCollectionRefundResult,
  CreateConnectTransferInput,
  CreateLinkInput,
  CreateLinkResult,
  CreatePaymentIntentInput,
  CreateProviderPlanInput,
  CreateProviderSubscriptionInput,
  CreateQrInput,
  CreateQrResult,
  FetchPaymentsResult,
  FetchPayoutsResult,
  NormalizedPaymentRecord,
  NormalizedPayoutRecord,
  ProviderCollectionAdapter,
  SubmitDisputeEvidenceInput,
} from "../base/types";

const STRIPE_API = "https://api.stripe.com/v1";

export function verifyStripeWebhookSignature(params: {
  rawBody: string;
  signatureHeader: string;
  webhookSecret: string;
  toleranceSeconds?: number;
}): boolean {
  const parts = params.signatureHeader.split(",").map((s) => s.trim());
  const timestampStr = parts.find((p) => p.startsWith("t="))?.slice(2);
  const v1Sigs = parts.filter((p) => p.startsWith("v1=")).map((p) => p.slice(3));

  if (!timestampStr || v1Sigs.length === 0) return false;
  const timestamp = Number(timestampStr);
  if (!Number.isFinite(timestamp)) return false;

  const tolerance = params.toleranceSeconds ?? 300;
  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - timestamp) > tolerance) return false;

  const expected = crypto
    .createHmac("sha256", params.webhookSecret)
    .update(`${timestamp}.${params.rawBody}`, "utf8")
    .digest("hex");
  const expectedBuf = Buffer.from(expected, "utf8");

  return v1Sigs.some((sig) => {
    const sigBuf = Buffer.from(sig, "utf8");
    return sigBuf.length === expectedBuf.length && crypto.timingSafeEqual(sigBuf, expectedBuf);
  });
}

function mapStripeStatus(status: string, refunded?: boolean): ExternalTxStatus {
  if (refunded) return "REFUNDED";
  switch (status.toLowerCase()) {
    case "succeeded":
    case "complete":
    case "paid":
      return "SUCCESSFUL";
    case "processing":
      return "PROCESSING";
    case "requires_action":
    case "requires_payment_method":
    case "open":
    case "pending":
      return "PENDING";
    case "canceled":
    case "cancelled":
      return "CANCELLED";
    case "expired":
      return "EXPIRED";
    case "failed":
    default:
      return "FAILED";
  }
}

export class StripeCollectionAdapter implements ProviderCollectionAdapter {
  readonly providerName = "stripe";
  readonly isSimulated = false;
  readonly capabilities = getDefaultCapabilities("stripe");

  private readonly secretKey: string;
  private readonly webhookSecret?: string | null;

  constructor(params: { secretKey: string; webhookSecret?: string | null }) {
    if (!params.secretKey) {
      throw new HttpError(
        400,
        "STRIPE_CREDENTIALS_MISSING",
        "Stripe Secret or Restricted API key is required for this operation."
      );
    }
    this.secretKey = params.secretKey;
    this.webhookSecret = params.webhookSecret;
  }

  private async requestForm<T>(
    path: string,
    method: "GET" | "POST" | "DELETE" = "GET",
    params?: URLSearchParams,
    extraHeaders?: Record<string, string>
  ): Promise<T> {
    const res = await fetch(`${STRIPE_API}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${this.secretKey}`,
        ...(method === "POST" ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
        ...(extraHeaders || {}),
      },
      body: method === "POST" && params ? params.toString() : undefined,
      signal: AbortSignal.timeout(12_000),
    });

    const text = await res.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      parsed = { raw: text };
    }

    if (!res.ok) {
      const errObj = parsed.error as { message?: string; code?: string } | undefined;
      logStructured("warn", "stripe_collection_api_error", {
        path,
        status: res.status,
        code: errObj?.code,
      });
      throw new HttpError(
        res.status >= 500 ? 502 : 400,
        errObj?.code || "STRIPE_API_ERROR",
        errObj?.message || `Stripe API returned HTTP ${res.status}.`
      );
    }

    return parsed as T;
  }

  async createQrCode(input: CreateQrInput): Promise<CreateQrResult> {
    if (!input.checkoutUrl) {
      throw new HttpError(
        400,
        "UNSUPPORTED_NATIVE_QR",
        "Stripe does not support standalone UPI QR codes. Create a Stripe Checkout or Payment Link QR instead."
      );
    }
    return {
      providerQrId: `stripe_url_qr_${crypto.randomBytes(6).toString("hex")}`,
      status: "ACTIVE",
      qrPayload: input.checkoutUrl,
      providerShortUrl: input.checkoutUrl,
      isSimulated: false,
      rawData: {
        note: "Checkout URL QR wrapping verified Stripe session",
        checkoutUrl: input.checkoutUrl,
      },
    };
  }

  async closeQrCode(): Promise<{ closed: boolean }> {
    return { closed: true };
  }

  async createPaymentLink(input: CreateLinkInput): Promise<CreateLinkResult> {
    if (input.allowPartial) {
      throw new HttpError(
        400,
        "UNSUPPORTED_PARTIAL_PAYMENT",
        "Stripe Checkout / Payment Links do not support arbitrary partial payments."
      );
    }
    const baseAppUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
    const params = new URLSearchParams();
    params.set("mode", "payment");
    params.set("success_url", input.callbackUrl || `${baseAppUrl}/dashboard/payments?checkout=return`);
    params.set("cancel_url", `${baseAppUrl}/dashboard/payment-links`);
    params.set("line_items[0][price_data][currency]", input.currency.toLowerCase());
    params.set("line_items[0][price_data][unit_amount]", String(input.amountMinor));
    params.set("line_items[0][price_data][product_data][name]", input.title.slice(0, 120));
    params.set("line_items[0][quantity]", "1");
    if (input.description) {
      params.set("line_items[0][price_data][product_data][description]", input.description.slice(0, 250));
    }
    if (input.customerEmail) params.set("customer_email", input.customerEmail);
    if (input.referenceId) params.set("client_reference_id", input.referenceId);
    if (input.connectSplit) {
      params.set(
        "payment_intent_data[application_fee_amount]",
        String(input.connectSplit.applicationFeeMinor)
      );
      params.set(
        "payment_intent_data[transfer_data][destination]",
        input.connectSplit.destinationAccountId
      );
    }

    const session = await this.requestForm<{
      id: string;
      url: string;
      status: string;
    }>("/checkout/sessions", "POST", params);

    return {
      providerLinkId: session.id,
      providerUrl: session.url,
      status: "ACTIVE",
      isSimulated: false,
      rawData: session as unknown as Record<string, unknown>,
    };
  }

  async cancelPaymentLink(providerLinkId: string): Promise<{ cancelled: boolean }> {
    if (providerLinkId.startsWith("cs_")) {
      await this.requestForm(`/checkout/sessions/${providerLinkId}/expire`, "POST");
      return { cancelled: true };
    }
    const params = new URLSearchParams();
    params.set("active", "false");
    await this.requestForm(`/payment_links/${providerLinkId}`, "POST", params);
    return { cancelled: true };
  }

  async createCheckoutSession(input: CreateCheckoutInput): Promise<CreateCheckoutResult> {
    const params = new URLSearchParams();
    params.set("mode", "payment");
    params.set("success_url", input.successUrl);
    params.set("cancel_url", input.cancelUrl);
    params.set("line_items[0][price_data][currency]", input.currency.toLowerCase());
    params.set("line_items[0][price_data][unit_amount]", String(input.amountMinor));
    params.set(
      "line_items[0][price_data][product_data][name]",
      (input.description || "NYX Payment Request").slice(0, 120)
    );
    params.set("line_items[0][quantity]", "1");
    if (input.customerEmail) params.set("customer_email", input.customerEmail);
    if (input.referenceId) params.set("client_reference_id", input.referenceId);
    if (input.connectSplit) {
      params.set(
        "payment_intent_data[application_fee_amount]",
        String(input.connectSplit.applicationFeeMinor)
      );
      params.set(
        "payment_intent_data[transfer_data][destination]",
        input.connectSplit.destinationAccountId
      );
    }

    const session = await this.requestForm<{
      id: string;
      url: string;
      status: string;
    }>("/checkout/sessions", "POST", params);

    return {
      providerSessionId: session.id,
      checkoutUrl: session.url,
      status: "CREATED",
      isSimulated: false,
      rawData: session as unknown as Record<string, unknown>,
    };
  }

  async createPaymentIntent(input: CreatePaymentIntentInput) {
    const params = new URLSearchParams();
    params.set("amount", String(input.amountMinor));
    params.set("currency", input.currency.toLowerCase());
    params.set("automatic_payment_methods[enabled]", "true");
    if (input.description) params.set("description", input.description.slice(0, 250));
    if (input.customerEmail) params.set("receipt_email", input.customerEmail);
    if (input.referenceId) params.set("metadata[referenceId]", input.referenceId);
    if (input.metadata) {
      for (const [k, v] of Object.entries(input.metadata)) {
        params.set(`metadata[${k}]`, v);
      }
    }
    if (input.connectSplit) {
      params.set("application_fee_amount", String(input.connectSplit.applicationFeeMinor));
      params.set("transfer_data[destination]", input.connectSplit.destinationAccountId);
    }

    const pi = await this.requestForm<{
      id: string;
      client_secret: string;
      status: string;
    }>("/payment_intents", "POST", params);

    return {
      paymentIntentId: pi.id,
      clientSecret: pi.client_secret,
      status: pi.status,
      rawData: pi as unknown as Record<string, unknown>,
    };
  }

  async createPlan(input: CreateProviderPlanInput) {
    const params = new URLSearchParams();
    params.set("unit_amount", String(input.amountMinor));
    params.set("currency", input.currency.toLowerCase());
    params.set("recurring[interval]", input.interval === "ANNUAL" ? "year" : "month");
    if (input.interval === "QUARTERLY") {
      params.set("recurring[interval_count]", "3");
    }
    params.set("product_data[name]", input.name.slice(0, 120));

    const price = await this.requestForm<{ id: string }>("/prices", "POST", params);
    return {
      providerPlanId: price.id,
      rawData: price as unknown as Record<string, unknown>,
    };
  }

  async createSubscription(input: CreateProviderSubscriptionInput) {
    const baseAppUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
    const params = new URLSearchParams();
    params.set("mode", "subscription");
    params.set("success_url", `${baseAppUrl}/dashboard/subscriptions?checkout=success`);
    params.set("cancel_url", `${baseAppUrl}/dashboard/subscriptions?checkout=cancel`);
    params.set("line_items[0][price]", input.providerPlanId);
    params.set("line_items[0][quantity]", "1");
    if (input.customerEmail) params.set("customer_email", input.customerEmail);
    if (input.trialDays && input.trialDays > 0) {
      params.set("subscription_data[trial_period_days]", String(input.trialDays));
    }
    if (input.notes) {
      for (const [k, v] of Object.entries(input.notes)) {
        params.set(`metadata[${k}]`, v);
        params.set(`subscription_data[metadata][${k}]`, v);
      }
    }

    const session = await this.requestForm<{
      id: string;
      url: string;
      status: string;
      subscription?: string | null;
    }>("/checkout/sessions", "POST", params);

    return {
      providerSubscriptionId: session.subscription || session.id,
      shortUrl: session.url,
      status: session.status || "incomplete",
      rawData: session as unknown as Record<string, unknown>,
    };
  }

  async cancelSubscription(providerSubscriptionId: string) {
    if (providerSubscriptionId.startsWith("cs_")) {
      await this.requestForm(`/checkout/sessions/${providerSubscriptionId}/expire`, "POST");
      return { cancelled: true };
    }
    const res = await this.requestForm<{ status?: string }>(
      `/subscriptions/${providerSubscriptionId}`,
      "DELETE"
    );
    return { cancelled: res.status === "canceled" || true };
  }

  async createConnectTransfer(input: CreateConnectTransferInput) {
    const params = new URLSearchParams();
    params.set("amount", String(input.amountMinor));
    params.set("currency", input.currency.toLowerCase());
    params.set("destination", input.destinationAccountId);
    if (input.sourceTransactionId) {
      params.set("source_transaction", input.sourceTransactionId);
    }
    if (input.notes) {
      for (const [k, v] of Object.entries(input.notes)) {
        params.set(`metadata[${k}]`, v);
      }
    }

    const transfer = await this.requestForm<{ id: string; reversed?: boolean }>(
      "/transfers",
      "POST",
      params
    );
    return {
      transferId: transfer.id,
      status: transfer.reversed ? "REVERSED" : "PAID",
      rawData: transfer as unknown as Record<string, unknown>,
    };
  }

  async createRefund(input: CreateCollectionRefundInput): Promise<CreateCollectionRefundResult> {
    const params = new URLSearchParams();
    if (input.providerPaymentId.startsWith("pi_")) {
      params.set("payment_intent", input.providerPaymentId);
    } else {
      params.set("charge", input.providerPaymentId);
    }
    params.set("amount", String(input.amountMinor));
    if (input.reason) params.set("metadata[reason]", input.reason);

    const data = await this.requestForm<{ id: string; status: string }>(
      "/refunds",
      "POST",
      params,
      input.idempotencyKey ? { "Idempotency-Key": input.idempotencyKey } : undefined
    );
    return {
      providerRefundId: data.id,
      status:
        data.status === "succeeded"
          ? "PROCESSED"
          : data.status === "failed" || data.status === "canceled"
            ? "FAILED"
            : "PENDING",
      isSimulated: false,
      rawData: data as unknown as Record<string, unknown>,
    };
  }

  async fetchPayments(cursor?: string | null): Promise<FetchPaymentsResult> {
    const query = new URLSearchParams({ limit: "50" });
    if (cursor) query.set("starting_after", cursor);

    const data = await this.requestForm<{
      has_more: boolean;
      data: Array<{
        id: string;
        source?: string;
        type: string;
        amount: number;
        fee: number;
        net: number;
        currency: string;
        status: string;
        created: number;
        description?: string | null;
      }>;
    }>(`/balance_transactions?${query.toString()}`);

    const items: NormalizedPaymentRecord[] = data.data
      .filter((bt) => bt.type === "charge" || bt.type === "payment" || bt.type === "refund")
      .map((bt) => ({
        externalTransactionId: bt.id,
        externalPaymentId: bt.source || bt.id,
        paymentMethod: "CARD",
        grossAmountMinor: Math.abs(bt.amount),
        feeMinor: Math.max(0, bt.fee),
        taxMinor: 0,
        netAmountMinor: bt.net,
        currency: bt.currency.toUpperCase(),
        status: bt.type === "refund" ? "REFUNDED" : "SUCCESSFUL",
        transactionDate: new Date(bt.created * 1000),
        isSimulated: false,
        rawData: bt as unknown as Record<string, unknown>,
      }));

    const last = data.data[data.data.length - 1];
    return {
      items,
      nextCursor: data.has_more && last ? last.id : null,
    };
  }

  async fetchPayouts(cursor?: string | null): Promise<FetchPayoutsResult> {
    const query = new URLSearchParams({ limit: "50" });
    if (cursor) query.set("starting_after", cursor);

    const data = await this.requestForm<{
      has_more: boolean;
      data: Array<{
        id: string;
        amount: number;
        currency: string;
        status: string;
        created: number;
        arrival_date?: number;
      }>;
    }>(`/payouts?${query.toString()}`);

    const items: NormalizedPayoutRecord[] = data.data.map((p) => {
      const completed = p.status.toLowerCase() === "paid";
      return {
        externalPayoutId: p.id,
        grossAmountMinor: p.amount,
        feeMinor: 0,
        taxMinor: 0,
        refundDeductionMinor: 0,
        adjustmentMinor: 0,
        netAmountMinor: p.amount,
        currency: p.currency.toUpperCase(),
        payoutStatus: p.status.toUpperCase(),
        settlementStage: completed ? "SETTLEMENT_COMPLETED" : "SETTLEMENT_INITIATED",
        initiatedAt: new Date(p.created * 1000),
        expectedArrivalDate: p.arrival_date ? new Date(p.arrival_date * 1000) : undefined,
        actualArrivalDate: completed && p.arrival_date ? new Date(p.arrival_date * 1000) : undefined,
        isSimulated: false,
        rawData: p as unknown as Record<string, unknown>,
      };
    });

    const last = data.data[data.data.length - 1];
    return {
      items,
      nextCursor: data.has_more && last ? last.id : null,
    };
  }

  async verifyPayment(providerPaymentId: string) {
    const path = providerPaymentId.startsWith("cs_")
      ? `/checkout/sessions/${providerPaymentId}`
      : `/payment_intents/${providerPaymentId}`;
    const res = await this.requestForm<{
      id: string;
      status: string;
      payment_status?: string;
      amount?: number;
      amount_total?: number;
      currency?: string;
      created?: number;
    }>(path);

    const effectiveStatus = mapStripeStatus(res.payment_status || res.status || "pending");
    const gross = res.amount ?? res.amount_total ?? 0;

    return {
      verified: effectiveStatus === "SUCCESSFUL",
      status: effectiveStatus,
      record: {
        externalTransactionId: res.id,
        externalPaymentId: res.id,
        paymentMethod: "CARD",
        grossAmountMinor: gross,
        feeMinor: 0,
        taxMinor: 0,
        netAmountMinor: gross,
        currency: (res.currency || "usd").toUpperCase(),
        status: effectiveStatus,
        transactionDate: res.created ? new Date(res.created * 1000) : new Date(),
        isSimulated: false,
        rawData: res as unknown as Record<string, unknown>,
      },
    };
  }

  verifyWebhookSignature(rawBody: string, signatureHeader: string): boolean {
    if (!this.webhookSecret) return false;
    return verifyStripeWebhookSignature({
      rawBody,
      signatureHeader,
      webhookSecret: this.webhookSecret,
    });
  }

  async submitDisputeEvidence(input: SubmitDisputeEvidenceInput) {
    const params = new URLSearchParams();
    params.set("evidence[uncategorized_text]", input.evidenceSummary.slice(0, 4000));
    if (input.customerName) params.set("evidence[customer_name]", input.customerName);
    if (input.customerEmail) params.set("evidence[customer_email_address]", input.customerEmail);
    params.set("submit", "true");

    const data = await this.requestForm<{ id: string; status: string }>(
      `/disputes/${encodeURIComponent(input.providerDisputeId)}`,
      "POST",
      params
    );

    return {
      submitted: true,
      providerStatus: data.status || "under_review",
      rawData: data as unknown as Record<string, unknown>,
    };
  }

  async verifyCredentials() {
    try {
      const account = await this.requestForm<{
        id: string;
        country?: string;
        default_currency?: string;
        business_profile?: { name?: string | null };
        settings?: { dashboard?: { display_name?: string | null } };
      }>("/account");
      return {
        valid: true,
        accountId: account.id,
        accountName:
          account.business_profile?.name ||
          account.settings?.dashboard?.display_name ||
          undefined,
        country: account.country?.toUpperCase(),
        defaultCurrency: account.default_currency?.toUpperCase(),
      };
    } catch (acctErr) {
      // Restricted Stripe keys (rk_live_ / rk_test_) may allow Balance/Payments without /v1/account
      if (this.secretKey.startsWith("rk_")) {
        try {
          await this.requestForm<{ object: string }>("/balance");
          return { valid: true };
        } catch (balErr) {
          return {
            valid: false,
            error: balErr instanceof Error ? balErr.message : "Stripe key verification failed.",
          };
        }
      }
      return {
        valid: false,
        error: acctErr instanceof Error ? acctErr.message : "Stripe key verification failed.",
      };
    }
  }
}
