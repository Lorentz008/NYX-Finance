import crypto from "crypto";
import type { ExternalTxStatus } from "@prisma/client";
import { getCurrencyDecimals } from "@nyx/financial-core";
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
  CreateQrInput,
  CreateQrResult,
  FetchPaymentsResult,
  FetchPayoutsResult,
  NormalizedPaymentRecord,
  ProviderCollectionAdapter,
} from "../base/types";

function formatMinorToMajorDecimal(amountMinor: number, currency: string): string {
  const decimals = getCurrencyDecimals(currency);
  if (decimals === 0) return String(Math.trunc(amountMinor));
  const factor = 10 ** decimals;
  const whole = Math.floor(amountMinor / factor);
  const frac = String(amountMinor % factor).padStart(decimals, "0");
  return `${whole}.${frac}`;
}

function parseMajorDecimalToMinor(valueStr: string | undefined, currency: string): number {
  if (!valueStr) return 0;
  const decimals = getCurrencyDecimals(currency);
  const [w = "0", f = ""] = valueStr.trim().split(".");
  const factor = 10 ** decimals;
  return Number(w) * factor + Number(f.padEnd(decimals, "0").slice(0, decimals));
}

function mapPayPalOrderStatus(status: string): ExternalTxStatus {
  switch (status.toUpperCase()) {
    case "COMPLETED":
      return "SUCCESSFUL";
    case "APPROVED":
    case "PAYER_ACTION_REQUIRED":
    case "CREATED":
    case "SAVED":
      return "PENDING";
    case "VOIDED":
      return "CANCELLED";
    default:
      return "FAILED";
  }
}

export class PayPalCollectionAdapter implements ProviderCollectionAdapter {
  readonly providerName = "paypal";
  readonly isSimulated = false;
  readonly capabilities = getDefaultCapabilities("paypal");

  private readonly clientId: string;
  private readonly clientSecret: string;
  private readonly baseUrl: string;
  private readonly webhookSecret?: string | null;

  constructor(params: {
    clientId: string;
    clientSecret: string;
    sandbox?: boolean;
    webhookSecret?: string | null;
  }) {
    if (!params.clientId || !params.clientSecret) {
      throw new HttpError(
        400,
        "PAYPAL_CREDENTIALS_MISSING",
        "PayPal Client ID and Client Secret are required."
      );
    }
    this.clientId = params.clientId;
    this.clientSecret = params.clientSecret;
    this.baseUrl =
      params.sandbox === false
        ? "https://api-m.paypal.com"
        : "https://api-m.sandbox.paypal.com";
    this.webhookSecret = params.webhookSecret;
  }

  private async getAccessToken(): Promise<string> {
    const basic = Buffer.from(`${this.clientId}:${this.clientSecret}`).toString("base64");
    const res = await fetch(`${this.baseUrl}/v1/oauth2/token`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${basic}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: "grant_type=client_credentials",
      signal: AbortSignal.timeout(10_000),
    });
    const data = (await res.json().catch(() => ({}))) as {
      access_token?: string;
      error_description?: string;
    };
    if (!res.ok || !data.access_token) {
      logStructured("warn", "paypal_oauth_failed", { status: res.status });
      throw new HttpError(
        400,
        "PAYPAL_AUTH_FAILED",
        data.error_description || "PayPal OAuth2 authentication failed."
      );
    }
    return data.access_token;
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const token = await this.getAccessToken();
    const res = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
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
      const msg = typeof parsed.message === "string" ? parsed.message : undefined;
      throw new HttpError(
        res.status >= 500 ? 502 : 400,
        "PAYPAL_API_ERROR",
        msg || `PayPal API returned HTTP ${res.status}.`
      );
    }

    return parsed as T;
  }

  async createQrCode(input: CreateQrInput): Promise<CreateQrResult> {
    if (!input.checkoutUrl) {
      throw new HttpError(
        400,
        "UNSUPPORTED_NATIVE_QR",
        "PayPal QR wraps an order approval or Checkout URL."
      );
    }
    return {
      providerQrId: `pp_url_qr_${crypto.randomBytes(6).toString("hex")}`,
      status: "ACTIVE",
      qrPayload: input.checkoutUrl,
      providerShortUrl: input.checkoutUrl,
      isSimulated: false,
      rawData: { checkoutUrl: input.checkoutUrl },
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
        "PayPal Checkout Orders do not support arbitrary partial payments."
      );
    }
    const baseAppUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
    const returnUrl = input.callbackUrl || `${baseAppUrl}/dashboard/payments?paypal=return`;

    const order = await this.request<{
      id: string;
      status: string;
      links?: Array<{ href: string; rel: string }>;
    }>("/v2/checkout/orders", {
      method: "POST",
      body: JSON.stringify({
        intent: "CAPTURE",
        purchase_units: [
          {
            reference_id: input.referenceId || `nyx_${Date.now()}`,
            description: (input.description || input.title).slice(0, 127),
            amount: {
              currency_code: input.currency.toUpperCase(),
              value: formatMinorToMajorDecimal(input.amountMinor, input.currency),
            },
          },
        ],
        application_context: {
          return_url: returnUrl,
          cancel_url: `${baseAppUrl}/dashboard/payment-links`,
        },
      }),
    });

    const approveUrl =
      order.links?.find((l) => l.rel === "approve" || l.rel === "payer-action")?.href ||
      returnUrl;

    return {
      providerLinkId: order.id,
      providerUrl: approveUrl,
      status: "ACTIVE",
      isSimulated: false,
      rawData: order as unknown as Record<string, unknown>,
    };
  }

  async cancelPaymentLink(): Promise<{ cancelled: boolean }> {
    return { cancelled: true };
  }

  async createCheckoutSession(input: CreateCheckoutInput): Promise<CreateCheckoutResult> {
    const link = await this.createPaymentLink({
      title: input.description || "NYX PayPal Checkout",
      amountMinor: input.amountMinor,
      currency: input.currency,
      referenceId: input.referenceId,
      callbackUrl: input.successUrl,
    });
    return {
      providerSessionId: link.providerLinkId,
      checkoutUrl: link.providerUrl,
      status: "CREATED",
      isSimulated: false,
      rawData: link.rawData,
    };
  }

  async createRefund(input: CreateCollectionRefundInput): Promise<CreateCollectionRefundResult> {
    const data = await this.request<{ id: string; status: string }>(
      `/v2/payments/captures/${encodeURIComponent(input.providerPaymentId)}/refund`,
      {
        method: "POST",
        body: JSON.stringify({
          amount: {
            currency_code: input.currency.toUpperCase(),
            value: formatMinorToMajorDecimal(input.amountMinor, input.currency),
          },
          note_to_payer: input.reason?.slice(0, 255),
        }),
      }
    );

    return {
      providerRefundId: data.id,
      status:
        data.status === "COMPLETED"
          ? "PROCESSED"
          : data.status === "FAILED" || data.status === "CANCELLED"
            ? "FAILED"
            : "PENDING",
      isSimulated: false,
      rawData: data as unknown as Record<string, unknown>,
    };
  }

  async fetchPayments(cursor?: string | null): Promise<FetchPaymentsResult> {
    const end = new Date();
    const start = new Date(end.getTime() - 29 * 86_400_000);
    const page = cursor ? Number.parseInt(cursor, 10) || 1 : 1;
    const qs = new URLSearchParams({
      start_date: start.toISOString(),
      end_date: end.toISOString(),
      fields: "transaction_info",
      page_size: "50",
      page: String(page),
    });

    const data = await this.request<{
      total_pages?: number;
      transaction_details?: Array<{
        transaction_info?: {
          transaction_id: string;
          transaction_status?: string;
          transaction_initiation_date?: string;
          transaction_amount?: { currency_code: string; value: string };
          fee_amount?: { currency_code: string; value: string };
        };
      }>;
    }>(`/v1/reporting/transactions?${qs.toString()}`);

    const details = data.transaction_details || [];
    const items: NormalizedPaymentRecord[] = details
      .filter((d) => Boolean(d.transaction_info?.transaction_id))
      .map((d) => {
        const info = d.transaction_info!;
        const curr = (info.transaction_amount?.currency_code || "USD").toUpperCase();
        const grossMinor = Math.abs(
          parseMajorDecimalToMinor(info.transaction_amount?.value, curr)
        );
        const feeMinor = Math.abs(parseMajorDecimalToMinor(info.fee_amount?.value, curr));
        return {
          externalTransactionId: info.transaction_id,
          externalPaymentId: info.transaction_id,
          paymentMethod: "WALLET",
          grossAmountMinor: grossMinor,
          feeMinor,
          taxMinor: 0,
          netAmountMinor: Math.max(0, grossMinor - feeMinor),
          currency: curr,
          status: info.transaction_status === "S" ? "SUCCESSFUL" : "PENDING",
          transactionDate: info.transaction_initiation_date
            ? new Date(info.transaction_initiation_date)
            : new Date(),
          isSimulated: false,
          rawData: d as unknown as Record<string, unknown>,
        };
      });

    return {
      items,
      nextCursor: data.total_pages && page < data.total_pages ? String(page + 1) : null,
    };
  }

  async fetchPayouts(): Promise<FetchPayoutsResult> {
    return { items: [], nextCursor: null };
  }

  async verifyPayment(providerOrderId: string) {
    const order = await this.request<{
      id: string;
      status: string;
      purchase_units?: Array<{
        amount?: { currency_code: string; value: string };
        payments?: {
          captures?: Array<{
            id: string;
            status: string;
            amount?: { currency_code: string; value: string };
          }>;
        };
      }>;
      create_time?: string;
    }>(`/v2/checkout/orders/${encodeURIComponent(providerOrderId)}`);

    const capture = order.purchase_units?.[0]?.payments?.captures?.[0];
    const effectiveStatus = capture?.status || order.status || "";
    const status = mapPayPalOrderStatus(effectiveStatus);
    const amt = capture?.amount || order.purchase_units?.[0]?.amount;
    const curr = (amt?.currency_code || "USD").toUpperCase();
    const grossMinor = parseMajorDecimalToMinor(amt?.value, curr);

    return {
      verified: status === "SUCCESSFUL",
      status,
      record: {
        externalTransactionId: capture?.id || order.id,
        externalPaymentId: capture?.id || order.id,
        paymentMethod: "WALLET" as const,
        grossAmountMinor: grossMinor,
        feeMinor: 0,
        taxMinor: 0,
        netAmountMinor: grossMinor,
        currency: curr,
        status,
        transactionDate: order.create_time ? new Date(order.create_time) : new Date(),
        isSimulated: false,
        rawData: order as unknown as Record<string, unknown>,
      },
    };
  }

  async captureOrder(providerOrderId: string) {
    const existing = await this.verifyPayment(providerOrderId);
    if (existing.verified) {
      return existing;
    }

    const order = await this.request<{
      id: string;
      status: string;
      purchase_units?: Array<{
        amount?: { currency_code: string; value: string };
        payments?: {
          captures?: Array<{
            id: string;
            status: string;
            amount?: { currency_code: string; value: string };
          }>;
        };
      }>;
      create_time?: string;
    }>(`/v2/checkout/orders/${encodeURIComponent(providerOrderId)}/capture`, {
      method: "POST",
      body: JSON.stringify({}),
    });

    const capture = order.purchase_units?.[0]?.payments?.captures?.[0];
    const status = mapPayPalOrderStatus(capture?.status || order.status || "");
    const amt = capture?.amount || order.purchase_units?.[0]?.amount;
    const curr = (amt?.currency_code || "USD").toUpperCase();
    const grossMinor = parseMajorDecimalToMinor(amt?.value, curr);

    return {
      verified: status === "SUCCESSFUL",
      status,
      record: {
        externalTransactionId: capture?.id || order.id,
        externalPaymentId: capture?.id || order.id,
        paymentMethod: "WALLET" as const,
        grossAmountMinor: grossMinor,
        feeMinor: 0,
        taxMinor: 0,
        netAmountMinor: grossMinor,
        currency: curr,
        status,
        transactionDate: order.create_time ? new Date(order.create_time) : new Date(),
        isSimulated: false,
        rawData: order as unknown as Record<string, unknown>,
      },
    };
  }

  async verifyWebhookViaPayPalApi(params: {
    webhookId: string;
    transmissionId: string;
    transmissionTime: string;
    transmissionSig: string;
    certUrl: string;
    authAlgo: string;
    webhookEvent: Record<string, unknown>;
  }): Promise<boolean> {
    try {
      const result = await this.request<{ verification_status?: string }>(
        "/v1/notifications/verify-webhook-signature",
        {
          method: "POST",
          body: JSON.stringify({
            auth_algo: params.authAlgo,
            cert_url: params.certUrl,
            transmission_id: params.transmissionId,
            transmission_sig: params.transmissionSig,
            transmission_time: params.transmissionTime,
            webhook_id: params.webhookId,
            webhook_event: params.webhookEvent,
          }),
        }
      );
      return result.verification_status === "SUCCESS";
    } catch {
      return false;
    }
  }

  verifyWebhookSignature(rawBody: string, signatureHeader: string): boolean {
    if (!this.webhookSecret) return false;
    const expected = crypto
      .createHmac("sha256", this.webhookSecret)
      .update(rawBody, "utf8")
      .digest("hex");
    const sigBuf = Buffer.from(signatureHeader, "utf8");
    const expBuf = Buffer.from(expected, "utf8");
    return sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf);
  }

  async verifyCredentials() {
    try {
      await this.getAccessToken();
      return {
        valid: true,
        accountId: this.clientId.slice(0, 18),
        defaultCurrency: "USD",
      };
    } catch (err) {
      return {
        valid: false,
        error: err instanceof Error ? err.message : "PayPal credential check failed.",
      };
    }
  }
}
