# Database backups

NYX uses Postgres (Neon/RDS/self-hosted — anything `pg_dump` can reach).

## Manual backup

```bash
DATABASE_URL=postgres://user:pass@host:5432/nyx scripts/backup-db.sh ./backups
```

Produces a custom-format dump `backups/nyx-<UTC timestamp>.dump` (mode 600).

## Restore

```bash
pg_restore --clean --no-owner --dbname="$TARGET_DATABASE_URL" backups/nyx-<timestamp>.dump
```

Always restore into a scratch database first and run `pnpm test` against it before touching production.

## Scheduled backups

- **Neon**: enable PITR / scheduled branches (7–30 day retention) in the project settings — preferred, zero code.
- **Self-hosted / RDS**: cron or the platform's snapshot feature; keep the `pg_dump` script above as the portable option.

## Retention & verification

- Keep at least 7 daily + 4 weekly dumps, encrypted at rest (S3 SSE or equivalent).
- Quarterly: restore the latest dump to a scratch instance and run the smoke test suite. A backup you have never restored is not a backup.

## Notes

- The script never prints `DATABASE_URL`; do not wrap it in `set -x`.
- Dumps contain PII and credential ciphertext — treat them like secrets. Do not commit them (`backups/` should stay untracked).
