import { all, eq, pickRow, requireRow } from "./lookup";
import { floatval, type PriceLists } from "./types";

/**
 * Estimate.php digital_printingprice(): rate per sheet by (printing item, sheet size);
 * up to `sheet_qty` sheets the "min" rate applies, above it the "bulk" rate; one side or back to back.
 * Lookup follows the owner rule (unit row first, then global); legacy had no unit filter.
 */
export function digitalPrinting(lists: PriceLists, input: { item: string; sheetSize: string; sheets: number; sides: "one" | "both" }) {
  const row = requireRow(
    pickRow(lists, "digital_printing", all(eq("printing_item", input.item), eq("size", input.sheetSize))),
    `digital printing "${input.item}" on ${input.sheetSize}`,
  );
  const sheets = Math.ceil(input.sheets);
  const small = sheets <= floatval(row.sheet_qty);
  const rate =
    input.sides === "one"
      ? floatval(small ? row.min_qty_oneside : row.bulk_qty_oneside)
      : floatval(small ? row.min_qty_bothside : row.bulk_qty_bothside);
  return { price: rate * sheets, sheets, onlyPrinting: String(row.printing_item).trim().toLowerCase() === "only printing" };
}

/**
 * Plotter / shape cutting (owner 2026-12-22, not in legacy): priced like digital printing, the sheets needed on
 * the plotter size × the rate for that size and material; up to `sheet_qty` sheets the small-run rate applies,
 * above it the bulk rate. No sides: a sheet is cut once.
 */
export function plotterCutting(lists: PriceLists, input: { size: string; material: string; sheetsOn: (width: number, height: number) => number }) {
  const row = requireRow(
    pickRow(lists, "plotter_cutting", all(eq("material", input.material), eq("size", input.size))),
    `plotter / shape cutting "${input.material}" on ${input.size}`,
  );
  const sheets = Math.ceil(input.sheetsOn(floatval(row.sheet_width), floatval(row.sheet_height)));
  return { price: floatval(sheets <= floatval(row.sheet_qty) ? row.small_price : row.bulk_price) * sheets, sheets };
}
