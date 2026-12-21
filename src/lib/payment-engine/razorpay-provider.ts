import crypto from "crypto";
import type { PaymentStatus } from "@prisma/client";
import { HttpError } from "@/lib/rbac";
import { logStructured } from "@/lib/audit";
import type {
  PaymentProviderAdapter,
  ProviderCreateOrderInput,
  ProviderInitiatePaymentInput,
  ProviderOrderResult,
  ProviderPaymentResult,
  ProviderRefundInput,
  ProviderRefundResult,
} from "./types";

const RAZORPAY_API_BASE = "https://api.razorpay.com/v1";

function mapRazorpayStatus(status: string): PaymentStatus {
  switch (status.toLowerCase()) {
    case "captured":
      return "CAPTURED";
    case "authorized":
      return "AUTHORIZED";
    case "failed":
      return "FAILED";
    case "refunded":
      return "REFUNDED";
    case "created":
    default:
      return "CREATED";
  }
}

export function verifyRazorpayCheckoutSignature(params: {
  orderId: string;
  paymentId: string;
  signature: string;
  keySecret: string;
}): boolean {
  const expected = crypto
    .createHmac("sha256", params.keySecret)
    .update(`${params.orderId}|${params.paymentId}`, "utf8")
    .digest("hex");

  const sigBuf = Buffer.from(params.signature, "utf8");
  const expBuf = Buffer.from(expected, "utf8");
  if (sigBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

export function verifyRazorpayWebhookSignature(params: {
  rawBody: string;
  signatureHeader: string;
  webhookSecret: string;
}): boolean {
  const expected = crypto
    .createHmac("sha256", params.webhookSecret)
    .update(params.rawBody, "utf8")
    .digest("hex");

  const sigBuf = Buffer.from(params.signatureHeader, "utf8");
  const expBuf = Buffer.from(expected, "utf8");
  if (sigBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

export class RazorpayProvider implements PaymentProviderAdapter {
  readonly name = "razorpay";
  readonly isSimulated = false;
  private readonly authHeader: string;

  constructor(keyId: string, keySecret: string) {
    this.authHeader = `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString("base64")}`;
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const start = Date.now();
    try {
      const res = await fetch(`${RAZORPAY_API_BASE}${path}`, {
        ...init,
        headers: {
          Authorization: this.authHeader,
          "Content-Type": "application/json",
          ...(init.headers || {}),
        },
        signal: AbortSignal.timeout(10_000),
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
        logStructured("warn", "razorpay_api_error", {
          path,
          status: res.status,
          code: errObj?.code,
          latencyMs: Date.now() - start,
        });
        throw new HttpError(
          res.status >= 500 ? 502 : 400,
          errObj?.code || "RAZORPAY_API_ERROR",
          errObj?.description || `Razorpay API returned HTTP ${res.status}`
        );
      }

      return parsed as T;
    } catch (err) {
      if (err instanceof HttpError) throw err;
      logStructured("error", "razorpay_network_failure", {
        path,
        message: err instanceof Error ? err.message : "Network timeout",
      });
      throw new HttpError(
        504,
        "RAZORPAY_TIMEOUT",
        "Timed out communicating with Razorpay API. Please retry using the same Idempotency-Key."
      );
    }
  }

  async createOrder(input: ProviderCreateOrderInput): Promise<ProviderOrderResult> {
    const order = await this.request<{ id: string; status: string }>("/orders", {
      method: "POST",
      body: JSON.stringify({
        amount: input.amountMinor,
        currency: input.currency,
        receipt: input.receipt.slice(0, 40),
        notes: input.notes ?? {},
      }),
    });

    return {
      provider: this.name,
      providerOrderId: order.id,
      status: "created",
      isSimulated: false,
    };
  }

  async initiatePayment(input: ProviderInitiatePaymentInput): Promise<ProviderPaymentResult> {
    // Live payments must never collect raw card/UPI credentials server-side.
    // Orders proceed via Razorpay Checkout and are verified server-side via signature + webhook.
    return {
      provider: this.name,
      providerPaymentId: input.providerOrderId || `pending_${Date.now()}`,
      status: "CREATED",
      latencyMs: 1,
      isSimulated: false,
    };
  }

  async capturePayment(
    providerPaymentId: string,
    amountMinor: number,
    currency: string = "INR"
  ): Promise<ProviderPaymentResult> {
    const start = Date.now();
    const res = await this.request<{ id: string; status: string }>(
      `/payments/${encodeURIComponent(providerPaymentId)}/capture`,
      {
        method: "POST",
        body: JSON.stringify({ amount: amountMinor, currency }),
      }
    );

    return {
      provider: this.name,
      providerPaymentId: res.id,
      status: mapRazorpayStatus(res.status),
      latencyMs: Date.now() - start,
      isSimulated: false,
    };
  }

  async cancelPayment(
    providerPaymentId: string
  ): Promise<{ cancelled: boolean; status: PaymentStatus }> {
    const verification = await this.verifyPayment(providerPaymentId);
    if (verification.status === "CAPTURED") {
      throw new HttpError(
        400,
        "CANNOT_CANCEL_CAPTURED",
        "Captured Razorpay payments cannot be cancelled; issue a refund instead."
      );
    }
    return { cancelled: true, status: "CANCELLED" };
  }

  async verifyPayment(
    providerPaymentId: string
  ): Promise<{ verified: boolean; status: PaymentStatus }> {
    const res = await this.request<{ id: string; status: string }>(
      `/payments/${encodeURIComponent(providerPaymentId)}`,
      { method: "GET" }
    );
    const mapped = mapRazorpayStatus(res.status);
    return {
      verified: mapped === "CAPTURED" || mapped === "AUTHORIZED",
      status: mapped,
    };
  }

  async createRefund(input: ProviderRefundInput): Promise<ProviderRefundResult> {
    const res = await this.request<{ id: string; status: string }>(
      `/payments/${encodeURIComponent(input.providerPaymentId)}/refund`,
      {
        method: "POST",
        body: JSON.stringify({
          amount: input.amountMinor,
          speed: input.speed === "instant" ? "optimum" : "normal",
          notes: input.reason ? { reason: input.reason } : undefined,
        }),
      }
    );

    const status =
      res.status === "processed"
        ? "PROCESSED"
        : res.status === "failed"
          ? "FAILED"
          : "PENDING";

    return {
      providerRefundId: res.id,
      status,
      isSimulated: false,
    };
  }
}
