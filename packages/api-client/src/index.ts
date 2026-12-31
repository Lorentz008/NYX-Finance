import type { ApiErrorEnvelope, MobileAuthSessionDto, IntelligenceApiResult, OverviewApiResult } from "@nyx/shared-types";

export class NyxApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export interface NyxClientOptions {
  baseUrl: string;
  getAccessToken?: () => Promise<string | null> | string | null;
  getOrganizationId?: () => Promise<string | null> | string | null;
  onUnauthorized?: () => void | Promise<void>;
}

export function createNyxApiClient(options: NyxClientOptions) {
  const normalizedBase = options.baseUrl.replace(/\/+$/, "");

  async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const token = options.getAccessToken ? await options.getAccessToken() : null;
    const orgId = options.getOrganizationId ? await options.getOrganizationId() : null;

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      ...(init.headers as Record<string, string> | undefined),
    };

    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    if (orgId) {
      headers["X-Organization-Id"] = orgId;
    }

    const res = await fetch(`${normalizedBase}${path}`, {
      ...init,
      headers,
    });

    if (res.status === 401 && options.onUnauthorized) {
      await options.onUnauthorized();
    }

    const text = await res.text();
    let json: unknown = {};
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      json = {};
    }

    if (!res.ok) {
      const errEnv = json as Partial<ApiErrorEnvelope>;
      throw new NyxApiError(
        res.status,
        errEnv.error?.code || "API_ERROR",
        errEnv.error?.message || `Request failed with status ${res.status}`
      );
    }

    return json as T;
  }

  return {
    request,
    loginMobile(input: {
      email: string;
      password: string;
      deviceName?: string;
      platform?: "ios" | "android" | "web";
    }) {
      return request<MobileAuthSessionDto>("/api/v1/auth/mobile/login", {
        method: "POST",
        body: JSON.stringify(input),
      });
    },
    refreshMobile(refreshToken: string) {
      return request<MobileAuthSessionDto>("/api/v1/auth/mobile/refresh", {
        method: "POST",
        body: JSON.stringify({ refreshToken }),
      });
    },
    logoutMobile(refreshToken: string) {
      return request<{ ok: boolean }>("/api/v1/auth/mobile/logout", {
        method: "POST",
        body: JSON.stringify({ refreshToken }),
      });
    },
    getOverview(range: string = "30d") {
      return request<OverviewApiResult>(
        `/api/v1/analytics/overview?range=${encodeURIComponent(range)}`
      );
    },
    getFinOpsIntelligence(params: {
      range?: string;
      provider?: string;
      currency?: string;
    } = {}) {
      const qs = new URLSearchParams();
      if (params.range) qs.set("range", params.range);
      if (params.provider && params.provider !== "ALL") qs.set("provider", params.provider);
      if (params.currency && params.currency !== "ALL") qs.set("currency", params.currency);
      const q = qs.toString();
      return request<IntelligenceApiResult>(
        `/api/v1/analytics/intelligence${q ? `?${q}` : ""}`
      );
    },
    registerUser(input: {
      name: string;
      email: string;
      password: string;
      organizationName?: string;
      provisionDemo?: boolean;
    }) {
      return request<Record<string, unknown>>("/api/auth/register", {
        method: "POST",
        body: JSON.stringify(input),
      });
    },
    getMobileMe() {
      return request<{
        user: MobileAuthSessionDto["user"];
        organizations: MobileAuthSessionDto["organizations"];
      }>("/api/v1/auth/mobile/me");
    },
    getOnboarding() {
      return request<Record<string, unknown>>("/api/v1/onboarding");
    },
    saveOnboarding(input: Record<string, unknown>) {
      return request<Record<string, unknown>>("/api/v1/onboarding", {
        method: "PUT",
        body: JSON.stringify(input),
      });
    },
    getIntegrations() {
      return request<Record<string, unknown>>("/api/v1/integrations");
    },
    getPayments(query: string = "") {
      return request<Record<string, unknown>>(
        `/api/v1/payments/unified${query ? `?${query}` : ""}`
      );
    },
    getReceivingAccounts() {
      return request<Record<string, unknown>>("/api/v1/receiving-accounts");
    },
    getQrCodes() {
      return request<Record<string, unknown>>("/api/v1/qr-codes");
    },
    createQrCode(input: {
      title: string;
      description?: string;
      channel?: "PROVIDER" | "DIRECT_UPI" | "SANDBOX";
      qrType?: string;
      usageMode?: "SINGLE_USE" | "MULTIPLE_USE";
      amountMinor?: number;
      currency?: string;
      providerConnectionId?: string;
      customerId?: string;
      invoiceId?: string;
    }) {
      return request<Record<string, unknown>>("/api/v1/qr-codes", {
        method: "POST",
        body: JSON.stringify(input),
      });
    },
    closeQrCode(id: string) {
      return request<Record<string, unknown>>(`/api/v1/qr-codes/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify({ status: "CLOSED" }),
      });
    },
    getPaymentLinks() {
      return request<Record<string, unknown>>("/api/v1/payment-links");
    },
    createPaymentLink(input: {
      title: string;
      description?: string;
      channel?: "PROVIDER" | "DIRECT_BANK_UPI" | "SANDBOX";
      amountMinor: number;
      currency?: string;
      allowPartial?: boolean;
      providerConnectionId?: string;
      customerName?: string;
      customerEmail?: string;
    }) {
      return request<Record<string, unknown>>("/api/v1/payment-links", {
        method: "POST",
        body: JSON.stringify(input),
      });
    },
    cancelPaymentLink(id: string) {
      return request<Record<string, unknown>>(`/api/v1/payment-links/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify({ status: "CANCELLED" }),
      });
    },
    getCustomers(search?: string) {
      const q = search ? `?search=${encodeURIComponent(search)}` : "";
      return request<Record<string, unknown>>(`/api/v1/customers${q}`);
    },
    createCustomer(input: {
      name: string;
      email: string;
      phone?: string;
      segment?: "Enterprise" | "Growth" | "Startup" | "Standard";
      taxCountry?: string;
    }) {
      return request<Record<string, unknown>>("/api/v1/customers", {
        method: "POST",
        body: JSON.stringify(input),
      });
    },
    getProducts() {
      return request<Record<string, unknown>>("/api/v1/products");
    },
    getInvoices(status?: string) {
      const q = status && status !== "ALL" ? `?status=${encodeURIComponent(status)}` : "";
      return request<Record<string, unknown>>(`/api/v1/invoices${q}`);
    },
    createInvoice(input: {
      customerId: string;
      currency?: string;
      dueAt?: string;
      notes?: string;
      issueImmediately?: boolean;
      attachPaymentLink?: boolean;
      items: Array<{
        description: string;
        quantityMilli: number;
        unitPriceMinor: number;
        taxRateBps?: number;
      }>;
    }) {
      return request<Record<string, unknown>>("/api/v1/invoices", {
        method: "POST",
        body: JSON.stringify(input),
      });
    },
    sendInvoice(id: string) {
      return request<Record<string, unknown>>(`/api/v1/invoices/${encodeURIComponent(id)}/send`, {
        method: "POST",
        body: JSON.stringify({}),
      });
    },
    getCampusFees(status?: string) {
      const q = status && status !== "ALL" ? `?status=${encodeURIComponent(status)}` : "";
      return request<Record<string, unknown>>(`/api/v1/campus-fees${q}`);
    },
    sendCampusFeeReminders(invoiceIds: string[]) {
      return request<Record<string, unknown>>("/api/v1/campus-fees/remind", {
        method: "POST",
        body: JSON.stringify({ invoiceIds }),
      });
    },
    getSettlements() {
      return request<Record<string, unknown>>("/api/v1/settlements");
    },
    getReconciliation() {
      return request<Record<string, unknown>>("/api/v1/reconciliation");
    },
    reviewReconciliationMatch(matchId: string, action: "confirm" | "reject" | "ignore", note?: string) {
      return request<Record<string, unknown>>(
        `/api/v1/reconciliation/${encodeURIComponent(matchId)}`,
        {
          method: "PATCH",
          body: JSON.stringify({ action, reviewNote: note }),
        }
      );
    },
    getExpenses() {
      return request<Record<string, unknown>>("/api/v1/expenses");
    },
    createExpense(input: {
      vendor: string;
      category: string;
      amountMinor: number;
      currency?: string;
      expenseDate?: string;
      description?: string;
    }) {
      return request<Record<string, unknown>>("/api/v1/expenses", {
        method: "POST",
        body: JSON.stringify(input),
      });
    },
    getNotifications() {
      return request<Record<string, unknown>>("/api/v1/notifications");
    },
    markNotificationRead(input: { id?: string; markAll?: boolean }) {
      return request<Record<string, unknown>>("/api/v1/notifications", {
        method: "PATCH",
        body: JSON.stringify(input),
      });
    },
    getNotificationPreferences() {
      return request<Record<string, unknown>>("/api/v1/notifications/preferences");
    },
    updateNotificationPreferences(
      preferences: Array<{
        eventType: string;
        inAppEnabled: boolean;
        emailEnabled: boolean;
        pushEnabled: boolean;
      }>
    ) {
      return request<Record<string, unknown>>("/api/v1/notifications/preferences", {
        method: "PUT",
        body: JSON.stringify({ preferences }),
      });
    },
    registerPushDevice(input: { token: string; platform: "ios" | "android" | "web" }) {
      return request<Record<string, unknown>>("/api/v1/notifications/devices", {
        method: "POST",
        body: JSON.stringify(input),
      });
    },
    unregisterPushDevice(token: string) {
      return request<Record<string, unknown>>("/api/v1/notifications/devices", {
        method: "DELETE",
        body: JSON.stringify({ token }),
      });
    },
    getBillingSubscription() {
      return request<Record<string, unknown>>("/api/v1/billing/subscription");
    },
    changeSubscriptionPlanSandbox(planTier: "FREE" | "STARTER" | "GROWTH" | "BUSINESS") {
      return request<Record<string, unknown>>("/api/v1/billing/subscription", {
        method: "POST",
        body: JSON.stringify({ action: "change_plan_sandbox", planTier }),
      });
    },
  };
}
