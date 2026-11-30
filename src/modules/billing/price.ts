import { Prisma } from "@prisma/client";

/** Purchase price in exact decimal arithmetic; paise for the provider. GST 18 % on (base − discount). */
export const GST_RATE = new Prisma.Decimal("0.18");

const round2 = (d: Prisma.Decimal) => d.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

export type PurchasePrice = {
  base: Prisma.Decimal;
  discount: Prisma.Decimal;
  taxable: Prisma.Decimal;
  gst: Prisma.Decimal;
  total: Prisma.Decimal;
  totalPaise: number;
};

export function purchasePrice(basePrice: Prisma.Decimal | string | number, discountPct: Prisma.Decimal | string | number | null): PurchasePrice {
  const base = round2(new Prisma.Decimal(basePrice));
  if (base.lessThanOrEqualTo(0)) throw new Error("A plan with no price cannot be bought");
  const pct = discountPct === null ? new Prisma.Decimal(0) : new Prisma.Decimal(discountPct);
  if (pct.lessThan(0) || pct.greaterThan(100)) throw new Error("Invalid discount");
  const discount = round2(base.mul(pct).div(100));
  const taxable = base.minus(discount);
  const gst = round2(taxable.mul(GST_RATE));
  const total = taxable.plus(gst);
  const totalPaise = total.mul(100).toNumber();
  if (!Number.isSafeInteger(totalPaise)) throw new Error("Amount out of range");
  return { base, discount, taxable, gst, total, totalPaise };
}
