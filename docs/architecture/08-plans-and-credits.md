# 08 — Plans & credits

## Owner rules (2026-11-30)

- **Only SUPERADMIN** creates, edits, deactivates plans and sets each plan's price and credits.
- The app ships with three seeded plans: **Free, Pro, Max**. The numbers below are starting
  values; the superadmin changes them in `/admin/plans` without a code change.

## What a credit is

**Finalising a new quotation costs 4 credits, a paid revision 2** (decided 2026-12-09; was 1 and 1). One quotation (one quotation number / legacy `QTN…` group, any number of
items or sets inside it).

Free (no credit): trying prices in the calculator, saving drafts, editing a draft, viewing /
re-downloading / re-sending an already finalised quotation, managing customers, jobs, prices.

Edge rules:
- Two balances per unit: **monthly** (plan allowance, expires each period) and **bonus**
  (superadmin top-ups + migration grant, never expire). Debits use monthly first, then bonus
  (review finding D).
- Finalising locks the org row (`SELECT … FOR UPDATE`), re-checks the quotation is still
  `DRAFT` for this revision, checks `monthly + bonus >= 1` and debits — all in one transaction.
  Ledger unique `(quotationId, revision, reason)` makes a double debit impossible. Zero balance
  → quotation stays draft, user sees "Out of credits – upgrade or wait until <next grant date>".
- Cancelling a finalised quotation within 24 h refunds the credit once per revision (same unique key).
- Editing a finalised quotation opens **revision + 1**; its cost follows the table below (owner Q9:
  edits cost credits).

## Credit cost: create vs edit (owner Q9, 2026-11-30)

Evidence: in the legacy app (no edit button) **80 of 286 quotations (28%)** were made within 3
days of another for the same unit + product — re-dos after customer negotiation. Charging every
tweak would raise credit use by ~40% and push people to avoid revising; charging nothing lets one
paid quote be reused forever. So: negotiation revisions are cheap, reuse is not.

| Action | Cost |
| --- | --- |
| Calculator, drafts, editing a **draft**, chatbot drafts | 0 |
| View / download PDF / resend a finalised quotation | 0 |
| **Finalise a new quotation** | **4 credits** |
| **Revise** a finalised quotation — same customer, within **30 days** of its first finalisation, revisions 1-2 | **0** |
| Revise — 3rd and later revision, or after 30 days | **2 credits** |
| Change the customer | not a revision: "Duplicate as new" → **4 credits** |
| Imported legacy quotation — first revision | **0** (one time), then the rules above with the 30 days counted from that revision |
| Cancel within 24 h of finalising/revising | refund of whatever that revision cost |

All four numbers are superadmin settings (`PlatformSetting`): `credits.createCost = 1`,
`credits.revisionCost = 1`, `credits.freeRevisions = 2`, `credits.revisionWindowDays = 30`.
The revise screen shows the cost **before** the user confirms ("This revision is free — 1 of 2
free revisions left" / "This revision costs 2 credits").
- Staff use the unit's shared balance.

## Seed plans (superadmin can change everything in this table)

| | **Free** | **Pro** | **Max** |
| --- | --- | --- | --- |
| Price | ₹0 | set by superadmin (suggest ₹10,000 / year = legacy "Personal") | set by superadmin (suggest ₹14,900 / year = legacy "Business") |
| Billing period | none (forever) | 12 months (monthly option possible) | 12 months |
| **Credits per month** | **20** | **100** | **500** |
| Staff seats | 0 | 3 | 10 |
| Custom prices (override global) | yes | yes | yes |
| Logo + T&C on PDF | no ("Made with Koteme" footer) | yes | yes |
| WhatsApp work-status messages | no | yes | yes |
| Jobs register | yes | yes | yes |
| AI assistant messages / month | 50 | 1,000 | 5,000 |
| Public quote chatbot widget | no | yes | yes |
| Default at sign-up | ✔ | | |

Why these numbers (from the legacy data, 2020-2026): a shop makes a **median 2, p90 21, max 59**
quotations a month. At 4 credits per new quotation (2026-12-09): Free 20 = 5 new quotations a month, Pro 100 = 25, Max 500 = 125.
(Original sizing at 1 credit each: Free 20, Pro 150 = ~2.5× the busiest shop seen, Max 1,000.)

GST 18% is added on top of the plan price at checkout (legacy rule). Coupons (percent off,
valid dates, per plan) stay, superadmin-managed.

## Grant and expiry

- **Every** unit has a current period (`currentPeriodStart`), Free included (Free has no
  subscription row). The daily job and the on-request check both run the same idempotent
  function; ledger unique `(organizationId, reason, periodStart)` means a period can only be
  granted and expired once even if both run.
- **No rollover:** at each new period the remaining monthly balance is expired (`EXPIRY`) and
  `plan.creditsPerMonth` granted (`PLAN_GRANT`). Bonus credits are untouched.
- Upgrade mid-period: new plan starts now, grant the new plan's monthly credits immediately,
  previous unused monthly credits expire. Downgrade: takes effect at the next renewal.
- Subscription ends → unit falls back to Free (data kept, quotations still viewable).
- Superadmin changing `creditsPerMonth` applies from each unit's next grant.

## Superadmin screens

- `/admin/plans`: list, create, edit (price, period, credits/month, staff seats, features,
  active, default), reorder. A plan with subscribers can be deactivated, not deleted.
- `/admin/printing-units/<id>`: current plan, balance, ledger, "add / remove credits" with a
  required note.

## Legacy mapping

Legacy had no credits: paid = unlimited for 12 months. Owner Q7 (2026-11-30): **every migrated
account starts on Free** with a one-time `MIGRATION` bonus of 20 credits (never expire). Old
payments are imported as history only; their plans are labelled Personal → Pro, Business → Max,
deleted plans 25/26 → Pro for reporting, without granting anything.

Payments: **Razorpay** (owner Q2). See 09-legacy-data-import.md.
