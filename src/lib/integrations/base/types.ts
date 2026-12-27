import type {
  EnvironmentMode,
  ExternalTxStatus,
  QrCodeType,
  QrUsageMode,
  SettlementStage,
} from "@prisma/client";
import type { ProviderCapabilities } from "@nyx/shared-types";

export interface DecryptedProviderCredentials {
  apiKeyId?: string;
  apiSecret?: string;
  restrictedKey?: string;
}

export interface AdapterRuntimeContext {
  connectionId: string;
  organizationId: string;
  provider: string;
  mode: EnvironmentMode;
  credentials: DecryptedProviderCredentials;
  webhookSecret?: string | null;
}

export interface CreateQrInput {
  title: string;
  description?: string;
  qrType: QrCodeType;
  usageMode: QrUsageMode;
  amountMinor?: number;
  currency: string;
  referenceId?: string;
  customerName?: string;
  customerEmail?: string;
  expiresAt?: Date;
  checkoutUrl?: string;
}

export interface CreateQrResult {
  providerQrId: string;
  status: "ACTIVE" | "PAID" | "CLOSED" | "EXPIRED";
  qrImageUrl?: string;
  qrPayload?: string;
  providerShortUrl?: string;
  isSimulated: boolean;
  rawData: Record<string, unknown>;
}

export interface CreateLinkInput {
  title: string;
  description?: string;
  amountMinor: number;
  currency: string;
  allowPartial?: boolean;
  referenceId?: string;
  customerName?: string;
  customerEmail?: string;
  customerPhone?: string;
  expiresAt?: Date;
  callbackUrl?: string;
}

export interface CreateLinkResult {
  providerLinkId: string;
  providerUrl: string;
  status: "ACTIVE" | "PAID" | "EXPIRED" | "CANCELLED" | "PARTIALLY_PAID";
  isSimulated: boolean;
  rawData: Record<string, unknown>;
}

export interface CreateCheckoutInput {
  amountMinor: number;
  currency: string;
  description?: string;
  referenceId?: string;
  customerEmail?: string;
  successUrl: string;
  cancelUrl: string;
}

export interface CreateCheckoutResult {
  providerSessionId: string;
  checkoutUrl: string;
  status: ExternalTxStatus;
  isSimulated: boolean;
  rawData: Record<string, unknown>;
}

export interface NormalizedPaymentRecord {
  externalTransactionId: string;
  externalPaymentId?: string;
  externalOrderId?: string;
  externalPayoutRef?: string;
  paymentMethod: string;
  grossAmountMinor: number;
  feeMinor: number;
  taxMinor: number;
  netAmountMinor: number;
  currency: string;
  status: ExternalTxStatus;
  transactionDate: Date;
  customerEmail?: string;
  customerName?: string;
  isSimulated: boolean;
  rawData: Record<string, unknown>;
}

export interface FetchPaymentsResult {
  items: NormalizedPaymentRecord[];
  nextCursor: string | null;
}

export interface NormalizedPayoutRecord {
  externalPayoutId: string;
  grossAmountMinor: number;
  feeMinor: number;
  taxMinor: number;
  refundDeductionMinor: number;
  adjustmentMinor: number;
  netAmountMinor: number;
  currency: string;
  payoutStatus: string;
  settlementStage: SettlementStage;
  initiatedAt?: Date;
  expectedArrivalDate?: Date;
  actualArrivalDate?: Date;
  bankReference?: string;
  isSimulated: boolean;
  rawData: Record<string, unknown>;
}

export interface FetchPayoutsResult {
  items: NormalizedPayoutRecord[];
  nextCursor: string | null;
}

export interface CreateCollectionRefundInput {
  providerPaymentId: string;
  amountMinor: number;
  currency: string;
  reason?: string;
  speed?: "normal" | "instant";
  idempotencyKey?: string | null;
}

export interface CreateCollectionRefundResult {
  providerRefundId: string;
  status: "PROCESSED" | "PENDING" | "FAILED";
  isSimulated: boolean;
  rawData: Record<string, unknown>;
}

export interface VerifyCredentialsResult {
  valid: boolean;
  accountId?: string;
  accountName?: string;
  country?: string;
  defaultCurrency?: string;
  error?: string;
}

export interface ProviderCollectionAdapter {
  readonly providerName: string;
  readonly isSimulated: boolean;
  readonly capabilities: ProviderCapabilities;

  verifyCredentials?(): Promise<VerifyCredentialsResult>;
  createQrCode(input: CreateQrInput): Promise<CreateQrResult>;
  closeQrCode(providerQrId: string): Promise<{ closed: boolean }>;
  createPaymentLink(input: CreateLinkInput): Promise<CreateLinkResult>;
  cancelPaymentLink(providerLinkId: string): Promise<{ cancelled: boolean }>;
  createCheckoutSession(input: CreateCheckoutInput): Promise<CreateCheckoutResult>;
  createRefund(input: CreateCollectionRefundInput): Promise<CreateCollectionRefundResult>;
  fetchPayments(cursor?: string | null): Promise<FetchPaymentsResult>;
  fetchPayouts(cursor?: string | null): Promise<FetchPayoutsResult>;
  verifyPayment(providerPaymentId: string): Promise<{
    verified: boolean;
    status: ExternalTxStatus;
    record?: NormalizedPaymentRecord;
  }>;
  verifyWebhookSignature(rawBody: string, signatureHeader: string): boolean;
}
