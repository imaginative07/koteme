import { eq, pickRow, requireRow } from "./lookup";
import { piecesPerSheet, MM_PER_INCH, parseSize, standardUps } from "./imposition";
import { phpRound } from "./round";
import { floatval, type PriceLists } from "./types";

export type BindingSize = "small" | "medium" | "large";

export type BindingInput = {
  binding: string; // binding.binding name
  size: BindingSize;
  quantity: number;
  pagesInItem: number;
  /** "regular" offset, "metpet" offset, or "digital" */
  printing: "regular" | "metpet" | "digital";
  differentPrinting: boolean; // printing_variation 2
  /** Offset: total press sheets; digital: digital sheets. */
  printedSheets: number;
  offset?: { parentSheetSize: string; pressSize: string };
  /** Printing type None: the uncut paper sheet, exact size in inches (the same numbers the sheet count uses). */
  wholeSheet?: { width: number; height: number };
  itemSize: { standard: string } | { width: number; height: number; unit: "mm" | "inch" };
};

/**
 * Legacy folding_function(): only its first branch can ever match (every `in_array` checks $arr1),
 * so 1–2 pieces per parent sheet → 1 fold, anything else (incl. custom sizes) → 0. Kept as-is.
 */
export function legacyFolds(standardUpsValue: number | null): number {
  return standardUpsValue === 1 || standardUpsValue === 2 ? 1 : 0;
}

/** Estimate.php binding_price() + get_binding_price(). */
export function binding(lists: PriceLists, input: BindingInput) {
  const row = requireRow(pickRow(lists, "binding", eq("binding", input.binding)), `binding "${input.binding}"`);
  const qty = input.quantity;

  let piecesPerPrintedSheet = 1;
  let ups: number | null = null;
  if (input.wholeSheet) {
    if ("standard" in input.itemSize) piecesPerPrintedSheet = ups = standardUps(input.itemSize.standard);
    else {
      const { width, height, unit } = input.itemSize;
      const perInch = unit === "mm" ? MM_PER_INCH : 1;
      piecesPerPrintedSheet = piecesPerSheet(input.wholeSheet.width, input.wholeSheet.height, width / perInch, height / perInch);
    }
  } else if (input.printing !== "digital" && input.offset) {
    const [mw, mh] = parseSize(input.offset.parentSheetSize);
    const [ow, oh] = parseSize(input.offset.pressSize);
    const pressPerParent = piecesPerSheet(mw, mh, ow, oh, true);
    if ("standard" in input.itemSize) {
      ups = standardUps(input.itemSize.standard);
      piecesPerPrintedSheet = ups / pressPerParent;
    } else {
      let iw = input.itemSize.width;
      let ih = input.itemSize.height;
      if (input.itemSize.unit === "mm") {
        iw = iw / MM_PER_INCH;
        ih = ih / MM_PER_INCH;
      }
      piecesPerPrintedSheet = piecesPerSheet(ow, oh, iw, ih);
    }
  }

  if (qty <= floatval(row.min_quantity)) return { price: floatval(row.minimum_price), minimumApplied: true };

  let imposePrice = 0;
  if (input.differentPrinting || input.printing === "digital" || input.printing === "regular") {
    let forms = floatval(input.pagesInItem) / floatval(piecesPerPrintedSheet);
    forms = Math.ceil(forms / 2);
    forms = (qty * forms) / 1000;
    imposePrice = forms * floatval(row.impose_price);
    imposePrice = imposePrice / qty;
  }

  let folds = input.printedSheets * legacyFolds(ups);
  folds = folds / 1000;
  folds = folds * floatval(row.folding_price);
  const foldPrice = folds / qty;

  const over = qty > floatval(row.upto_thousand);
  const rateField = `binding_price_${over ? "greaterthan_thousand_" : ""}${input.size}`;
  const rate = row[rateField];
  if (rate === null || rate === undefined || rate === "") return { price: 0, minimumApplied: false };
  const perItem = imposePrice + foldPrice + floatval(rate);
  return { price: Math.ceil(qty * phpRound(perItem, 2)), minimumApplied: false, imposePrice, foldPrice, rate: floatval(rate) };
}
