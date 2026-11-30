# 02 — Legacy database

DB: `u…_quotation` (MySQL 8 / MariaDB, `mysqli`). **No full dump is in the repo** — only
`database/legacy/gsm_prices.sql` (copied from `old/application/quotation backup -- 3 nov 2024`).
Columns below are inferred from the code's INSERT/SELECT statements; confirm against a real
`mysqldump --no-data` + data export before the migration script is written.

## Tenancy pattern (the most important fact)

Every price-master table has `userId` and `uniqid`.

- `userId = 1` is the **superadmin's global default price list** (the "values entered by the
  admin/superadmin").
- A shop sees `rows WHERE userId = me` **UNION** `rows WHERE userId = 1 AND NOT EXISTS (a row of
  mine with the same natural key)`. That is copy-on-write override: editing a global row inserts a
  personal copy (`Userdata/add_*`, `type == 1`), editing a personal row updates it (`type == 2`).
- Natural keys used for the override test differ by table, e.g. `sheet.sheet_size`,
  `paper_gsm(sheet_size, paper_quality, gsm_thickness)`, `binding.binding`, `pouch.pouch_type`,
  `sticker_sheets(sheet_size, sticker_brand)`, `product.item_name`, `size.item_size`.
- Deleting a personal row makes the global row visible again.

## Price-master tables (19, all `+ userId, uniqid`)

| Table | Columns (inferred) | Used for |
| --- | --- | --- |
| `sheet` | sheet_size, sheet_width, sheet_height, sheet_area, paper_type (1 regular, 2 special) | Parent sheet sizes (e.g. 23x36) for imposition |
| `paper_gsm` | paper_quality, gsm_thickness, gsm_price, sheet_size | Regular paper price per sheet by GSM |
| `special_paper` | paper_quality, gsm_thickness, gsm_price, sheet_size | Special papers |
| `gsm_prices` | paper_quality, paper_price_per_kg | Paper price per kg (weight-based costing) |
| `sticker_sheets` | sheet_size, sticker_brand, sticker_sheet_low/high_quality_price | Sticker stock |
| `offsetprices` | paper_size, sheet_area, no_of_impressions, no_of_color, price, price_difference | Offset printing slabs |
| `offset_metpet` | paper_size, sheet_area, no_of_impressions, price, price_difference | Offset on metpet |
| `digital_printing` | printing_item, digital_size, size, sheet_width, sheet_height, sheet_qty, min_qty_oneside/bothside, bulk_qty_oneside/bothside | Digital printing |
| `lamination_prices` | lamination_type, min_price, price_per_inch | Lamination |
| `coating_prices` | coating_type, size, min_qty, min_price, price_per_inch | UV / varnish etc. |
| `specialeffect_prices` | specialeffect_type, size, min_qty, min_price, price_per_inch | Foil, spot UV… |
| `embossing` | min_qty, min_price, price | Embossing |
| `grinding` | grinding_min_qty, grinding_min_price, grinding_price | Grinding |
| `binding` | binding, bindingType, min_quantity, upto_thousand, binding_price_{small,medium,large}, binding_price_greaterthan_thousand_{small,medium,large}, minimum_price, impose_price(_greaterthan_thousand), folding_price(_greaterthan_thousand) | Binding + folding |
| `pasting` | card_quality, min_qty, min_price_{small,medium,large}, {small,medium,large}_price | Box pasting |
| `punching` | punching_min_price, punching_{small,medium,large}_price, half_cut_min_price, half_cut_{small,medium,large}_price | Die punching |
| `creasing` | no_of_lines, min_price, sheet_size, price_per_thousand(2,3,4) | Creasing |
| `half_cutting` | no_of_lines, min_price, price_per_thousand, sheet_size, price_per_line | Half cutting |
| `pouch` | pouch_type, min_qty, min_price, pouch_price | Pouches |

Catalogue tables also following the same pattern: `product` (item_name, binding_status,
page_status, upcoming), `size` (item_size, item_area), `printing`, `color`, `pasting_items`,
`envelope`.

## Account / business tables

| Table | Key columns (inferred) | Notes |
| --- | --- | --- |
| `users` | id, name, email, mobile, password (**md5**), company_name, address, city, state_id, uniqid, status, trial, trial_activated_on, otp, otp_created, reset_password_key, profile_image, added_on | Shop owners. id 1 = global defaults owner |
| `staff` | id, unique_id, added_by → users.id, name, email, password, … | Shop staff |
| `customers` | id, added_by → users.id, company_name, contact_person, mobile, whatsapp_number, address, work_status, delete_status | Shop's customers (soft delete) |
| `terms_conditions` | id, user_id, terms | Per-shop quotation T&C |
| `quotation_details` | id, user_id, main_quotation (**PHP serialized**), main_estimation (serialized), main_quotation_group (`QTN` + 7 chars), quotation set, company_name, company_address, dates | Saved quotations |
| `quotation_plan` | id, name, rupees, period (e.g. `1 month`, `1 year`), image | Subscription plans (admin-entered) |
| `transaction_table` | id, user_id, plan_id, txn id, amount, amount_including_gst, coupon data, status, subscribed_on | PayU payments |
| `coupon` | id, plan_id, coupon_code, coupon_name, discount (%), from_date, to_date | Admin-entered |
| `admin` | id, name, last_name, email, phone, password (**plain text for sub-admins**), role, gender, date_of_birth, address | Platform admins |
| `role` | id, name | Admin roles |
| `states`, `tblcitylist` | | India geo lookups |
| `history`, `education`, `course`, `test` | | Unused / leftovers — confirm and drop |

## Gaps to close with a real dump

1. Exact types, indexes, nullability, charsets (MyISAM vs InnoDB).
2. Full list of `userId = 1` rows per table (the global price list to seed the new app).
3. Row counts per tenant, and how many tenants have overrides.
4. `quotation_details` serialized payload shapes across versions (need a PHP unserialize step).
