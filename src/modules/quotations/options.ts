import { FOIL_ROW_TYPES, FOIL_TYPES, GOLD_FOIL } from "@/modules/pricing/finishing";
import { isVisiblePriceTable } from "@/modules/price-masters/registry";
import type { PriceLists } from "@/modules/pricing/types";

const FOIL_ROWS = new Set(FOIL_ROW_TYPES.map((t) => t.toLowerCase()));

/**
 * Dropdown options for the builder, derived from the unit's effective price lists (unit row first,
 * then global — same order the pricing engine uses, so the first match here is the priced row).
 */
export type BuilderOptions = {
  /** hasPages: legacy product.page_status (pages field enabled); upcoming: legacy product.upcoming = 0 (not selectable). */
  products: { name: string; hasPages: boolean; upcoming: boolean }[];
  standardSizes: string[];
  /** Parent sheets; width/height = printable size used for imposition. special = legacy sheet.paper_type 2. */
  sheets: { size: string; width: number; height: number; special: boolean }[];
  /** Extra sheet sizes offered only for the Stickers product (legacy behaviour). */
  stickerSheets: { size: string; width: number; height: number }[];
  /** Regular paper qualities (gsm_prices), for the dropdown. */
  regularPapers: string[];
  /** All gsm_prices rows in lookup order, for the per-kg estimate (unit rows match by substring, global exactly). */
  regularRates: { quality: string; perKg: number; unit: boolean }[];
  /** GSM choices for regular paper (legacy paper_gsm, matched LIKE %quality% / %sheet%). */
  paperGsm: { quality: string; gsm: number; sheetSize: string }[];
  /** Special paper: price per sheet by quality + GSM + sheet size. */
  specialPapers: { quality: string; gsm: number; sheetSize: string; pricePerSheet: number }[];
  pressSizes: { size: string; colors: number[] }[];
  metpetSizes: string[];
  digital: { item: string; size: string; width: number; height: number }[];
  /** Plotter / shape cutting: priced size + material rows with the usable sheet size. */
  plotter: { size: string; material: string; width: number; height: number }[];
  lamination: string[];
  /** Types with their own thermal price; other types fall back to the normal price. */
  thermalLamination: string[];
  binding: string[];
  coating: { type: string; size: string }[];
  specialEffects: { type: string; size: string }[];
  /** Foiling types with a foiling price (Foiling list: size "" = any sheet; older foil rows: per size); others use the Spot UV price. */
  foiling: { type: string; size: string }[];
  pouches: string[];
  pasting: { table: "pasting" | "box_pasting" | "paper_bag_pasting"; quality: string }[];
  /** Paper bag rope types (paper_bag_rope), offered when pasting is Paper bag. Empty while that list is hidden. */
  bagRopes: string[];
};

const str = (v: unknown) => String(v ?? "").trim();
const n = (v: unknown) => {
  const x = parseFloat(String(v ?? ""));
  return Number.isFinite(x) ? x : 0;
};
const uniq = <T,>(xs: T[], key: (x: T) => string = (x) => String(x)) => {
  const seen = new Set<string>();
  return xs.filter((x) => (seen.has(key(x)) ? false : (seen.add(key(x)), true)));
};
/** Rows in engine lookup order (pickRow): unit rows by legacy order, then global rows — so the first match is the priced row. */
const listed = (lists: PriceLists, t: string) =>
  [...(lists[t] ?? [])].sort((a, b) => (a.source === b.source ? a.order - b.order : a.source === "unit" ? -1 : 1));
const rows = (lists: PriceLists, t: string) => listed(lists, t).map((r) => r.data);
const lc = (s: string) => s.toLowerCase();

export function builderOptions(lists: PriceLists): BuilderOptions {
  const offset = rows(lists, "offsetprices");
  const pressSizes = uniq(offset.map((r) => str(r.paper_size))).map((size) => ({
    size,
    colors: uniq(offset.filter((r) => str(r.paper_size) === size).map((r) => Number(r.no_of_color))).sort((a, b) => a - b),
  }));
  return {
    products: uniq(
      rows(lists, "product").map((r) => ({ name: str(r.item_name), hasPages: str(r.page_status) === "1", upcoming: str(r.upcoming) === "0" })),
      (p) => lc(p.name),
    ).sort((a, b) => a.name.localeCompare(b.name)),
    standardSizes: uniq(rows(lists, "size").map((r) => str(r.item_size))),
    sheets: uniq(
      rows(lists, "sheet").map((r) => ({ size: str(r.sheet_size), width: n(r.sheet_width), height: n(r.sheet_height), special: str(r.paper_type) === "2" })),
      (x) => lc(x.size),
    ),
    stickerSheets: uniq(rows(lists, "sticker_sheets").map((r) => ({ size: str(r.sheet_size), width: n(r.sheet_width), height: n(r.sheet_height) })), (x) => lc(x.size)),
    regularPapers: uniq(rows(lists, "gsm_prices").map((r) => str(r.paper_quality)), lc).sort((a, b) => a.localeCompare(b)),
    regularRates: listed(lists, "gsm_prices").map((r) => ({ quality: str(r.data.paper_quality), perKg: n(r.data.paper_price_per_kg), unit: r.source === "unit" })),
    paperGsm: uniq(
      rows(lists, "paper_gsm").map((r) => ({ quality: str(r.paper_quality), gsm: n(r.gsm_thickness), sheetSize: str(r.sheet_size) })),
      (x) => `${lc(x.quality)}|${x.gsm}|${lc(x.sheetSize)}`,
    ),
    specialPapers: uniq(
      rows(lists, "special_paper").map((r) => ({ quality: str(r.paper_quality), gsm: n(r.gsm_thickness), sheetSize: str(r.sheet_size), pricePerSheet: n(r.gsm_price) })),
      (x) => `${lc(x.quality)}|${x.gsm}|${lc(x.sheetSize)}`,
    ),
    pressSizes,
    metpetSizes: uniq(rows(lists, "offset_metpet").map((r) => str(r.paper_size))),
    digital: uniq(
      rows(lists, "digital_printing").map((r) => ({ item: str(r.printing_item), size: str(r.size), width: n(r.sheet_width), height: n(r.sheet_height) })),
      (x) => `${x.item}|${x.size}`,
    ),
    plotter: uniq(
      rows(lists, "plotter_cutting").map((r) => ({ size: str(r.size), material: str(r.material), width: n(r.sheet_width), height: n(r.sheet_height) })),
      (x) => lc(`${x.size}|${x.material}`),
    ),
    lamination: uniq(rows(lists, "lamination_prices").map((r) => str(r.lamination_type))),
    thermalLamination: uniq(rows(lists, "thermal_lamination_prices").map((r) => str(r.lamination_type)), lc),
    binding: uniq(rows(lists, "binding").map((r) => str(r.binding))),
    coating: uniq(rows(lists, "coating_prices").map((r) => ({ type: str(r.coating_type), size: str(r.size) })), (x) => `${x.type}|${x.size}`),
    specialEffects: uniq(rows(lists, "specialeffect_prices").filter((r) => !FOIL_ROWS.has(lc(str(r.specialeffect_type)))).map((r) => ({ type: str(r.specialeffect_type), size: str(r.size) })), (x) => `${x.type}|${x.size}`),
    foiling: uniq(
      [
        ...rows(lists, "foiling_prices").map((r) => ({ type: str(r.foil_type), size: str(r.size) })),
        ...rows(lists, "specialeffect_prices").flatMap((r) =>
          FOIL_TYPES.filter((t) => [`${t} Foil`, GOLD_FOIL].some((n) => lc(n) === lc(str(r.specialeffect_type)))).map((type) => ({ type, size: str(r.size) }))),
      ],
      (x) => lc(`${x.type}|${x.size}`),
    ),
    pouches: uniq(rows(lists, "pouch").map((r) => str(r.pouch_type))),
    pasting: [
      ...rows(lists, "pasting").map((r) => ({ table: "pasting" as const, quality: str(r.card_quality) })),
      ...rows(lists, "box_pasting").map((r) => ({ table: "box_pasting" as const, quality: str(r.card_quality) })),
      ...rows(lists, "paper_bag_pasting").map((r) => ({ table: "paper_bag_pasting" as const, quality: str(r.card_quality) })),
    ],
    bagRopes: isVisiblePriceTable("paper_bag_rope") ? uniq(rows(lists, "paper_bag_rope").map((r) => str(r.rope_type)), lc) : [],
  };
}
