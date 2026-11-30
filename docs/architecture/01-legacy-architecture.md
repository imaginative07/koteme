# 01 — Legacy architecture (as found, 2026-11-30)

Source now lives in `old/`. Nothing there is deleted; it is the reference for the rewrite.

## What the product is

**Koteme** is a SaaS quotation (estimate) tool for **print shops**. A shop owner signs up, buys a
subscription plan (or uses a 7-day trial), keeps their own price list for paper, printing and
finishing, builds multi-item quotations for their customers, and sends a PDF / email / WhatsApp
message. A platform admin ("superadmin") manages plans, coupons, sub-admins, earnings and the
**global default price list**.

## Stack

| Layer | Legacy |
| --- | --- |
| Framework | CodeIgniter 3 (PHP, `old/system`), MVC in `old/application` |
| DB | MySQL / MariaDB via `mysqli`, mostly MyISAM tables (no FKs, no transactions) |
| UI | Server-rendered PHP views + jQuery, Bootstrap, DataTables, Select2, Chart.js |
| Payments | PayU (hash form post, success/fail callback URLs) |
| Messaging | PHPMailer (email), sarv.com SMS API (OTP, now commented out), WhatsApp HTTP API (work-status updates) |
| Files | `old/storage/logo_<userId>` (shop logos), `old/uploads/plan_image`, `old/assets/plan_image` |
| Hosting | Shared hosting (Hostinger-style `u9…_quotation` DB name), `.htaccess` rewrite to `index.php` |

## Code map (live files only)

| File | Lines | Role |
| --- | --- | --- |
| `controllers/Items.php` | 1567 | Landing, signup, login (owner + staff), plan check, trial, PayU, logo upload, customers, staff, T&C, quotation list, password reset, CSV export, WhatsApp work status |
| `controllers/Estimate.php` | 2534 | **Pricing engine**: sheet imposition, offset/metpet/digital printing, lamination, coating, special effects, binding, folding, pasting, punching, creasing, half-cutting, grinding, embossing, pouch, envelope; quotation save/merge/delete, invoice |
| `controllers/Userdata.php` | 457 | Per-shop price-master CRUD (19 tables) |
| `controllers/Admin.php` | 428 | Superadmin: login, dashboard, users, packages (plans), earnings, sub-admins, trials, coupons |
| `controllers/Home.php`, `Login.php`, `Welcome.php` | small | Landing, terms, privacy |
| `models/Quotation_Model.php` | 766 | Price lookups (with global-default fallback), customers, staff, WhatsApp send, generic CRUD |
| `models/Admin_model.php` | 231 | Admin dashboards, plans, earnings, sub-admins, coupons |
| `helpers/common_helper.php` | ~320 | Duplicate-check, generic table helpers, image upload/resize, SMS |

Many dated copies (`controllers_feb2025`, `views_june2025`, `*-backup*.php`, zips) sit beside the
live files. They are history only; the live set is the un-suffixed folders listed above.

## Routes (from `config/routes.php`)

`/` → Home · `/Login` → Items/landingPage · `/SetPrice` → Estimate/index · `/Product/:x` → Estimate/Product_Info ·
`/Save*Price` (19 routes) → Userdata/add_* · `/DeletePrice` → Userdata/removeUserValues ·
`/DeliverQuotation` → Items/checkLoggedInUserPlan · `/MergeQuotation/:x` → Estimate/MainQuotation ·
`/quotation_list`, `/terms`, `/privacy-policy`, `/ResetPassword/:key`. Everything else is
CodeIgniter's default `/{Controller}/{method}` routing.

## Actors

| Actor | Table | How they log in |
| --- | --- | --- |
| Superadmin / sub-admin | `admin` (+ `role`) | `/Admin/login` |
| Shop owner (the paying tenant) | `users` | `/Items/Login_user` (email + md5 password) |
| Shop staff | `staff` (`added_by` = owner id) | same login form; falls back to `staff` table |
| Shop's customer | `customers` (`added_by` = owner id) | no login; receives quotations / WhatsApp |

## Request flow (quotation)

1. Owner logs in → session holds `userid`, `uniqid`, `globalUniqId` (uniqid of user 1).
2. `checkLoggedInUserPlan`: latest `transaction_table` row + plan `period` → active? else trial
   (7 days from `trial_activated_on`) → else profile/plan page.
3. `Estimate/index` (SetPrice): user picks product, size, quantity, paper; AJAX endpoints in
   `Estimate` compute each cost line using the shop's price masters (fallback to global).
4. Lines accumulate in `$_SESSION['quotationPrice']`; "next" saves a set into
   `quotation_details` as **PHP-serialized** arrays, grouped by a random `QTN…` code.
5. Invoice view / PDF / email / WhatsApp.
