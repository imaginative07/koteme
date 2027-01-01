import { describe, expect, it } from "vitest";
import { computeItem } from "@/modules/pricing/compute";
import { PricingError } from "@/modules/pricing/types";
import { listsForLegacyUser, quotes } from "./legacy-harness";

const stored = (id: number) => quotes.find((q) => q.legacyId === id)!;

describe("computeItem end to end on real legacy quotations", () => {
  it("#291 — 1000 brochures, 12 pages, 1/16, Art paper 300 GSM, 4-colour offset, matt lamination both sides", () => {
    const q = computeItem(listsForLegacyUser(stored(291).legacyUserId), {
      product: "Brochures",
      quantity: 1000,
      pagesInItem: 12,
      itemSize: { kind: "standard", value: "1/16" },
      printing: { kind: "offset", sheetSize: "23X36", paper: { quality: "Art paper", gsm: 300 }, pressSize: "18X23", colors: 4, sides: "one", samePrinting: true },
      lamination: { type: "Matt Lamination", bothSides: true },
    });
    expect(q.sheets).toEqual({ size: "23X36", count: 375 });
    // Old app: 11121.07 with Art paper at ₹85/kg (its "contains" lookup picked Chromo Art Paper).
    // Owner decision 2026-11-30: exact name wins → ₹90/kg; only the paper line changes, by 90/85.
    const oldPaper = Number((stored(291).lines as Record<string, unknown>).TotalSheetPrice);
    expect(q.lines.find((l) => l.key === "paper")!.amount).toBeCloseTo((oldPaper * 90) / 85, 6);
    expect(q.totalRounded).toBeCloseTo(stored(291).storedTotal! + (oldPaper * 5) / 85, 2);
  });

  it("#295 — 1000 business cards, digital both sides, gloss lamination, texture coating, embossing, punching, 50% service", () => {
    const q = computeItem(listsForLegacyUser(stored(295).legacyUserId), {
      product: "Buisness Cards",
      quantity: 1000,
      itemSize: { kind: "custom", width: 3.62205, height: 2.12598, unit: "inch" },
      printing: { kind: "digital", sheetSize: "13X40", item: "Card", sides: "both" },
      lamination: { type: "Gloss Lamination", bothSides: true },
      coating: { type: "Texture Coating", bothSides: false },
      embossing: { dyeCharges: 0 },
      punching: { size: "Medium", halfCut: false },
      serviceCharge: { kind: "percent", value: 50 },
    });
    expect(q.sheets.count).toBe(19);
    expect(q.lines.map((l) => [l.key, l.amount])).toEqual([
      ["digital", 1520],
      ["lamination", 300],
      ["coating", 3500],
      ["punching", 300],
      ["embossing", 300],
    ]);
    expect(q.serviceCharge).toBe(2960);
    expect(q.totalRounded).toBe(stored(295).storedTotal); // 8880
  });
});

describe("computeItem validation", () => {
  const lists = listsForLegacyUser(3);
  const base = {
    product: "Flyers",
    quantity: 1000,
    itemSize: { kind: "standard", value: "1/8" },
    printing: { kind: "offset", sheetSize: "23X36", paper: { quality: "Art paper", gsm: 130 }, pressSize: "18X23", colors: 4, sides: "one", samePrinting: true },
  };
  it("rejects incomplete or invalid specs with a readable message", () => {
    expect(() => computeItem(lists, { ...base, quantity: 0 })).toThrow(PricingError);
    expect(() => computeItem(lists, { ...base, printing: { ...base.printing, colors: undefined } })).toThrow(/colours/);
    expect(() => computeItem(lists, { ...base, itemSize: { kind: "standard", value: "A4" } })).toThrow(/1\/16/);
  });
  it("reports a missing price instead of returning a wrong number", () => {
    expect(() => computeItem(lists, { ...base, printing: { ...base.printing, paper: { quality: "Unobtainium", gsm: 130 } } })).toThrow(/No price found/);
  });
  it("prices a valid spec", () => {
    const q = computeItem(lists, base);
    expect(q.total).toBeGreaterThan(0);
    expect(q.lines.map((l) => l.key)).toEqual(["paper", "offset"]);
  });
});

describe("Printing type None", () => {
  const lists = listsForLegacyUser(3);
  const paper = { quality: "Art paper", gsm: 130 };
  const base = { product: "Flyers", quantity: 1000, itemSize: { kind: "standard", value: "1/8" } };
  const none = { ...base, printing: { kind: "none", sheetSize: "23X36", paper } };
  const offset = { ...base, printing: { kind: "offset", sheetSize: "23X36", paper, pressSize: "18X23", colors: 4, sides: "one", samePrinting: true } };
  const finishing = { lamination: { type: "Matt Lamination", bothSides: true }, creasingLines: 1, punching: { size: "Small" }, grinding: true };

  const line = (q: ReturnType<typeof computeItem>, key: string) => q.lines.find((l) => l.key === key)?.amount;

  it("costs the same as offset without the printing line", () => {
    const n = computeItem(lists, { ...none, ...finishing });
    const o = computeItem(lists, { ...offset, ...finishing });
    expect(n.sheets).toEqual(o.sheets);
    expect(n.lines.map((l) => l.key)).toEqual(["paper", "lamination", "creasing", "punching", "grinding"]);
    expect(n.lines).toEqual(o.lines.filter((l) => l.key !== "offset"));
  });
  it("prices finishing on customer-supplied paper, but never an empty part at 0", () => {
    const noPaper = { ...base, printing: { kind: "none", sheetSize: "23X36" } };
    expect(computeItem(lists, { ...noPaper, creasingLines: 1 }).lines.map((l) => l.key)).toEqual(["creasing"]);
    expect(() => computeItem(lists, noPaper)).toThrow(/Nothing to price/);
  });
  it("prices binding, coating, UV print and foiling on the whole paper sheet", () => {
    const finished = {
      pagesInItem: 8,
      coating: { type: "Aqua Varnish", bothSides: false },
      specialEffect: { type: "Spot UV", bothSides: false },
      goldFoil: { type: "Regular", bothSides: false, width: 4, height: 3 },
      binding: { type: "Perfect binding", size: "small" },
    };
    const amounts = (spec: object) => Object.fromEntries(computeItem(lists, { ...spec, ...finished }).lines.map((l) => [l.key, l.amount]));
    expect(amounts(none)).toMatchObject({ binding: 4060, coating: 4500, "special-effect": 3000, "gold-foil": 3000 });
    expect(amounts({ ...none, quantity: 20_000 })).toMatchObject({ binding: 71200, coating: 41400, "special-effect": 59616, "gold-foil": 3000 });
    // Binding does not depend on the press size here, so it matches offset.
    expect(amounts(none).binding).toBe(amounts(offset).binding);
  });
  it("prices binding on the exact typed sheet, not its rounded label", () => {
    const bind = (customSheet: object, itemSize: object) =>
      line(computeItem(lists, { ...base, pagesInItem: 16, itemSize, printing: { kind: "none", sheetSize: "custom", customSheet }, binding: { type: "Perfect binding", size: "small" } }), "binding");
    const mm = (width: number, height: number) => ({ kind: "custom", width, height, unit: "mm" });
    // 20x30 cm holds one 200x300 mm item: 16 pages = 8 forms; its label (7.87X11.81) would hold none.
    expect(bind({ width: 20, height: 30, unit: "cm" }, mm(200, 300))).toBe(4480);
    // 70x100 cm holds four 350x500 mm items: 2 forms (the label would hold two).
    expect(bind({ width: 70, height: 100, unit: "cm" }, mm(350, 500))).toBe(4120);
    // A long sheet is still one sheet: same price as 20x30 for a 1/8 item.
    const eighth = { kind: "standard", value: "1/8" };
    expect(bind({ width: 20, height: 40, unit: "inch" }, eighth)).toBe(4060);
    expect(bind({ width: 20, height: 30, unit: "inch" }, eighth)).toBe(4060);
  });
  it("counts sheets, not pieces, for a custom item size, and doubles for both sides", () => {
    const custom = { ...none, quantity: 20_000, itemSize: { kind: "custom", width: 100, height: 150, unit: "mm" } };
    const coat = (bothSides: boolean) => computeItem(lists, { ...custom, coating: { type: "Aqua Varnish", bothSides } });
    const one = coat(false);
    const row = lists.coating_prices!.find((r) => r.data.coating_type === "Aqua Varnish" && r.data.size === "23X36")!.data;
    const expected = (sides: number) => {
      const impressions = one.sheets.count * sides;
      return impressions <= 1000 ? Number(row.min_price) : Math.max(Number(row.min_price), Math.ceil((23 * 36 * Number(row.price_per_inch) * impressions) / 100));
    };
    expect(line(one, "coating")).toBe(expected(1));
    expect(line(coat(true), "coating")).toBe(expected(2));
  });
  it("says so when the paper sheet has no price for a finishing", () => {
    expect(() => computeItem(lists, { ...base, printing: { kind: "none", sheetSize: "22X28" }, coating: { type: "Aqua Varnish", bothSides: false } })).toThrow('No price found for coating "Aqua Varnish" on 22X28');
  });
});

describe("Stickers (owner: use the old system)", () => {
  const lists = {
    sticker_sheets: [{ source: "global" as const, order: 1, data: { sheet_size: "12X18", sheet_width: "12", sheet_height: "18", sticker_brand: "Avery", sticker_sheet_low_quality_price: "5.00", sticker_sheet_high_quality_price: "9.00" } }],
    gsm_prices: [{ source: "global" as const, order: 1, data: { paper_quality: "Chromo", paper_price_per_kg: "100.00" } }],
    offsetprices: [{ source: "global" as const, order: 1, data: { paper_size: "12X18", no_of_color: "4", price: "1500.00", no_of_impressions: "1000", price_difference: "200.00" } }],
  };
  const stickers = (product: string) => ({
    product, quantity: 1000, itemSize: { kind: "custom", width: 3, height: 3, unit: "inch" },
    printing: { kind: "offset", sheetSize: "12X18", paper: { quality: "Chromo", gsm: 80 }, pressSize: "12X18", colors: 4, sides: "one", samePrinting: true },
  });
  it("uses the sticker sheet size for imposition and prices paper from the normal paper list", () => {
    const q = computeItem(lists, stickers("Stickers"));
    expect(q.sheets).toEqual({ size: "12X18", count: Math.ceil(1000 / 24) }); // 4 × 6 = 24 per sheet
    const paper = q.lines.find((l) => l.key === "paper")!.amount;
    expect(paper).toBeCloseTo((12 * 18 * 80 * 42) / 1554 / 1000 * 100, 9); // per-kg formula, not sticker prices
  });
  it("lamination on a sticker sheet uses the label area like regular sheets", () => {
    const withLam = { ...lists, lamination_prices: [{ source: "global" as const, order: 1, data: { lamination_type: "Gloss", min_price: "0", price_per_inch: "0.50" } }] };
    const q = computeItem(withLam, { ...stickers("Stickers"), lamination: { type: "Gloss", bothSides: false } });
    expect(q.lines.find((l) => l.key === "lamination")!.amount).toBeCloseTo(((12 * 18 * 0.5) / 100) * 42, 9);
  });
    it("sticker sheet sizes are only valid for the Stickers product", () => {
    expect(() => computeItem(lists, stickers("Flyers"))).toThrow(/sheet size 12X18/);
  });
});

describe("owner changes 2026-12-01", () => {
  const lists = listsForLegacyUser(3);
  const base = {
    product: "Flyers",
    quantity: 5000,
    itemSize: { kind: "standard", value: "1/8" },
    printing: { kind: "offset", sheetSize: "23X36", paper: { quality: "Art paper", gsm: 130 }, pressSize: "18X23", colors: 4, sides: "one", samePrinting: true },
  };
  const line = (q: ReturnType<typeof computeItem>, key: string) => q.lines.find((l) => l.key === key)?.amount;

  const size = { width: 4, height: 3 };

  it("foiling without a type uses Regular; with no foiling row the Spot UV minimum applies", () => {
    const foil = computeItem(lists, { ...base, quantity: 100, goldFoil: { bothSides: true, ...size } });
    const uv = computeItem(lists, { ...base, quantity: 100, specialEffect: { type: "Spot UV", bothSides: true } });
    expect(line(foil, "gold-foil")).toBeGreaterThan(0);
    expect(line(foil, "gold-foil")).toBe(line(uv, "special-effect"));
    expect(foil.lines.find((l) => l.key === "gold-foil")?.label).toBe("Foiling (Regular, 4 × 3 inch, qty 100)");
  });

  it("foiling uses its own type's rows, else Gold Foil rows, else Spot UV", () => {
    const uv = line(computeItem(lists, { ...base, specialEffect: { type: "Spot UV", bothSides: false } }), "special-effect");
    const row = (type: string, min: number) => ({ source: "unit" as const, order: 0, data: { specialeffect_type: type, size: "18X23", min_price: min, price_per_inch: 0 } });
    const priced = (extra: ReturnType<typeof row>[], type: "Regular" | "Digital") =>
      line(computeItem({ ...lists, specialeffect_prices: [...(lists.specialeffect_prices ?? []), ...extra] }, { ...base, quantity: 100, goldFoil: { type, bothSides: false, ...size } }), "gold-foil");

    // No foil rows: both types cost the Spot UV price (unchanged from before).
    expect(priced([], "Digital")).toBe(line(computeItem(lists, { ...base, quantity: 100, specialEffect: { type: "Spot UV", bothSides: false } }), "special-effect"));
    expect(uv).toBeGreaterThan(0);
    // Gold Foil rows only: both types use them.
    expect(priced([row("Gold Foil", 111)], "Regular")).toBe(111);
    expect(priced([row("Gold Foil", 111)], "Digital")).toBe(111);
    // Own rows win, case-insensitive.
    expect(priced([row("Gold Foil", 111), row("digital foil", 222), row("Regular Foil", 333)], "Digital")).toBe(222);
    expect(priced([row("Gold Foil", 111), row("digital foil", 222), row("Regular Foil", 333)], "Regular")).toBe(333);
  });

  it("foiling list: one price per type on the foil size, before the older foil rows and Spot UV", () => {
    const row = (foil_type: string, min_price: string, price_per_inch: string, sheet?: string) => ({ source: "global" as const, order: sheet ? 0 : 1, data: { foil_type, min_price, price_per_inch, ...(sheet ? { size: sheet } : {}) } });
    const effect = (type: string, min: string) => ({ source: "global" as const, order: 0, data: { specialeffect_type: type, size: "18X23", min_price: min, price_per_inch: "0" } });
    const price = (foiling: ReturnType<typeof row>[], type: "Regular" | "Digital", quantity: number, bothSides = false) =>
      line(computeItem({ ...lists, foiling_prices: foiling, specialeffect_prices: [effect("Spot UV", "2500"), effect("Regular Foil", "111")] }, { ...base, quantity, goldFoil: { type, bothSides, ...size } }), "gold-foil");

    // 4 × 3 × 0.72 × 50,000 / 100, doubled for both sides.
    expect(price([row("Digital", "2500", "0.72")], "Digital", 50_000)).toBe(4320);
    expect(price([row("Digital", "2500", "0.72")], "Digital", 50_000, true)).toBe(8640);
    const both = [row("Regular", "700", "0"), row("Digital", "900", "0")];
    expect([price(both, "Regular", 100), price(both, "Digital", 100)]).toEqual([700, 900]);
    // No row for the type: older foil row, else Spot UV.
    expect(price([row("Digital", "900", "0")], "Regular", 100)).toBe(111);
    expect(price([], "Digital", 100)).toBe(2500);
    // A row saved per sheet size applies to its sheet only, and gives way to a row without a size.
    expect(price([row("Digital", "600", "0", "18X23")], "Digital", 100)).toBe(600);
    expect(price([row("Digital", "600", "0", "12X18")], "Digital", 100)).toBe(2500);
    expect(price([row("Digital", "600", "0", "18X23"), row("Digital", "900", "0")], "Digital", 100)).toBe(900);
  });

  it("a unit's own older foil price beats a global foiling price; its own Spot UV price does not", () => {
    const priced = (unitType: string, extra: { source: "unit" | "global"; min: string }[]) =>
      line(computeItem({
        ...lists,
        foiling_prices: extra.map((e) => ({ source: e.source, order: 0, data: { foil_type: "Regular", min_price: e.min, price_per_inch: "0" } })),
        specialeffect_prices: [{ source: "unit" as const, order: 0, data: { specialeffect_type: unitType, size: "18X23", min_price: "3000", price_per_inch: "0" } }],
      }, { ...base, quantity: 100, goldFoil: { type: "Regular", bothSides: false, ...size } }), "gold-foil");
    const global = { source: "global" as const, min: "2500" };
    expect(priced("Gold Foil", [global])).toBe(3000);
    expect(priced("Regular Foil", [global])).toBe(3000);
    expect(priced("Regular Foil", [global, { source: "unit", min: "2800" }])).toBe(2800); // its own foiling price wins
    expect(priced("Spot UV", [global])).toBe(2500);
  });

  it("names foiling when no price exists", () => {
    expect(() => computeItem({ ...lists, specialeffect_prices: [] }, { ...base, goldFoil: { type: "Digital", bothSides: false, ...size } })).toThrow('No price found for foiling "Digital"');
  });

  it("plotter cutting is priced like digital printing: sheets needed × small-run or bulk rate, by size and material", () => {
    const cut = (material: string, small: string, bulk: string) => ({ source: "unit" as const, order: 0, data: { size: "13X19", material, sheet_width: "12.5", sheet_height: "18.5", sheet_qty: 100, small_price: small, bulk_price: bulk } });
    const plotterLists = { ...lists, plotter_cutting: [cut("Card", "10", "8.50"), cut("Sticker", "20", "15")] };
    const digital = { ...base, itemSize: { kind: "custom", width: 3.62205, height: 2.12598, unit: "inch" }, printing: { kind: "digital", sheetSize: "13X19", item: "Card", sides: "one" } };
    const quote = (quantity: number, material: string, spec: object = digital) => computeItem(plotterLists, { ...spec, quantity, plotter: { size: "13x19", material } });
    // Same usable size as the digital sheet: same sheet count, at the small-run and the bulk rate.
    for (const quantity of [1000, 5000]) {
      const q = quote(quantity, "Card");
      expect(q.sheets.count > 100).toBe(quantity === 5000);
      expect(line(q, "plotter")).toBe(q.sheets.count * (quantity === 5000 ? 8.5 : 10));
      expect(line(quote(quantity, "sticker"), "plotter")).toBe(q.sheets.count * (quantity === 5000 ? 15 : 20));
    }
    expect(quote(1000, "Sticker").lines.find((l) => l.key === "plotter")?.label).toMatch(/^Plotter \/ shape cutting \(Sticker, \d+ × 13x19\)$/);
    expect(line(quote(1000, "Card", base), "plotter")).toBeGreaterThan(0); // offset jobs too
    expect(() => quote(1000, "Foam")).toThrow('No price found for plotter / shape cutting "Foam" on 13x19');
    expect(line(computeItem(plotterLists, digital), "plotter")).toBeUndefined();
  });

  it("thermal lamination uses its own list, else the normal price; old specs without a kind stay normal", () => {
    const row = (type: string, min: string) => ({ source: "unit" as const, order: 0, data: { lamination_type: type, min_price: min, price_per_inch: "0" } });
    const withLam = { ...lists, lamination_prices: [row("Matt", "300"), row("Gloss", "310")], thermal_lamination_prices: [row("matt", "700"), row("Velvet", "900")] };
    const digital = { ...base, printing: { kind: "digital", sheetSize: "13X40", item: "Card", sides: "one" } };
    for (const spec of [base, digital]) {
      const lam = (type: string, kind?: string) => computeItem(withLam, { ...spec, lamination: { type, kind, bothSides: true } }).lines.find((l) => l.key === "lamination");
      expect(lam("Matt")).toMatchObject({ amount: 300, label: "Lamination (Matt, Normal)" });
      expect(lam("Matt", "Normal")?.amount).toBe(300);
      expect(lam("Matt", "Thermal")).toMatchObject({ amount: 700, label: "Lamination (Matt, Thermal)" });
      expect(lam("Gloss", "Thermal")?.amount).toBe(310); // no thermal row: normal price
      expect(lam("Velvet", "Thermal")?.amount).toBe(900); // thermal-only type
      expect(() => lam("Velvet", "Normal")).toThrow(/lamination "Velvet"/);
    }
  });

  it("paper bag pasting uses its own list like envelope pasting; rope is per bag with a minimum", () => {
    const unit = (data: Record<string, string>) => ({ source: "unit" as const, order: 0, data });
    const bagLists = {
      ...lists,
      paper_bag_pasting: [unit({ card_quality: "Kraft 120", min_qty: "1000", min_price_small: "400", min_price_medium: "500", min_price_large: "600", small_price: "700", medium_price: "800", large_price: "900" })],
      paper_bag_rope: [unit({ rope_type: "Cotton", price_per_bag: "1.50", min_price: "300" })],
    };
    const bag = (quantity: number, rope?: string) =>
      computeItem(bagLists, { ...base, quantity, pasting: { table: "paper_bag_pasting", cardQuality: "Kraft 120", size: "Medium", rope } });
    expect(line(bag(500), "pasting")).toBe(500); // below min qty: medium min price
    expect(line(bag(5000), "pasting")).toBe(4000); // 5 × 800
    expect(bag(5000).lines.find((l) => l.key === "pasting")?.label).toBe("Paper bag pasting (Kraft 120, Medium)");
    expect(line(bag(5000), "paper-bag-rope")).toBeUndefined(); // no rope chosen
    expect(line(bag(5000, "Cotton"), "paper-bag-rope")).toBe(7500); // 5000 × 1.50
    expect(line(bag(100, "Cotton"), "paper-bag-rope")).toBe(300); // 150 → min 300
    // Rope is ignored for envelope pasting.
    const env = computeItem(bagLists, { ...base, pasting: { table: "pasting", cardQuality: lists.pasting![0].data.card_quality as string, size: "Small", rope: "Cotton" } });
    expect(line(env, "paper-bag-rope")).toBeUndefined();
    // A missing rope price is reported, not priced at zero.
    expect(() => bag(5000, "Jute")).toThrow(PricingError);
  });

  it("punching die charges are added once", () => {
    const plain = computeItem(lists, { ...base, punching: { size: "Small", halfCut: true } });
    const withDie = computeItem(lists, { ...base, punching: { size: "Small", halfCut: true, dieCharges: 750 } });
    expect(line(withDie, "punching")! - line(plain, "punching")!).toBe(750);
  });

  it("custom sheet in inches matches the listed sheet of the same size; cm converts", () => {
    const listed = computeItem(lists, base);
    const inch = computeItem(lists, { ...base, printing: { ...base.printing, customSheet: { width: 23, height: 36, unit: "inch" } } });
    expect(inch.sheets.size).toBe("23X36");
    expect(line(inch, "paper")).toBeCloseTo(line(listed, "paper")!, 6);
    const cm = computeItem(lists, { ...base, printing: { ...base.printing, customSheet: { width: 58.42, height: 91.44, unit: "cm" } } });
    expect(cm.sheets.size).toBe("23X36");
    expect(line(cm, "paper")).toBeCloseTo(line(listed, "paper")!, 6);
  });

  it("a colour count with no offset price says where to add it", () => {
    expect(() => computeItem(lists, { ...base, printing: { ...base.printing, colors: 6 } })).toThrow(/6 colour\(s\).*Price lists/);
  });
});
