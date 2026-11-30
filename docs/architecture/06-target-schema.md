# 06 — Target schema & legacy mapping

Draft schema: `prisma/schema.prisma` (identity, billing, customers, quotations, and 3 example
price tables). Remaining price tables follow the same `organizationId? + baseId?` pattern.

Note on MySQL: a UNIQUE index treats NULLs as distinct, so `@@unique([organizationId, …])` does
**not** stop duplicate global rows. Add a generated column `orgKey = COALESCE(organizationId,'GLOBAL')`
in a raw SQL migration and put the unique index on that.

| Legacy | New | Transform |
| --- | --- | --- |
| `users` (id ≠ 1) | `User` + `Organization` (printing unit, name from `company_name`) + `Membership(OWNER)` | md5 hash cannot be converted → force password reset on first login (or verify md5 once, then rehash) |
| `users` id 1 | none; its rows become global price rows (`organizationId = NULL`) | |
| `staff` | `User` + `Membership(STAFF)` in owner's org (`added_by`) | same password handling |
| `admin` + `role` | `User.platformRole` | plaintext/md5 → reset |
| `customers` | `Customer` | `delete_status` → `deletedAt` |
| `terms_conditions`, logo files | `Organization.termsText`, `logoUrl` | copy files to storage |
| `quotation_plan` | `Plan` | `period` text ("1 month") → `periodDays` |
| `coupon` | `Coupon` | |
| `transaction_table` | `Subscription` | compute `endsAt` = subscribed_on + period |
| `users.trial*` | `Organization.trialEndsAt` | `trial_activated_on + 7d` |
| `quotation_details` | `Quotation.itemsJson` + totals | PHP `unserialize` in ETL (PHP CLI script) → JSON; keep `QTN…` code as `number` |
| `paper_gsm` + `special_paper` | `PaperGsmPrice(isSpecial)` | |
| other 17 price tables | one model each (`OffsetPrice`, `OffsetMetpetPrice`, `DigitalPrintingPrice`, `LaminationPrice`, `CoatingPrice`, `SpecialEffectPrice`, `EmbossingPrice`, `GrindingPrice`, `PastingPrice`, `PunchingPrice`, `CreasingPrice`, `HalfCuttingPrice`, `PouchPrice`, `GsmKgPrice`, `StickerSheetPrice`, `SheetSize`, `BindingPrice`) | userId 1 → NULL; other userId → org; set `baseId` by natural key match |
| `product`, `size`, `printing`, `color`, `envelope`, `pasting_items` | catalogue models, same global/override pattern | |
| `states`, `tblcitylist` | static seed or JSON | |
| `history`, `education`, `course`, `test` | dropped (confirm unused) | |
