/**
 * Pricing engine types. The engine is a faithful port of the legacy CodeIgniter Estimate.php:
 * it uses IEEE-754 doubles exactly like PHP floats (same operation order, same ceil/floor) so
 * results match the old app to the last digit. Round only when displaying.
 */
export type PriceValue = string | number | null;
export type PriceRow = Record<string, PriceValue>;

/** One row of a price list as the engine sees it: the unit's own rows win over global rows. */
export type ListedRow = { source: "unit" | "global"; order: number; data: PriceRow };

/** All price tables for one unit, keyed by legacy table name. Rows of each source sorted by `order`. */
export type PriceLists = Record<string, ListedRow[]>;

export class PricingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PricingError";
  }
}

/** PHP floatval(): leading numeric part of a string, 0 when none. */
export function floatval(v: PriceValue | undefined): number {
  if (v === null || v === undefined) return 0;
  if (typeof v === "number") return v;
  const m = String(v).trim().match(/^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?/);
  return m ? Number(m[0]) : 0;
}

/** PHP (int) cast: truncates toward zero. */
export function intval(v: PriceValue | undefined): number {
  return Math.trunc(floatval(v));
}
