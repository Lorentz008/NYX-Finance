# NYX Finance — Your Business. Your Money. One Platform.

**NYX Finance** is a global B2B financial operations, multi-provider payment collection, and reconciliation platform with a Next.js 15 web application, PostgreSQL 16 + Prisma data layer, shared TypeScript monorepo packages, and a native **iOS & Android** companion app (`apps/mobile`).

> **Platform Positioning & Security Notice**
> - **B2B FinOps SaaS**: NYX Finance helps businesses collect payments via connected authorized providers (Stripe, Razorpay), issue invoices, log expenses, track 5-stage provider-to-bank settlements, and reconcile discrepancies. NYX Finance is **not** a bank, wallet, or money transmitter.
> - **TEST vs LIVE Isolation**: Sandbox (`TEST`) mode safely simulates transactions and labels every record clearly without moving money. Live collections, UPI QR codes, refunds, and payouts require verified credentials on your connected Stripe or Razorpay account.
> - **Zero Raw Card Storage**: NYX never stores card numbers, CVVs, or UPI PINs. See [Security Architecture](docs/SECURITY.md).

---

## Documentation Suite

- [Product Audit & Architecture Blueprint](docs/NYX_PRODUCT_AUDIT.md)
- [Implementation Progress](docs/IMPLEMENTATION_PROGRESS.md)
- [Security Architecture & Compliance Controls](docs/SECURITY.md)
- [Production Deployment Guide](docs/DEPLOYMENT.md)
- [Mobile App Release Guide (TestFlight & Google Play)](docs/MOBILE_RELEASE.md)
- [Database Setup & Pooling Guide](docs/DATABASE_SETUP.md)
- [Payment Providers Guide](docs/PAYMENT_PROVIDERS.md)
- [Troubleshooting Guide](docs/TROUBLESHOOTING.md)

---

## Workspace Structure

```text
/                       # Next.js 15 Web App + Shared REST API (/api/v1/*)
├── apps/mobile         # Expo React Native iOS & Android app (SecureStore, Biometrics, Push)
├── packages/
│   ├── shared-types    # Shared DTOs, permissions, provider capabilities, SaaS plan catalog
│   ├── financial-core  # Integer minor units, 0/2/3-decimal ISO-4217 math, FX provenance
│   ├── validation      # Shared Zod schemas across Web API & Mobile forms
│   └── api-client      # Unified typed REST client for Web & Mobile
├── prisma/             # PostgreSQL relational schema & migrations
└── tests/              # Vitest unit & PostgreSQL integration suite
```

---

## Quick Local Run

```bash
# 1. Start PostgreSQL 16
/opt/homebrew/opt/postgresql@16/bin/pg_ctl -D /opt/homebrew/var/postgresql@16 -l /opt/homebrew/var/log/postgresql@16.log start

# 2. Configure .env from .env.example, then apply migrations & seed demo data
cp .env.example .env
npx prisma migrate deploy
npx tsx prisma/seed.ts

# 3. Start Web & API
pnpm dev
```

Visit `http://localhost:3000/login` and sign in with **Demo Owner** (`demo@nyxpay.dev` / `NyxDemo2026!`) or create a new global workspace at `/signup`.

> ⚠️ The demo credentials above are for local development only. Never seed demo data (`prisma/seed.ts`) or enable `NEXT_PUBLIC_DEMO_MODE` in a production deployment, and never reuse this password anywhere real.

---

## Verification Commands

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```
