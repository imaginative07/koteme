import { PricingError, type ListedRow, type PriceLists, type PriceRow } from "./types";

const lc = (v: unknown) => String(v ?? "").trim().toLowerCase();

/**
 * Legacy lookup semantics: `SELECT unit rows ... UNION ALL SELECT global rows ...` then `->row()`,
 * i.e. the first matching UNIT row (by legacy id order) if any, else the first matching GLOBAL row.
 * MySQL's default collation compared case-insensitively, so matchers here lower-case.
 */
export function pickRow(
  lists: PriceLists,
  table: string,
  unitMatch: (row: PriceRow) => boolean,
  globalMatch: (row: PriceRow) => boolean = unitMatch,
): PriceRow | null {
  const rows: ListedRow[] = lists[table] ?? [];
  const byOrder = (a: ListedRow, b: ListedRow) => a.order - b.order;
  const unit = rows.filter((r) => r.source === "unit" && unitMatch(r.data)).sort(byOrder)[0];
  if (unit) return unit.data;
  const global = rows.filter((r) => r.source === "global" && globalMatch(r.data)).sort(byOrder)[0];
  return global?.data ?? null;
}

export function requireRow(row: PriceRow | null, what: string): PriceRow {
  if (!row) throw new PricingError(`No price found for ${what}`);
  return row;
}

export const eq = (field: string, value: unknown) => (row: PriceRow) => lc(row[field]) === lc(value);
export const contains = (field: string, value: unknown) => (row: PriceRow) => lc(row[field]).includes(lc(value));
export const all =
  (...preds: ((row: PriceRow) => boolean)[]) =>
  (row: PriceRow) =>
    preds.every((p) => p(row));
