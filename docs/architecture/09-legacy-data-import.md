# 09 — Can the legacy data be imported? (dump of 2026-11-29)

Source: `~/Downloads/u951393998_quotation.sql` (phpMyAdmin 5.2.2, MariaDB 11.8, 990 KB, 44 InnoDB
tables). Parsed offline with `scripts/migrate-legacy/analysis/` (no DB server needed). Only
counts are recorded here — no names, emails or phones.

## Verdict: **yes**, everything that matters imports, with the transforms below.

| Area | Rows | Importable | Notes |
| --- | --- | --- | --- |
| Global price list (`userId = 1`) | 672 across 24 tables (669 after merging 3 exact duplicates) | ✅ as-is → `organizationId = NULL` | This is the superadmin's data. Seeds the new app. |
| Unit price overrides | 88 rows, 5 units | ✅ | Some belong to deleted user 9 → kept in the archive org (see orphans) |
| Users (owners) | 58 | ✅ → User + Organization + OWNER | all `status=1`; 22 used trial |
| Staff | 5 (1 unit) | ✅ → User + STAFF membership | |
| Admins | 2 | ✅ → `platformRole` | roles: Master, Accountant, sub_admin |
| Customers / jobs (`customers`) | 967 (4 units) | ✅ split into Customer + Job | 807 active, 160 soft-deleted |
| Quotations | 286 (13 units), 2020-09 → 2026-11 | ✅ | all PHP-serialized, **586/586 fields unserialize cleanly, no objects** |
| Plans | 2 (Personal ₹10,000/12 mo, Business ₹14,900/12 mo) | mapped → Pro / Max | plans 25, 26 deleted but referenced by 14 payments |
| Payments (`transaction_table`) | 23, all status 1 | ✅ as history (PayU; new payments use Razorpay) | latest Nov 2023 → **no active subscription today** |
| Coupons | 5 | ⚠ history only | all expired (2021-2022); 3 point to deleted plans |
| T&C | 3 | ✅ → `Organization.termsText` | |
| Logos | 5 users | ✅ copy `old/storage/logo_<id>` to storage | |
| Unit contact numbers | `users.mobile`, `users.alternate_number` | ✅ → `Organization.phone` / `altPhone` (owner's row) | legacy "Company details" page; added 2026-11-30 |
| States / cities | 36 / 1000 | ✅ static seed | `statelist` duplicates `tblcitylist` |
| `history`, `asset_history` | 6 / 4 | optional audit import | |
| `test`, `t1`, `tablename`, `quotation_tbl1` | junk | kept in read-only `koteme_legacy` DB (not imported) | owner: don't delete anything |

## Problems found and how the import handles them

1. **Passwords:** all 58 owners + 5 staff are unsalted md5; 1 admin password is not hashed at
   all. → Import as `legacyPasswordWrapped = argon2id(md5)` (bare md5 never stored); first login
   verifies `md5(input)` against it, then stores a fresh argon2id. Admins: force reset.
2. **Orphans** (owner id not in `users`): user 9 alone owns price overrides in 12 tables and
   75 quotations; 7 missing users own 14 payments; 5 jobs, 1 T&C. → Owner rule (Q5, don't delete anything): import into one "Archived legacy data" org
   (`isArchive = true`, visible to superadmin only) and list them in the import report.
3. **Duplicates:** 1 duplicated email, 2 duplicated mobiles among users. Both accounts are imported:
   the most recently active one keeps the email; the other gets `email = null`,
   `legacyEmail`, `needsMerge = true` for superadmin to merge. Phone is not unique.
4. **Missing unit name:** 20 users have no `company_name` → organization name = "<owner name>'s
   printing unit", owner prompted to fix on first login.
5. **Overrides vs additions:** only 12 of 30 `paper_gsm` overrides match a global row by
   (quality, GSM, sheet size); the rest are unit-only papers → imported as private rows with
   `baseId = NULL` (allowed by price rule 4).
6. **`customers` is a job register**, not a customer list (job, qty, amount, paid, balance,
   delivery date, work status 0 Pending / 1 On-Going / 2 Completed / 3 Delivered;
   `delete_status 1 = active`). → Customer deduped per unit by (mobile, company_name); each row
   becomes a Job.
7. **Columns not in the code-inferred doc:** `binding_price` (25 global rows, newer binding
   table), `box_pasting`, `paper_gsm.sheet_id/no_of_sheets`, `offsetprices.printing_type/status`,
   `specialeffect_prices.value`, `digital_printing.use_main_sheet`, `quotation_details`
   inner1/inner2 quotation + estimation (cover + inner pages), `quotation_plan.features`.
   → All get a column in the new models; 02-legacy-database.md is superseded by this file for
   real column lists.
8. **Text sizes:** legacy `company_name VARCHAR(25)` in jobs is truncated data; new columns are wider.

## Bonus: golden test data for the pricing engine

Each quotation stores the **inputs** (item, size, quantity, pages, sheet size, printing type,
finishing) **and the computed outputs** (TotalSheetPrice, Lamination, Binding, Coating Price,
DigitalPrintingPrice, serviceCharge…). Paired with the global price list from the same dump,
these 286 quotations become the regression suite for Phase 3 (filter to ones priced on global
rows, or on the owner's overrides at that time; prices may have changed since, so mismatches
are reviewed, not auto-failed).

## Import pipeline (Phase 6)

1. Load dump into a **local** MariaDB/MySQL (`koteme_legacy`), never the new prod DB directly.
2. `php scripts/migrate-legacy/unserialize.php` → quotations JSON.
3. `scripts/migrate-legacy/import.ts` (Prisma) in order: plans → users/orgs/memberships →
   staff → admins → global prices → overrides (link `baseId` by natural key) → customers/jobs →
   quotations → payments → credits (`MIGRATION`) → logos/T&C.
4. Idempotent by `legacyId` columns; dry-run mode prints counts per table + skipped rows.
5. Verify: row counts match the table above; 20 sampled quotations render identically.

## Activity today

Only **2 units** used the app in the last 12 months (max 7 quotations in that year). Both fit
easily in Free (20/month). Owner decision (Q7 supersedes Q6): they start on **Free** like every other account.

## Privacy

The dump holds customers' names, phones and emails and password hashes. Keep it out of the repo
and out of cloud folders; delete `~/Downloads` copy once loaded locally.

## Per-unit import (built 2026-11-30, first slice of Phase 6)
- `scripts/migrate-legacy/import-unit.ts --email <owner> [--apply]`: owner (old password works via the
  argon2id(md5) wrap), unit profile (address, phones, T&C, logo), Free plan + credits, staff (active →
  STAFF member), unit price overrides (linked to the global row by natural key), customers + jobs,
  PayU payments as history. Offset rows with no `printing_type` get "Offset Regular" (never read by the
  old engine); digital rows with a blank item are skipped (never used by the old app). Legacy timestamps
  are IST.
- `scripts/migrate-legacy/import-quotations.ts --email <owner> [--apply]`: each `quotation_details` row →
  a FINALISED quotation with its old number (`quotation_group`), date, customer (matched by name, else
  created), printed description and stored price (shown rounded up per part, like the old print). Inputs
  are converted to the builder spec (`src/modules/legacy/quote-spec.ts`, shared with the golden tests);
  what could not be converted or re-priced is shown as a note on the quotation. `legacyTotal` keeps the
  old total beside the new one after edits.
- Both are idempotent (legacy ids) and print counts only. Done for legacy user 3 in the dev DB:
  72 quotations (55 of 73 parts re-price today; 18 use papers no longer listed: "Art Card", "White Back Card").
