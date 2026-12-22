import { customSheetInches, sheetsForItem, type ItemSizeInput } from "@/modules/pricing/imposition";
import { regularPaperWeightKg } from "@/modules/pricing/paper";
import type { BuilderOptions } from "./options";

/**
 * Dependent dropdown choices for the quotation builder (legacy finalise.php flow:
 * product → size → pages → quantity → sheet size (with sheets needed) → paper type → quality → GSM).
 * Pure functions: run in the browser; counts use the same helpers as the pricing engine.
 */

export type ItemBasics = { product?: string; quantity?: number; pagesInItem?: number; itemSize?: ItemSizeInput };

const lc = (s: string | undefined) => String(s ?? "").trim().toLowerCase();

/** Legacy "Buisness Cards" (sic) standard size: 3.62205 × 2.12598 inch (92 × 54 mm). */
export const BUSINESS_CARD_SIZE = { width: 3.62205, height: 2.12598 } as const;
export const isBusinessCard = (product?: string) => /^bu(i)?s(i)?ness cards?$/i.test(String(product ?? "").trim());

export function isReady(b: ItemBasics): b is Required<Pick<ItemBasics, "quantity" | "itemSize">> & ItemBasics {
  if (!b.quantity || b.quantity < 1 || !b.itemSize) return false;
  if (b.itemSize.kind === "custom") return b.itemSize.width > 0 && b.itemSize.height > 0;
  return /^[^/]+\/\d+$/.test(b.itemSize.value);
}

function count(b: ItemBasics, w: number, h: number): number | null {
  if (!isReady(b)) return null;
  try {
    return sheetsForItem(b.quantity!, b.pagesInItem ?? 1, b.itemSize!, w, h);
  } catch {
    return null; // item does not fit on this sheet
  }
}

export type SheetChoice = { size: string; special: boolean; sticker: boolean; sheets: number };

/** Parent sheets the item fits on, with sheets needed (legacy Estimate::sheets_calculation dropdown). */
export function sheetChoices(o: BuilderOptions, b: ItemBasics): SheetChoice[] {
  const out: SheetChoice[] = [];
  for (const s of o.sheets) {
    const c = count(b, s.width, s.height);
    if (c !== null) out.push({ size: s.size, special: s.special, sticker: false, sheets: c });
  }
  if (lc(b.product) === "stickers") {
    for (const s of o.stickerSheets) {
      if (out.some((x) => lc(x.size) === lc(s.size))) continue;
      const c = count(b, s.width, s.height);
      if (c !== null) out.push({ size: s.size, special: false, sticker: true, sheets: c });
    }
  }
  return out;
}

/**
 * Builder order (owner 2026-12-01): paper quality → GSM → sheet size.
 * Every quality on offer: regular papers (any sheet) then special papers (any sheet they are priced on).
 */
export type QualityChoice = { quality: string; special: boolean };
/** Special-paper rows priced on a special sheet that is in the sheet list (others can never be priced). */
const usableSpecial = (o: BuilderOptions) => {
  const sheets = new Set(o.sheets.filter((s) => s.special).map((s) => lc(s.size)));
  return o.specialPapers.filter((p) => sheets.has(lc(p.sheetSize)));
};

export function allQualityChoices(o: BuilderOptions): QualityChoice[] {
  const special = [...new Set(usableSpecial(o).map((p) => p.quality))].sort((a, b) => a.localeCompare(b));
  return [...o.regularPapers.map((quality) => ({ quality, special: false })), ...special.map((quality) => ({ quality, special: true }))];
}

export type UnpricedQuality = { quality: string; special: boolean; reason: string };

/**
 * Paper qualities in the price lists that the form cannot price yet, shown greyed out so nobody wonders
 * where they went: special paper whose sheet sizes are not set up as special sheets, and regular paper
 * with a GSM list but no price per kg. Names already offered (either kind) are left out.
 */
export function unpricedQualities(o: BuilderOptions): UnpricedQuality[] {
  const shown = new Set(allQualityChoices(o).map((q) => lc(q.quality)));
  const out = new Map<string, UnpricedQuality>();
  const add = (quality: string, special: boolean, reason: string) => {
    const k = lc(quality);
    if (k && !shown.has(k) && !out.has(k)) out.set(k, { quality: quality.trim(), special, reason });
  };
  for (const p of o.specialPapers) add(p.quality, true, "no sheet size set up");
  for (const p of o.paperGsm) add(p.quality, false, "no price per kg");
  return [...out.values()].sort((a, b) => a.quality.localeCompare(b.quality));
}

/** GSMs for a quality on any sheet (regular: paper_gsm list, typed GSM also allowed; special: priced GSMs). */
export function gsmChoicesAnySheet(o: BuilderOptions, quality: string, special: boolean): number[] {
  const q = lc(quality);
  const list = special
    ? usableSpecial(o).filter((p) => lc(p.quality) === q).map((p) => p.gsm)
    : o.paperGsm.filter((p) => lc(p.quality).includes(q)).map((p) => p.gsm);
  return [...new Set(list.filter((g) => g > 0))].sort((a, b) => a - b);
}

/**
 * Sheets offered after the paper is chosen: regular paper → regular (and sticker) sheets; special paper →
 * only special sheets that have a price for this quality + GSM. No paper → every sheet the item fits.
 */
export function sheetChoicesForPaper(o: BuilderOptions, b: ItemBasics, paper?: { quality?: string; gsm?: number; special: boolean }): SheetChoice[] {
  const all = sheetChoices(o, b);
  if (!paper?.quality) return all;
  if (!paper.special) return all.filter((c) => !c.special);
  const q = lc(paper.quality);
  return all.filter((c) => c.special && o.specialPapers.some((p) => lc(p.quality) === q && p.gsm === Number(paper.gsm) && lc(p.sheetSize) === lc(c.size)));
}

/** Sheets needed on a user-typed sheet; null when the item does not fit. */
export function customSheetCount(b: ItemBasics, c: { width: number; height: number; unit: "inch" | "cm" }): number | null {
  if (!(c.width > 0 && c.height > 0)) return null;
  const [w, h] = customSheetInches(c);
  return count(b, w, h);
}

export type DigitalChoice = { size: string; items: string[]; sheets: number };

/** Digital sheet sizes the item fits on, with sheets needed (legacy digital_sheets_calculation). */
export function digitalChoices(o: BuilderOptions, b: ItemBasics): DigitalChoice[] {
  const bySize = new Map<string, DigitalChoice>();
  for (const d of o.digital) {
    const key = lc(d.size);
    const existing = bySize.get(key);
    if (existing) {
      if (!existing.items.includes(d.item)) existing.items.push(d.item);
      continue;
    }
    const c = count(b, d.width, d.height);
    if (c !== null) bySize.set(key, { size: d.size, items: [d.item], sheets: c });
  }
  return [...bySize.values()];
}

export type PlotterChoice = { size: string; materials: { material: string; sheets: number }[] };

/** Plotter sizes the item fits on, each with its priced materials and the sheets needed. */
export function plotterChoices(o: BuilderOptions, b: ItemBasics): PlotterChoice[] {
  const bySize = new Map<string, PlotterChoice>();
  for (const p of o.plotter) {
    const sheets = count(b, p.width, p.height);
    if (sheets === null) continue;
    const choice = bySize.get(lc(p.size)) ?? { size: p.size, materials: [] };
    choice.materials.push({ material: p.material, sheets });
    bySize.set(lc(p.size), choice);
  }
  return [...bySize.values()];
}

/**
 * Keeps a plotter choice usable after an edit: same size if the material is priced on it, else another size
 * with that material. The material (Card / Sticker) is never swapped: with no size for it the choice is
 * returned as is, and the form says it has no price.
 */
export function keepPlotterChoice<T extends { size?: string; material?: string }>(cuts: PlotterChoice[], now: T): T | { size: string; material: string } {
  const material = (c: PlotterChoice) => c.materials.find((m) => lc(m.material) === lc(now.material))?.material;
  const usable = cuts.filter(material);
  const cut = usable.find((c) => lc(c.size) === lc(now.size)) ?? usable[0];
  return cut ? { size: cut.size, material: material(cut)! } : now;
}

/** Paper qualities for the chosen sheet: regular sheet → regular papers; special sheet → special papers on that sheet. */
export function qualityChoices(o: BuilderOptions, sheetSize: string, special: boolean): string[] {
  if (!special) return o.regularPapers;
  return [...new Set(o.specialPapers.filter((p) => lc(p.sheetSize) === lc(sheetSize)).map((p) => p.quality))].sort((a, b) => a.localeCompare(b));
}

/**
 * GSM choices. Regular: legacy paper_gsm rows matched like `quality LIKE %q% AND sheet_size LIKE %s%`
 * (any GSM prices correctly per kg, so the builder also allows a typed GSM). Special: only GSMs that
 * have a price for this exact sheet size (what the engine can price).
 */
export function gsmChoices(o: BuilderOptions, sheetSize: string, quality: string, special: boolean): number[] {
  const q = lc(quality);
  const s = lc(sheetSize);
  const list = special
    ? o.specialPapers.filter((p) => lc(p.quality) === q && lc(p.sheetSize) === s).map((p) => p.gsm)
    : o.paperGsm.filter((p) => lc(p.quality).includes(q) && lc(p.sheetSize).includes(s)).map((p) => p.gsm);
  return [...new Set(list.filter((g) => g > 0))].sort((a, b) => a - b); // a 0-GSM row (bad legacy data) is never offered
}

export type PaperEstimate = { price: number; detail: string };

/** Paper cost for the chosen sheet/paper/GSM and sheets — same formulas as the engine (regular per kg, special per sheet). */
export function paperEstimate(o: BuilderOptions, sheetSize: string, special: boolean, quality: string, gsm: number | undefined, sheets: number, dims?: [number, number]): PaperEstimate | null {
  if (!quality || !gsm || !sheets) return null;
  if (special) {
    const row = o.specialPapers.find((p) => lc(p.quality) === lc(quality) && p.gsm === gsm && lc(p.sheetSize) === lc(sheetSize));
    if (!row) return null;
    const n = Math.ceil(sheets);
    return { price: row.pricePerSheet * n, detail: `${n} sheets × ₹${row.pricePerSheet.toFixed(2)}/sheet` };
  }
  // Same row the engine picks: unit row with this exact name, else first unit row containing it, else the global row.
  const q = lc(quality);
  const row =
    o.regularRates.find((p) => p.unit && lc(p.quality) === q) ??
    o.regularRates.find((p) => p.unit && lc(p.quality).includes(q)) ??
    o.regularRates.find((p) => !p.unit && lc(p.quality) === q);
  if (!row) return null;
  const kg = regularPaperWeightKg(sheetSize, gsm, sheets, dims);
  // Show the working: the engine counts the sheet size as whole inches (a custom sheet uses its exact inches).
  const [w, h] = dims ?? sheetSize.toLowerCase().split("x").map((x) => Math.trunc(parseFloat(x)) || 0);
  const area = `${Number.isInteger(w) ? w : +w.toFixed(2)}×${Number.isInteger(h) ? h : +h.toFixed(2)} in`;
  return { price: kg * row.perKg, detail: `${Math.ceil(sheets).toLocaleString("en-IN")} sheets of ${area} × ${gsm} GSM = ${kg.toFixed(2)} kg × ₹${row.perKg.toFixed(2)}/kg` };
}
