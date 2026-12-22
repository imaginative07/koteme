import { eq, pickRow, requireRow } from "./lookup";
import { parseSize } from "./imposition";
import { floatval, type PriceLists } from "./types";

/** Owner 2026-12-22: Normal (the legacy price list) or Thermal (its own list, same formula). */
export const LAMINATION_KINDS = ["Normal", "Thermal"] as const;
export type LaminationKind = (typeof LAMINATION_KINDS)[number];

export type LaminationInput = {
  kind?: LaminationKind;
  type: string;
  bothSides: boolean;
  sheets: number;
  /** Offset/regular: the parent sheet's stored area in mm² (sheet.sheet_area). Digital: the sheet size label. */
  area: { sheetAreaMm2: number } | { digitalSheetSize: string };
};

/**
 * Estimate.php lamination_pricing(): max(min_price, sq.in × price_per_inch / 100 × sheets [× 2]).
 * Thermal uses the type's row in thermal_lamination_prices, else its normal row (until a thermal price is added).
 */
export function lamination(lists: PriceLists, input: LaminationInput) {
  const ofType = eq("lamination_type", input.type);
  const thermal = input.kind === "Thermal" ? pickRow(lists, "thermal_lamination_prices", ofType) : null;
  const row = requireRow(thermal ?? pickRow(lists, "lamination_prices", ofType), `lamination "${input.type}"`);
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
