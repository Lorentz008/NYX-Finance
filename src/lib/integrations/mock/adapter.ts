import crypto from "crypto";
import { generateShortCode, verifyWebhookSignature } from "@/lib/crypto";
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
  ProviderCollectionAdapter,
} from "../base/types";

export class MockCollectionAdapter implements ProviderCollectionAdapter {
  readonly providerName = "mock";
  readonly isSimulated = true;
  readonly capabilities = getDefaultCapabilities("mock");

  private readonly baseUrl: string;
  private readonly webhookSecret?: string | null;

  constructor(params?: { baseUrl?: string; webhookSecret?: string | null }) {
    this.baseUrl = params?.baseUrl || process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
    this.webhookSecret = params?.webhookSecret;
  }

  async createQrCode(input: CreateQrInput): Promise<CreateQrResult> {
    if (input.qrType === "STATIC") {
      throw new Error(
        "TEST Sandbox does not fabricate static bank/UPI QR codes. Use Checkout URL QR or connect a Razorpay merchant account."
      );
    }
    const shortCode = generateShortCode("qr");
    const url = input.checkoutUrl || `${this.baseUrl}/pay/${shortCode}`;
    return {
      providerQrId: `mock_qr_${crypto.randomBytes(6).toString("hex")}`,
      status: "ACTIVE",
      qrPayload: url,
      providerShortUrl: url,
      isSimulated: true,
      rawData: {
        simulated: true,
        notice: "TEST Sandbox checkout QR URL — never represents real UPI or bank rails.",
        url,
      },
    };
  }

  async closeQrCode(): Promise<{ closed: boolean }> {
    return { closed: true };
  }

  async createPaymentLink(input: CreateLinkInput): Promise<CreateLinkResult> {
    const shortCode = generateShortCode("pay");
    return {
      providerLinkId: `mock_link_${crypto.randomBytes(6).toString("hex")}`,
      providerUrl: `${this.baseUrl}/pay/${shortCode}`,
      status: "ACTIVE",
      isSimulated: true,
      rawData: {
        simulated: true,
        title: input.title,
        amountMinor: input.amountMinor,
        currency: input.currency,
      },
    };
  }

  async cancelPaymentLink(): Promise<{ cancelled: boolean }> {
    return { cancelled: true };
  }

  async createCheckoutSession(input: CreateCheckoutInput): Promise<CreateCheckoutResult> {
    const sessionId = `mock_cs_${crypto.randomBytes(6).toString("hex")}`;
    return {
      providerSessionId: sessionId,
      checkoutUrl: input.successUrl,
      status: "CREATED",
      isSimulated: true,
      rawData: {
        simulated: true,
        amountMinor: input.amountMinor,
        currency: input.currency,
      },
    };
  }

  async createRefund(input: CreateCollectionRefundInput): Promise<CreateCollectionRefundResult> {
    return {
      providerRefundId: `mock_re_${crypto.randomBytes(6).toString("hex")}`,
      status: "PROCESSED",
      isSimulated: true,
      rawData: {
        simulated: true,
        providerPaymentId: input.providerPaymentId,
        amountMinor: input.amountMinor,
      },
    };
  }

  async fetchPayments(): Promise<FetchPaymentsResult> {
    return { items: [], nextCursor: null };
  }

  async fetchPayouts(): Promise<FetchPayoutsResult> {
    return { items: [], nextCursor: null };
  }

  async verifyPayment() {
    return { verified: false, status: "PENDING" as const };
  }

  verifyWebhookSignature(rawBody: string, signatureHeader: string): boolean {
    if (!this.webhookSecret) return false;
    return verifyWebhookSignature(rawBody, signatureHeader, this.webhookSecret);
  }

  async verifyCredentials() {
    return {
      valid: true,
      accountId: "mock_sandbox_merchant",
      accountName: "NYX Test Sandbox",
    };
  }
}
