# 14 — Quotations and credits (Phase 4 step 1, DESIGN)

Builds on 08-plans-and-credits.md (owner rules) and 13-pricing-engine.md (`computeItem`).

## Data
- `Quotation.itemsJson` = `{ version: 1, items: [{ title, parts: [{ label: "Main"|"Inner 1"|"Inner 2", spec: ItemSpec, result: ItemQuote }] }] }`.
  An item has 1–3 parts (legacy main + inner pages); item total = sum of part totals; quotation
  subtotal = sum of items. `taxAmount` = 0 for now (GST on quotations is not in the legacy app).
- New columns:
  - `Organization.quotationSeq Int @default(0)` — per-unit counter for numbers.
  - `Quotation.freeRevisionsUsed Int @default(0)`, `Quotation.cancelledAt DateTime?`.
  - `CreditLedger.monthlyDelta Int @default(0)`, `CreditLedger.bonusDelta Int @default(0)`
    (`delta = monthlyDelta + bonusDelta`; bucket = "MONTHLY" | "BONUS" | "MIXED") so a refund returns
    credits to the buckets they came from.
- Number: `Q-<YYYY>-<seq padded 5>` (e.g. Q-2026-00042), assigned at **first finalise**, never reused;
  drafts show "Draft". Seq incremented inside the finalise transaction (org row locked).

## Pricing on the server only
Every save re-prices every part with `computeItem(listsForOrg(orgId), spec)`; client totals are never
trusted. `listsForOrg` = the unit's effective PriceItem rows converted to engine `PriceLists`
(source unit/global; order = first legacy id, else createdAt). Specs that fail validation or pricing
are saved as drafts with the error shown; a quotation can only be finalised when every part prices.

## Status machine
`DRAFT(rev 1)` —finalise→ `FINALISED(rev 1)` —revise→ `FINALISED(rev 2)` —revise→ `FINALISED(rev 3)` …
`FINALISED` —cancel (≤ 24 h after that revision's finalise)→ `CANCELLED` (refund of that revision's charge).
- Changed 2026-12-24 (owner): editing a FINALISED quotation stores nothing until Finalise; `revise()` then
  prices, charges and replaces the content as `revision + 1` in one transaction (number kept, previous
  content not kept). Needs `quotations.edit` and `quotations.finalise`. Revision drafts opened before this
  change still finalise normally. Shown everywhere as `Q-2026-00001 Rev 2` (`quotationName`).
- A revision cannot change the customer → "Duplicate as new" (new draft, new number on finalise).
- Drafts are free to edit any number of times; deleting is only allowed for never-finalised drafts.

## Credit charge at finalise (one DB transaction)
1. `SELECT … FOR UPDATE` the Organization row; re-read the quotation; require `status = DRAFT` and
   the expected revision (optimistic check from the form) → else "changed by someone else".
2. `ensureCurrentPeriod(org)`: if `currentPeriodStart + 30 days <= now` → EXPIRY row (−monthly) and
   PLAN_GRANT row (+plan.creditsPerMonth) for the new period, set balances (unique per period).
3. Cost (settings `credits.*`): never finalised before → `createCost` (reason QUOTATION). Otherwise a
   revision → free if `now - firstFinalisedAt ≤ revisionWindowDays` AND `freeRevisionsUsed <
   freeRevisions` (then freeRevisionsUsed + 1, ledger row delta 0), else `revisionCost`
   (QUOTATION_REVISION). Imported legacy quotation (legacyId set): first revision free once.
4. If cost > monthly + bonus → refuse ("Out of credits…"), nothing changes.
5. Debit monthly first, then bonus; write ONE ledger row (quotationId, revision, reason) with the
   split; update balances; set status FINALISED, finalisedAt, firstFinalisedAt (if unset), number
   (if unset).
6. Cancel: same lock; only the CURRENT revision, only within 24 h of its finalisedAt; QUOTATION_REFUND
   row (same quotationId + revision) returning monthlyDelta/bonusDelta to the same buckets (monthly part
   is dropped if the period rolled over since); status CANCELLED.

## Who
Owner and staff can create/edit/finalise (staff spend the unit's credits); only the owner can cancel.
Every query goes through `tenantDb(orgId)`; ledger/org balance writes go through a credits module
that takes the org id from the session.

## UI (step 1)
`/quotations` list (number, customer, total, status, revision, date); `/quotations/new` and
`/quotations/<id>`: items → parts → spec form (product, qty, pages, size, printing, finishing, extras,
service), live server price preview, "Save draft", "Finalise (costs N credit)" showing the exact
cost and balance before confirming; "Edit", "Cancel", "Duplicate as new".

## Changes after design review (2026-11-30, all adopted)
1. **CANCELLED is final.** No edit after cancel; only "Duplicate as new" (fresh draft, full charge).
2. **Every quotation write locks.** Save draft / edit / finalise / cancel / duplicate run in a
   transaction that locks the Quotation row (`SELECT … FOR UPDATE`, raw query, before any other read)
   and checks `status` + `revision` from the form; credit-moving ops also lock the Organization row
   first (lock order: Organization → Quotation, always). Stale form → "This quotation changed; reload".
3. **Period rollover** (`ensureCurrentPeriod`) runs only under the Organization lock, expires the
   monthly balance read under that lock, jumps to the latest period start `start + k·30d ≤ now`
   (one EXPIRY + one GRANT for the new period, missed periods skipped), checks for an existing grant
   row before inserting (no P2002 aborts).
4. **Imported legacy quotations:** first check `legacyId && !legacyFreeRevisionUsed` → free, set the
   flag, `firstFinalisedAt = now`, `freeRevisionsUsed = 0` (window starts at that revision).
5. **Customer required to finalise.** A revision whose customer differs from the finalised one —
   including null → customer — is a customer change → must "Duplicate as new".
- `Quotation.number` becomes nullable (drafts have none; NULLs are distinct in the unique key).
- Refund rows are written even when only the bonus part is non-zero; bucket may be "MIXED".
