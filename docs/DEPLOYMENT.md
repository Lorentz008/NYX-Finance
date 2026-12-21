# NYX Finance Production Deployment Guide

## Recommended Architecture
- **Web App & Shared REST API**: Vercel (`Next.js 15` App Router at repository root, `vercel.json`)
- **Database**: Managed PostgreSQL 16 (Neon, Supabase, or AWS RDS) with PgBouncer connection pooling
- **Mobile Apps (iOS & Android)**: Expo React Native (`apps/mobile`) distributed via EAS Build & Submit
- **Optional Transactional Email**: Resend (`RESEND_API_KEY`) for verification, password resets & invoices
- **Optional SaaS Subscriptions**: Stripe Billing (`STRIPE_SECRET_KEY`, `STRIPE_PRICE_*_MONTHLY`, `STRIPE_BILLING_WEBHOOK_SECRET`)
- **Optional Connected Payment Sync**: Per-organization encrypted credentials via `/dashboard/integrations` (plus optional fallback `.env` keys)

---

## Step 1: Provision Managed PostgreSQL
Create a PostgreSQL 16 database on Neon, Supabase, or AWS RDS.
For serverless runtimes (Vercel), pass a **pooled connection string** with `?pgbouncer=true&connection_limit=10` while keeping a direct URL available for migrations.

## Step 2: Configure Environment Variables
Set the following server-side secrets in your hosting environment (never place secrets in `NEXT_PUBLIC_*` variables):

- `DATABASE_URL` — Pooled PostgreSQL connection URL
- `NEXTAUTH_URL` — `https://your-domain.com`
- `NEXTAUTH_SECRET` — Strong 32+ char secret (`openssl rand -base64 32`)
- `MOBILE_JWT_SECRET` — Dedicated 32+ char secret for iOS/Android access tokens (`openssl rand -base64 32`)
- `CREDENTIAL_ENCRYPTION_KEY` — Server-side 64-hex AES-256-GCM master key (`openssl rand -hex 32`)
- `CREDENTIAL_ENCRYPTION_KEY_ID` — Key identifier (e.g. `k1`)
- `NEXT_PUBLIC_APP_URL` — `https://your-domain.com`
- `NEXT_PUBLIC_DEMO_MODE` — `"false"` in production (or `"true"` on a demo sandbox deployment)
- `RESEND_API_KEY`, `EMAIL_FROM` — Recommended for transactional auth & invoice emails
- `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` — Optional Google OAuth sign-in
- `STRIPE_SECRET_KEY`, `STRIPE_PRICE_STARTER_MONTHLY`, `STRIPE_PRICE_GROWTH_MONTHLY`, `STRIPE_PRICE_BUSINESS_MONTHLY`, `STRIPE_BILLING_WEBHOOK_SECRET` — Optional live NYX SaaS plan billing
- `NYX_PLAN_OVERRIDES_JSON` — Optional runtime JSON overrides for SaaS pricing & quota limits
- `ENABLE_EXPO_PUSH` — Set `"true"` to forward push alerts to Expo Push Service

## Step 3: Run Production Migrations
**Never** run `prisma migrate reset` or `prisma db push --force-reset` in production.

```bash
npx prisma migrate deploy
```

## Step 4: Deploy & Verify Health
1. Build and deploy the root Next.js app (`vercel --prod`).
2. Verify `GET https://your-domain.com/api/health` returns HTTP `200` with `"database": "connected"` and `"environmentValid": true`.
3. Configure Stripe SaaS Billing webhook endpoint `https://your-domain.com/api/webhooks/stripe-billing` (if using Stripe Billing), and configure each organization's tenant-scoped payment webhooks at `/api/webhooks/razorpay/[connectionId]` and `/api/webhooks/stripe/[connectionId]`.
4. Follow [docs/MOBILE_RELEASE.md](MOBILE_RELEASE.md) to publish the companion iOS and Android binaries pointing at `EXPO_PUBLIC_API_URL=https://your-domain.com`.
