import crypto from "crypto";
import type {
  PaymentProviderAdapter,
  ProviderCreateOrderInput,
  ProviderInitiatePaymentInput,
  ProviderOrderResult,
  ProviderPaymentResult,
  ProviderRefundInput,
  ProviderRefundResult,
} from "./types";
import type { PaymentStatus } from "@prisma/client";

function sanitizeMethodDetails(
  input: ProviderInitiatePaymentInput
): Record<string, string> {
  const details: Record<string, string> = {};
  if (input.safeMethodDetails?.brand) details.brand = input.safeMethodDetails.brand;
  if (input.safeMethodDetails?.last4) {
    details.last4 = input.safeMethodDetails.last4.slice(-4).replace(/\D/g, "") || "4242";
  }
  if (input.safeMethodDetails?.vpaMasked) {
    details.vpaMasked = input.safeMethodDetails.vpaMasked;
  }
  if (input.safeMethodDetails?.bankName) {
    details.bankName = input.safeMethodDetails.bankName;
  }
  if (input.safeMethodDetails?.walletName) {
    details.walletName = input.safeMethodDetails.walletName;
  }
  return details;
}

export class MockPaymentProvider implements PaymentProviderAdapter {
  readonly name = "mock";
  readonly isSimulated = true;

  async createOrder(input: ProviderCreateOrderInput): Promise<ProviderOrderResult> {
    if (input.amountMinor <= 0) {
      throw new Error("Order amount must be greater than zero");
    }
    return {
      provider: this.name,
      providerOrderId: `order_mock_${crypto.randomBytes(8).toString("hex")}`,
      status: "created",
      isSimulated: true,
    };
  }

  async initiatePayment(input: ProviderInitiatePaymentInput): Promise<ProviderPaymentResult> {
    const start = Date.now();
    const outcome = input.simulateOutcome ?? "captured";
    const providerPaymentId = `pay_mock_${crypto.randomBytes(9).toString("hex")}`;

    if (outcome === "failed") {
      return {
        provider: this.name,
        providerPaymentId,
        status: "FAILED",
        failureCode: "PAYMENT_DECLINED_DEMO",
        failureReason: "Simulated issuer decline in demo sandbox mode.",
        latencyMs: Math.max(45, Date.now() - start + 82),
        isSimulated: true,
        safeMethodDetails: sanitizeMethodDetails(input),
      };
    }

    const status: PaymentStatus = outcome === "authorized" ? "AUTHORIZED" : "CAPTURED";
    return {
      provider: this.name,
      providerPaymentId,
      status,
      latencyMs: Math.max(38, Date.now() - start + 64),
      isSimulated: true,
      safeMethodDetails: sanitizeMethodDetails(input),
    };
  }

  async capturePayment(providerPaymentId: string): Promise<ProviderPaymentResult> {
    return {
      provider: this.name,
      providerPaymentId,
      status: "CAPTURED",
      latencyMs: 52,
      isSimulated: true,
    };
  }

  async cancelPayment(): Promise<{ cancelled: boolean; status: PaymentStatus }> {
    return {
      cancelled: true,
      status: "CANCELLED",
    };
  }

  async verifyPayment(
    providerPaymentId: string
  ): Promise<{ verified: boolean; status: PaymentStatus }> {
    const valid = providerPaymentId.startsWith("pay_mock_");
    return {
      verified: valid,
      status: valid ? "CAPTURED" : "FAILED",
    };
  }

  async createRefund(input: ProviderRefundInput): Promise<ProviderRefundResult> {
    if (input.amountMinor <= 0) {
      throw new Error("Refund amount must be positive");
    }
    return {
      providerRefundId: `rfnd_mock_${crypto.randomBytes(8).toString("hex")}`,
      status: "PROCESSED",
      isSimulated: true,
    };
  }
}
