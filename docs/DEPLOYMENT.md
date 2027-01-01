# NYX Finance Production Deployment Guide

## Recommended Architecture
- **Web App & Shared REST API**: Vercel (`Next.js 15` App Router at repository root, `vercel.json`)
- **Database**: Managed PostgreSQL 16 (Neon, Supabase, or AWS RDS) with PgBouncer connection pooling
- **Distributed Rate Limiting**: Upstash Redis REST (`UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`)
- **Persistent Object Storage**: Cloudflare R2, AWS S3, or Supabase Storage (`OBJECT_STORAGE_*`) for expense receipts
- **Background Worker / Cron**: Scheduled `/api/cron/process` triggered by the GitHub Actions workflow (`.github/workflows/nyx-cron.yml`, every 15 min) using `CRON_SECRET` — the single scheduler; do not also configure a Vercel Cron for the same path
- **Error Alerting**: `ALERT_WEBHOOK_URL` (Slack/Discord/PagerDuty-compatible HTTPS webhook) — unhandled request errors (via `src/instrumentation.ts`) and operational alerts are POSTed here; unset means alerts are dropped with a log line
- **Backups**: `scripts/backup-db.sh` (pg_dump custom format) — see [docs/BACKUPS.md](BACKUPS.md)
- **Mobile Apps (iOS & Android)**: Expo React Native (`apps/mobile`) distributed via EAS Build & Submit
- **Optional Transactional Email**: Resend (`RESEND_API_KEY`) for verification, password resets & invoices
- **Optional SaaS Subscriptions**: Stripe Billing (`STRIPE_SECRET_KEY`, `STRIPE_PRICE_*_MONTHLY`, `STRIPE_BILLING_WEBHOOK_SECRET`)
- **Optional Connected Payment Sync**: Per-organization encrypted credentials via `/dashboard/integrations` (plus optional fallback `.env` keys)

---

## Step 1: Provision Managed PostgreSQL
Create a PostgreSQL 16 database on Neon, Supabase, or AWS RDS.
For serverless runtimes (Vercel), pass a **pooled connection string** with `?pgbouncer=true&connection_limit=10` while keeping a direct URL available for migrations.

## Step 2: Configure Required & Optional Environment Variables
Set the following server-side secrets in your hosting environment (never place secrets in `NEXT_PUBLIC_*` variables):

### Required in Production (`NODE_ENV=production`)
- `DATABASE_URL` — Pooled PostgreSQL connection URL
- `NEXTAUTH_URL` — `https://your-domain.com`
- `NEXTAUTH_SECRET` — Strong 32+ char secret (`openssl rand -base64 32`)
- `MOBILE_JWT_SECRET` — Dedicated 32+ char secret for iOS/Android access tokens (`openssl rand -base64 32`)
- `CREDENTIAL_ENCRYPTION_KEY` — Server-side 64-hex AES-256-GCM master key (`openssl rand -hex 32`)
- `CREDENTIAL_ENCRYPTION_KEY_ID` — Key identifier (e.g. `k1`)
- `UPSTASH_REDIS_REST_URL` & `UPSTASH_REDIS_REST_TOKEN` — Upstash Redis REST endpoint & bearer token for distributed rate limiting
- `OBJECT_STORAGE_ENDPOINT`, `OBJECT_STORAGE_BUCKET`, `OBJECT_STORAGE_ACCESS_KEY`, `OBJECT_STORAGE_SECRET_KEY`, `OBJECT_STORAGE_REGION` — Persistent R2/S3/Supabase Storage credentials
- `CRON_SECRET` — Bearer secret (16+ random chars) authenticating `/api/cron/process`
- `TRUSTED_PROXY_PROVIDER` — `"vercel"` (default), `"cloudflare"`, or `"standard"` matching your edge proxy header normalization
- `NEXT_PUBLIC_APP_URL` — `https://your-domain.com`
- `NEXT_PUBLIC_DEMO_MODE` — `"false"` in production (or `"true"` on a demo sandbox deployment)

### Optional Integrations
- `ALERT_WEBHOOK_URL` — Recommended HTTPS webhook for error/operational alerts (see above)
- `RATE_LIMIT_REDIS_KEY_PREFIX` — Namespace prefix (default `"nyx"`)
- `RESEND_API_KEY`, `EMAIL_FROM` — Recommended for transactional auth & invoice emails
- `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` — Optional Google OAuth sign-in
- `STRIPE_SECRET_KEY`, `STRIPE_PRICE_STARTER_MONTHLY`, `STRIPE_PRICE_GROWTH_MONTHLY`, `STRIPE_PRICE_BUSINESS_MONTHLY`, `STRIPE_BILLING_WEBHOOK_SECRET` — Optional live NYX SaaS plan billing
- `NYX_PLAN_OVERRIDES_JSON` — Optional runtime JSON overrides for SaaS pricing & quota limits
- `ENABLE_EXPO_PUSH` — Set `"true"` to forward push alerts to Expo Push Service

## Step 3: Run Production Migrations & Secret Backfill
**Never** run `prisma migrate reset` or `prisma db push --force-reset` in production.

```bash
npx prisma migrate deploy
NODE_ENV=production npx tsx scripts/backfill-webhook-secrets.ts --dry-run
NODE_ENV=production npx tsx scripts/backfill-webhook-secrets.ts
```

## Step 4: Deploy & Verify Pre-Launch Checklist
1. Build and deploy the root Next.js app (`vercel --prod`).
2. Verify `GET https://your-domain.com/api/health` returns HTTP `200` with `"status": "healthy"`, `"database": "connected"`, and `"environmentValid": true`.
3. Confirm `/api/cron/process` succeeds with `Authorization: Bearer $CRON_SECRET` (webhook retries, incremental provider syncs, and auto-reconciliation). `/api/cron/process` is triggered every 15 minutes by the GitHub Actions workflow `.github/workflows/nyx-cron.yml` (requires the `CRON_SECRET` repository secret); do NOT also add a Vercel cron for it unless you remove that workflow, or the endpoint will be double-triggered.
4. Configure Stripe SaaS Billing webhook endpoint `https://your-domain.com/api/webhooks/stripe-billing` (if using Stripe Billing), and configure each organization's tenant-scoped payment webhooks at `/api/webhooks/razorpay/[connectionId]` and `/api/webhooks/stripe/[connectionId]`.
5. Follow [docs/MOBILE_RELEASE.md](MOBILE_RELEASE.md) to publish the companion iOS and Android binaries pointing at `EXPO_PUBLIC_API_URL=https://your-domain.com`.
