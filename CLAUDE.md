# Koteme: rules for Claude

Koteme: print-shop quotation SaaS (Next.js 16, Prisma 6 + MariaDB, Auth.js v5 JWT, Hostinger). Rebuilt from a CodeIgniter app kept in `old/` (read-only history). Design docs: `docs/architecture/`. Hosting: `docs/DEPLOY-HOSTINGER.md`. Gotchas learned the hard way: `docs/domain-knowledge.md` (read it first; keep under 8,000 chars; leave it uncommitted).

## Database, schema and migrations: ask first, always

Do NOT do any of these without an explicit yes from the owner in chat, given for that specific change:

- edit `prisma/schema.prisma`
- create, edit, rename or delete anything in `prisma/migrations/`
- run `prisma migrate`, `prisma db push`, `prisma migrate reset`, or any raw DDL (CREATE / ALTER / DROP / TRUNCATE)
- run the seed (`prisma/seed.ts`) or write, update or delete rows in any database (local dev, test, hosted, legacy)
- change DB-level behaviour: indexes, constraints, locking (`FOR UPDATE`), transactions that alter a rule
- touch `DATABASE_URL`, `LEGACY_DATABASE_URL` or any hosted/production database in any way

Reading is fine (queries inside a rolled-back transaction, `SELECT`). Tests that use the test database (`TEST_DATABASE_URL`) are fine.

### How to ask
Before the change, in plain words, give:
1. **What** exactly will change (tables, columns, rows, files).
2. **Why** it is needed and what happens if we do not do it.
3. **Risk**: what could break or be lost, whether existing data is affected, whether it can be undone, and what happens on the hosted site vs local.
4. **Safer option** if one exists, and which one you recommend.
5. **Rollback**: how to undo it.

Then wait for a yes. A yes for one change does not cover the next one.

### Always
- `npm run build` runs `prisma migrate deploy`, so every deploy applies pending migrations to the hosted database. A new migration is therefore a hosted-database change: say so when asking.
- Never run anything against the hosted database. The owner does that.
- Never delete data permanently: prefer archive/flag (owner rule). Ask first if deletion is the only way.
- A schema change needs a new migration (never edit an applied one) and a test.
- If a feature needs a schema or data change and you did not plan for it, stop and ask instead of adding it on the side.

## Owner rules (do not re-ask)
- Vendor = tenant = printing unit. Only SUPERADMIN edits global prices and plans/credits; a unit's price edit is a private override only it sees. 1 credit = 1 finalised quotation.
- Never delete legacy data. Show the impact analysis before any change that alters prices.
- Quotation PDF is A4 and follows the legacy layout. New screens should match how the old app behaved unless told otherwise (check `old/`).
- Sign-up: real email domains only, email confirmed before login. Admins use email + password only.
- Tenant isolation: all unit data goes through `tenantDb` / `requireTenant`; never query another unit's rows. Auth, billing and isolation changes need a test and a careful review.

## Git and files
- One feature per branch, cut from `develop`; PRs go to `develop`; the owner merges `develop` into `main`. Remote `personal` is the real one; `origin` is the old app, never push there.
- Stage named files (no `git add -A`). Never commit `.env*`, secrets or keys. Never print passwords or tokens in chat.
- Use `git worktree` when work on another branch must stay isolated; remove the worktree when done.

### Branch workflow
1. **Ask before changing a branch.** Before editing anything, say which branch you will work on (or create) and what will change, and wait for a yes. Never edit `main` or `develop` directly. Never put unrelated work on a branch that already has its own purpose.
2. **Work on the branch** and check it (lint, typecheck, tests).
3. **When the owner confirms the changes are okay** ("yes", "looks good", "raise the PR"): commit, push to `personal`, and open a PR back into `develop`. Do not raise a PR before that yes. Do not merge it: the owner merges.
4. **Next work starts from the latest `develop`.** After the PR is merged, pull `develop` and cut the next branch from it, so the new branch has all merged code. If the previous PR is not merged yet, say so and ask whether to wait or branch from it.
5. Report the PR link, what was and was not verified, and which branch comes next.

## Other rules
- Nothing is committed, pushed or deployed without an explicit yes.
- Next.js here has breaking changes: read `node_modules/next/dist/docs/` before writing Next code (see AGENTS.md).
- Use the project's own binaries (`node_modules/.bin/vitest`, `tsc --noEmit`, `eslint .`). Before a commit: lint, typecheck and the full suite. Two billing coupon tests can fail at IST day edges (known, unrelated).
- Dev server: `next dev -p 3000` (AUTH_URL/APP_URL are :3000). Stop it by killing the PID on its port, not `pkill`.
- Say plainly what was and was not verified.
