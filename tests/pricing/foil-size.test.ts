import { describe, expect, it } from "vitest";
import { computeItem } from "@/modules/pricing/compute";
import { missingFields } from "@/modules/pricing/missing";
import type { PriceLists } from "@/modules/pricing/types";
import { customerLines } from "@/modules/quotations/customer-lines";
import { listsForLegacyUser, quotes } from "./legacy-harness";

const row = (data: Record<string, string>) => ({ source: "global" as const, order: 0, data });
const lists = {
  ...listsForLegacyUser(quotes.find((q) => q.legacyId === 291)!.legacyUserId),
  specialeffect_prices: [],
  foiling_prices: [row({ foil_type: "Regular", size: "18X25", min_price: "1800", price_per_inch: "0.72" }), row({ foil_type: "Regular", size: "23X36", min_price: "3000", price_per_inch: "0.72" })],
} as unknown as PriceLists;
const item = (goldFoil: Record<string, unknown>, quantity = 50_000) => ({
  product: "Brochures",
  quantity,
  itemSize: { kind: "standard", value: "1/16" },
  printing: { kind: "offset", sheetSize: "23X36", pressSize: "18X25", colors: 4, sides: "one", samePrinting: true },
  goldFoil: { type: "Regular", bothSides: false, ...goldFoil },
});
const line = (spec: unknown) => computeItem(lists, spec).lines.find((l) => l.key === "gold-foil")!;
const price = (goldFoil: Record<string, unknown>, quantity?: number) => line(item(goldFoil, quantity)).amount;

describe("foiling on its own size (owner 2026-12-30)", () => {
  it("width × height × price × quantity, like Spot UV; a blank quantity is the item's", () => {
    expect(price({ width: 4, height: 3 })).toBe(4320); // 12 × 0.72 × 50,000 / 100
    expect(price({ width: 9, height: 5.75 })).toBe(18_630);
    expect(price({ width: 4, height: 3, quantity: 30_000 })).toBe(2592);
    expect(price({ width: 4, height: 3, quantity: 100_000 }, 500)).toBe(8640);
    expect(price({ width: 4, height: 3, bothSides: true })).toBe(8640);
  });
  it("the same size in cm and mm costs the same", () => {
    expect(price({ width: 10.16, height: 7.62, unit: "cm" })).toBe(4320);
    expect(price({ width: 101.6, height: 76.2, unit: "mm" })).toBe(4320);
  });
  it("never less than the minimum, which is also the price up to 1,000 impressions", () => {
    expect(price({ width: 4, height: 3 }, 5000)).toBe(1800); // sum is 432
    expect(price({ width: 18, height: 25, quantity: 1000 })).toBe(1800);
    expect(price({ width: 18, height: 25, quantity: 1001 })).toBe(3244);
    expect(price({ width: 18, height: 25, quantity: 501, bothSides: true })).toBe(3247);
  });
  it("without a size the price is the one on the whole sheet, also for quotations saved before", () => {
    expect(price({})).toBe(10_125);
    expect(price({ unit: "mm" })).toBe(10_125);
    expect(line(item({})).label).toBe("Foiling (Regular)");
  });
  it("no printing: the whole paper sheet's price row, on the foil's size", () => {
    const { printing: _, ...rest } = item({ width: 4, height: 3 }, 100_000);
    void _;
    expect(line({ ...rest, printing: { kind: "none", sheetSize: "23X36" } }).amount).toBe(8640);
  });
  it("asks for the missing side, also when only a quantity is given", () => {
    const keys = (f: Record<string, unknown>) => missingFields(item(f)).map((m) => m.key);
    expect(keys({ width: 4 })).toEqual(["goldFoil.height"]);
    expect(keys({ quantity: 500 })).toEqual(["goldFoil.width", "goldFoil.height"]);
    expect(() => price({ height: 4 })).toThrow("Fill in: Foil width");
    expect(keys({ width: 4, height: 3 })).toEqual([]);
    // Named together with other missing fields, not one after the other.
    expect(missingFields({ ...item({ width: 4 }), product: "" }).map((m) => m.key)).toEqual(["product", "goldFoil.height"]);
  });
  it("refuses a foil larger than the sheet (often the wrong unit), in either direction", () => {
    expect(() => price({ width: 100, height: 75 })).toThrow("larger than the 18X25 sheet");
    expect(() => price({ width: 19, height: 19 })).toThrow("larger than");
    expect(price({ width: 25, height: 18 })).toBeGreaterThan(0);
    expect(price({ width: 457, height: 635.5, unit: "mm" })).toBeGreaterThan(0); // the whole sheet, 635 mm rounded up
  });
  it("shows the size on the price line and the PDF, the quantity only on the price line", () => {
    const spec = item({ width: 4, height: 3 });
    expect(line(spec).label).toBe("Foiling (Regular, 4 × 3 inch, qty 50,000)");
    expect(customerLines(spec)).toContain("Finish: Foiling 4 × 3 inch on one side");
    expect(customerLines(item({}))).toContain("Finish: Foiling on one side");
  });
});
