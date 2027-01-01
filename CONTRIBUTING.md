# Contributing to NYX Finance

## Prerequisites
- Node.js 22+, pnpm 11 (`npm i -g pnpm`), PostgreSQL 16 (see [docs/DATABASE_SETUP.md](docs/DATABASE_SETUP.md))

## Setup
```bash
pnpm install
cp .env.example .env
npx prisma migrate deploy
pnpm db:seed   # demo data — never run against production
pnpm dev
```

## Verify before opening a PR
```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm test:coverage   # enforces coverage thresholds (ratchet — do not lower)
pnpm build
```

## Expectations
- All changes via pull request; CI must be green (lint, typecheck, tests with coverage gate, e2e, build, dependency audit).
- Never commit secrets. `.env` files are gitignored — keep it that way.
- New API routes must go through `requireTenantContext` (`src/lib/rbac.ts`) with an explicit permission.
- Add or update tests for behavior changes; keep the coverage ratchet moving up, not down.
- Database changes: additive Prisma migrations only; never edit applied migrations.
- Payment flows must preserve the TEST vs LIVE provider isolation.
