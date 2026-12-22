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

  it("foiling (old saved spec without a type) is priced exactly like Spot UV and labelled Regular", () => {
    const foil = computeItem(lists, { ...base, goldFoil: { bothSides: true } });
    const uv = computeItem(lists, { ...base, specialEffect: { type: "Spot UV", bothSides: true } });
    expect(line(foil, "gold-foil")).toBeGreaterThan(0);
    expect(line(foil, "gold-foil")).toBe(line(uv, "special-effect"));
    expect(foil.lines.find((l) => l.key === "gold-foil")?.label).toBe("Foiling (Regular)");
  });

  it("foiling uses its own type's rows, else Gold Foil rows, else Spot UV", () => {
    const uv = line(computeItem(lists, { ...base, specialEffect: { type: "Spot UV", bothSides: false } }), "special-effect");
    const row = (type: string, min: number) => ({ source: "unit" as const, order: 0, data: { specialeffect_type: type, size: "18X23", min_price: min, price_per_inch: 0 } });
    const priced = (extra: ReturnType<typeof row>[], type: "Regular" | "Digital") =>
      line(computeItem({ ...lists, specialeffect_prices: [...(lists.specialeffect_prices ?? []), ...extra] }, { ...base, quantity: 100, goldFoil: { type, bothSides: false } }), "gold-foil");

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
