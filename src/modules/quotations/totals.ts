/** Quotation money rules shared by the server (saving, PDF) and the form, so both show the same total. */

/** Legacy Invoice.php: ceil(bcdiv(price, 1, 2)) per part. */
export const roundUpRupee = (n: number) => Math.ceil(Math.trunc(Math.round(n * 1000) / 10) / 100);

/** Subtotal (sum of rounded part prices) → GST → total, all in paise-exact rupees. */
export function totalsOf(subtotal: number, gstPercent?: number) {
  const tax = gstPercent ? Math.round(subtotal * gstPercent) / 100 : 0;
  return { subtotal, tax, total: Math.round((subtotal + tax) * 100) / 100 };
}
