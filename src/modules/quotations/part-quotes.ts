import type { ItemQuote } from "@/modules/pricing/compute";
import { roundUpRupee } from "./totals";

/**
 * Calculated prices in the quotation form. Each price remembers the exact spec object it was calculated
 * for; every edit makes a new spec object, so a price is shown and added up only while it still matches.
 */
export type PartQuote = { spec: object; quote: ItemQuote | string };
/** By "item.part" position. */
export type PartQuotes = Record<string, PartQuote>;

export const partKey = (i: number, j: number) => `${i}.${j}`;

/** The price (or pricing error) for a part: `stale` when it was calculated before the last change. */
export function quoteOf(quotes: PartQuotes, key: string, spec: object): { quote?: ItemQuote | string; stale: boolean } {
  // Found by spec first: removing an item moves the others to new positions.
  const match = Object.values(quotes).find((q) => q.spec === spec);
  return match ? { quote: match.quote, stale: false } : { stale: key in quotes };
}

/** Sum of the prices that are still up to date, each rounded up to the rupee as on the saved quotation. */
export function quotedTotal(quotes: PartQuotes, items: { parts: { spec: object }[] }[]): number {
  let total = 0;
  items.forEach((it, i) =>
    it.parts.forEach((p, j) => {
      const { quote } = quoteOf(quotes, partKey(i, j), p.spec);
      if (quote && typeof quote !== "string") total += roundUpRupee(quote.total);
    }),
  );
  return total;
}
