# Domain knowledge (Koteme)

- Legacy app is CodeIgniter 3 in `old/`; live code = un-suffixed `old/application/{controllers,models,views,helpers}`. Dated folders/zips are history.
- Legacy price tables: `userId = 1` = superadmin global defaults; shop rows override by natural key (UNION + NOT EXISTS in `Quotation_Model`).
- Quotations in `quotation_details` are PHP `serialize()` blobs → ETL needs PHP CLI `unserialize`.
- Plan price = base − coupon % then +18% GST; trial = 7 days from `trial_activated_on`.
- Legacy bug: `Items::checkLoggedInUserPlan` exits with "no payment" before the trial check.
- Legacy dump (2026-11-29) lives outside repo (~/Downloads); parse offline with scripts/migrate-legacy/analysis (no DB server; local MariaDB not running). All 586 serialized quotation fields unserialize; legacy `customers` = job register (work_status 0-3).
- Owner rule: vendor = tenant = printing unit (one sign-up type). Global prices SUPERADMIN-only; unit edits create private overrides visible only to that unit; reset deletes override.
- Owner rule: only SUPERADMIN creates plans and sets credits; seed Free 20 / Pro 150 / Max 1000 credits per month; 1 credit = 1 finalised quotation.
- Owner answers 2026-11-30: Razorpay (not PayU); SMS OTP off, superadmin toggle; legacy quotations editable; never delete legacy data (archive org, needsMerge dupes, junk tables kept in koteme_legacy); 2 active units get Pro.
- Chatbot: own tool loop with provider adapters (Anthropic default claude-opus-5-5; forced tool_choice 400s → auto + strict). Interview completeness enforced server-side by QuoteSpec validation, not by the prompt.
- Schema check without project setup: `DATABASE_URL="mysql://u:p@localhost:3306/x" npx -y prisma@6.19.0 validate --schema prisma/schema.prisma` (run from scratch dir). Composite FKs (organizationId, id) need explicit onDelete: Restrict on optional relations.
- Owner Q7-Q9 (2026-11-30): all accounts start Free (no Pro grant); in-app assistant before public widget; credits: create 1, 2 free revisions in 30 days, then 1; customer change = new quotation. 28% of legacy quotes were re-dos within 3 days.
- Auth: Auth.js v5 Credentials provider does not create DB sessions → JWT + User.sessionVersion checked in one requireSession() (pages, server actions, route handlers). Google auto-link only on Google email_verified; unverified Koteme rows are taken over (password cleared).
- Phase 1 stack: Next 16.4.6, Prisma 6.19.0 (not 7), TS 5.9, Auth.js 5.0.0-beta.32, MariaDB via `brew services start mariadb`. DBs koteme_dev/_test/_shadow/_legacy; creds in .env.local (+ .env copy for prisma CLI).
- npm 11 blocks install scripts: `npm approve-scripts @prisma/client @prisma/engines esbuild prisma` then `npm rebuild ...`.
- Checks: `node_modules/.bin/vitest run` (global-setup runs `migrate deploy` on koteme_test), `tsc --noEmit`, `eslint .`, `next build`. Dev: `next dev -p 3100` but AUTH_URL/APP_URL are :3000 (redirects jump ports).
- Migrations: `migrate dev` hangs/refuses non-interactively; use `prisma migrate diff --from-migrations prisma/migrations --to-schema-datamodel prisma/schema.prisma --shadow-database-url $SHADOW_DATABASE_URL --script` → new folder → `migrate deploy`. Columns not in schema.prisma get DROPPED as drift; CHECK constraints survive. MariaDB always shows JSON MODIFY drift (harmless).
- tenantDb: scalar-only writes, AND-scoped wheres, Organization own-row + profile-field allowlist, no reads through Plan/User relations.
- Prices: one PriceItem table + registry (legacy column names as field keys). MariaDB forbids CHECKs on columns changed by cascading FK actions (error 1901) → use ON UPDATE RESTRICT. Default collation utf8mb4_unicode_ci merges accents/case — use utf8mb4_bin for code-normalised keys. Prisma upsert on MySQL is read-then-write (P2002 race).
- Import global prices: `npx tsx scripts/migrate-legacy/import-global-prices.ts [--apply]` (create-only). Local superadmin password: `npx tsx scripts/dev/set-superadmin-password.ts` (value in .env.local SUPERADMIN_DEV_PASSWORD).
- Price import verified 2026-11-30: `python3 -I scripts/migrate-legacy/verify-global-prices.py` → 672 rows, 3,998 values, 0 missing, 0 mismatched. Legacy special_paper.sheet_size values end in 
 (0x0D); import trims them — MySQL TRIM() only strips spaces.
- Pricing golden tests: only quotations since 2024-11 match current legacy code (older ones used per-sheet paper + different set logic). Fixtures: tests/pricing/fixtures (export via scripts/migrate-legacy/export-quotations.php + export-price-snapshot.py). mariadb --batch output contains 
 inside values: read bytes, split on 
 only. Vitest hides console of passing tests — write debug output to a file.
- Pricing port gotchas: legacy custom sizes have no unit (>60 = mm); offset paper optional; digital totals always include a chosen paper; golden end-to-end must rebuild specs from INPUTS (not stored sheet counts) to be independent.
- Migration recipe: generate diff BEFORE creating the new migration folder (an empty folder is replayed and fails "Query was empty").
- Stopping `next dev`: also kill the child `next-server` process (pkill on "next dev" leaves it listening on the port).
- Quotations: every write locks (Org → Quotation, READ COMMITTED) and checks status+revision+version; finalise takes confirmedCost. Raw $queryRaw on MariaDB returns JSON columns as strings — JSON.parse.
- PDF: pdfkit 0.20.2 + @fontsource Noto Sans woff subsets (latin / latin-ext / devanagari incl. ₹) read from node_modules at runtime; text split into script runs. Test PDF content via renderQuotationPdf onText hook, not raw bytes.
- pdfkit/png-js decodes PNGs with alpha fully in memory and lets a later IHDR override size: validate logo size via IHDR count + openImage() dims.
- Next 16 refuses a 2nd `next dev` in the same dir ("Another next dev server is already running") — no :3100 beside the user's :3000. After `prisma generate` a running dev server keeps the OLD client (new models undefined, new fields "Unknown field") until restarted.
- Inventory (doc 16): ledger StockMovement append-only + StockBalance cache via raw `INSERT … ON DUPLICATE KEY UPDATE` under item `FOR UPDATE`; gate = `Plan.inventory` of `effectivePlan` (not cached planId); staff rights = `Membership.permissions` keys (src/lib/auth/permissions.ts), owner has all. No-rate inflows store unitCost NULL (else replay corrupts avg).
- Zod 4: `.default()` after `.transform()` must be the OUTPUT type — put the fallback inside the transform instead.
- Tests: `SET FOREIGN_KEY_CHECKS=0` is per connection — resetDb must run it and the TRUNCATEs in one `$transaction` (pooled connections caused random "Cannot truncate a table referenced in a foreign key" failures, fixed 2026-12-01). The 2 coupon tests fail at IST day edges (pre-existing).
