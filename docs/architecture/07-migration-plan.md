# 07 — Revamp plan

## Phase 0 — Inputs (blocking)
- ✅ Dump received 2026-11-29 and analysed (09-legacy-data-import.md). Next: load into local MariaDB `koteme_legacy`.
- Rotate PayU / SMS / WhatsApp / DB credentials found in `old/` (see 04).
- Answer open questions Q2-Q4 below.

## Phase 1 — Foundation
- Scaffold Next.js + TS + Tailwind + Prisma in the created folders; env-based config.
- Auth.js: email + password (11-authentication.md), JWT sessions + `sessionVersion`, email verification, password reset, `/onboarding` for the printing-unit name, staff invites, rate limiting.
- Sign-up flow: single `/signup` (name, email, phone, password, **printing unit name**) →
  creates User + Organization + Membership(OWNER) in one transaction, status
  `PENDING_VERIFICATION` until email verified. New unit starts on global prices + trial.
- Tenancy layer (`src/lib/tenancy`) + isolation tests (org A vs org B) before any feature.

## Phase 2 — Price masters
- Models for all 19 price tables + catalogue tables; global/override resolver (rules in
  05-target-architecture.md "Price ownership rules").
- Superadmin UI: edit global prices. Printing-unit UI: see effective prices, edit → private
  override, "Custom" badge, reset to default.
- Tests: unit A override invisible to unit B; non-superadmin cannot write global rows; reset
  restores global; global change reaches non-overridden units only.
- ✅ Built 2026-11-30 (12-price-masters.md): generic PriceItem + registry, 669 global rows imported.

## Phase 3 — Pricing engine (highest risk)
- Port `Estimate.php` into `src/modules/pricing` as pure functions, one file per cost type.
- **Golden tests:** capture ~50 real quotation inputs + outputs from the legacy app (run old app
  locally against the dump) and assert the new engine matches to the paisa.

## Phase 4 — Quotations, customers, staff
- Quotation builder (multi-item, sets), numbering, PDF, email, WhatsApp; customers with work
  status; staff invites (replaces shared staff passwords).

## Phase 5 — Billing & admin
- Plans with credits (08-plans-and-credits.md): seed Free/Pro/Max, credit ledger, monthly grant job, superadmin plan + credit screens.
- Coupons, GST 18%, **Razorpay** (Orders API + Checkout; verify `razorpay_signature` = HMAC-SHA256(order_id|payment_id) server-side; webhook `payment.captured` verified with webhook secret, idempotent by payment_id),
  trial (7 days); admin dashboard, earnings, printing-unit management, sub-admins.

## Phase 6 — Data migration & cutover
- `scripts/migrate-legacy`: ETL per 06 mapping (PHP CLI for `unserialize`), dry-run report with
  row counts and diffs; rehearse twice; freeze old app; final run; legacy users get reset emails.

## Owner answers (2026-11-30)
- Q1 vendor = tenant = printing unit (one sign-up).
- Q2 **Razorpay** replaces PayU. Legacy PayU payments imported as history only.
- Q3 SMS OTP at sign-up **off**; superadmin toggle `PlatformSetting signup.smsOtp`. Email verification stays on.
- Q4 Old quotations **viewable and editable**: legacy payload mapped to `QuoteSpec`; editing re-prices with current prices and shows the old total beside the new one.
- Q5 **Don't delete anything**: orphans go to an "Archived legacy data" org (`isArchive`, superadmin only); duplicate accounts kept (`needsMerge`); junk/unused tables kept in a read-only `koteme_legacy` DB.
- Q6/Q7 **All accounts start on Free** (the earlier Pro grant for the 2 active units is withdrawn).
- Q8 Chatbot: **in-app assistant first**, public quote widget later (see 10-ai-chatbot.md "Rollout").
- Q9 Edits cost credits: create 1, first 2 revisions within 30 days free, then 1 each (08-plans-and-credits.md).

## Phase 8 — Google sign-in (deferred by owner, 2026-11-30)
- Add the Google provider per 11-authentication.md (design + review done; `Account` table already in schema). Needs owner's Google Cloud OAuth client first.

## Phase 7 — AI chatbot (10-ai-chatbot.md)
- Superadmin AI settings (encrypted keys, provider/model), provider adapters, tool loop, interview via `QuoteSpec` validation, in-app assistant; then public quote widget.
- Depends on Phase 3 (pricing engine) and Phase 4 (quotation builder / `QuoteSpec`).

## Open questions
- none open (2026-11-30).
