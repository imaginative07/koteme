import { describe, expect, it } from "vitest";
import { computeItem } from "@/modules/pricing/compute";
import { builderOptions } from "@/modules/quotations/options";
import { BUSINESS_CARD_SIZE, allQualityChoices, digitalChoices, gsmChoices, isBusinessCard, keepPlotterChoice, paperEstimate, plotterChoices, qualityChoices, sheetChoices, unpricedQualities } from "@/modules/quotations/choices";
import { listsForLegacyUser, quotes } from "../pricing/legacy-harness";

const qualityChoicesAll = (x: Parameters<typeof allQualityChoices>[0]) => allQualityChoices(x).map((q) => q.quality.toLowerCase());

/** The builder's dependent dropdowns must show exactly what the engine will price. */
const userId = quotes.find((q) => q.legacyId === 291)!.legacyUserId;
const lists = listsForLegacyUser(userId);
const o = builderOptions(lists);
const brochure = { product: "Brochures", quantity: 1000, pagesInItem: 12, itemSize: { kind: "standard" as const, value: "1/16" } };

describe("builder dependent choices", () => {
  it("sheet sizes list sheets needed equal to the engine's count, grouped regular / special", () => {
    const choices = sheetChoices(o, brochure);
    expect(choices.find((c) => c.size === "23X36")?.sheets).toBe(375); // legacy #291
    expect(choices.some((c) => c.special)).toBe(true);
    const custom = { product: "Flyers", quantity: 500, pagesInItem: 1, itemSize: { kind: "custom" as const, width: 210, height: 297, unit: "mm" as const } };
    for (const c of sheetChoices(o, custom).filter((x) => !x.special).slice(0, 4)) {
      const q = computeItem(lists, { ...custom, printing: { kind: "offset", sheetSize: c.size, pressSize: o.pressSizes[0].size, colors: o.pressSizes[0].colors[0], sides: "one", samePrinting: true } });
      expect(q.sheets.count).toBe(c.sheets);
    }
  });

  it("plotter: sizes the item fits on; an edit keeps the material and never swaps Sticker for Card", () => {
    const row = (size: string, material: string, w: string, h: string) => ({ source: "global" as const, order: 0, data: { size, material, sheet_width: w, sheet_height: h, sheet_qty: 100, small_price: "10", bulk_price: "8" } });
    const plotterLists = { ...lists, plotter_cutting: [row("13X19", "Card", "12.5", "18.5"), row("13X19", "Sticker", "12.5", "18.5"), row("19X25", "Card", "18", "24"), row("25X38", "Sticker", "24", "37")] };
    const opts = builderOptions(plotterLists);
    const item = (width: number, height: number) => ({ product: "Flyers", quantity: 500, pagesInItem: 1, itemSize: { kind: "custom" as const, width, height, unit: "inch" as const } });
    const sticker = { size: "13X19", material: "Sticker" };
    expect(plotterChoices(opts, item(4, 6)).map((c) => c.size)).toEqual(["13X19", "19X25", "25X38"]);
    expect(keepPlotterChoice(plotterChoices(opts, item(4, 6)), sticker)).toEqual(sticker);
    // 14 × 20 in no longer fits 13X19: the Sticker size, not the first (Card only) one.
    expect(keepPlotterChoice(plotterChoices(opts, item(14, 20)), sticker)).toEqual({ size: "25X38", material: "Sticker" });
    const cardOnly = plotterChoices(builderOptions({ ...lists, plotter_cutting: [row("19X25", "Card", "18", "24")] }), item(4, 6));
    expect(keepPlotterChoice(cardOnly, sticker)).toBe(sticker);
    // The count shown is the count priced.
    for (const c of plotterChoices(opts, item(4, 6))) for (const m of c.materials) {
      const q = computeItem(plotterLists, { ...item(4, 6), printing: { kind: "offset", sheetSize: "23X36", pressSize: "18X23", colors: 4, sides: "one", samePrinting: true }, plotter: { size: c.size, material: m.material } });
      expect(q.lines.find((l) => l.key === "plotter")!.label).toContain(`${m.sheets} × ${c.size}`);
    }
  });

  it("hides sheets the item does not fit on; nothing fits → empty list", () => {
    const huge = { product: "Posters", quantity: 10, itemSize: { kind: "custom" as const, width: 2000, height: 3000, unit: "mm" as const } };
    expect(sheetChoices(o, huge)).toEqual([]);
    expect(sheetChoices(o, { ...huge, quantity: undefined })).toEqual([]);
  });

  it("regular paper estimate equals the engine's per-kg paper line (#291: Art paper 300 GSM on 23X36)", () => {
    const sheet = sheetChoices(o, brochure).find((c) => c.size === "23X36")!;
    const est = paperEstimate(o, "23X36", false, "Art paper", 300, sheet.sheets)!;
    const q = computeItem(lists, { ...brochure, printing: { kind: "offset", sheetSize: "23X36", paper: { quality: "Art paper", gsm: 300 }, pressSize: "18X23", colors: 4, sides: "one", samePrinting: true } });
    const paperLine = q.lines.find((l) => /paper/i.test(l.label))!;
    expect(est.price).toBeCloseTo(paperLine.amount, 6);
    expect(est.detail).toMatch(/kg × ₹/);
    // The screen shows its working so a figure can be checked: sheets, whole-inch sheet size, GSM, kg, rate.
    expect(est.detail).toMatch(/^375 sheets of 23×36 in × 300 GSM = [\d.]+ kg × ₹[\d.]+\/kg$/);
  });

  it("a custom sheet shows its exact inches in the working and in the price", () => {
    const est = paperEstimate(o, "custom", false, "Art paper", 300, 100, [22.5, 35.25])!;
    expect(est.detail).toMatch(/^100 sheets of 22.5×35.25 in × 300 GSM = /);
    expect(est.price).toBeCloseTo((22.5 * 35.25 * 300 * 100) / 1554 / 1000 * Number(est.detail.match(/₹([\d.]+)\/kg/)![1]), 6);
  });

  it("special sheet → only special qualities for that sheet; GSMs only those priced on it; estimate per sheet", () => {
    const special = sheetChoices(o, brochure).find((c) => c.special)!;
    const qs = qualityChoices(o, special.size, true);
    expect(qs.length).toBeGreaterThan(0);
    expect(qs).not.toContain(o.regularPapers[0]);
    const gsm = gsmChoices(o, special.size, qs[0], true)[0];
    const est = paperEstimate(o, special.size, true, qs[0], gsm, special.sheets)!;
    const q = computeItem(lists, { ...brochure, printing: { kind: "offset", sheetSize: special.size, paper: { quality: qs[0], gsm }, pressSize: "18X23", colors: 4, sides: "one", samePrinting: true } });
    expect(est.price).toBeCloseTo(q.lines.find((l) => /paper/i.test(l.label))!.amount, 6);
  });

  it("regular GSM list follows legacy paper_gsm (quality + sheet), e.g. Art paper on 23X36", () => {
    const g = gsmChoices(o, "23X36", "Art paper", false);
    expect(g.length).toBeGreaterThan(3);
    expect(g).toEqual([...g].sort((a, b) => a - b));
  });

  it("digital sheet sizes carry sheets needed and their printable items", () => {
    const bc = { product: "Buisness Cards", quantity: 1000, itemSize: { kind: "custom" as const, ...BUSINESS_CARD_SIZE, unit: "inch" as const } };
    const d = digitalChoices(o, bc);
    const s13x40 = d.find((x) => x.size === "13X40");
    expect(s13x40?.items).toContain("Card");
    const q = computeItem(lists, { ...bc, printing: { kind: "digital", sheetSize: "13X40", item: "Card", sides: "both" } });
    expect(q.sheets.count).toBe(s13x40!.sheets);
  });

  it("product flags: pages + upcoming from the product list; business-card name variants", () => {
    expect(o.products.find((p) => p.name === "Brochures")?.hasPages).toBe(true);
    expect(o.products.find((p) => p.name === "Flyers")?.hasPages).toBe(false);
    expect(o.products.find((p) => p.name === "Cartons")?.upcoming).toBe(true);
    expect(isBusinessCard("Buisness Cards")).toBe(true);
    expect(isBusinessCard("Business Card")).toBe(true);
    expect(isBusinessCard("Brochures")).toBe(false);
  });
});

describe("paper qualities that cannot be priced yet", () => {
  it("lists special paper without a set-up special sheet and regular paper without a per-kg price, once, skipping names already offered", () => {
    const base = builderOptions(lists);
    const sheet = base.sheets.find((s) => s.special)!.size;
    const opts = {
      ...base,
      specialPapers: [
        ...base.specialPapers,
        { quality: "Zeta Pearl", gsm: 250, sheetSize: "99X99", pricePerSheet: 10 },
        { quality: "zeta pearl ", gsm: 300, sheetSize: "98X98", pricePerSheet: 12 },
        { quality: "Alpha Shine", gsm: 250, sheetSize: sheet, pricePerSheet: 10 },
        { quality: "Alpha Shine", gsm: 300, sheetSize: "99X99", pricePerSheet: 12 },
      ],
      paperGsm: [...base.paperGsm, { quality: "Beta Bond", gsm: 90, sheetSize: "23X36" }],
    };
    const unpriced = unpricedQualities(opts);
    expect(unpriced.filter((u) => u.quality.toLowerCase() === "zeta pearl")).toEqual([{ quality: "Zeta Pearl", special: true, reason: "no sheet size set up" }]);
    expect(unpriced).toContainEqual({ quality: "Beta Bond", special: false, reason: "no price per kg" });
    // Alpha Shine is offered (one row is on a set-up sheet), so it is not listed as unpriced.
    expect(unpriced.some((u) => u.quality === "Alpha Shine")).toBe(false);
    // Nothing listed is also offered.
    const offered = new Set(qualityChoicesAll(opts));
    expect(unpriced.some((u) => offered.has(u.quality.toLowerCase()))).toBe(false);
  });
});
