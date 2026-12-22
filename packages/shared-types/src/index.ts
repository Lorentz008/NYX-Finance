export type MemberRoleName =
  | "OWNER"
  | "ADMIN"
  | "FINANCE_MANAGER"
  | "FINANCE"
  | "ACCOUNTANT"
  | "SALES"
  | "DEVELOPER"
  | "VIEWER";

export type PermissionName =
  | "org:read"
  | "org:write"
  | "payments:read"
  | "payments:write"
  | "qr:read"
  | "qr:write"
  | "invoices:read"
  | "invoices:write"
  | "products:read"
  | "products:write"
  | "expenses:read"
  | "expenses:write"
  | "refunds:read"
  | "refunds:write"
  | "payouts:read"
  | "payouts:write"
  | "reconciliation:read"
  | "reconciliation:write"
  | "integrations:read"
  | "integrations:write"
  | "customers:read"
  | "customers:write"
  | "subscriptions:read"
  | "subscriptions:write"
  | "disputes:read"
  | "disputes:write"
  | "analytics:read"
  | "reports:export"
  | "notifications:read"
  | "notifications:write"
  | "developers:read"
  | "developers:write"
  | "team:read"
  | "team:write"
  | "billing:read"
  | "billing:write";

export type ProviderId = "razorpay" | "stripe" | "csv" | "mock" | "paypal";

export type EnvironmentModeType = "TEST" | "LIVE";

export type BusinessStructureType =
  | "SOLE_PROPRIETORSHIP"
  | "INDIVIDUAL"
  | "PARTNERSHIP"
  | "PRIVATE_COMPANY"
  | "PUBLIC_COMPANY"
  | "OTHER";

export type PlanTierName = "FREE" | "STARTER" | "GROWTH" | "BUSINESS";

export interface ProviderCapabilities {
  supportsPaymentCreation: boolean;
  supportsPaymentLinks: boolean;
  supportsDynamicQr: boolean;
  supportsStaticQr: boolean;
  supportsUpiQr: boolean;
  supportsHostedCheckout: boolean;
  supportsRefunds: boolean;
  supportsPaymentFetch: boolean;
  supportsSettlementFetch: boolean;
  supportsPayoutFetch: boolean;
  supportsWebhooks: boolean;
  supportsSubscriptions: boolean;
  supportsHistoricalSync: boolean;
  supportedCurrencies: string[];
  limitationsNote?: string;
}

export interface OrganizationSummaryDto {
  id: string;
  name: string;
  legalName: string | null;
  slug: string;
  mode: EnvironmentModeType;
  country: string;
  currency: string;
  timezone: string;
  businessStructure: BusinessStructureType;
  planTier: PlanTierName;
  isDemo: boolean;
  onboardingCompletedAt: string | null;
  role: MemberRoleName;
}

export interface MobileAuthSessionDto {
  accessToken: string;
  refreshToken: string;
  expiresInSeconds: number;
  user: {
    id: string;
    name: string;
    email: string;
    activeOrganizationId: string | null;
  };
  organizations: OrganizationSummaryDto[];
}

export interface ApiErrorEnvelope {
  error: {
    code: string;
    message: string;
    issues?: Array<{ path: string; message: string }>;
  };
}

export interface PaginatedResponse<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
}

export interface IntelligenceApiResult {
  targetCurrency: string;
  hasMixedCurrencies: boolean;
  summary: {
    totalCollectedMinor: number;
    netCollectedMinor: number;
    grossRevenueMinor: number;
    settledAmountMinor: number;
    bankVerifiedAmountMinor: number;
    pendingSettlementMinor: number;
    outstandingInvoicesMinor: number;
    recordedExpensesMinor: number;
    estimatedOperatingProfitMinor: number;
    successfulCount: number;
    successRate: number;
    unreconciledCount: number;
    discrepanciesCount: number;
  };
}

export interface OverviewApiResult {
  recentTransactions?: Array<{
    id: string;
    amountMinor: number;
    currency: string;
    status: string;
    method: string;
    customer: { name: string } | null;
  }>;
}

export * from "./plans";
