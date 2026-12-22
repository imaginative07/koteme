import { describe, expect, it } from "vitest";
import type { ItemQuote } from "@/modules/pricing/compute";
import { partKey, quotedTotal, quoteOf } from "@/modules/quotations/part-quotes";

const priced = (total: number): ItemQuote => ({ sheets: { size: "23X36", count: 1 }, lines: [], subtotal: total, serviceCharge: 0, total, totalRounded: total });

describe("calculated prices in the form", () => {
  const main = { quantity: 1000 };
  const cover = { quantity: 1000 };
  const second = { quantity: 1000 };
  const items = [{ parts: [{ spec: main }, { spec: cover }] }, { parts: [{ spec: second }] }];
  const quotes = { [partKey(0, 0)]: { spec: main, quote: priced(100) }, [partKey(0, 1)]: { spec: cover, quote: priced(40) }, [partKey(1, 0)]: { spec: second, quote: priced(7) } };

  it("shows and adds up a price until the part changes, then marks it out of date", () => {
    expect(quotedTotal(quotes, items)).toBe(147);
    const edited = { ...cover, quantity: 5000 };
    expect(quoteOf(quotes, "0.1", edited)).toEqual({ stale: true });
    expect(quotedTotal(quotes, [{ parts: [{ spec: main }, { spec: edited }] }, items[1]])).toBe(107);
    expect(quoteOf(quotes, "0.2", { quantity: 1 })).toEqual({ stale: false }); // never calculated
  });

  it("keeps each price with its own item when another item is removed", () => {
    expect(quoteOf(quotes, "0.0", second)).toEqual({ quote: priced(7), stale: false });
    expect(quotedTotal(quotes, [items[1]])).toBe(7);
  });

  it("a pricing error is shown but not added", () => {
    const failed = { ...quotes, "0.1": { spec: cover, quote: "Fill in: Quantity" } };
    expect(quoteOf(failed, "0.1", cover).quote).toBe("Fill in: Quantity");
    expect(quotedTotal(failed, items)).toBe(107);
  });
});
