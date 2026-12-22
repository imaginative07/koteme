/**
 * Extra rows of a quotation as typed in the form: quantity (optional, blank = 1) x price per unit.
 * The saved row keeps only the quantity and the row's amount, so the unit price is worked out again on opening.
 */
export type ExtraRowForm = {
  description: string;
  quantity: string;
  price: string;
  /** Saved amount that no unit price gives exactly; used until the quantity or price is edited. */
  keptAmount?: number;
};
type SavedRow = { description: string; quantity?: number; amount: number };

/** To the paisa; toFixed first so float noise (1.005 * 100 = 100.4999...) does not round down. */
const paisa = (n: number) => Math.round(Number((n * 100).toFixed(4))) / 100;

/** What the row charges, in rupees. */
export function rowAmount(r: ExtraRowForm): number {
  if (r.keptAmount !== undefined) return r.keptAmount;
  return paisa((r.quantity === "" ? 1 : Number(r.quantity) || 0) * (Number(r.price) || 0));
}

export const rowsAmount = (rows: ExtraRowForm[]) => paisa(rows.reduce((a, r) => a + rowAmount(r), 0));

/** Unit price of a saved row with the fewest decimals (2 to 4) that still give its amount; `exact` is false when none do. */
export function unitPrice({ quantity, amount }: Pick<SavedRow, "quantity" | "amount">): { price: number; exact: boolean } {
  const q = quantity || 1;
  for (const decimals of [2, 3, 4]) {
    const price = Number((amount / q).toFixed(decimals));
    if (paisa(price * q) === amount) return { price, exact: true };
  }
  return { price: Number((amount / q).toFixed(2)), exact: false };
}

export function toFormRow(r: SavedRow): ExtraRowForm {
  const { price, exact } = unitPrice(r);
  return { description: r.description, quantity: r.quantity ? String(r.quantity) : "", price: String(price), ...(exact ? {} : { keptAmount: r.amount }) };
}

export function editRow(r: ExtraRowForm, patch: Partial<Pick<ExtraRowForm, "description" | "quantity" | "price">>): ExtraRowForm {
  const next = { ...r, ...patch };
  if ("quantity" in patch || "price" in patch) delete next.keptAmount;
  return next;
}

/** Rows to save; untouched blank rows are left out. */
export const toSavedRows = (rows: ExtraRowForm[]): SavedRow[] =>
  rows
    .filter((r) => r.description.trim() || r.price)
    .map((r) => ({ description: r.description.trim(), quantity: r.quantity ? Number(r.quantity) : undefined, amount: rowAmount(r) }));
