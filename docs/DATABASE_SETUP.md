# NYX Database Setup & Operations Guide

## Schema Overview
NYX uses PostgreSQL 16 + Prisma ORM (`prisma/schema.prisma`). All monetary values (`amountMinor`, `feeMinor`, `taxMinor`, `refundedMinor`, `grossMinor`, `netMinor`, `refundDeductionsMinor`) are stored as **integer minor units** (e.g. paise / cents) — never floating-point numbers.

## Local Development Database
### Option A: Local Homebrew PostgreSQL 16
```bash
/opt/homebrew/opt/postgresql@16/bin/pg_ctl -D /opt/homebrew/var/postgresql@16 -l /opt/homebrew/var/log/postgresql@16.log start
createdb nyx
npx prisma migrate deploy
npx tsx prisma/seed.ts
```

### Option B: Docker Compose
```bash
docker compose up -d
# Update DATABASE_URL in .env to:
# postgresql://nyx:nyx_dev_password@localhost:5432/nyx?schema=public
npx prisma migrate deploy
npx tsx prisma/seed.ts
```

## Connection Pooling in Production
For serverless deployments (Vercel), configure `DATABASE_URL` with PgBouncer / Prisma pooling parameters:
```
postgresql://USER:PASSWORD@POOLER_HOST:5432/nyx?sslmode=require&pgbouncer=true&connection_limit=10
```

## Backups & Migrations
- Always generate migrations cleanly and apply them with `npx prisma migrate deploy`.
- Soft-deleted records (`Organization.deletedAt`, `Customer.deletedAt`, `Beneficiary.deletedAt`) preserve financial and audit history integrity.
