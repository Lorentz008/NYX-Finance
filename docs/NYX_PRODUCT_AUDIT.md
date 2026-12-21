# NYX Finance — Master Audit & Web/Mobile Architecture Blueprint

> **Phase 0 Deliverable:** Comprehensive inspection of `/Users/utkarsh/NYX` and architectural blueprint to evolve NYX into **NYX Finance** (*"Your Business. Your Money. One Platform."* — Global Business Payments & Financial Operations across **Web**, **iOS**, and **Android**).
>
> **Status:** Phase 0 Audit Complete — awaiting approval before Phase 1+ code/workspace modifications.

---

## 1. Current Repository & Architecture Summary

### Installed Stack (`package.json`)
- **Web App:** Next.js `15.5.14` (App Router), React `19.1.0`, TypeScript `5.8.3` (strict mode), Tailwind CSS `3.4.17`.
- **UI & Charts:** Radix UI primitives, `lucide-react` `1.91.0`, `sonner` `2.0.3`, `recharts` `3.11.3`.
- **State & Validation:** `@tanstack/react-query` `5.80.0`, `react-hook-form` `7.55.0`, `zod` `3.24.2`.
- **Backend & Database:** Next.js Route Handlers (`/api/*`), PostgreSQL + Prisma `6.19.3` (2 migrations, 27 models).
- **Auth & Testing:** `next-auth` `4.24.15` (JWT cookies, `bcryptjs` `2.4.3`, optional Google OAuth), `vitest` `3.1.4` (3 test files under `tests/`).

### Current Directory Layout
- `src/app/` — Public pages (`/`, `/pricing`, `/products/*`, `/developers`, `/docs`, `/about`, `/contact`, `/login`, `/signup`, `/forgot-password`, `/reset-password`, `/verify-email`, `/pay/[shortCode]`) and 20 dashboard pages under `src/app/dashboard/`.
- `src/app/api/` — Versioned REST API (`/api/v1/*`), `/api/auth/*`, `/api/organizations`, `/api/pay/*`, `/api/health`, `/api/contact`, and `/api/webhooks/razorpay`.
- `src/lib/` — `auth.ts`, `rbac.ts`, `prisma.ts`, `crypto.ts`, `env.ts`, `money.ts`, `rate-limit.ts`, `idempotency.ts`, `audit.ts`, `csv.ts`, `email.ts`, `demo-seed.ts`, and `payment-engine/*`.
- `prisma/` — `schema.prisma`, `seed.ts`, and `migrations/`.

---

## 2. Functionality Worth Preserving

1. **Multi-Tenant Auth & RBAC Core (`src/lib/auth.ts`, `src/lib/rbac.ts`):** Password hashing, email verification & password reset tokens (`VerificationToken`), login rate limiting, pending team invite auto-activation (`activatePendingInvites`), and `requireTenantContext` enforcing active `OrganizationMember` scoping.
2. **Idempotency, Logging & Crypto Utilities (`src/lib/idempotency.ts`, `src/lib/audit.ts`, `src/lib/crypto.ts`):** DB-backed `IdempotencyRecord` with `requestHash`, `AuditLog`, `ApiRequestLog`, constant-time HMAC-SHA256 verification, and secret-field redaction.
3. **Payment Engine Abstraction (`src/lib/payment-engine/*`):** Clean `PaymentProviderAdapter` interface + `MockPaymentProvider` (TEST sandbox) + `RazorpayProvider` skeleton. Preserve inside `TEST` / Sandbox workflows so existing unit/integration tests remain intact.
4. **Prisma Singleton & Security Headers (`src/lib/prisma.ts`, `next.config.ts`):** Serverless-safe connection reuse and `X-Frame-Options`, `HSTS`, `X-Content-Type-Options`, `Referrer-Policy`, and `Permissions-Policy` headers.
5. **UI Foundation (`src/components/layout/dashboard-shell.tsx`, `src/components/ui/*`):** Light-first fintech design tokens, table/dialog/toast primitives, and `Cmd+K` palette.

---

## 3. Review of Existing Razorpay Payment Engine

- **Provider Selection (`src/lib/payment-engine/provider-registry.ts`):** Switches globally via `process.env.PAYMENT_PROVIDER` + `process.env.RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` (returning `MockPaymentProvider` in `TEST` mode or `503 LIVE_PROVIDER_NOT_CONFIGURED` if unconfigured).
- **Razorpay Client (`src/lib/payment-engine/razorpay-provider.ts`):** Uses `fetch` against `https://api.razorpay.com/v1` with HTTP Basic auth, 10s timeouts, and timing-safe HMAC-SHA256 checkout & webhook verification (`verifyRazorpayCheckoutSignature`, `verifyRazorpayWebhookSignature`).
- **Webhook Handler (`src/app/api/webhooks/razorpay/route.ts`):** Verifies `x-razorpay-signature` against global `RAZORPAY_WEBHOOK_SECRET`, deduplicates via `IncomingProviderEvent(provider, externalEventId)`, and updates `Order`/`Payment`/`Refund`.
- **Gaps for NYX Finance:**
  1. Tied to a single global `.env` merchant account instead of per-organization `ProviderConnection` credentials.
  2. Only covers Orders, Checkout verification, Capture, and Refunds — lacks official Razorpay Payment Links, Razorpay UPI QR Codes (`POST /v1/qr_codes`), and read-only historical/incremental sync (`payments`, `refunds`, `settlements`).
  3. Webhook route uses `prisma.order.findFirst` without organization/connection scoping and falls back to `Date.now()` if `x-razorpay-event-id` header is absent.

---

## 4. Review of Existing Database Models (`prisma/schema.prisma`)

Current schema has **27 models**:
- **Core Auth & Tenancy:** `User`, `Account`, `Session`, `VerificationToken`, `Organization`, `OrganizationMember`
- **Commerce / Gateway Sandbox:** `Customer`, `Order`, `Payment`, `PaymentAttempt`, `PaymentLink`, `SubscriptionPlan`, `Subscription`, `Invoice`, `Refund`, `Beneficiary`, `Payout`, `Settlement`, `Dispute`
- **Platform Ops & Security:** `Webhook`, `WebhookEvent`, `IncomingProviderEvent`, `ApiKey`, `ApiRequestLog`, `AuditLog`, `Notification`, `IdempotencyRecord`

**Key Schema Findings:**
- `PaymentLink`, `Invoice`, `Customer`, `SubscriptionPlan`, `Subscription`, and `Notification` already exist and should be **extended rather than duplicated**.
- `Payment` and `Settlement` represent NYX gateway/sandbox records and should **not** be overloaded with external Stripe/Razorpay/CSV ledger sync data.
- `Organization` and financial models default `currency` to `"INR"` and `country` to `"IN"` with `gstin`/`pan` fields — global markets require neutral/configurable defaults, timezone support, and multi-currency conversion metadata.

---

## 5. Security Issues & Technical Gaps

1. **No Git Version Control Initialized:** `git status` reports the workspace is not a Git repository — unsafe for large multi-phase transformations without an initial commit.
2. **Mobile Auth Gap (`src/lib/rbac.ts`):** `requireTenantContext` currently supports only NextAuth browser cookies or developer API keys (`Bearer nyx_...`, which always assumes role `DEVELOPER`). Native iOS/Android apps need per-user Bearer access/refresh tokens (`MobileSession` / signed JWT) that preserve the user's real `MemberRole`, device session revocation, and `Expo SecureStore` persistence.
3. **Plaintext Secrets in Database:** `Webhook.signingSecret` is stored as plaintext `String`, and `src/lib/crypto.ts` lacks AES-256-GCM authenticated encryption (`CREDENTIAL_ENCRYPTION_KEY`) for per-org provider tokens/API keys.
4. **Global Single-Tenant Razorpay Webhook & Unscoped Order Lookup:** Needs per-connection encrypted webhook secret verification and unique composite references.
5. **In-Memory Rate Limiting (`src/lib/rate-limit.ts`):** Process-local `Map` resets across serverless cold starts/instances; needs DB or lightweight KV rate-limit backing for sensitive auth/webhook/sync endpoints in production.
6. **Currency & Tax Hardcoding (`src/lib/money.ts`):** Fixed 2-decimal math (`100` minor units), `en-IN` formatting, `Cr`/`L` suffixes, and mandatory 18% GST (`calculateTaxMinor`). Fails for 0-decimal (`JPY`, `KRW`), 3-decimal (`KWD`), and non-GST tax regimes (US sales tax, UK/EU VAT, etc.).
7. **In-Memory Analytics Aggregation (`src/app/api/v1/analytics/overview/route.ts`):** Loads full arrays into Node RAM rather than database aggregations.
8. **Hardcoded Secret Check Result:** `grep` scan across `src/`, `docs/`, and `tests/` found zero committed live credentials; `.gitignore` properly ignores `.env` and `.env*.local`.

---

## 6. Proposed Web, Mobile & Monorepo Architecture

### Monorepo Decision: Hybrid Workspace (Low-Risk Evolution)
**Recommendation:** Adopt a **pnpm workspace (`pnpm-workspace.yaml`) keeping the existing Next.js application at the repository root**, and adding `apps/mobile` + shared pure-TypeScript packages under `packages/`.
- **Why NOT move Next.js into `apps/web` right now?** Moving 60+ Next.js routes, Prisma scripts, `tsconfig.json`, and Vercel deployment roots breaks all existing paths and risks subtle build/ORM regressions without adding immediate business value.
- **Target Structure:**
  ```text
  / (Existing Next.js Web App + Shared /api/v1 Backend)
  ├── apps/
  │   └── mobile/              # Expo + React Native + Expo Router (iOS & Android)
  ├── packages/
  │   ├── shared-types/        # Shared API DTOs, capability flags, RBAC permissions, statuses
  │   ├── validation/          # Shared Zod schemas (web forms, API routes, mobile forms)
  │   ├── financial-core/      # Pure integer minor-unit math, ISO-4217 exponents, FX helpers
  │   └── api-client/          # Typed fetch client shared by Web & Mobile
  ├── prisma/                  # Single source-of-truth PostgreSQL schema & migrations
  └── docs/                    # Architecture, Security, Privacy, Compliance, Mobile Release
  ```
- **Why this works best for a solo founder:** Zero duplication of financial logic or Zod schemas, single backend & DB (`/api/v1/*`), and zero disruption to Vercel root Next.js deployment.

### Shared Authentication Architecture (Web + Mobile)
- **Web:** Keeps NextAuth v4 HTTP-only JWT cookies (`/api/auth/*`).
- **Mobile (iOS & Android):** Add `/api/v1/auth/mobile/login`, `/refresh`, `/logout`, `/me` issuing short-lived JWT access tokens + rotating DB-backed `MobileRefreshToken` records stored strictly in **Expo SecureStore** (optionally gated by device biometrics via `expo-local-authentication`). `requireTenantContext` validates `Authorization: Bearer <accessToken>` alongside cookies and API keys while enforcing the exact same `OrganizationMember` RBAC checks.

### Global-First Design Rules
- No hardcoded base currency (`INR`/`USD`) or timezone (`Asia/Kolkata`); each `Organization` configures `baseCurrency`, `country`, `timezone` (IANA string e.g. `America/New_York`, `Europe/London`, `Asia/Singapore`, `Asia/Kolkata`), `businessStructure`, and `taxConfig`.
- Keep source `originalAmountMinor` & `originalCurrency` on every transaction/invoice/expense; whenever reporting converts to `baseCurrency`, persist `convertedAmountMinor`, `fxRate`, `fxTimestamp`, and `fxSource` separately rather than combining raw numbers across currencies.

---

## 7. Proposed Database Changes (Additive & Zero-Duplication)

### Extend Existing Models
- `Organization`: add `legalName`, `businessStructure`, `industry`, `country` (no hardcoded `"IN"` assumption in business logic), `baseCurrency` (replacing India-centric usage cleanly), `timezone` (default `"UTC"`), `address Json?`, `taxIdLabel`, `taxIdValue`, `onboardingCompletedAt`, keeping nullable `gstin`/`pan`.
- `OrganizationMember` + `MemberRole`: extend enum additively with `FINANCE_MANAGER`, `ACCOUNTANT`, `SALES` (keeping `OWNER`, `ADMIN`, `FINANCE`, `DEVELOPER`, `VIEWER`) + `customPermissions Json?`.
- `Customer`: add `billingAddress Json?`, `shippingAddress Json?`, `taxId`, `taxCountry`, `externalRefs Json?`.
- `PaymentLink`: add `providerConnectionId?`, `provider`, `providerLinkId?`, `providerUrl?`, `referenceId?`, `invoiceId?`, `qrCodeId?`, `mode`.
- `Invoice`: extend into full invoicing (`subtotalMinor`, `discountMinor`, `taxMinor`, `totalMinor`/`amountMinor`, `amountPaidMinor`, `issueDate`, `paymentTerms`, `notes`, `taxConfig Json?`, `billingSnapshot Json?`, `paymentLinkId?`, `qrCodeId?`, status enum `DRAFT | ISSUED | PARTIALLY_PAID | PAID | OVERDUE | CANCELLED`).
- `SubscriptionPlan` / `Subscription` & `Notification`: link optionally to `ProviderConnection` / external IDs; add `eventType` & channel metadata.
- `Webhook`: encrypt `signingSecret` at rest.

### Add New Models
1. `MobileSession` (rotating hashed refresh tokens, device info, revocation)
2. `ProviderConnection` & `SyncCursor` (encrypted credentials, capability flags, per-resource sync cursors)
3. `QRCode` (official provider QR codes — e.g. Razorpay UPI QR / provider checkout QR — never fabricated)
4. `PaymentRequest` (hosted checkout / collection intent records)
5. `Product` (products & services catalog with integer minor price, currency, tax category/bps, optional inventory count)
6. `InvoiceItem` & `InvoicePayment` (line items + partial/verified payment allocations)
7. `ExternalTransaction` (unified **All Payments** ledger with FX conversion fields + unique `(organizationId, provider, externalTransactionId)` deduplication)
8. `ExternalPayout` (5-stage settlement transparency: `PROVIDER_RECEIVED -> PROVIDER_CAPTURED -> SETTLEMENT_INITIATED -> SETTLEMENT_COMPLETED -> BANK_VERIFIED`)
9. `ImportedFile` (CSV payment/settlement/expense/bank statement import jobs & downloadable error reports)
10. `ReconciliationRun` & `ReconciliationMatch` (deterministic multi-stage matching + explainability + review audit)
11. `Expense` & `ExpenseAttachment` (vendor, category, manual/CSV source tag, recurring schedule, stored receipt metadata)
12. `NotificationPreference` & `PushDeviceToken` (in-app, email, Expo push token preferences without leaking sensitive amounts in push previews)
13. `OrganizationSubscription` & `UsageRecord` (NYX SaaS plans: `FREE`, `STARTER $29`, `GROWTH $79`, `BUSINESS $199`, strictly isolated from merchant payment connections)

---

## 8. Minimum Required External Services & Estimated Infrastructure Costs

### Minimum Required Infrastructure (Low-Cost Launch Stack)
| Category | Recommended Service | Purpose | Estimated Monthly Cost (Early Stage) |
|---|---|---|---|
| **Web & API Hosting** | Vercel | Next.js web app + `/api/v1/*` serverless APIs + cron triggers | **$0** (Hobby for dev) -> **$20/mo** (Pro for commercial SaaS) |
| **PostgreSQL Database** | Neon or Supabase Postgres | Managed PostgreSQL with automated backups & pooling | **$0** (Free tier) -> **$19–$25/mo** (Launch/Pro) |
| **Object Storage** | Cloudflare R2 or Supabase Storage | Invoice PDFs, expense receipts, CSV import files/error reports | **$0–$5/mo** (free tiers up to 10GB / 1GB) |
| **Transactional Email** | Resend | Email verification, password reset, invoice emails, alert digests | **$0** (3,000 emails/mo free) -> **$20/mo** |
| **Mobile Build & Push** | Expo Application Services (EAS) | iOS/Android cloud builds, TestFlight/Play submit, Expo Push | **$0** (Free tier) -> **$19/mo** (if build queues grow) |
| **Error Monitoring** | Sentry | Web, API, and React Native crash/error tracking | **$0** (Developer free tier) |
| **App Store Accounts** | Apple Developer + Google Play Console | App Store & Google Play publishing | **$99/year** (Apple) + **$25 one-time** (Google) |

**Total Estimated Fixed Burn:**
- **Development / Internal Testing:** ~$0/month (+ Apple $99/yr + Google $25 one-time when ready to submit to stores).
- **Early Commercial Production Launch:** ~$40–$70/month (Vercel Pro + Managed Postgres + custom domain), scaling only with real customer usage.

---

## 9. Required Provider Accounts, Permissions & Regulatory/Store Dependencies

### A. Payment Provider Accounts & Permissions Required
1. **Razorpay (India & supported corridors):**
   - Standard Razorpay Merchant Account (activated KYC for live transactions).
   - **Important:** Official **UPI QR Codes API**, **Payment Links**, **Settlements**, and **Subscriptions** require merchant activation/enablement on the connected Razorpay account (and for multi-merchant SaaS collection on behalf of businesses, Razorpay Partner / OAuth onboarding or merchant-provided API keys where authorized).
2. **Stripe (US, UK, CA, AU, EU, SG, UAE, etc.):**
   - Stripe Platform account for **Stripe Connect** (Standard or Express OAuth flow to connect customer businesses cleanly) — OR restricted read/collection API keys during early pilot.
   - **Separate Stripe Billing account/mode** strictly for charging NYX SaaS subscriptions (`FREE/STARTER/GROWTH/BUSINESS`).
   - Availability of payment methods (Cards, ACH, SEPA, PayNow, UPI, etc.) varies by merchant country and Stripe account approval.
3. **Optional Future Providers:** PayPal REST API, Open Banking / Plaid / Account Aggregator (only when bank verification is explicitly added later).

### B. Legal, Compliance & App Store Launch Dependencies
1. **Platform Positioning & Disclaimers:** Legal Privacy Policy, Terms of Service, Cookie Policy, and clear disclosures that NYX Finance is financial operations software (not a licensed bank, wallet, or money transmitter).
2. **Data Protection & PCI Scope:** Using provider-hosted checkouts/links keeps raw card numbers out of NYX servers (minimizing PCI scope), while encrypted credential storage + GDPR/DPDP export/deletion workflows are required before EU/India/UK commercial rollout.
3. **Apple App Store Review Considerations:**
   - Apple strictly reviews financial apps and digital-goods billing: NYX SaaS plan upgrades purchased inside iOS for SaaS access should avoid triggering In-App Purchase guideline conflicts (typically handled cleanly as B2B multi-platform SaaS account management or compliant Reader/Enterprise patterns; review App Store Guideline 3.1.3(a)/(b) carefully before enabling in-app plan checkout on iOS!).
   - Demo test account credentials, clear biometric/camera/file permission usage strings (`NSCameraUsageDescription`, `NSFaceIDUsageDescription`), and privacy nutrition labels are required for submission.
4. **Google Play Store Requirements:**
   - Completed **Data Safety** form, **Financial Features Declaration** (clarifying NYX does not provide loans, banking, or custody funds), privacy policy URL, and closed testing (12+ testers for 14 days if publishing under a new personal Play account; organization Play accounts avoid the personal tester hurdle).

---

## 10. Phased Implementation Plan (Aligned with Part 17)

- **PHASE 0 — Audit & Planning *(Current Phase — Complete)***
  - Repository, DB, Razorpay, security, web/mobile architecture audit (`docs/NYX_PRODUCT_AUDIT.md`). Wait for approval.
- **PHASE 1 — Foundation (Web + Mobile Workspace + Core Security)**
  - Set up `pnpm-workspace.yaml` with shared packages (`packages/shared-types`, `packages/financial-core`, `packages/validation`, `packages/api-client`) and `apps/mobile` (Expo + Expo Router + SecureStore + bottom tabs shell).
  - Add AES-256-GCM encryption (`CREDENTIAL_ENCRYPTION_KEY`), `MobileSession` bearer auth, extended `MemberRole` RBAC, additive Prisma schema + safe migration, global ISO-4217 currency/timezone utilities, and the 6-section collapsible web dashboard shell + onboarding flow.
- **PHASE 2 — Payment Collection & Unified Inbox**
  - Per-org `ProviderConnection` & capability registry (`razorpay`, `stripe`, `csv`, `mock`).
  - Official Razorpay Payment Links & UPI QR codes + Stripe Checkout/Payment Links, server-side status verification, tenant-scoped webhooks, and deduplicated **All Payments** inbox (web + mobile).
- **PHASE 3 — Business Management (CRM, Catalog, Invoicing, Refunds)**
  - Customer CRM (with deduping & history), Products & Services catalog, full Invoicing (line items, configurable taxes, PDF generation, email delivery, attached payment link/QR, partial payments), and provider-verified Refunds.
- **PHASE 4 — Financial Operations (Settlements, Reconciliation, CSV, Expenses)**
  - CSV ingestion pipeline (payments, settlements, expenses, bank statements with mapping/preview/error export), deterministic multi-stage Reconciliation Engine + review queue, 5-stage Settlement transparency, and Expense management + receipt uploads.
- **PHASE 5 — Financial Intelligence & Notifications**
  - Trusted backend calculations for Dashboard Overview, Revenue, Cash Flow, Fees & Profitability, downloadable reports, and configurable In-App + Email + Push Notification Center.
- **PHASE 6 — Mobile Completion**
  - Full mobile Home / Payments / Collect (QR, Links, Invoices, Native Share) / Finance / More flows, biometric unlock, deep linking, PDF sharing, and safe read-only caching.
- **PHASE 7 — SaaS Billing & Monetization**
  - `FREE / STARTER / GROWTH / BUSINESS` plan entitlements, usage metering, trial/upgrade/cancel architecture (isolated from customer merchant integrations), and billing history.
- **PHASE 8 — Security Hardening, QA & Production Launch**
  - Missing marketing/SEO pages (`/features`, `/integrations`, `/security`, `/blog`, `/privacy`, `/terms`, `/cookies`, sitemap/robots), full `docs/*` suite (`SECURITY.md`, `PRIVACY_AND_DATA_HANDLING.md`, `COMPLIANCE_CONSIDERATIONS.md`, `MOBILE_RELEASE.md`, etc.), automated web/API/isolation/reconciliation tests, EAS TestFlight & Play internal builds, and production launch checklist.

---

### Missing Environment Variables Needed Later (Documented in `.env.example`, Never Committed)
- `CREDENTIAL_ENCRYPTION_KEY` *(Required in Phase 1 before storing provider tokens or migrating `Webhook.signingSecret`)*
- `MOBILE_JWT_SECRET` *(Required in Phase 1 for native mobile Bearer access tokens)*
- `STRIPE_CLIENT_ID`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` *(Phase 2+ for Stripe Connect / SaaS Billing)*
- `OBJECT_STORAGE_ENDPOINT`, `OBJECT_STORAGE_BUCKET`, `OBJECT_STORAGE_ACCESS_KEY`, `OBJECT_STORAGE_SECRET_KEY` *(Phase 3/4 for PDFs & receipts)*
- `EXPO_PUBLIC_API_URL` *(Inside `apps/mobile/.env` — URL only, never secrets)*
- `CRON_SECRET` *(Phase 4+ for secured scheduled sync jobs)*
