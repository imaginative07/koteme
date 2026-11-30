import { eq, pickRow, requireRow } from "./lookup";
import { parseSize } from "./imposition";
import { floatval, type PriceLists } from "./types";

export type LaminationInput = {
  type: string;
  bothSides: boolean;
  sheets: number;
  /** Offset/regular: the parent sheet's stored area in mm² (sheet.sheet_area). Digital: the sheet size label. */
  area: { sheetAreaMm2: number } | { digitalSheetSize: string };
};

/** Estimate.php lamination_pricing(): max(min_price, sq.in × price_per_inch / 100 × sheets [× 2]). */
export function lamination(lists: PriceLists, input: LaminationInput) {
  const row = requireRow(pickRow(lists, "lamination_prices", eq("lamination_type", input.type)), `lamination "${input.type}"`);
  let sheetArea: number;
  if ("digitalSheetSize" in input.area) {
    const [w, h] = parseSize(input.area.digitalSheetSize);
    sheetArea = w * h;
  } else {
    sheetArea = floatval(input.area.sheetAreaMm2) / floatval(645.16);
  }
  const minPrice = floatval(row.min_price);
  let calc = sheetArea * floatval(row.price_per_inch);
  calc = calc / 100;
  const sheets = input.bothSides ? floatval(input.sheets) * 2 : input.sheets;
  calc = calc * floatval(sheets);
  return { price: calc < minPrice ? minPrice : calc, sheetArea };
}
