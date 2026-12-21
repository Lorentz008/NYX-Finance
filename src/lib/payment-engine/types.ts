import type { PaymentMethod, PaymentStatus } from "@prisma/client";

export interface ProviderCreateOrderInput {
  amountMinor: number;
  currency: string;
  receipt: string;
  notes?: Record<string, string>;
}

export interface ProviderOrderResult {
  provider: string;
  providerOrderId: string;
  status: "created";
  isSimulated: boolean;
}

export interface ProviderInitiatePaymentInput {
  amountMinor: number;
  currency: string;
  method: PaymentMethod;
  providerOrderId?: string | null;
  customerEmail?: string | null;
  safeMethodDetails?: {
    brand?: string;
    last4?: string;
    vpaMasked?: string;
    bankName?: string;
    walletName?: string;
  };
  simulateOutcome?: "captured" | "authorized" | "failed";
}

export interface ProviderPaymentResult {
  provider: string;
  providerPaymentId: string;
  status: PaymentStatus;
  failureCode?: string;
  failureReason?: string;
  latencyMs: number;
  isSimulated: boolean;
  safeMethodDetails?: Record<string, string>;
}

export interface ProviderRefundInput {
  providerPaymentId: string;
  amountMinor: number;
  currency: string;
  reason?: string;
  speed?: string;
}

export interface ProviderRefundResult {
  providerRefundId: string;
  status: "PROCESSED" | "PENDING" | "FAILED";
  isSimulated: boolean;
}

export interface PaymentProviderAdapter {
  readonly name: string;
  readonly isSimulated: boolean;
  createOrder(input: ProviderCreateOrderInput): Promise<ProviderOrderResult>;
  initiatePayment(input: ProviderInitiatePaymentInput): Promise<ProviderPaymentResult>;
  capturePayment(
    providerPaymentId: string,
    amountMinor: number,
    currency?: string
  ): Promise<ProviderPaymentResult>;
  cancelPayment(providerPaymentId: string): Promise<{ cancelled: boolean; status: PaymentStatus }>;
  verifyPayment(providerPaymentId: string): Promise<{ verified: boolean; status: PaymentStatus }>;
  createRefund(input: ProviderRefundInput): Promise<ProviderRefundResult>;
}
