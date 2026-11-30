import { describe, expect, it } from "vitest";
import { piecesPerSheet, sheetsRequired, standardUps, totalPages } from "@/modules/pricing/imposition";
import { lamination } from "@/modules/pricing/lamination";
import { offsetPrinting } from "@/modules/pricing/offset";
import { regularPaperCost } from "@/modules/pricing/paper";
import { floatval, intval, type PriceLists } from "@/modules/pricing/types";

const lists: PriceLists = {
  gsm_prices: [
    { source: "global", order: 1, data: { paper_quality: "Art paper", paper_price_per_kg: "80.00" } },
    { source: "unit", order: 7, data: { paper_quality: "Art paper", paper_price_per_kg: "85.00" } },
  ],
  offsetprices: [
    { source: "global", order: 1, data: { paper_size: "18X23", no_of_color: "4", price: "2300.00", no_of_impressions: "1000", price_difference: "300.00" } },
  ],
  lamination_prices: [{ source: "global", order: 1, data: { lamination_type: "Matt Lamination", min_price: "300.00", price_per_inch: "0.60" } }],
};

describe("legacy helpers", () => {
  it("floatval / intval behave like PHP", () => {
    expect(floatval("2300.00")).toBe(2300);
    expect(floatval("19 ")).toBe(19);
    expect(floatval("abc")).toBe(0);
    expect(intval("28.3")).toBe(28);
  });
});

describe("worked example: 1000 brochures, 12 pages, 1/16, Art paper 300 GSM, 4-colour offset, matt both sides", () => {
  const pages = totalPages(1000, 12); // 6000
  const sheets = sheetsRequired(pages, standardUps("1/16")); // 375

  it("imposition", () => {
    expect(pages).toBe(6000);
    expect(sheets).toBe(375);
    expect(piecesPerSheet(23, 36, 18, 23, true)).toBe(2);
  });

  it("paper: unit's per-kg rate wins over global", () => {
    expect(regularPaperCost(lists, "23X36", "Art paper", 300, sheets).price).toBeCloseTo(5095.07722007722, 9);
  });

  it("offset: within the impression slab", () => {
    const r = offsetPrinting(lists, {
      kind: "regular", parentSheetSize: "23X36", parentSheets: sheets, pressSize: "18X23", colors: 4,
      sides: "one", samePrinting: true, pagesInItem: 12, itemSize: { standard: "1/16" },
    });
    expect(r).toMatchObject({ price: 2300, sets: 1, eachSetImpressions: 750, pressSheets: 750 });
  });

  it("offset: above the slab adds price_difference per started 1000", () => {
    const r = offsetPrinting(lists, {
      kind: "regular", parentSheetSize: "23X36", parentSheets: 1000, pressSize: "18X23", colors: 4,
      sides: "both", samePrinting: true, pagesInItem: 1, itemSize: { standard: "1/16" },
    });
    // 2000 press sheets × 2 sides = 4000 impressions; 3000 over the slab → +3 × 300
    expect(r.price).toBe(2300 + 3 * 300);
  });

  it("lamination: area × rate / 100 × sheets × 2, min price floor", () => {
    expect(lamination(lists, { type: "Matt Lamination", bothSides: true, sheets, area: { sheetAreaMm2: 534192 } }).price).toBeCloseTo(3725.9966519933, 6);
    expect(lamination(lists, { type: "Matt Lamination", bothSides: false, sheets: 1, area: { sheetAreaMm2: 534192 } }).price).toBe(300);
  });
});

import { phpRound } from "@/modules/pricing/round";
import { grinding } from "@/modules/pricing/finishing";
import { specialPaperCost } from "@/modules/pricing/paper";

describe("pieces without recent legacy samples (formula checks from Estimate.php)", () => {
  const more: PriceLists = {
    offset_metpet: [
      { source: "global", order: 1, data: { paper_size: "18X23", price: "3000.00", no_of_impressions: "1000", price_difference: "500.00" } },
      { source: "unit", order: 9, data: { paper_size: "18X23", price: "2800.00", no_of_impressions: "1000", price_difference: "450.00" } },
    ],
    grinding: [{ source: "global", order: 1, data: { grinding_min_price: "199.50", grinding_price: "0.10", grinding_min_qty: "100" } }],
    special_paper: [{ source: "global", order: 1, data: { paper_quality: "Metallic", gsm_thickness: "250", gsm_price: "12.50", sheet_size: "28X40" } }],
  };
  it("metpet: the unit's own row wins (owner rule); no colours needed", () => {
    const r = offsetPrinting(more, {
      kind: "metpet", parentSheetSize: "23X36", parentSheets: 1000, pressSize: "18X23",
      sides: "one", samePrinting: true, pagesInItem: 1, itemSize: { standard: "1/16" },
    });
    expect(r.price).toBe(2800 + 1 * 450); // 2000 impressions: 1000 over the slab
  });
  it("grinding: min price (rounded up) up to the min qty, else ceil(area × sheets × rate / 100)", () => {
    expect(grinding(more, { sheetSize: "23X36", sheets: 100 }).price).toBe(200);
    expect(grinding(more, { sheetSize: "23X36", sheets: 500 }).price).toBe(Math.ceil((23 * 36 * 500 * 0.1) / 100));
  });
  it("special paper: price per sheet × sheets", () => {
    expect(specialPaperCost(more, "28X40", "metallic", 250, 120).price).toBe(1500);
  });
  it("phpRound rounds half away from zero like PHP", () => {
    expect(phpRound(1.005, 2)).toBe(1.01);
    expect(phpRound(2.675, 2)).toBe(2.68);
    expect(phpRound(-1.5)).toBe(-2);
    expect(phpRound(1278.7644787644788, 2)).toBe(1278.76);
  });
});
