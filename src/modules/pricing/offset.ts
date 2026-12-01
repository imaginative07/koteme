import { all, eq, pickRow, requireRow } from "./lookup";
import { MM_PER_INCH, parseSize, piecesPerSheet, standardUps } from "./imposition";
import { PricingError, floatval, type PriceLists } from "./types";

export type OffsetInput = {
  kind: "regular" | "metpet";
  parentSheetSize: string; // e.g. "23X36" (selected paper sheet)
  parentSheets: number; // sheets required (from sheets_calculation)
  pressSize: string; // offset printing size, e.g. "18X23"
  colors?: number; // regular only
  sides: "one" | "both"; // printing_sets 1 = one side, 2 = back to back
  samePrinting: boolean; // printing_variation 1 = same printing on every set
  pagesInItem: number;
  /** Either a standard size "1/16" or a custom size. */
  itemSize: { standard: string } | { width: number; height: number; unit: "mm" | "inch" };
};

/** Estimate.php offset_pricing(). */
export function offsetPrinting(lists: PriceLists, input: OffsetInput) {
  const [sw, sh] = parseSize(input.parentSheetSize);
  const [ow, oh] = parseSize(input.pressSize);
  const pages = !input.pagesInItem ? 1 : input.pagesInItem;

  // Press sheets cut from one parent sheet (each 0 count counts as 1, as in the legacy code).
  const pressPerParent = piecesPerSheet(sw, sh, ow, oh, true);
  const pressSheets = floatval(input.parentSheets) * pressPerParent;

  let sets: number;
  let eachSetImpressions: number;
  if ("width" in input.itemSize) {
    let iw = input.itemSize.width;
    let ih = input.itemSize.height;
    if (input.itemSize.unit === "mm") {
      iw = iw / MM_PER_INCH;
      ih = ih / MM_PER_INCH;
    }
    const perPress = piecesPerSheet(ow, oh, iw, ih, true);
    sets = Math.ceil(pages / perPress);
    if (input.samePrinting) sets = 1;
    eachSetImpressions = pressSheets / sets;
  } else {
    sets = Math.ceil((pages / standardUps(input.itemSize.standard)) * pressPerParent);
    if (input.samePrinting) sets = 1;
    eachSetImpressions = pressSheets / Math.ceil(sets);
  }

  const row =
    input.kind === "metpet"
      ? // Legacy read the first row of ANY owner (no unit filter). Owner rule: a unit's own price wins,
        // then the global one — see docs/architecture/13-pricing-engine.md "deliberate differences".
        requireRow(pickRow(lists, "offset_metpet", eq("paper_size", input.pressSize)), `metpet printing on ${input.pressSize}`)
      : requireRow(
          pickRow(lists, "offsetprices", all(eq("paper_size", input.pressSize), eq("no_of_color", input.colors ?? ""))),
          `offset printing on ${input.pressSize} in ${input.colors} colour(s) — add it in Price lists → Offset printing`,
        );

  const threshold = floatval(row.no_of_impressions);
  const base = floatval(row.price);
  const step = floatval(row.price_difference);
  let impressions = eachSetImpressions;
  if (input.sides === "both") impressions = impressions * 2;

  let price: number;
  if (impressions <= threshold) {
    price = base * sets;
  } else {
    let extra = impressions - threshold;
    extra = Math.ceil(extra / 1000);
    price = (base + extra * step) * sets;
  }
  if (!Number.isFinite(price)) throw new PricingError("Offset price could not be calculated");
  return { price, sets, eachSetImpressions: input.sides === "both" ? impressions : eachSetImpressions, pressSheets, pressPerParent };
}
