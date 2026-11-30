# 12 — Price masters (built in Phase 2, 2026-11-30)

## Decision: one generic table, not 24 typed tables

All 24 legacy price/catalogue tables live in one `PriceItem` table:
`(organizationId?, orgKey, table, naturalKey, baseId?, data JSON, legacyIds)`.

- **Registry** `src/modules/price-masters/registry.generated.ts` (generated from the legacy schema by
  `scripts/migrate-legacy/gen-price-registry.py`, reviewed): per table its title, category, fields
  (kind text/int/flag/money/decimal) and **key fields**. Field keys keep the legacy column names so
  the pricing-engine port (Phase 3) maps 1:1 to `Estimate.php`.
- **Validation** `registry.ts`: strict per-table Zod schema (no unknown fields, key fields required,
  money ≥ 0, at most the legacy number of decimals). Money/decimals are stored as **strings** ("2.55")
  so no float rounding ever touches a price.
- **Why**: one resolver, one editor, one unique rule, one import, instead of 24 near-identical models
  and screens; total data is ~700 rows, loaded per unit in one query.
- Trade-off: the database does not type-check fields inside `data`; the registry schema does, on
  every write (service layer), and the import validates every legacy row.

## Override keys (verified unique on the global data)

| Table | Key | | Table | Key |
| --- | --- | --- | --- | --- |
| sheet | sheet_size | | lamination_prices | lamination_type |
| size | item_size | | coating_prices | coating_type, size |
| product | item_name | | specialeffect_prices | specialeffect_type, size |
| printing | print_type, printing_val | | binding | binding |
| paper_gsm / special_paper | sheet_size, paper_quality, gsm_thickness | | binding_price | binding, bindingType, item_size, no_of_pages |
| gsm_prices | paper_quality | | pasting / box_pasting | card_quality |
| sticker_sheets | sheet_size, sticker_brand | | creasing / half_cutting | no_of_lines, sheet_size |
| offsetprices | paper_size, no_of_impressions, no_of_color, printing_type | | pouch | pouch_type |
| offset_metpet | paper_size, no_of_impressions | | embossing / grinding / punching | one row per owner |
| digital_printing | printing_item, digital_size, size | | | |

Keys compare trimmed + lower-cased (`naturalKey`).

## Rules as built (`src/modules/price-masters/service.ts`)

1. Only `SUPERADMIN` writes global rows (not ADMIN sub-admins).
2. Units see every global row unless they have their own row with the same key.
3. Owner's change → private override (`baseId` = global row). **Staff can view, not edit.**
4. Private additions (no global counterpart) allowed.
5. Reset to default = delete the override.
6. Global edits reach units without an override; overridden rows show "Default price changed since
   you customised this row".
7. Deleting a global row turns units' overrides of it into their private rows (nothing lost).
8. An override's key fields are locked (edit values only).
9. A global row's key fields cannot change once any unit has customised it (row-locked check);
   values can always change.
10. Every field that was NOT NULL in the legacy schema is required (142 of 145) — no blank prices.

DB guards: unique `(org_key, table, naturalKey)` with `naturalKey` in **utf8mb4_bin** (exact compare,
as in code — the default collation merged 'matt'/'mätt'); CHECK `org_key = COALESCE(organizationId,'GLOBAL')`;
CHECK a global row has no `baseId`; FKs use RESTRICT on update (MariaDB forbids CHECKs on columns
changed by cascading FK actions).

## Import

`npx tsx scripts/migrate-legacy/import-global-prices.ts [--apply]` — dry run by default, create-only
(never overwrites superadmin edits), validates every row. Result on the 2026-11-29 dump:
**672 global legacy rows → 669 rows** (3 exact duplicates merged: sheet 22X28, product "Labels",
paper_gsm 18X23 Maplitho 65; both legacy ids kept in `legacyIds`), 0 rejected. Verified field by field: 3,998 values, 0 mismatches (scripts/migrate-legacy/verify-global-prices.py).
Unit overrides (88 rows) import in Phase 6 with their units.

## Screens
- Unit: `/price-masters` (by category), `/price-masters/<table>` (Default / Custom / Private badges,
  Customise, Edit, Reset to default, Add row).
- Superadmin: `/admin/global-prices`, `/admin/global-prices/<table>` (add, edit, delete with impact note).
