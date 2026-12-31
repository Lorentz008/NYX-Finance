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

export interface ConnectSplitSpec {
  destinationAccountId: string;
  applicationFeeMinor: number;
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
  connectSplit?: ConnectSplitSpec;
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
  connectSplit?: ConnectSplitSpec;
  transfers?: Array<{
    account: string;
    amount: number;
    currency: string;
    on_hold?: boolean;
    notes?: Record<string, string>;
  }>;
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

export interface CreateProviderPlanInput {
  name: string;
  description?: string;
  amountMinor: number;
  currency: string;
  interval: "MONTHLY" | "QUARTERLY" | "ANNUAL";
}

export interface CreateProviderSubscriptionInput {
  providerPlanId: string;
  totalCount?: number;
  trialDays?: number;
  customerName?: string;
  customerEmail?: string;
  customerPhone?: string;
  notes?: Record<string, string>;
}

export interface CreateRouteTransferInput {
  providerPaymentId: string;
  linkedAccountId: string;
  amountMinor: number;
  currency: string;
  onHold?: boolean;
  notes?: Record<string, string>;
}

export interface CreatePaymentIntentInput {
  amountMinor: number;
  currency: string;
  description?: string;
  referenceId?: string;
  customerEmail?: string;
  metadata?: Record<string, string>;
  connectSplit?: ConnectSplitSpec;
}

export interface CreateConnectTransferInput {
  destinationAccountId: string;
  amountMinor: number;
  currency: string;
  sourceTransactionId?: string;
  notes?: Record<string, string>;
}

export interface SubmitDisputeEvidenceInput {
  providerDisputeId: string;
  evidenceSummary: string;
  customerName?: string;
  customerEmail?: string;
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
  createPaymentIntent?(input: CreatePaymentIntentInput): Promise<{
    paymentIntentId: string;
    clientSecret: string;
    status: string;
    rawData: Record<string, unknown>;
  }>;
  createRefund(input: CreateCollectionRefundInput): Promise<CreateCollectionRefundResult>;
  createPlan?(input: CreateProviderPlanInput): Promise<{
    providerPlanId: string;
    rawData: Record<string, unknown>;
  }>;
  createSubscription?(input: CreateProviderSubscriptionInput): Promise<{
    providerSubscriptionId: string;
    shortUrl?: string;
    status: string;
    rawData: Record<string, unknown>;
  }>;
  cancelSubscription?(providerSubscriptionId: string): Promise<{ cancelled: boolean }>;
  createRouteTransfer?(input: CreateRouteTransferInput): Promise<{
    transferId: string;
    status: string;
    rawData: Record<string, unknown>;
  }>;
  createConnectTransfer?(input: CreateConnectTransferInput): Promise<{
    transferId: string;
    status: string;
    rawData: Record<string, unknown>;
  }>;
  submitDisputeEvidence?(input: SubmitDisputeEvidenceInput): Promise<{
    submitted: boolean;
    providerStatus: string;
    rawData: Record<string, unknown>;
  }>;
  fetchPayments(cursor?: string | null): Promise<FetchPaymentsResult>;
  fetchPayouts(cursor?: string | null): Promise<FetchPayoutsResult>;
  verifyPayment(providerPaymentId: string): Promise<{
    verified: boolean;
    status: ExternalTxStatus;
    record?: NormalizedPaymentRecord;
  }>;
  verifyWebhookSignature(rawBody: string, signatureHeader: string): boolean;
}
