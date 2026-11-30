# 13 — Pricing engine (Phase 3)

Port of legacy `Estimate.php` into `src/modules/pricing/` as pure functions (no DB, no HTTP).
Input: the unit's effective price lists (`PriceLists`: unit rows first, then global, in legacy id
order) + the item spec. Output: cost lines.

## Fidelity rules
- Same IEEE-754 double arithmetic and operation order as PHP; PHP `floatval`/`(int)` reproduced
  (`types.ts`). Round only for display. Prices come in as decimal strings from the price lists.
- Legacy lookup = "first unit row, else first global row" (`lookup.ts pickRow`), case-insensitive.
- Legacy quirks kept on purpose (changing them changes prices):
  - regular paper: unit per-kg row matched by **substring** (`LIKE '%quality%'`) — now only as a fallback after an exact name (see difference 4), global by exact name;
    weight uses the sheet LABEL truncated to whole inches (`(int)"28.3" = 28`), not sheet_width.
  - offset: price row = first row for (press size, colours) — impressions/printing type not used to pick.
  - offset imposition replaces each 0 fit-count with 1.
  - lamination area for offset = stored `sheet_area` (mm²) / 645.16.
- Legacy quirks also kept: binding `folding_function` only ever returns 1 fold (1–2 ups) else 0;
  binding total = ceil(qty × round(impose + fold + rate, 2)); creasing uses the first creasing row
  whatever its sheet size; coating/special-effect "items per sheet" differ for standard vs custom sizes.

## Deliberate differences from the legacy app
1. **Digital printing and metpet lookups**: legacy had NO unit filter (first row of any owner, so a
   unit's own digital/metpet prices were never used and another unit's row could be read). The port
   uses the owner rule: unit's own row, else global.
2. **Embossing dye charges**: legacy added the dye charge inside the embossing price AND again as a
   separate "Emboss Dye Charges" line, so it was billed twice (verified: legacy quotations #201, #273
   totals include it twice). The port charges it once (inside embossing). **Owner confirmed 2026-11-30: charge once; all deliberate differences in this section accepted.**
3. **Grinding**: legacy showed the minimum-price grinding line but never added it to the total, and
   its digital branch read a character of a string instead of the sheet count. No legacy quotation
   ever contained grinding (0/286). The port prices grinding correctly and includes it in the total.

4. **Regular paper rate lookup — exact name first** (owner decision 2026-11-30). Legacy matched a unit's
   per-kg rows by substring only, so legacy user 3's "Art paper" (₹90) was priced at "Chromo Art Paper"
   (₹85, listed first) in 11 quotations (#279–#294). Now: unit row with the exact name → else the old
   substring match → else the global row. Impact measured on all legacy units: only that one paper
   changes; stored/finalised quotations keep their prices. Golden tests assert those paper lines are
   exactly stored × 90/85, and #278 (quoted at ₹90) now matches.

## Legacy facts confirmed by data (not quirks to change)
- Paper is optional for offset jobs (#281, #284 priced printing only).
- Digital jobs: when a paper is chosen it IS in the total (legacy's removal used `array_search` on
  values and never matched) — 8/8 legacy digital jobs with paper include it.
- "Only Printing" paper is counted on the PARENT paper sheet, not the digital sheet.
- Custom sizes were stored without unit; > 60 can only be mm.

## Golden tests (`tests/pricing/golden.test.ts`)
Fixtures (no personal data): `legacy-quotations.json` (286 quotations: spec + every stored cost
line), `legacy-prices.json` (legacy price snapshot, all owners).
Quotations made **before Nov 2024 are not comparable**: they were produced by older legacy code
(paper per sheet ₹6.50/₹5 before the per-kg formula; "same printing" did not force 1 set) and older
prices. Since Nov 2024 (21 quotations):

| Component | Exact matches | Notes |
| --- | --- | --- |
| Paper (regular per-kg / special per-sheet) | 14 / 15 | #278: per-kg rate was 90, now 85 (explained price change) |
| Offset printing | 18 / 18 | |
| Lamination | 7 / 7 | |
| Digital printing | 2 / 2 | |
| Binding | 1 / 1 | size not stored in legacy quotations: test accepts the matching size |
| Punching, pasting, coating, special effect, embossing | 6/6, 3/3, 1/1, 1/1, 1/1 | |
| Totals formula (stored lines → stored total) | 21 / 21 | |
| **Independent end to end**: spec rebuilt from legacy INPUTS only → `computeItem` (derives sheets, press sheets, areas, every price) → stored total | **18 / 18** (+ #278 known price change) | 2 not rebuildable: binding size / digital paper sheet not stored |

Across ALL 286 legacy quotations (2020–2026) these formulas never changed and match every time:
creasing 40/40, punching 31/31, pouch 21/21, pasting 19/19, embossing 18/18 — locked as tests.
No legacy samples for grinding, metpet, special paper: covered by formula tests.
`computeItem()` (`compute.ts`, input `ItemSpec` in `spec.ts`) is the single entry point used by the
quotation builder and the AI assistant.

## Status
- [x] imposition, paper, offset (regular + metpet), lamination, digital, binding, coating, special
      effects, creasing, punching / half cutting, embossing, pasting (envelope + box), pouch, grinding
- [x] service charge (% / ₹), extra charges, totals; `computeItem(lists, spec)` entry point
- [x] sticker sheets (Stickers product) — legacy NEVER priced them: `sticker_sheets` only fed the
      sheet-size dropdown for Stickers (Estimate.php ~456) and was displayed on Product_Info (~1964);
      `sticker_sheet_low/high_quality_price` are used in no formula; 0 of 286 quotations are Stickers.
      Owner decision 2026-11-30: "use the old system" → done: for Stickers, sticker sheet sizes are valid
      parent sheets (width/height for imposition, label area for lamination); paper from normal lists;
      sticker low/high prices unused.
- [x] multi-set quotations / inner pages — a quotation holds many items, each with up to 3 parts
      (main + inner pages); legacy sets map to items in the Phase 6 import
