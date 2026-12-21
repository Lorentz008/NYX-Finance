export interface ProductSpec {
  slug: string;
  title: string;
  eyebrow: string;
  headline: string;
  description: string;
  metrics: Array<{ label: string; value: string }>;
  capabilities: Array<{ title: string; detail: string }>;
  codeSnippet: string;
}

export const PRODUCTS_DATA: Record<string, ProductSpec> = {
  "payment-gateway": {
    slug: "payment-gateway",
    title: "NYX Payment Gateway",
    eyebrow: "CORE CHECKOUT INFRASTRUCTURE",
    headline: "Unified payment acceptance across cards, UPI, and bank rails.",
    description:
      "Orchestrate orders, checkout sessions, captures, refunds, and idempotent retries behind a single provider-agnostic adapter layer.",
    metrics: [
      { label: "Payment Methods", value: "6+ Rails" },
      { label: "Idempotency", value: "SHA-256 Guarded" },
      { label: "Webhooks", value: "HMAC-SHA256" },
    ],
    capabilities: [
      {
        title: "Provider Adapter Architecture",
        detail: "Develop safely against MockPaymentProvider and swap in an authorized PSP adapter via configuration.",
      },
      {
        title: "Two-Step Auth & Capture",
        detail: "Support immediate capture or pre-authorization with explicit server-side capture verification.",
      },
      {
        title: "Zero Sensitive Card Storage",
        detail: "Raw card numbers, CVVs, and UPI PINs are never persisted or logged in NYX databases.",
      },
      {
        title: "Automatic Reconciliation",
        detail: "Every captured payment computes minor-unit fees, tax, and settlement batching deterministically.",
      },
    ],
    codeSnippet: `const order = await fetch("/api/v1/orders", {
  method: "POST",
  headers: {
    "Authorization": "Bearer nyx_test_...",
    "Idempotency-Key": "ord_9012_a",
    "Content-Type": "application/json",
  },
  body: JSON.stringify({ amountMinor: 49900, currency: "INR" }),
});`,
  },
  "payment-links": {
    slug: "payment-links",
    title: "NYX Payment Links",
    eyebrow: "ZERO-CODE COLLECTION",
    headline: "Generate branded checkout URLs in seconds.",
    description:
      "Create hosted payment links with expiry windows, optional partial payments, click tracking, and instant reconciliation.",
    metrics: [
      { label: "Setup Time", value: "< 10 sec" },
      { label: "Partial Pay", value: "Supported" },
      { label: "Status Tracking", value: "Real-Time" },
    ],
    capabilities: [
      {
        title: "Hosted Public Checkout",
        detail: "Every link gets a unique /pay/[shortCode] checkout experience with itemized status updates.",
      },
      {
        title: "Partial & Full Collection",
        detail: "Accept deposits or milestone installments while automatically updating remaining balances.",
      },
      {
        title: "Expiry & Lifecycle Controls",
        detail: "Schedule automatic expiration dates or cancel links immediately from the dashboard.",
      },
      {
        title: "Click & Conversion Telemetry",
        detail: "Monitor link visits alongside completed simulated payments per customer.",
      },
    ],
    codeSnippet: `const link = await fetch("/api/v1/payment-links", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    title: "Enterprise Onboarding",
    amountMinor: 2500000,
    allowPartial: true,
  }),
});`,
  },
  subscriptions: {
    slug: "subscriptions",
    title: "NYX Subscriptions",
    eyebrow: "RECURRING REVENUE ENGINE",
    headline: "Manage plans, trials, and recurring billing cycles.",
    description:
      "Launch monthly, quarterly, or annual plans with trial periods, billing timelines, and simulated mandate tracking.",
    metrics: [
      { label: "Intervals", value: "Mo / Qt / Yr" },
      { label: "Trial Support", value: "0–90 Days" },
      { label: "Mandate Clarity", value: "Simulated vs Live" },
    ],
    capabilities: [
      {
        title: "Flexible Plan Catalog",
        detail: "Define reusable pricing plans in minor units with configurable trial windows.",
      },
      {
        title: "Billing Timeline & Cycles",
        detail: "Inspect every recurring charge, renewal date, and past-due event on the subscription detail view.",
      },
      {
        title: "Safe Sandbox Simulation",
        detail: "Test renewal billing and cancellations in demo mode, clearly labeled as simulated mandates.",
      },
      {
        title: "Customer CRM Sync",
        detail: "Subscriptions link directly to customer profiles and lifetime spend metrics.",
      },
    ],
    codeSnippet: `await fetch("/api/v1/subscriptions", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    planId: "plan_growth_qtr",
    customerId: "cust_0192",
  }),
});`,
  },
  payouts: {
    slug: "payouts",
    title: "NYX Payouts & Settlements",
    eyebrow: "AUTOMATED DISBURSEMENTS",
    headline: "Disburse funds to vendors and track settlement batches.",
    description:
      "Manage verified beneficiary masks, queue simulated IMPS/NEFT/RTGS/UPI payouts, and reconcile net settlements.",
    metrics: [
      { label: "Payout Modes", value: "IMPS / NEFT / UPI" },
      { label: "Account Storage", value: "Masked Only" },
      { label: "Exports", value: "CSV Ready" },
    ],
    capabilities: [
      {
        title: "Beneficiary Directory",
        detail: "Store masked bank account and UPI VPA details with instant verification status tracking.",
      },
      {
        title: "State-Machine Tracking",
        detail: "Simulate transitions across Queued, Processing, Processed, Failed, and Reversed states.",
      },
      {
        title: "Settlement Batching",
        detail: "Group captured payments into settlement batches with transparent gross, fee, tax, and net totals.",
      },
      {
        title: "Strict Mock Guardrails",
        detail: "Sandbox mode never triggers real bank transfers; live disbursements require authorized banking rails.",
      },
    ],
    codeSnippet: `await fetch("/api/v1/payouts", {
  method: "POST",
  headers: { "Idempotency-Key": "pay_out_7721" },
  body: JSON.stringify({
    beneficiaryId: "ben_991",
    amountMinor: 150000,
    mode: "IMPS",
  }),
});`,
  },
  marketplace: {
    slug: "marketplace",
    title: "NYX Marketplace & Multi-Tenant",
    eyebrow: "PLATFORM ISOLATION",
    headline: "Isolated workspaces, RBAC, and ledger clarity for platforms.",
    description:
      "Operate multiple business entities or merchant organizations with strict tenant boundaries and role-based access control.",
    metrics: [
      { label: "Tenant Model", value: "Row-Isolated" },
      { label: "RBAC Roles", value: "5 Granular Tiers" },
      { label: "Audit Trail", value: "Immutable Logs" },
    ],
    capabilities: [
      {
        title: "Organization Switching",
        detail: "Users can belong to multiple organizations and switch contexts without cross-tenant data leakage.",
      },
      {
        title: "Five-Tier RBAC",
        detail: "Enforce Owner, Admin, Developer, Finance, and Viewer permissions on every server endpoint.",
      },
      {
        title: "Comprehensive Audit Logs",
        detail: "Track key creation, role changes, refunds, and payouts with actor attribution.",
      },
      {
        title: "CSV Financial Exports",
        detail: "Export formula-safe reports for transactions, settlements, refunds, failures, and customers.",
      },
    ],
    codeSnippet: `// Server-side tenant enforcement on every API call
const ctx = await requireTenantContext(req, "payments:write");
// All queries strictly scoped to ctx.organization.id`,
  },
};
