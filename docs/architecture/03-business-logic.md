# 03 — Business logic (legacy rules to preserve)

## Subscription & access

- Signup: name, email, mobile, company, address, city, state, password. Duplicate email **or**
  mobile is rejected. OTP-by-SMS step exists but is commented out (user is created directly).
- Trial: owner clicks "Activate trial" → `users.trial = 1`, `trial_activated_on = today`; access
  for **7 days**.
- Paid: latest `transaction_table` row joined to `quotation_plan.period`; access while
  `subscribed_on + period >= today`.
- Price: `plan.rupees`, optional coupon (`discount` % of base, valid `from_date..to_date`, tied to
  one plan), then **GST 18%** on the discounted base. Rounded to 2 decimals.
- Payment via PayU hash form; success/fail callbacks write `transaction_table`.
- Legacy bug: when there is no payment row the code prints `no payment` and exits **before** the
  trial check, so trial users without a payment cannot reach quotations.

## Price masters

- Global defaults owned by user id 1 (superadmin-maintained). Each shop overrides any row by
  editing it (copy-on-write), and can delete its override to fall back. See 02-legacy-database.md.

## Quotation engine (Estimate.php) — must be ported 1:1 and pinned by tests

Inputs per item: product, size (standard list or custom W×H, mm→inch ÷ 25.4), quantity, pages,
paper type/quality/GSM, sheet size, printing type (offset regular / metpet / digital), colours,
one side / back-to-back, same / different printing, finishing options.

Core steps:
1. **Pages → impressions**: `total_pages = pages × qty`, halved when pages > 1 (two sides).
2. **Imposition**: ups per sheet = best of (sheetW/itemW × sheetH/itemH) and rotated; total sheets
   = `ceil(total_pages / ups)`. Standard sizes use a stored fraction (`itemsize = "label/ups"`).
3. **Offset**: parent sheet (e.g. 23×36) split into press sheets (e.g. 18×23); look up
   `offsetprices` by paper size, impressions slab and colours; `price_difference` per extra slab.
4. **Digital**: `digital_printing` by item/size, min-qty vs bulk, one side vs both sides.
5. **Paper cost**: sheet price from `paper_gsm`/`special_paper`, or weight × `gsm_prices.per_kg`.
6. **Finishing**: each table uses `max(min_price, rate × area_or_qty)`; size buckets
   small / medium / large; separate rates above 1,000 qty (binding, folding, impose).
7. **Service charge** (`getprice_for_service_charge`), envelope, pouch, embossing, grinding.
8. Lines collected per item; multiple items form one quotation **set**; sets grouped by a
   `QTN` + 7-char code; merge / delete last set supported.

Validation errors returned as strings (e.g. "Please select one side / back to back").

## Customers, staff, communication

- Owner adds customers (soft delete via `delete_status`), exports CSV.
- Customer `work_status` change → WhatsApp message "your work status has been updated to …".
- Staff log in with their own credentials; act on the owner's data (`added_by`), see owner logo.
- Per-shop logo (upload + resize) and T&C printed on quotation / invoice / PDF.
- Password reset via emailed key link.

## Superadmin

Dashboard (users, verified, subscribed, total collection), list users, plans CRUD (with image),
earnings, trial users, coupons CRUD, sub-admins with roles, own profile.
