# 15 — Billing (Phase 5, DESIGN)

Owner rules: 08-plans-and-credits.md (plans/credits superadmin-managed, GST 18 %, coupons, Razorpay),
14 (credit ledger, locks). Money in **integer paise** for the provider; Prisma Decimal in DB.

## Price of a purchase (server only)
`base = plan.priceInr`; coupon (active, code matches, `validFrom ≤ today ≤ validTo`, coupon.planId =
plan) → `discount = round(base × pct / 100, 2)`; `taxable = base − discount`; `gst = round(taxable × 18 %, 2)`;
`total = taxable + gst`. Rounding: half-up to paise on Decimal (no floats). Free plan cannot be bought.

## Flow (Razorpay Orders + Standard Checkout)
1. Owner opens `/billing`, picks a plan (+ coupon) → server action `startPurchase(planId, coupon)`:
   recompute price; refuse if plan inactive/free or (rule A below) not allowed; create `Subscription`
   row `PENDING` (snapshot of base/discount/gst/total/coupon, planId, organizationId); create a Razorpay
   order via REST `POST /v1/orders` (Basic auth key_id:key_secret) with `amount` = total paise,
   `currency INR`, `receipt` = subscription id, `notes.subscriptionId/organizationId`; store
   `providerOrderId`. Return order id + key_id to the page.
2. Page opens Razorpay Checkout (script `https://checkout.razorpay.com/v1/checkout.js`, billing page
   only). On success Razorpay returns `razorpay_payment_id`, `razorpay_order_id`, `razorpay_signature`.
3. Client posts them to `confirmPayment`. Server verifies
   `HMAC_SHA256(order_id + "|" + payment_id, key_secret) === signature` (timing-safe), then FETCHES the
   payment `GET /v1/payments/{id}` and requires `status = captured`, `order_id` = ours, `amount` =
   snapshot total, `currency = INR`. Then `activate(subscription, paymentId)`.
4. Webhook `POST /api/webhooks/razorpay` (events `payment.captured`, `order.paid`): verify
   `X-Razorpay-Signature = HMAC_SHA256(raw body, webhook_secret)` (timing-safe, raw bytes), look up the
   subscription by `order_id`, check amount/currency, `activate(...)`. Covers closed tabs.
5. `activate` is idempotent: one transaction, lock Organization then the Subscription row; if
   already SUCCESS → no-op; else set SUCCESS, `providerTxnId = payment_id` (unique), `startsAt`,
   `endsAt`, switch the unit's plan and credits (below).

## Plan changes (rule A, from 08)
- **Renew** same plan: `startsAt = max(now, current active endsAt)`, `endsAt = startsAt + periodDays`;
  credits unchanged until the next period roll (renewal extends, does not re-grant).
- **Upgrade** (more expensive plan): starts now; the unit's plan switches immediately; unused MONTHLY
  credits expire (EXPIRY) and the new plan's `creditsPerMonth` is granted (PLAN_GRANT) with
  `currentPeriodStart = now`; the old subscription's `endsAt` is cut to now. No proration (owner rule).
- **Downgrade** (cheaper paid plan) while a paid plan is active: not offered in this phase (buy after
  expiry). Free is never bought.
- **Expiry**: when the active subscription's `endsAt ≤ now`, the next `ensureCurrentPeriod` (every
  finalise / preview / the daily job) moves the unit to the Free plan before granting.

## Coupons
`Coupon`: code (unique, upper-case), name, discountPct (0 < pct ≤ 100), validFrom/To, planId, + new
`active Boolean`, `maxRedemptions Int?`, `redemptions Int`. A redemption is counted only at
activation (inside the lock); if the limit was reached meanwhile the payment still activates (money
taken) and the coupon is just exhausted for others.

## Superadmin (`/admin`, SUPERADMIN only)
- Plans: edit name, price, periodDays, creditsPerMonth, maxStaff, aiMessagesPerMonth, active. Price
  changes affect new purchases only (snapshots).
- Coupons: create, deactivate.
- Units: list (plan, ends, credits); **adjust credits** (± bonus, required note) → ADMIN_ADJUST ledger
  row under the org lock; bonus cannot go below 0.
- Earnings: SUCCESS subscriptions by month (total, GST), from snapshots.

## Daily job
`scripts/jobs/roll-credit-periods.ts`: for every unit, in its own transaction: lock, expire plan if
ended, `ensureCurrentPeriod`. Idempotent; run daily by the host's cron.

## Config (env, never in code)
`RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` (test-mode keys in dev).
The provider is behind an interface so tests use a fake.

## Out of scope (noted)
GST tax invoice PDF for the purchase; refunds of plan payments (manual in Razorpay dashboard).

## Changes after design review (2026-11-30, all adopted)
1. **Change type decided in `activate` under the lock**, against the plan in effect then:
   same plan → renewal (starts at the current paid `endsAt`); more expensive (by plan sortOrder) →
   upgrade (starts now; the current paid row is cut to now; any future-dated rows of other plans are
   recorded as PaymentIssue REFUND_DUE for manual refund); cheaper → queued, starts at current `endsAt`.
2. **Plan in effect = the SUCCESS subscription covering now** (`startsAt ≤ now < endsAt`), else Free.
   `syncPlan(tx, org, now)` runs first in `ensureCurrentPeriod` (before its early return) and in
   `activate`: if the effective plan differs from `org.planId` → expire monthly credits, grant the new
   plan's credits (from the subscription snapshot), reset `currentPeriodStart = now`.
3. **Coupons:** one use per unit (SUCCESS or live PENDING), live PENDING rows count toward
   `maxRedemptions`, totals below ₹1 are refused.
4. **PENDING lifecycle:** a repeat click reuses the unit's live PENDING row when plan + coupon + amount
   match (30 min), otherwise older live rows become SUPERSEDED. `activate` accepts PENDING /
   SUPERSEDED / FAILED rows (late captures still activate). A captured payment on an order whose row is
   already SUCCESS with a different payment id → PaymentIssue DUPLICATE_PAYMENT (refund due).
5. **Snapshot** `periodDays` and `creditsPerMonth` on Subscription; `activate` uses them.
- Confirm captures an `authorized` payment (`POST /v1/payments/{id}/capture`) instead of refusing it.
- Superadmin credit adjustments carry a one-time `requestId` (unique) → double submit is a no-op.
- Confirm also checks the subscription's organizationId equals the session unit.

## Changes after end review (2026-11-30)
- Coupons: a unit's open coupon order (any age) is reused instead of creating a second discounted order.
  Other units' unpaid coupon orders from the last 24 h count toward `maxRedemptions`. `activate` still
  honours a paid order (money taken) but records `COUPON_REUSE` / `COUPON_OVER_LIMIT` PaymentIssues.
- Coupon validity uses the IST calendar date.
- Confirm reports `mismatch` / `duplicate-payment` instead of claiming success; provider errors become a
  friendly message; a capture that loses a race to auto-capture re-fetches and accepts `captured`.
- Webhook also handles `payment.authorized` (manual-capture accounts, closed tab): captures if the amount
  matches, then activates. Subscribe to `payment.authorized`, `payment.captured`, `order.paid`.
- Upgrade only when the new plan's sortOrder is strictly higher; equal → queued.
- A paid plan must cost ≥ ₹1.
- `Subscription.paidAt` set at activation; earnings grouped by IST month of payment, excluding periods
  replaced by an upgrade (refund due).
