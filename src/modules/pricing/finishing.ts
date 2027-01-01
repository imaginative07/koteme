import { all, eq, pickRow, requireRow } from "./lookup";
import { MM_PER_INCH, parseSize, piecesPerSheet } from "./imposition";
import { PricingError, floatval, intval, type PriceLists, type PriceRow } from "./types";

type ItemSize = { standard: string } | { width: number; height: number; unit: "mm" | "inch" };
type SizeLabel = "Small" | "Medium" | "Large";

function inches(item: { width: number; height: number; unit: "mm" | "inch" }): [number, number] {
  return item.unit === "mm" ? [item.width / MM_PER_INCH, item.height / MM_PER_INCH] : [item.width, item.height];
}

/** Where a finishing step is applied: an offset press sheet cut from a parent sheet, or a digital sheet. */
export type PrintedOn =
  | { kind: "offset"; parentSheetSize: string; parentSheets: number; pressSize: string; itemSize: ItemSize }
  | { kind: "digital"; sheetSize: string; sheets: number };

/**
 * Estimate.php coating_price(): impressions = parent sheets × items-per-sheet × sides
 * (standard sizes: press sheets per parent sheet, 0 counted as 1; custom sizes: items per press sheet).
 * ≤ 1000 impressions → min_price; else ceil(area × price_per_inch × impressions / 100), floored at min_price.
 */
export function coating(lists: PriceLists, input: { type: string; bothSides: boolean; on: PrintedOn }) {
  let area: number;
  let selectedSize: string;
  let items = 1;
  let sheets: number;
  if (input.on.kind === "offset") {
    const [ow, oh] = parseSize(input.on.pressSize);
    selectedSize = input.on.pressSize;
    area = ow * oh;
    sheets = input.on.parentSheets;
    if ("standard" in input.on.itemSize) {
      const [pw, ph] = parseSize(input.on.parentSheetSize);
      items = piecesPerSheet(pw, ph, ow, oh, true); // press sheets per parent sheet, 0 counted as 1
    } else {
      const [iw, ih] = inches(input.on.itemSize);
      items = piecesPerSheet(ow, oh, iw, ih);
    }
  } else {
    const [w, h] = parseSize(input.on.sheetSize);
    selectedSize = input.on.sheetSize;
    area = w * h;
    sheets = input.on.sheets;
  }
  const row = requireRow(
    pickRow(lists, "coating_prices", all(eq("coating_type", input.type), eq("size", selectedSize))),
    `coating "${input.type}" on ${selectedSize}`,
  );
  const impressions = floatval(sheets) * floatval(items) * floatval(input.bothSides ? 2 : 1);
  const min = floatval(row.min_price);
  if (impressions <= 1000) return { price: min, items, impressions };
  const calc = Math.ceil((area * floatval(row.price_per_inch) * impressions) / 100);
  return { price: calc < min ? min : calc, items, impressions };
}

/**
 * Estimate.php specialeffect_price(): impressions = (int)sheets × (int)items × uv (1 single, 2 both);
 * standard sizes: items = press sheets per parent sheet; custom sizes: items per press sheet.
 */
export function specialEffect(lists: PriceLists, input: { type: string; bothSides: boolean; on: PrintedOn }) {
  const size = printedSize(input.on);
  const row = requireRow(
    pickRow(lists, "specialeffect_prices", all(eq("specialeffect_type", input.type), eq("size", size))),
    `UV print "${input.type}" on ${size}`,
  );
  return effectPrice(row, input);
}

/** The sheet size a special-effect row is looked up by. */
const printedSize = (on: PrintedOn) => (on.kind === "offset" ? on.pressSize : on.sheetSize);

/** min_price up to 1,000 impressions, else area × price_per_inch × impressions / 100 (at least min_price). */
function effectPrice(row: PriceRow, input: { bothSides: boolean; on: PrintedOn }) {
  let area: number;
  let items = 1;
  let sheets: number;
  if (input.on.kind === "offset") {
    const [pw, ph] = parseSize(input.on.parentSheetSize);
    const [ow, oh] = parseSize(input.on.pressSize);
    area = ow * oh;
    sheets = input.on.parentSheets;
    if ("standard" in input.on.itemSize) items = piecesPerSheet(pw, ph, ow, oh);
    else {
      const [iw, ih] = inches(input.on.itemSize);
      items = piecesPerSheet(ow, oh, iw, ih);
    }
  } else {
    const [w, h] = parseSize(input.on.sheetSize);
    area = w * h;
    sheets = input.on.sheets;
  }
  const impressions = intval(sheets) * intval(items) * (input.bothSides ? 2 : 1);
  const min = floatval(row.min_price);
  if (impressions <= 1000) return { price: min, items, impressions };
  const calc = Math.ceil((area * floatval(row.price_per_inch) * impressions) / 100);
  return { price: calc <= min ? min : calc, items, impressions };
}

/** Foil size typed by the user, in the unit they chose. */
export type FoilSize = { width: number; height: number; unit: "inch" | "cm" | "mm"; quantity: number };
const UNIT_PER_INCH = { inch: 1, cm: MM_PER_INCH / 10, mm: MM_PER_INCH };

/**
 * The Spot UV sum on the foil's own size (owner 2026-12-30): width × height (in inches) × price_per_inch × quantity / 100,
 * twice for both sides; min_price up to 1,000 impressions and never less than that.
 */
function foilSizePrice(row: PriceRow, foil: FoilSize, bothSides: boolean, sheetSize: string) {
  const w = foil.width / UNIT_PER_INCH[foil.unit];
  const h = foil.height / UNIT_PER_INCH[foil.unit];
  const [sw, sh] = parseSize(sheetSize);
  const slack = 0.025; // inches: a full sheet typed in whole mm (13X19 is 330 × 483 mm) still fits
  if (Math.min(w, h) > Math.min(sw, sh) + slack || Math.max(w, h) > Math.max(sw, sh) + slack) {
    throw new PricingError(`The foil size is larger than the ${sheetSize} sheet. Check the foil width, height and unit.`);
  }
  const impressions = foil.quantity * (bothSides ? 2 : 1);
  const min = floatval(row.min_price);
  if (impressions <= 1000) return { price: min, items: 1, impressions };
  // Rounded first: 4320.0000000001 must not become 4321.
  const calc = Math.ceil(Number(((w * h * floatval(row.price_per_inch) * impressions) / 100).toFixed(4)));
  return { price: Math.max(calc, min), items: 1, impressions };
}

/**
 * Foiling (was "Gold foil"; owner 2026-12-01 / 2026-12-18): priced on the foil's width × height. Regular or Digital.
 * The rate is the type's row in the Foiling list (one per type, no size; owner 2027-01-01). Rows saved earlier
 * per sheet size still apply to that sheet until a row without a size is added. With no foiling row: the older
 * special-effect rows ("Regular Foil" / "Digital Foil", then "Gold Foil"), else the Spot UV rows, for the
 * printed sheet size. A unit's own foil row beats a global one.
 */
export const FOIL_TYPES = ["Regular", "Digital"] as const;
export type FoilType = (typeof FOIL_TYPES)[number];
export const GOLD_FOIL = "Gold Foil";
/** Special-effect row types that belong to Foiling, not to the "UV print" dropdown. */
export const FOIL_ROW_TYPES = [GOLD_FOIL, ...FOIL_TYPES.map((t) => `${t} Foil`)];
export function goldFoil(lists: PriceLists, input: { type?: FoilType; bothSides: boolean; on: PrintedOn; foil: FoilSize }) {
  const size = printedSize(input.on);
  const type = input.type ?? "Regular";
  const never = () => false;
  const effect = (name: string, unitOnly = false) => {
    const match = all(eq("specialeffect_type", name), eq("size", size));
    return pickRow(lists, "specialeffect_prices", match, unitOnly ? never : match);
  };
  const foiling = (rowSize: string) => all(eq("foil_type", type), eq("size", rowSize));
  const own = pickRow(lists, "foiling_prices", foiling(""), never) ?? pickRow(lists, "foiling_prices", foiling(size), never);
  const global = pickRow(lists, "foiling_prices", never, foiling("")) ?? pickRow(lists, "foiling_prices", never, foiling(size));
  // A global foiling price must not replace a foil price the unit set itself under Special effects.
  const ownOlder = global && (effect(`${type} Foil`, true) ?? effect(GOLD_FOIL, true));
  const row = own ?? ownOlder ?? global ?? effect(`${type} Foil`) ?? effect(GOLD_FOIL) ?? effect("Spot UV");
  const found = requireRow(row, `foiling "${type}"`);
  return foilSizePrice(found, input.foil, input.bothSides, size);
}

/**
 * Estimate.php creasing_price(): uses the FIRST creasing row (unit first) whatever its sheet size.
 * 1,000–10,000 qty: per started 1000 × price_per_thousand (lines ≤ row's no_of_lines) or ×2 rate;
 * > 10,000: rates 3 / 4; < 1000: min_price.
 */
export function creasing(lists: PriceLists, input: { lines: number; quantity: number }) {
  const row = requireRow(pickRow(lists, "creasing", () => true), "creasing");
  const q = input.quantity;
  const thousands = Math.ceil(q / 1000);
  const within = input.lines <= floatval(row.no_of_lines);
  if (q >= 1000 && q <= 10000) return { price: thousands * floatval(within ? row.price_per_thousand : row.price_per_thousand2) };
  if (q > 10000) return { price: thousands * floatval(within ? row.price_per_thousand3 : row.price_per_thousand4) };
  return { price: floatval(row.min_price) };
}

/**
 * Estimate.php getpunching(): > 1000 → qty/1000 × size rate; else the min price (punching or half cut).
 * Die making charges typed by the user are added once (owner 2026-12-01).
 */
export function punching(lists: PriceLists, input: { size: SizeLabel; quantity: number; halfCut: boolean; dieCharges?: number }) {
  const row = requireRow(pickRow(lists, "punching", () => true), "punching");
  const qty = Math.ceil(Math.abs(input.quantity));
  const prefix = input.halfCut ? "half_cut" : "punching";
  const rate = floatval(row[`${prefix}_${input.size.toLowerCase()}_price`]);
  const die = input.dieCharges || 0;
  if (qty > 1000) return { price: (qty / 1000) * rate + die, quantity: qty, dieCharges: die };
  return { price: floatval(row[`${prefix}_min_price`]) + die, quantity: qty, dieCharges: die };
}

/** Estimate.php Embossing_price(): qty < min_qty → min_price + dye; else qty/1000 × price + dye. */
export function embossing(lists: PriceLists, input: { quantity: number; dyeCharges?: number }) {
  const row = requireRow(pickRow(lists, "embossing", () => true), "embossing");
  const dye = input.dyeCharges || 0;
  if (input.quantity < floatval(row.min_qty)) return { price: floatval(row.min_price) + dye };
  return { price: (input.quantity / 1000) * floatval(row.price) + dye };
}

/** Estimate.php pouch_price(): qty ≤ min_qty → min_price, else pouch_price × qty. */
export function pouch(lists: PriceLists, input: { type: string; quantity: number }) {
  const row = requireRow(pickRow(lists, "pouch", eq("pouch_type", input.type)), `pouch "${input.type}"`);
  if (input.quantity <= floatval(row.min_qty)) return { price: floatval(row.min_price) };
  return { price: floatval(row.pouch_price) * input.quantity };
}

export type PastingTable = "pasting" | "box_pasting" | "paper_bag_pasting";

/**
 * Estimate.php Envelope_price(): envelope → `pasting`, box → `box_pasting`; qty < min_qty → min by size, else qty/1000 × size rate.
 * Paper bag (owner 2026-12-19, not in legacy) → `paper_bag_pasting`, same columns and rule.
 */
export function pasting(lists: PriceLists, input: { table: PastingTable; cardQuality: string; size: SizeLabel; quantity: number }) {
  const row: PriceRow = requireRow(pickRow(lists, input.table, eq("card_quality", input.cardQuality)), `pasting "${input.cardQuality}"`);
  const s = input.size.toLowerCase();
  if (input.quantity < floatval(row.min_qty)) return { price: floatval(row[`min_price_${s}`]) };
  return { price: (input.quantity / 1000) * floatval(row[`${s}_price`]) };
}

/** Paper bag rope (owner 2026-12-19): price per bag × bags, never below the row's min price. */
export function paperBagRope(lists: PriceLists, input: { type: string; quantity: number }) {
  const row = requireRow(pickRow(lists, "paper_bag_rope", eq("rope_type", input.type)), `paper bag rope "${input.type}"`);
  const calc = floatval(row.price_per_bag) * input.quantity;
  const min = floatval(row.min_price);
  return { price: calc < min ? min : calc };
}

/** Estimate.php grinding_price(): sheets ≤ min qty → ceil(min price); else ceil(area × sheets × rate / 100). */
export function grinding(lists: PriceLists, input: { sheetSize: string; sheets: number }) {
  const row = requireRow(pickRow(lists, "grinding", () => true), "grinding");
  const [w, h] = parseSize(input.sheetSize);
  if (input.sheets <= floatval(row.grinding_min_qty)) return { price: Math.ceil(floatval(row.grinding_min_price)) };
  return { price: Math.ceil((w * h * input.sheets * floatval(row.grinding_price)) / 100) };
}
