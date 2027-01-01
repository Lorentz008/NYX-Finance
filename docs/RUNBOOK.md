# NYX Finance — Operations Runbook

Incident response and routine operations for the NYX platform. Audience: engineers on call.

## Triage flow

1. **Check health**: `GET https://<app>/api/health?probe=liveness` — process is up?
   `GET /api/health` (readiness) — database reachable? Response includes `version` and `commit`.
2. **Check alerts**: if `ALERT_WEBHOOK_URL` is configured, operational alerts (DB failures, rate-limit failover, payout failures) are posted there. On Vercel, check function logs in the dashboard.
3. **Check database**: `psql "$DATABASE_URL" -c 'select 1'` and `select max("createdAt") from "AuditLog"` to confirm writes.
4. **Check Redis**: rate limiting is fail-closed in production — if Upstash is down, requests are rejected by design. Confirm `UPSTASH_REDIS_REST_URL`/`UPSTASH_REDIS_REST_TOKEN` and check Upstash console.

## Common incidents

### Database down (readiness failing)
- Restore from latest backup (see below). If data loss window unacceptable, escalate before restore — decide explicitly.
- Vercel: check Postgres provider status page (Neon/Supabase/RDS as applicable).

### Sign-in broken for all users
- Check `NEXTAUTH_SECRET` unchanged across deploys. Rotating it invalidates all sessions (users must re-login; no data loss).
- Google OAuth: verify `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` and redirect URIs in the Google console.

### Payments failing
- Per-tenant Stripe/Razorpay keys are stored AES-256-GCM encrypted in the credential vault, not in env. Check `CREDENTIAL_ENCRYPTION_KEY` has not changed; if it changed without rotation, stored credentials are unreadable and must be re-entered by the tenant.
- Webhooks: verify signature header handling (`X-Nyx-Signature`) and that `NYX_WEBHOOK_SECRET` (fallback) matches provider config.
- Cron queue: `/api/cron/process` runs every 15 min via `.github/workflows/nyx-cron.yml` (requires `CRON_SECRET`). If stuck, check the workflow run log; manual trigger: `gh workflow run nyx-cron.yml`.

### Backup restore
- Latest artifact: GitHub Actions → DB Backup workflow (weekly, `db-backup-*` artifacts, 7-day retention) or manual `scripts/backup-db.sh ./backups` (custom pg_dump format).
- Restore: `pg_restore --clean --no-owner --dbname="$TARGET_DATABASE_URL" backups/<file>.dump`
- **Test restores regularly** — an untested backup is not a backup.

### Rollback
- Vercel: promote the previous good deployment (instant). DB migrations are not auto-rolled-back — avoid destructive migrations, or take a pre-migration backup (`scripts/backup-db.sh`) before applying.
- Git: `git revert <bad-commit>` and push — CI gates (lint, typecheck, coverage-gated tests) must pass.

## Key endpoints
- `/api/health` — readiness (DB)
- `/api/health?probe=liveness` — liveness (no deps)
- `/api/v1/ops/status` — authenticated ops status
- `/api/cron/process` — internal queue processor (Bearer `CRON_SECRET`)

## Alerting
Single mechanism today: `ALERT_WEBHOOK_URL` (Slack/Discord/PagerDuty-compatible HTTPS webhook), 60s throttled, SSRF-hardened. For anything more, add a real APM (Sentry/OTel) — tracked as a launch follow-up.

## SLO (target)
- Availability: 99.9% monthly
- Readiness probe p99 < 500ms
- RPO: ≤ 7 days with current weekly backups — improve to ≤ 24h before launch (daily cron in `db-backup.yml` or managed PITR)
