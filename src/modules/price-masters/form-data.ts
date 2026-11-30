import { getTable, type PriceTableKey } from "./registry";

/** Reads `f.<field>` inputs from a submitted price form into a plain object for validation. */
export function priceInputFromForm(table: PriceTableKey, form: FormData): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of getTable(table).fields) out[f.key] = String(form.get(`f.${f.key}`) ?? "");
  return out;
}
