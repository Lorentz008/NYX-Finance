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
  CreateLinkInput,
  CreateLinkResult,
  CreateProviderPlanInput,
  CreateProviderSubscriptionInput,
  CreateQrInput,
  CreateQrResult,
  CreateRouteTransferInput,
  FetchPaymentsResult,
  FetchPayoutsResult,
  NormalizedPaymentRecord,
  NormalizedPayoutRecord,
  ProviderCollectionAdapter,
  SubmitDisputeEvidenceInput,
} from "../base/types";

const RAZORPAY_API = "https://api.razorpay.com/v1";

function mapRazorpayTxStatus(status: string): ExternalTxStatus {
  switch (status.toLowerCase()) {
    case "captured":
      return "SUCCESSFUL";
    case "authorized":
      return "PENDING";
    case "refunded":
      return "REFUNDED";
    case "failed":
      return "FAILED";
    case "created":
    default:
      return "CREATED";
  }
}

export class RazorpayCollectionAdapter implements ProviderCollectionAdapter {
  readonly providerName = "razorpay";
  readonly isSimulated = false;
  readonly capabilities = getDefaultCapabilities("razorpay");

  private readonly authHeader: string;
  private readonly keyId: string;
  private readonly webhookSecret?: string | null;

  constructor(params: {
    keyId: string;
    keySecret: string;
    webhookSecret?: string | null;
  }) {
    if (!params.keyId || !params.keySecret) {
      throw new HttpError(
        400,
        "RAZORPAY_CREDENTIALS_MISSING",
        "Razorpay Key ID and Key Secret are required for this operation."
      );
    }
    this.keyId = params.keyId;
    this.webhookSecret = params.webhookSecret;
    this.authHeader = `Basic ${Buffer.from(`${params.keyId}:${params.keySecret}`).toString("base64")}`;
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const res = await fetch(`${RAZORPAY_API}${path}`, {
      ...init,
      headers: {
        Authorization: this.authHeader,
        "Content-Type": "application/json",
        ...(init.headers || {}),
      },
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
      const errObj = parsed.error as { description?: string; code?: string } | undefined;
      logStructured("warn", "razorpay_collection_api_error", {
        path,
        status: res.status,
        code: errObj?.code,
      });
      throw new HttpError(
        res.status >= 500 ? 502 : 400,
        errObj?.code || "RAZORPAY_API_ERROR",
        errObj?.description || `Razorpay API returned HTTP ${res.status}.`
      );
    }

    return parsed as T;
  }

  async createQrCode(input: CreateQrInput): Promise<CreateQrResult> {
    if (input.currency.toUpperCase() !== "INR") {
      throw new HttpError(
        400,
        "UNSUPPORTED_QR_CURRENCY",
        "Razorpay UPI QR codes support INR only."
      );
    }

    const fixedAmount =
      input.qrType === "FIXED_AMOUNT" ||
      input.qrType === "INVOICE_LINKED" ||
      input.qrType === "ORDER_LINKED" ||
      Boolean(input.amountMinor);

    const payload: Record<string, unknown> = {
      type: "upi_qr",
      name: input.title.slice(0, 80),
      usage: input.usageMode === "SINGLE_USE" ? "single_use" : "multiple_use",
      fixed_amount: fixedAmount,
      description: (input.description || input.title).slice(0, 255),
    };

    if (fixedAmount && input.amountMinor) {
      payload.payment_amount = input.amountMinor;
    }
    if (input.expiresAt) {
      payload.close_by = Math.floor(input.expiresAt.getTime() / 1000);
    }
    if (input.referenceId) {
      payload.notes = { nyx_reference: input.referenceId };
    }

    const data = await this.request<{
      id: string;
      status: string;
      image_url?: string;
    }>("/qr_codes", {
      method: "POST",
      body: JSON.stringify(payload),
    });

    return {
      providerQrId: data.id,
      status: data.status === "closed" ? "CLOSED" : "ACTIVE",
      qrImageUrl: data.image_url,
      isSimulated: false,
      rawData: data as unknown as Record<string, unknown>,
    };
  }

  async closeQrCode(providerQrId: string): Promise<{ closed: boolean }> {
    const data = await this.request<{ status?: string }>(`/qr_codes/${providerQrId}/close`, {
      method: "POST",
    });
    return { closed: data.status === "closed" };
  }

  async createPaymentLink(input: CreateLinkInput): Promise<CreateLinkResult> {
    const payload: Record<string, unknown> = {
      amount: input.amountMinor,
      currency: input.currency.toUpperCase(),
      accept_partial: Boolean(input.allowPartial),
      description: (input.description || input.title).slice(0, 200),
      reference_id: input.referenceId,
      customer:
        input.customerName || input.customerEmail || input.customerPhone
          ? {
              name: input.customerName || undefined,
              email: input.customerEmail || undefined,
              contact: input.customerPhone || undefined,
            }
          : undefined,
      expire_by: input.expiresAt ? Math.floor(input.expiresAt.getTime() / 1000) : undefined,
      callback_url: input.callbackUrl,
    };

    const data = await this.request<{
      id: string;
      short_url: string;
      status: string;
    }>("/payment_links", {
      method: "POST",
      body: JSON.stringify(payload),
    });

    return {
      providerLinkId: data.id,
      providerUrl: data.short_url,
      status:
        data.status === "paid"
          ? "PAID"
          : data.status === "partially_paid"
            ? "PARTIALLY_PAID"
            : data.status === "cancelled"
              ? "CANCELLED"
              : "ACTIVE",
      isSimulated: false,
      rawData: data as unknown as Record<string, unknown>,
    };
  }

  async cancelPaymentLink(providerLinkId: string): Promise<{ cancelled: boolean }> {
    const data = await this.request<{ status?: string }>(
      `/payment_links/${providerLinkId}/cancel`,
      { method: "POST" }
    );
    return { cancelled: data.status === "cancelled" };
  }

  async createCheckoutSession(input: CreateCheckoutInput): Promise<CreateCheckoutResult> {
    const orderPayload: Record<string, unknown> = {
      amount: input.amountMinor,
      currency: input.currency.toUpperCase(),
      receipt: (input.referenceId || `nyx_${Date.now()}`).slice(0, 40),
      notes: input.description ? { description: input.description } : undefined,
    };
    if (input.transfers && input.transfers.length > 0) {
      orderPayload.transfers = input.transfers.map((t) => ({
        account: t.account,
        amount: t.amount,
        currency: t.currency.toUpperCase(),
        on_hold: t.on_hold ? 1 : 0,
        notes: t.notes,
      }));
    }

    const order = await this.request<{
      id: string;
      amount: number;
      currency: string;
      status: string;
    }>("/orders", {
      method: "POST",
      body: JSON.stringify(orderPayload),
    });

    return {
      providerSessionId: order.id,
      checkoutUrl: input.successUrl,
      status: "CREATED",
      isSimulated: false,
      rawData: {
        ...(order as unknown as Record<string, unknown>),
        razorpayKeyId: this.keyId,
      },
    };
  }

  async createPlan(input: CreateProviderPlanInput) {
    const period = input.interval === "ANNUAL" ? "yearly" : "monthly";
    const intervalCount = input.interval === "QUARTERLY" ? 3 : 1;

    const data = await this.request<{ id: string }>("/plans", {
      method: "POST",
      body: JSON.stringify({
        period,
        interval: intervalCount,
        item: {
          name: input.name.slice(0, 100),
          amount: input.amountMinor,
          currency: input.currency.toUpperCase(),
          description: (input.description || input.name).slice(0, 255),
        },
      }),
    });

    return {
      providerPlanId: data.id,
      rawData: data as unknown as Record<string, unknown>,
    };
  }

  async createSubscription(input: CreateProviderSubscriptionInput) {
    const startAt =
      input.trialDays && input.trialDays > 0
        ? Math.floor(Date.now() / 1000) + input.trialDays * 86_400
        : undefined;

    const data = await this.request<{
      id: string;
      status: string;
      short_url?: string;
    }>("/subscriptions", {
      method: "POST",
      body: JSON.stringify({
        plan_id: input.providerPlanId,
        total_count: input.totalCount ?? 120,
        customer_notify: 1,
        ...(startAt ? { start_at: startAt } : {}),
        ...(input.customerEmail || input.customerPhone
          ? {
              notify_info: {
                ...(input.customerEmail ? { notify_email: input.customerEmail } : {}),
                ...(input.customerPhone ? { notify_phone: input.customerPhone } : {}),
              },
            }
          : {}),
        ...(input.notes ? { notes: input.notes } : {}),
      }),
    });

    return {
      providerSubscriptionId: data.id,
      shortUrl: data.short_url,
      status: data.status,
      rawData: data as unknown as Record<string, unknown>,
    };
  }

  async cancelSubscription(providerSubscriptionId: string) {
    const data = await this.request<{ status?: string }>(
      `/subscriptions/${providerSubscriptionId}/cancel`,
      {
        method: "POST",
        body: JSON.stringify({ cancel_at_cycle_end: 0 }),
      }
    );
    return { cancelled: data.status === "cancelled" };
  }

  async createRouteTransfer(input: CreateRouteTransferInput) {
    const data = await this.request<{
      items?: Array<{ id: string; status: string }>;
      id?: string;
      status?: string;
    }>(`/payments/${input.providerPaymentId}/transfers`, {
      method: "POST",
      body: JSON.stringify({
        transfers: [
          {
            account: input.linkedAccountId,
            amount: input.amountMinor,
            currency: input.currency.toUpperCase(),
            on_hold: input.onHold ? 1 : 0,
            ...(input.notes ? { notes: input.notes } : {}),
          },
        ],
      }),
    });

    const first = data.items?.[0];
    return {
      transferId: first?.id || data.id || `trf_${Date.now()}`,
      status: (first?.status || data.status || "created").toUpperCase(),
      rawData: data as unknown as Record<string, unknown>,
    };
  }

  async createRefund(input: CreateCollectionRefundInput): Promise<CreateCollectionRefundResult> {
    const data = await this.request<{ id: string; status: string }>(
      `/payments/${input.providerPaymentId}/refund`,
      {
        method: "POST",
        body: JSON.stringify({
          amount: input.amountMinor,
          speed: input.speed === "instant" ? "optimum" : "normal",
          notes: input.reason ? { reason: input.reason } : undefined,
        }),
      }
    );
    return {
      providerRefundId: data.id,
      status:
        data.status === "processed"
          ? "PROCESSED"
          : data.status === "failed"
            ? "FAILED"
            : "PENDING",
      isSimulated: false,
      rawData: data as unknown as Record<string, unknown>,
    };
  }

  async fetchPayments(cursor?: string | null): Promise<FetchPaymentsResult> {
    const skip = cursor ? Number.parseInt(cursor, 10) || 0 : 0;
    const count = 50;
    const data = await this.request<{
      items?: Array<{
        id: string;
        order_id?: string | null;
        amount: number;
        fee?: number | null;
        tax?: number | null;
        currency: string;
        status: string;
        method?: string;
        email?: string;
        created_at: number;
      }>;
    }>(`/payments?count=${count}&skip=${skip}`);

    const rawItems = data.items ?? [];
    const items: NormalizedPaymentRecord[] = rawItems.map((p) => {
      const fee = p.fee ?? 0;
      const tax = p.tax ?? 0;
      return {
        externalTransactionId: p.id,
        externalPaymentId: p.id,
        externalOrderId: p.order_id || undefined,
        paymentMethod: (p.method || "OTHER").toUpperCase(),
        grossAmountMinor: p.amount,
        feeMinor: fee,
        taxMinor: tax,
        netAmountMinor: p.amount - fee,
        currency: p.currency.toUpperCase(),
        status: mapRazorpayTxStatus(p.status),
        transactionDate: new Date(p.created_at * 1000),
        customerEmail: p.email || undefined,
        isSimulated: false,
        rawData: p as unknown as Record<string, unknown>,
      };
    });

    return {
      items,
      nextCursor: rawItems.length === count ? String(skip + count) : null,
    };
  }

  async fetchPayouts(cursor?: string | null): Promise<FetchPayoutsResult> {
    const skip = cursor ? Number.parseInt(cursor, 10) || 0 : 0;
    const count = 50;
    const data = await this.request<{
      items?: Array<{
        id: string;
        amount: number;
        fees?: number;
        tax?: number;
        status: string;
        utr?: string | null;
        created_at: number;
      }>;
    }>(`/settlements?count=${count}&skip=${skip}`);

    const rawItems = data.items ?? [];
    const items: NormalizedPayoutRecord[] = rawItems.map((s) => {
      const fee = s.fees ?? 0;
      const tax = s.tax ?? 0;
      const completed = s.status.toLowerCase() === "processed";
      return {
        externalPayoutId: s.id,
        grossAmountMinor: s.amount + fee + tax,
        feeMinor: fee,
        taxMinor: tax,
        refundDeductionMinor: 0,
        adjustmentMinor: 0,
        netAmountMinor: s.amount,
        currency: "INR",
        payoutStatus: s.status.toUpperCase(),
        settlementStage: completed ? "SETTLEMENT_COMPLETED" : "SETTLEMENT_INITIATED",
        initiatedAt: new Date(s.created_at * 1000),
        actualArrivalDate: completed ? new Date(s.created_at * 1000) : undefined,
        bankReference: s.utr || undefined,
        isSimulated: false,
        rawData: s as unknown as Record<string, unknown>,
      };
    });

    return {
      items,
      nextCursor: rawItems.length === count ? String(skip + count) : null,
    };
  }

  async verifyPayment(providerPaymentId: string) {
    const p = await this.request<{
      id: string;
      order_id?: string | null;
      amount: number;
      fee?: number | null;
      tax?: number | null;
      currency: string;
      status: string;
      method?: string;
      email?: string;
      created_at: number;
    }>(`/payments/${providerPaymentId}`);

    const mapped = mapRazorpayTxStatus(p.status);
    const fee = p.fee ?? 0;
    return {
      verified: mapped === "SUCCESSFUL",
      status: mapped,
      record: {
        externalTransactionId: p.id,
        externalPaymentId: p.id,
        externalOrderId: p.order_id || undefined,
        paymentMethod: (p.method || "OTHER").toUpperCase(),
        grossAmountMinor: p.amount,
        feeMinor: fee,
        taxMinor: p.tax ?? 0,
        netAmountMinor: p.amount - fee,
        currency: p.currency.toUpperCase(),
        status: mapped,
        transactionDate: new Date(p.created_at * 1000),
        customerEmail: p.email || undefined,
        isSimulated: false,
        rawData: p as unknown as Record<string, unknown>,
      },
    };
  }

  verifyWebhookSignature(rawBody: string, signatureHeader: string): boolean {
    if (!this.webhookSecret) return false;
    const expected = crypto
      .createHmac("sha256", this.webhookSecret)
      .update(rawBody, "utf8")
      .digest("hex");
    const sigBuf = Buffer.from(signatureHeader, "utf8");
    const expBuf = Buffer.from(expected, "utf8");
    if (sigBuf.length !== expBuf.length) return false;
    return crypto.timingSafeEqual(sigBuf, expBuf);
  }

  async createVirtualAccount(input: {
    customerName?: string;
    description: string;
    referenceId?: string;
    closeByUnix?: number;
    amountMinor?: number;
  }) {
    const data = await this.request<{
      id: string;
      name: string;
      status: string;
      receivers?: Array<{
        id: string;
        entity: string;
        name?: string;
        account_number?: string;
        ifsc?: string;
        bank_name?: string;
        address?: string;
      }>;
    }>("/virtual_accounts", {
      method: "POST",
      body: JSON.stringify({
        receivers: { types: ["bank_account", "vpa"] },
        description: input.description.slice(0, 200),
        ...(input.closeByUnix ? { close_by: input.closeByUnix } : {}),
        ...(input.amountMinor ? { amount_expected: input.amountMinor } : {}),
        notes: {
          source: "nyx_finance",
          ...(input.customerName ? { customer_name: input.customerName } : {}),
          ...(input.referenceId ? { nyx_short_code: input.referenceId } : {}),
        },
      }),
    });

    const bankReceiver = data.receivers?.find((r) => r.entity === "bank_account");
    const vpaReceiver = data.receivers?.find((r) => r.entity === "vpa");
    return {
      virtualAccountId: data.id,
      status: data.status,
      bankAccount: bankReceiver
        ? {
            accountNumber: bankReceiver.account_number || "",
            ifsc: bankReceiver.ifsc || "",
            bankName: bankReceiver.bank_name || "Razorpay Virtual Account",
            beneficiaryName: bankReceiver.name || input.customerName || "Merchant",
          }
        : null,
      vpaAddress: vpaReceiver?.address || null,
      rawData: data as unknown as Record<string, unknown>,
    };
  }

  async submitDisputeEvidence(input: SubmitDisputeEvidenceInput) {
    const data = await this.request<{ id: string; status: string }>(
      `/disputes/${encodeURIComponent(input.providerDisputeId)}/contest`,
      {
        method: "POST",
        body: JSON.stringify({
          summary: input.evidenceSummary.slice(0, 2000),
          action: "submit",
        }),
      }
    );
    return {
      submitted: true,
      providerStatus: data.status || "under_review",
      rawData: data as unknown as Record<string, unknown>,
    };
  }

  async verifyCredentials() {
    try {
      await this.request<{ entity: string; count: number }>("/payments?count=1");
      return {
        valid: true,
        accountId: this.keyId,
        country: "IN",
        defaultCurrency: "INR",
      };
    } catch (err) {
      return {
        valid: false,
        error: err instanceof Error ? err.message : "Razorpay key verification failed.",
      };
    }
  }
}
