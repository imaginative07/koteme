import { binding } from "./binding";
import { digitalPrinting, plotterCutting } from "./digital";
import { coating, creasing, embossing, goldFoil, grinding, paperBagRope, pasting, pouch, punching, specialEffect, type PrintedOn } from "./finishing";
import { customSheetInches, customSheetLabel, parseSize, sheetsForItem } from "./imposition";
import { lamination } from "./lamination";
import { eq, pickRow, requireRow } from "./lookup";
import { offsetPrinting } from "./offset";
import { regularPaperCost, specialPaperCost } from "./paper";
import { phpRound } from "./round";
import { itemSpecSchema, type CustomSheet, type ItemSpec } from "./spec";
import { missingFields } from "./missing";
import { totals } from "./totals";
import { PricingError, floatval, type PriceLists } from "./types";

export type CostLine = { key: string; label: string; amount: number; detail?: Record<string, unknown> };
export type ItemQuote = {
  sheets: { size: string; count: number };
  lines: CostLine[];
  subtotal: number;
  serviceCharge: number;
  total: number;
  /** Rounded to paise for display / storage. */
  totalRounded: number;
};

/** Parent sheets for an item on a given sheet (Estimate.php sheets_calculation / digital_sheets_calculation). */
const sheetsFor = (spec: ItemSpec, sheetW: number, sheetH: number) => sheetsForItem(spec.quantity, spec.pagesInItem, spec.itemSize, sheetW, sheetH);

/**
 * Parent sheet for offset printing. Owner decision (2026-11-30, "use the old system"): for the
 * Stickers product the old app offered the sticker_sheets sizes as sheet sizes and then priced it
 * like any other item (the sticker low/high quality prices were never used in a formula). So a
 * sticker sheet size is accepted for Stickers, with its stored width/height for imposition; the area
 * for lamination uses the size LABEL (e.g. 12X18 → 216 sq in), the same basis as the stored
 * sheet.sheet_area of regular sheets (18X23 → 414 sq in, not 17.5 × 22.5). Paper is priced from the
 * normal paper lists.
 */
function parentSheet(lists: PriceLists, product: string, size: string, custom?: CustomSheet) {
  if (custom) {
    // A typed sheet (owner 2026-12-01): regular paper, printable size = the typed size, area in mm² like sheet.sheet_area.
    const [w, h] = customSheetInches(custom);
    return { sheet_size: customSheetLabel(custom), sheet_width: w, sheet_height: h, sheet_area: w * h * 645.16, paper_type: 1 };
  }
  const regular = pickRow(lists, "sheet", eq("sheet_size", size));
  if (regular) return regular;
  if (product.trim().toLowerCase() === "stickers") {
    const sticker = pickRow(lists, "sticker_sheets", eq("sheet_size", size));
    if (sticker) {
      const [lw, lh] = parseSize(size);
      return { sheet_size: size, sheet_width: floatval(sticker.sheet_width), sheet_height: floatval(sticker.sheet_height), sheet_area: lw * lh * 645.16, paper_type: 1 };
    }
  }
  return requireRow(null, `sheet size ${size}`);
}

const itemSizeForEngine = (spec: ItemSpec) =>
  spec.itemSize.kind === "standard" ? { standard: spec.itemSize.value } : { width: spec.itemSize.width, height: spec.itemSize.height, unit: spec.itemSize.unit };

/** Prices one quotation item with a unit's effective price lists. Throws PricingError with a readable message. */
export function computeItem(lists: PriceLists, input: unknown): ItemQuote {
  const parsed = itemSpecSchema.safeParse(input);
  if (!parsed.success) {
    const missing = missingFields(input);
    const blank = missing.filter((m) => !m.reason).map((m) => m.label);
    const wrong = missing.filter((m) => m.reason).map((m) => m.label);
    const text = [blank.length ? `Fill in: ${blank.join(", ")}` : "", wrong.length ? `Fix: ${wrong.join(", ")}` : ""].filter(Boolean).join(". ");
    throw new PricingError(text || (parsed.error.issues[0]?.message ?? "Invalid item"));
  }
  const spec = parsed.data;
  const lines: CostLine[] = [];
  const add = (key: string, label: string, amount: number, detail?: Record<string, unknown>) => lines.push({ key, label, amount, detail });
  const qty = spec.quantity;
  let on: PrintedOn;
  let sheetsInfo: { size: string; count: number };
  let printedSheets: number;
  let wholeSheet: { width: number; height: number } | undefined;

  if (spec.printing.kind !== "digital") {
    const p = spec.printing;
    const sheetRow = parentSheet(lists, spec.product, p.sheetSize, p.customSheet);
    const sheetSize = String(sheetRow.sheet_size);
    const count = sheetsFor(spec, floatval(sheetRow.sheet_width), floatval(sheetRow.sheet_height));
    sheetsInfo = { size: sheetSize, count };
    if (p.paper) {
      const special = String(sheetRow.paper_type).trim() === "2";
      const paper = special
        ? specialPaperCost(lists, sheetSize, p.paper.quality, p.paper.gsm, count)
        : regularPaperCost(lists, sheetSize, p.paper.quality, p.paper.gsm, count, p.customSheet ? customSheetInches(p.customSheet) : undefined);
      add("paper", `Paper (${p.paper.quality}, ${p.paper.gsm} GSM, ${count} × ${sheetSize})`, paper.price, { quality: p.paper.quality, gsm: p.paper.gsm, sheetSize, sheets: count });
    }

    if (p.kind === "offset") {
      const off = offsetPrinting(lists, {
        kind: p.metpet ? "metpet" : "regular",
        parentSheetSize: sheetSize,
        parentSheets: count,
        pressSize: p.pressSize,
        colors: p.colors,
        sides: p.sides,
        samePrinting: p.samePrinting,
        pagesInItem: spec.pagesInItem,
        itemSize: itemSizeForEngine(spec),
      });
      add("offset", `Offset printing (${p.pressSize}, ${off.sets} set(s))`, off.price, { sets: off.sets, eachSetImpressions: off.eachSetImpressions });
      printedSheets = off.pressSheets;
      on = { kind: "offset", parentSheetSize: sheetSize, parentSheets: count, pressSize: p.pressSize, itemSize: itemSizeForEngine(spec) };
    } else {
      // Nothing is printed, so there is no press size: finishing runs on the whole uncut sheet (owner 2026-12-25).
      // Same sum as a digital sheet: price row and area of that sheet, one impression per sheet and side.
      printedSheets = count;
      wholeSheet = { width: floatval(sheetRow.sheet_width), height: floatval(sheetRow.sheet_height) };
      on = { kind: "digital", sheetSize, sheets: count };
    }

    if (spec.lamination) {
      add("lamination", `Lamination (${spec.lamination.type}, ${spec.lamination.kind})`,
        lamination(lists, { ...spec.lamination, sheets: count, area: { sheetAreaMm2: floatval(sheetRow.sheet_area) } }).price);
    }
  } else {
    const p = spec.printing;
    const row = requireRow(pickRow(lists, "digital_printing", eq("size", p.sheetSize)), `digital sheet ${p.sheetSize}`);
    const count = sheetsFor(spec, floatval(row.sheet_width), floatval(row.sheet_height));
    sheetsInfo = { size: p.sheetSize, count };
    const dig = digitalPrinting(lists, { item: p.item, sheetSize: p.sheetSize, sheets: count, sides: p.sides });
    if (dig.onlyPrinting && !p.paper) throw new PricingError("Only Printing needs the paper (sheet size, quality, GSM)");
    if (p.paper) {
      // Paper is counted on the PARENT paper sheet (legacy sheet_calc uses the .finalsheetsize count
      // from sheets_calculation on that sheet), not on the digital sheet.
      const custom = p.paper.customSheet;
      const paperSheet = custom
        ? parentSheet(lists, spec.product, p.paper.sheetSize, custom)
        : requireRow(pickRow(lists, "sheet", eq("sheet_size", p.paper.sheetSize)), `sheet size ${p.paper.sheetSize}`);
      const paperSize = String(paperSheet.sheet_size);
      const paperSheets = sheetsFor(spec, floatval(paperSheet.sheet_width), floatval(paperSheet.sheet_height));
      const pc =
        String(paperSheet.paper_type).trim() === "2"
          ? specialPaperCost(lists, paperSize, p.paper.quality, p.paper.gsm, paperSheets)
          : regularPaperCost(lists, paperSize, p.paper.quality, p.paper.gsm, paperSheets, custom ? customSheetInches(custom) : undefined);
      add("paper", `Paper (${p.paper.quality}, ${p.paper.gsm} GSM, ${paperSheets} × ${paperSize})`, pc.price, { quality: p.paper.quality, gsm: p.paper.gsm, sheetSize: paperSize, sheets: paperSheets });
    }
    add("digital", `Digital printing (${p.item}, ${count} × ${p.sheetSize})`, dig.price);
    printedSheets = count;
    on = { kind: "digital", sheetSize: p.sheetSize, sheets: count };
    if (spec.lamination) {
      add("lamination", `Lamination (${spec.lamination.type}, ${spec.lamination.kind})`,
        lamination(lists, { ...spec.lamination, sheets: count, area: { digitalSheetSize: p.sheetSize } }).price);
    }
  }

  const p = spec.printing;
  if (spec.binding) {
    add("binding", `Binding (${spec.binding.type})`,
      binding(lists, {
        binding: spec.binding.type,
        size: spec.binding.size,
        quantity: qty,
        pagesInItem: spec.pagesInItem,
        printing: p.kind === "digital" ? "digital" : p.kind === "offset" && p.metpet ? "metpet" : "regular",
        differentPrinting: p.kind === "offset" && !p.samePrinting,
        printedSheets,
        offset: p.kind === "offset" ? { parentSheetSize: sheetsInfo.size, pressSize: p.pressSize } : undefined,
        wholeSheet,
        itemSize: itemSizeForEngine(spec),
      }).price);
  }
  if (spec.coating) add("coating", `Coating (${spec.coating.type})`, coating(lists, { ...spec.coating, on }).price);
  if (spec.specialEffect) add("special-effect", `UV print (${spec.specialEffect.type})`, specialEffect(lists, { ...spec.specialEffect, on }).price);
  if (spec.goldFoil) {
    const { type, bothSides, width, height, unit = "inch", quantity = qty } = spec.goldFoil;
    const foil = width && height ? { width, height, unit, quantity } : undefined;
    add("gold-foil", `Foiling (${type}${foil ? `, ${width} × ${height} ${unit}, qty ${quantity.toLocaleString("en-IN")}` : ""})`, goldFoil(lists, { type, bothSides, on, foil }).price);
  }
  if (spec.creasingLines) add("creasing", `Creasing / half cutting (${spec.creasingLines} line(s))`, creasing(lists, { lines: spec.creasingLines, quantity: qty }).price);
  if (spec.plotter) {
    const cut = plotterCutting(lists, { ...spec.plotter, sheetsOn: (w, h) => sheetsFor(spec, w, h) });
    add("plotter", `Plotter / shape cutting (${spec.plotter.material}, ${cut.sheets} × ${spec.plotter.size})`, cut.price);
  }
  if (spec.punching) {
    add("punching", `${spec.punching.halfCut ? "Half cutting" : "Punching"} (${spec.punching.size}${spec.punching.dieCharges ? `, incl. die ₹${spec.punching.dieCharges}` : ""})`,
      punching(lists, { size: spec.punching.size, halfCut: spec.punching.halfCut, quantity: spec.punching.quantity ?? qty, dieCharges: spec.punching.dieCharges }).price);
  }
  if (spec.embossing) add("embossing", "Embossing", embossing(lists, { quantity: qty, dyeCharges: spec.embossing.dyeCharges }).price);
  if (spec.pouch) add("pouch", `Pouch (${spec.pouch.type})`, pouch(lists, { type: spec.pouch.type, quantity: qty }).price);
  if (spec.pasting) {
    const bag = spec.pasting.table === "paper_bag_pasting";
    add("pasting", `${bag ? "Paper bag pasting" : "Pasting"} (${spec.pasting.cardQuality}, ${spec.pasting.size})`, pasting(lists, { ...spec.pasting, quantity: qty }).price);
    if (bag && spec.pasting.rope) add("paper-bag-rope", `Paper bag rope (${spec.pasting.rope})`, paperBagRope(lists, { type: spec.pasting.rope, quantity: qty }).price);
  }
  if (spec.grinding) add("grinding", "Grinding", grinding(lists, { sheetSize: sheetsInfo.size, sheets: sheetsInfo.count }).price);
  if (spec.extras.designing) add("designing", "Designing charges", spec.extras.designing);
  if (spec.extras.handling) add("handling", "Handling charges", spec.extras.handling);
  if (spec.extras.miscellaneous) add("misc", "Miscellaneous charges", spec.extras.miscellaneous);

  // Without a printing line a part can end up empty: never let it be finalised at ₹0.
  if (p.kind === "none" && lines.length === 0) throw new PricingError("Nothing to price: choose a printing type, paper, a finishing or an extra charge");
  for (const l of lines) if (!Number.isFinite(l.amount)) throw new PricingError(`${l.label}: price could not be calculated`);
  const t = totals(Object.fromEntries(lines.map((l) => [l.key, l.amount])), { service: spec.serviceCharge });
  return { sheets: sheetsInfo, lines, subtotal: t.subtotal, serviceCharge: t.service, total: t.total, totalRounded: phpRound(t.total, 2) };
}
