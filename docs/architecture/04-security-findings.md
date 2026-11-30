# 04 — Security findings in legacy code (drive the rewrite; do not port)

| # | Severity | Finding | Where |
| --- | --- | --- | --- |
| 1 | Critical | SQL injection: session/user values string-concatenated into raw SQL; `removeUserValues` takes **table and column names from POST** | `models/Quotation_Model.php` (many), `controllers/Userdata.php` `removeUserValues` |
| 2 | Critical | Secrets hard-coded in source: PayU merchant key + salt (several sets), SMS token, WhatsApp token, DB password | `controllers/Items.php` ~529-545, `helpers/common_helper.php` `send_sms`, `models/Quotation_Model.php` `send_whatsapp_message`, `config/database.php` |
| 3 | High | Passwords: owners md5 (unsalted); sub-admin passwords stored as entered | `Items::Signup`, `Admin::add_sub_admin` |
| 4 | High | Tenant isolation by convention only (`userId` from session in each query); any missed filter leaks data; no DB-level constraint | all price/customer queries |
| 5 | High | Payment amount/plan trusted from form fields; verify PayU response hash server-side | `Items::submitPlan`, `successUri` |
| 6 | Medium | No CSRF on AJAX save/delete endpoints | `Userdata/*`, `Estimate/*` |
| 7 | Medium | Quotations stored as PHP `serialize()` → unserialize risk, unqueryable | `quotation_details` |
| 8 | Medium | 5.7 MB `error_log`, `mailtest.php`, backup zips and `* - Copy.php` were web-reachable | repo root / `application` |

**Action now:** rotate the PayU, SMS, WhatsApp and DB credentials found in `old/`, since they
have lived in files on shared hosting. Never copy them into the new app; use env vars.
