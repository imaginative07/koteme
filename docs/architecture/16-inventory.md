# 16 — Inventory management (phases 1–5 built 2026-12-01)

Owner request (2026-12-01): a full inventory system for a printing unit, not a limited stock list.
A unit records everything it holds (paper, ink, plates, foil, film, glue, packing, spares, anything),
what it buys (from regular suppliers or a one-off outside purchase), and what each job uses. Stock
needed by a job is deducted automatically from its quotation.

Owner decisions:
- Scope: full system, including auto-deduct from jobs and outside purchases.
- Access: the owner decides, per staff member, what they may see and do (new permission system, §2).
- Plans: Pro and Max only. A Free unit sees an upgrade prompt; a unit that downgrades keeps its data read-only.
  Gate = `Plan.inventory` of the plan IN EFFECT (active subscription via `effectivePlan`), not the cached `Organization.planId`.
- Job stock is issued **when the job is created** (phase 4).
- Paper wastage: unit setting `Organization.inventoryWastagePct`, default 5% (phase 4).
- Negative stock is **allowed**; the dashboard shows out-of-stock (≤ 0) and low (≤ reorder level) items.
- Stores: unit setting (owner) — one store or several (`Organization.inventoryMultiLocation`). Turning it off is
  refused while another store holds stock.
- Average cost: every outflow stores the average of that moment in `unitCost`; reversing a costed inflow
  replays the item's ledger to rebuild the average (design review 2026-12-01).

## 1. Principles

1. **The stock ledger is the truth.** Every change in quantity is one immutable `StockMovement` row
   (who, when, why, unit cost, linked purchase or job). The current quantity is the sum of those rows.
   A cached `StockBalance` row per item and location is updated in the same DB transaction
   (`SELECT … FOR UPDATE`), and a nightly job checks it against the ledger.
2. **No edits or deletes on movements.** A mistake is fixed with a reversing movement, so the history
   always explains the number.
3. **Tenant isolation as elsewhere.** Every table has `organizationId` with composite FKs
   (`[organizationId, id]`), so a movement can never point at another unit's item, job or supplier.
4. **One stock unit per item**, with purchase-unit conversion (e.g. stock in *sheets*, buy in
   *reams* of 500 or *packets* of 100). Quantities are stored as `Decimal(14,3)` in the stock unit.
5. **Valuation: weighted average cost.** Each purchase updates the item's average cost, and issues to
   jobs are costed at the average at that moment. This is simple and matches how small presses think about cost.

## 2. Staff permissions (prerequisite)

Built for the inventory keys only; older owner-only rules are unchanged. Add
`Membership.permissions Json` (a list of permission keys). `OWNER` always has every permission.
Existing staff get the keys that match what they can do today, so nothing changes for them on upgrade.

| Area | Keys |
| --- | --- |
| Quotations | `quotations.view`, `quotations.edit`, `quotations.finalise` |
| Customers / jobs | `customers.edit`, `jobs.view`, `jobs.edit`, `jobs.payments` |
| Price lists | `prices.edit` |
| Inventory | `inventory.view`, `inventory.stock_in`, `inventory.issue` (to jobs / stock out), `inventory.adjust` (wastage, count corrections), `inventory.items` (create / edit / archive items, categories, locations), `inventory.costs` (see rates, values, purchase prices), `purchases.edit`, `suppliers.edit` |

Staff page: a per-member checklist grouped by area, with presets (*Store keeper*, *Sales*,
*Production*, *Accounts*). Checks run in server actions/services, never only in the UI.

**Extended to every module (2026-12-01):** `src/lib/auth/permissions.ts` now covers quotations (view/edit/
finalise/send/cancel), customers (view/edit/delete/export), jobs (view/edit/money/payments/delete), price lists
(`prices.edit`), unit settings (`settings.edit`, incl. inventory unit settings; the job-status WhatsApp toggle stays
owner-only), inventory and purchases. Billing and staff management are owner-only (no key). `null` = BASELINE
(the access staff had before); the migration writes explicit arrays; invites get BASELINE. Checked in actions,
routes, pages and in the quotation / price-list services; `/no-access` explains a missing key.
Sample items: `samples.ts` (10 items, `isSample`, never auto-issued, removal reverses unused ones).

## 3. Data model

```
InventoryCategory  id, org, name, sortOrder                (seeded: Paper, Board, Ink, Plates, Foil,
                                                             Lamination film, Chemicals, Glue, Packing,
                                                             Consumables, Spares, Other — editable)
InventoryLocation  id, org, name, isDefault                 (default "Main store"; more godowns optional)
InventoryItem      id, org, categoryId, name, code/SKU?, stockUnit (sheet|kg|litre|roll|piece|box|metre|…),
                   purchaseUnit?, purchaseFactor (e.g. 500 sheets per ream), reorderLevel, reorderQty,
                   defaultSupplierId?, hsn?, gstPercent?, avgCost Decimal(14,4), archivedAt,
                   -- paper link (for auto-deduct), all optional:
                   paperQuality?, paperGsm?, sheetSize?, specialPaper bool
                   @@unique([org, name])
StockBalance       org, itemId, locationId, qty            (cache, PK [org,item,location])
StockMovement      id, org, itemId, locationId, qty (signed, stock unit), unitCost, type, reason?,
                   purchaseLineId?, jobId?, transferId?, reversesId?, note, createdById, createdAt
                   type: OPENING | PURCHASE | PURCHASE_RETURN | JOB_ISSUE | JOB_RETURN |
                         ADJUST (reason: damage | wastage | count | other) | TRANSFER_OUT | TRANSFER_IN
Supplier           id, org, name, contactPerson, phone, email, gstin, address, archivedAt
Purchase           id, org, supplierId? (null = one-off outside purchase, name typed), supplierName,
                   billNo, billDate, locationId, jobId? (bought for a specific job), status DRAFT|POSTED|CANCELLED,
                   subtotal, tax, total, paid, notes, createdById
PurchaseLine       id, purchaseId, itemId, qty, unit (stock|purchase), rate, gstPercent, amount
PurchasePayment    id, purchaseId, amount, date, mode, note           (what the unit still owes a supplier)
JobMaterial        id, org, jobId, itemId?, description, requiredQty, issuedQty, source AUTO|MANUAL
StockCount         id, org, locationId, status OPEN|POSTED, countedById, lines → ADJUST movements on post
```

## 4. Flows

**Add stock you already have** — create items (or import them from a CSV), then enter
*Opening stock* (qty + rate) per item. This writes `OPENING` movements.

**Built (phase 3):** `src/modules/inventory/purchases.ts`. Stock cost = rate BEFORE GST ÷ pack size (GST is input tax).
Save & post run in one transaction; posting writes back the stock qty actually added (pack size may have changed);
bills can only be for PENDING/ONGOING jobs; cancel of a posted bill reverses its movements (refused while payments exist);
payments ≤ balance under the bill row lock (relies on READ COMMITTED — keep `TX_OPTIONS`). Permission keys
`purchases.view`, `purchases.edit`, `suppliers.edit`.

**Buy from a supplier / outside** — *New purchase*: pick a supplier (or type a one-off seller name),
bill no/date, and lines (item, qty in reams/packets/sheets, rate, GST). An item can be created
inline. Posting writes `PURCHASE` movements and updates the average cost. Payments against the bill
track what is still owed. Ticking *bought for job #* links the purchase to that job, and the stock is
issued to the job straight away (counted as purchased and used).

**Auto-deduct for a job** — when a job is created from a finalised quotation, `JobMaterial` rows are
worked out from each quotation part. Paper uses the engine's sheet count (`ItemQuote.sheets`) for that
paper quality + GSM + sheet size, plus the unit's wastage % (setting, default 5%). Each part is matched
to an inventory item by the paper link fields.
- Issued when the job is created (owner decision), in the same transaction as the job (`createJob` must move
  into a `$transaction` with the item locks). Issuing writes `JOB_ISSUE` movements with `jobId`.
- No matching item, or not enough stock → the job shows a shortfall with actions: pick another item,
  record an outside purchase for this job, or issue anyway (if negative stock is allowed).
- Other materials (ink, plates, foil, film, packing) are added to the job by hand in v1, with an
  *Issue* button. Later: estimate plates = sets × colours, film area from lamination, etc.
- Job cancelled/deleted → unused issued stock can be returned (`JOB_RETURN`).
- **Job costing**: the job page shows material cost (issued × cost) and outside purchases against the
  job amount, giving the gross margin per job.

**Built (phase 4):** `src/modules/inventory/job-materials.ts` + Materials section on the job page.
- Paper needs come from each quotation part's priced "Paper" line (structured `detail`; label parsed as fallback).
  Imported legacy quotations keep only the old total → nothing to issue until the quotation is re-priced.
- Auto-match: item with the same paper quality, GSM, sheet size AND counted in sheets; else an unmatched row.
- Runs after the job is saved (separate transaction, once per job); a failure never blocks the job.
- A bill "for a job" does not re-issue items the job already got automatically (it refills stock instead).
- Returns are valued at the job's net cost per unit; a for-job bill cannot be cancelled after part of it was returned.
- A job holding issued stock cannot be deleted until the stock is returned.
- Not done: re-working paper when a job's quotation is changed after creation (retry hidden once AUTO rows exist).

**Day-to-day** — stock out (non-job use), wastage/damage adjustments with a reason, transfers between
locations, and physical stock count (enter counted quantities → system posts the differences).

**Negative stock** — allowed (owner decision); shown in red with a dashboard warning.

**Built (phase 5):** stock counts (`counts.ts`: per store, only changed rows saved, post adjusts against the
balance at posting time); reports + CSV (`reports.ts`: stock as of an IST day valued at today's average cost,
movements, used by jobs — job amount/costs only with `inventory.costs` — and purchases by supplier); item CSV
import (`import-export.ts`: all-or-nothing, max 500 rows, never overwrites, 120 s transaction); unit settings
(wastage %, low-stock email, owner only); daily `scripts/jobs/inventory-low-stock.ts` (one email per unit per IST
day, claimed before sending).

## 5. Screens

- **Inventory** (sidebar, Pro/Max): item list with category filter, search, qty, value (if
  `inventory.costs`), low-stock badge; item page with balance per location and full movement history.
- **Purchases** and **Suppliers**: list, bill entry, payments due.
- **Job page**: *Materials* section (required / issued / shortfall, issue & return buttons, cost).
- **Dashboard**: low-stock card; optional daily email of items below the reorder level.
- **Reports** (CSV export): stock summary and valuation as of a date, movements by item/date/type,
  purchases by supplier, consumption by job/product, wastage.

## 6. Plan gating

New `Plan.features.inventory` flag (seed: Free false, Pro true, Max true; superadmin can change it).
The flag is checked in every inventory service call. After a downgrade the screens are read-only and
auto-deduct stops; no data is deleted.

## 7. Build phases

1. Staff permissions + plan flag (+ tests that every service checks both).
2. Items, categories, locations, opening stock, stock in/out/adjust, ledger, balances, low stock.
3. Suppliers, purchases (incl. one-off outside and for-a-job), supplier payments.
4. Job integration: material requirement from the quotation, issue/return, shortfall, job costing.
5. Stock count, transfers, reports/CSV, low-stock email, item CSV import.

Each phase ships on its own with tests (ledger = balance invariant, tenant isolation, permission
denial, concurrency on simultaneous issues).
