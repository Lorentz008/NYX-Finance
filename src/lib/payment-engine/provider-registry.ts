import type { PaymentStatus } from "@prisma/client";
import { HttpError } from "@/lib/rbac";
import { MockPaymentProvider } from "./mock-provider";
import { RazorpayProvider } from "./razorpay-provider";
import type {
  PaymentProviderAdapter,
  ProviderCreateOrderInput,
  ProviderInitiatePaymentInput,
  ProviderOrderResult,
  ProviderPaymentResult,
  ProviderRefundInput,
  ProviderRefundResult,
} from "./types";

class UnconfiguredLiveProvider implements PaymentProviderAdapter {
  readonly name: string;
  readonly isSimulated = false;

  constructor(providerName: string) {
    this.name = providerName;
  }

  private assertConfigured(): never {
    throw new HttpError(
      503,
      "LIVE_PROVIDER_NOT_CONFIGURED",
      `Live payment provider '${this.name}' requires authorized merchant credentials (RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET) in environment variables. Switch organization mode to TEST to run safe simulated transactions.`
    );
  }

  async createOrder(_input: ProviderCreateOrderInput): Promise<ProviderOrderResult> {
    this.assertConfigured();
  }

  async initiatePayment(_input: ProviderInitiatePaymentInput): Promise<ProviderPaymentResult> {
    this.assertConfigured();
  }

  async capturePayment(_id: string, _amountMinor: number): Promise<ProviderPaymentResult> {
    this.assertConfigured();
  }

  async cancelPayment(_id: string): Promise<{ cancelled: boolean; status: PaymentStatus }> {
    this.assertConfigured();
  }

  async verifyPayment(_id: string): Promise<{ verified: boolean; status: PaymentStatus }> {
    this.assertConfigured();
  }

  async createRefund(_input: ProviderRefundInput): Promise<ProviderRefundResult> {
    this.assertConfigured();
  }
}

const mockProvider = new MockPaymentProvider();

export function isLiveRazorpayConfigured(): boolean {
  const configured = (process.env.PAYMENT_PROVIDER || "mock").toLowerCase();
  return (
    configured === "razorpay" &&
    Boolean(process.env.RAZORPAY_KEY_ID) &&
    Boolean(process.env.RAZORPAY_KEY_SECRET)
  );
}

export function getPaymentProvider(mode: "TEST" | "LIVE" = "TEST"): PaymentProviderAdapter {
  const configured = (process.env.PAYMENT_PROVIDER || "mock").toLowerCase();
  if (mode === "TEST" || configured === "mock") {
    return mockProvider;
  }
  if (isLiveRazorpayConfigured()) {
    return new RazorpayProvider(
      process.env.RAZORPAY_KEY_ID!,
      process.env.RAZORPAY_KEY_SECRET!
    );
  }
  return new UnconfiguredLiveProvider(configured);
}
