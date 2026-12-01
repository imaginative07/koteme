import { all, contains, eq, pickRow, requireRow } from "./lookup";
import { intval, floatval, type PriceLists } from "./types";

/**
 * Regular paper is priced per kg (Estimate.php sheet_calc).
 * Rate lookup (owner decision 2026-11-30): the unit's row with EXACTLY this name first; else the old
 * app's rule — the unit's first row whose name CONTAINS it (legacy LIKE '%quality%'); else the global
 * row with this name. The old rule alone priced "Art paper" at a unit's "Chromo Art Paper" rate.
 *
 *   kg = (int)W × (int)H × gsm × sheets / 1554 / 1000      (W, H from the sheet LABEL, e.g. "23X36")
 * The unit's own gsm_prices row is matched with LIKE '%quality%' (substring), the global one exactly.
 */
export function regularPaperCost(lists: PriceLists, sheetSizeLabel: string, quality: string, gsm: number, sheets: number, dims?: [number, number]) {
  const row = requireRow(
    pickRow(lists, "gsm_prices", eq("paper_quality", quality), () => false) ??
      pickRow(lists, "gsm_prices", contains("paper_quality", quality), eq("paper_quality", quality)),
    `regular paper "${quality}"`,
  );
  const result = regularPaperWeightKg(sheetSizeLabel, gsm, sheets, dims);
  return { price: result * floatval(row.paper_price_per_kg), weightKg: result, pricePerKg: floatval(row.paper_price_per_kg) };
}

/**
 * Paper weight in kg: (int)W × (int)H × gsm × sheets / 1554 / 1000, W and H from the sheet LABEL (legacy sheet_calc).
 * A custom sheet passes its exact inches as `dims` (not truncated).
 */
export function regularPaperWeightKg(sheetSizeLabel: string, gsm: number, sheets: number, dims?: [number, number]) {
  const [w, h] = String(sheetSizeLabel).toLowerCase().split("x");
  const area = dims ? dims[0] * dims[1] : intval(w) * intval(h);
  let result = area * gsm;
  result = result * sheets;
  result = result / 1554;
  result = result / 1000;
  return result;
}

/** Special paper is priced per sheet: gsm_price × sheets (special_paper by quality + gsm [+ sheet size]). */
export function specialPaperCost(lists: PriceLists, sheetSizeLabel: string, quality: string, gsm: number, sheets: number) {
  const row = requireRow(
    pickRow(
      lists,
      "special_paper",
      all(eq("gsm_thickness", gsm), eq("paper_quality", quality), eq("sheet_size", sheetSizeLabel)),
    ),
    `special paper "${quality}" ${gsm} GSM on ${sheetSizeLabel}`,
  );
  const n = Math.ceil(sheets);
  return { price: floatval(row.gsm_price) * n, pricePerSheet: floatval(row.gsm_price) };
}
