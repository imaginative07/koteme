import { Prisma, type Subscription } from "@prisma/client";
import { z } from "zod";
import { prisma, type Tx } from "@/lib/db/prisma";
import { TX_OPTIONS, effectivePlan, lockOrganization, syncPlan, CreditError } from "./credits";
import { purchasePrice } from "./price";
import { ProviderError, type PaymentProvider, type RzPayment } from "./razorpay";

/**
 * Plan billing (docs/architecture/15-billing.md incl. "Changes after design review").
 * All money checks happen on the server; activation is idempotent and decides renew / upgrade /
 * queued change under the Organization lock.
 */

export class BillingError extends Error {}
export type Owner = { userId: string; organizationId: string; role: "OWNER" | "STAFF" };
export type Superadmin = { userId: string; platformRole: "NONE" | "ADMIN" | "SUPERADMIN" };

const DAY = 24 * 60 * 60 * 1000;
const LIVE_PENDING_MS = 30 * 60 * 1000;
const paise = (d: Prisma.Decimal) => d.mul(100).toNumber();

function assertOwner(o: Owner) {
  if (o.role !== "OWNER") throw new BillingError("Only the unit owner can manage the plan.");
}
function assertSuper(s: Superadmin) {
  if (s.platformRole !== "SUPERADMIN") throw new BillingError("Superadmin only.");
}

// ---------------------------------------------------------------------------
// Coupons and quote
// ---------------------------------------------------------------------------

/** Calendar date in India (coupon validity is in IST days) as a UTC-midnight Date, matching @db.Date. */
export function istDate(now: Date) {
  return new Date(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(now) + "T00:00:00.000Z");
}
const OPEN_COUPON_ORDER_MS = 24 * 60 * 60 * 1000;

async function validCoupon(db: Tx | typeof prisma, code: string | null | undefined, planId: string, organizationId: string, now: Date) {
  const c = code?.trim().toUpperCase();
  if (!c) return null;
  const coupon = await db.coupon.findUnique({ where: { code: c } });
  const today = istDate(now);
  if (!coupon || !coupon.active || coupon.planId !== planId) throw new BillingError("This coupon is not valid for this plan.");
  if (coupon.validFrom > today || coupon.validTo < today) throw new BillingError("This coupon has expired or is not active yet.");
  // One use per unit: a completed purchase with this coupon. (The unit's own live checkout is the same purchase.)
  const usedHere = await db.subscription.count({ where: { couponId: coupon.id, organizationId, status: "SUCCESS" } });
  if (usedHere > 0) throw new BillingError("This coupon was already used by your unit.");
  if (coupon.maxRedemptions !== null) {
    // Unpaid orders elsewhere stay payable; count recent ones. activate() records any overshoot as an issue.
    const pendingElsewhere = await db.subscription.count({
      where: { couponId: coupon.id, status: { in: ["PENDING", "SUPERSEDED"] }, providerOrderId: { not: null }, createdAt: { gt: new Date(now.getTime() - OPEN_COUPON_ORDER_MS) }, NOT: { organizationId } },
    });
    if (coupon.redemptions + pendingElsewhere >= coupon.maxRedemptions) throw new BillingError("This coupon has been fully used.");
  }
  return coupon;
}

export async function quotePlan(organizationId: string, planId: string, couponCode?: string | null, now = new Date()) {
  const plan = await prisma.plan.findUnique({ where: { id: planId } });
  if (!plan || !plan.active || plan.isFree) throw new BillingError("This plan cannot be bought.");
  const coupon = await validCoupon(prisma, couponCode, plan.id, organizationId, now);
  const price = purchasePrice(plan.priceInr, coupon?.discountPct ?? null);
  if (price.total.lessThan(1)) throw new BillingError("The total after discount must be at least ₹1.");
  return { plan, coupon, price };
}

// ---------------------------------------------------------------------------
// Start purchase (creates / reuses a PENDING row and the provider order)
// ---------------------------------------------------------------------------

export async function startPurchase(owner: Owner, input: { planId: string; couponCode?: string | null }, provider: PaymentProvider, now = new Date()) {
  assertOwner(owner);
  const { plan, coupon, price } = await quotePlan(owner.organizationId, input.planId, input.couponCode, now);

  const row = await prisma.$transaction(async (tx) => {
    await lockOrganization(tx, owner.organizationId);
    await validCoupon(tx, coupon?.code, plan.id, owner.organizationId, now); // re-check under the lock
    const live = await tx.subscription.findMany({
      where: { organizationId: owner.organizationId, status: "PENDING", createdAt: { gt: new Date(now.getTime() - LIVE_PENDING_MS) } },
    });
    const same = live.find((r) => r.planId === plan.id && (r.couponId ?? null) === (coupon?.id ?? null) && r.totalAmount.equals(price.total) && r.providerOrderId);
    if (same) return same;
    // A coupon order never expires at Razorpay: reuse this unit's open one instead of creating a second.
    const openCoupon = coupon
      ? await tx.subscription.findFirst({
          where: { organizationId: owner.organizationId, couponId: coupon.id, planId: plan.id, status: { in: ["PENDING", "SUPERSEDED"] }, providerOrderId: { not: null } },
          orderBy: { createdAt: "desc" },
        })
      : null;
    await tx.subscription.updateMany({ where: { organizationId: owner.organizationId, status: "PENDING" }, data: { status: "SUPERSEDED" } });
    if (openCoupon && openCoupon.totalAmount.equals(price.total)) {
      return tx.subscription.update({ where: { id: openCoupon.id }, data: { status: "PENDING", createdAt: now } });
    }
    return tx.subscription.create({
      data: {
        organizationId: owner.organizationId,
        planId: plan.id,
        startsAt: now,
        endsAt: now,
        baseAmount: price.base,
        discountAmount: price.discount,
        gstAmount: price.gst,
        totalAmount: price.total,
        couponCode: coupon?.code ?? null,
        couponId: coupon?.id ?? null,
        periodDays: plan.periodDays,
        creditsPerMonth: plan.creditsPerMonth,
        status: "PENDING",
      },
    });
  }, TX_OPTIONS);

  if (row.providerOrderId) return { subscriptionId: row.id, orderId: row.providerOrderId, amountPaise: paise(row.totalAmount), keyId: provider.keyId() };
  try {
    const order = await provider.createOrder({
      amountPaise: paise(row.totalAmount),
      receipt: row.id,
      notes: { subscriptionId: row.id, organizationId: owner.organizationId },
    });
    if (order.amount !== paise(row.totalAmount) || order.currency !== "INR") throw new ProviderError("Order amount mismatch");
    await prisma.subscription.update({ where: { id: row.id }, data: { providerOrderId: order.id } });
    return { subscriptionId: row.id, orderId: order.id, amountPaise: order.amount, keyId: provider.keyId() };
  } catch (e) {
    await prisma.subscription.updateMany({ where: { id: row.id, status: "PENDING" }, data: { status: "FAILED" } });
    if (e instanceof ProviderError) throw new BillingError(e.message);
    throw e;
  }
}

// ---------------------------------------------------------------------------
// Activation (idempotent)
// ---------------------------------------------------------------------------

async function issue(tx: Tx, data: { organizationId: string; subscriptionId?: string; paymentId: string; kind: string; amountPaise: number; note?: string }) {
  const exists = await tx.paymentIssue.findUnique({ where: { paymentId: data.paymentId } });
  if (!exists) await tx.paymentIssue.create({ data });
}

/** Activates the subscription paid by `payment` (already verified as captured INR for this order). */
export async function activate(subscriptionId: string, payment: RzPayment, now = new Date()) {
  const head = await prisma.subscription.findUnique({ where: { id: subscriptionId }, select: { organizationId: true } });
  if (!head) throw new BillingError("Purchase not found");
  return prisma.$transaction(async (tx) => {
    let org = await lockOrganization(tx, head.organizationId);
    const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM Subscription WHERE id = ${subscriptionId} FOR UPDATE`;
    if (rows.length !== 1) throw new BillingError("Purchase not found");
    const sub = (await tx.subscription.findUniqueOrThrow({ where: { id: subscriptionId } })) as Subscription;

    if (sub.status === "SUCCESS") {
      if (sub.providerTxnId !== payment.id) {
        await issue(tx, { organizationId: sub.organizationId, subscriptionId: sub.id, paymentId: payment.id, kind: "DUPLICATE_PAYMENT", amountPaise: payment.amount, note: "Second payment for an already paid order" });
      }
      return { activated: false as const, reason: sub.providerTxnId === payment.id ? "already-active" : "duplicate-payment" };
    }
    if (payment.amount !== paise(sub.totalAmount) || payment.currency !== "INR" || payment.order_id !== sub.providerOrderId) {
      await issue(tx, { organizationId: sub.organizationId, subscriptionId: sub.id, paymentId: payment.id, kind: "AMOUNT_MISMATCH", amountPaise: payment.amount });
      return { activated: false as const, reason: "mismatch" };
    }

    const plan = await tx.plan.findUniqueOrThrow({ where: { id: sub.planId } });
    const current = await effectivePlan(tx, org.id, now);
    const currentPlan = current.subscription ? await tx.plan.findUniqueOrThrow({ where: { id: current.subscription.planId } }) : null;
    const lastPaid = await tx.subscription.findFirst({ where: { organizationId: org.id, status: "SUCCESS" }, orderBy: { endsAt: "desc" } });
    const chainEnd = lastPaid && lastPaid.endsAt > now ? lastPaid.endsAt : now;

    let startsAt: Date;
    if (!current.subscription || !currentPlan) {
      startsAt = now; // on Free: starts now
    } else if (currentPlan.id === plan.id || plan.sortOrder <= currentPlan.sortOrder) {
      startsAt = chainEnd; // renewal or queued change of plan: after everything already paid
    } else {
      // Upgrade: starts now; the current paid period ends now; future paid rows are superseded.
      startsAt = now;
      await tx.subscription.update({ where: { id: current.subscription.id }, data: { endsAt: now } });
      const future = await tx.subscription.findMany({ where: { organizationId: org.id, status: "SUCCESS", startsAt: { gt: now } } });
      for (const f of future) {
        await tx.subscription.update({ where: { id: f.id }, data: { endsAt: f.startsAt } });
        await issue(tx, { organizationId: org.id, subscriptionId: f.id, paymentId: f.providerTxnId ?? `none-${f.id}`, kind: "SUPERSEDED_BY_UPGRADE", amountPaise: paise(f.totalAmount), note: "Prepaid period replaced by an upgrade" });
      }
    }
    const endsAt = new Date(startsAt.getTime() + sub.periodDays * DAY);
    if (sub.couponId) {
      const coupon = await tx.coupon.findUniqueOrThrow({ where: { id: sub.couponId } });
      const usedBefore = await tx.subscription.count({ where: { organizationId: org.id, couponId: coupon.id, status: "SUCCESS" } });
      const over = coupon.maxRedemptions !== null && coupon.redemptions >= coupon.maxRedemptions;
      if (usedBefore > 0 || over) {
        await issue(tx, {
          organizationId: org.id, subscriptionId: sub.id, paymentId: `${payment.id}:coupon`, kind: usedBefore > 0 ? "COUPON_REUSE" : "COUPON_OVER_LIMIT",
          amountPaise: paise(sub.discountAmount), note: `Coupon ${coupon.code} ${usedBefore > 0 ? "already used by this unit" : "past its use limit"}; plan activated (paid). Amount = discount given.`,
        });
      }
      await tx.coupon.update({ where: { id: coupon.id }, data: { redemptions: { increment: 1 } } });
    }
    await tx.subscription.update({ where: { id: sub.id }, data: { status: "SUCCESS", providerTxnId: payment.id, startsAt, endsAt, paidAt: now } });
    org = await syncPlan(tx, org, now);
    return { activated: true as const, startsAt, endsAt };
  }, TX_OPTIONS);
}

// ---------------------------------------------------------------------------
// Confirm (after Checkout) and webhook
// ---------------------------------------------------------------------------

const confirmSchema = z.object({
  orderId: z.string().regex(/^order_[A-Za-z0-9]{6,40}$/),
  paymentId: z.string().regex(/^pay_[A-Za-z0-9]{6,40}$/),
  signature: z.string().regex(/^[a-f0-9]{64}$/),
});

/** Fetches the payment; captures it if only authorised (only when the amount matches). Returns null if not captured. */
async function capturedPayment(provider: PaymentProvider, paymentId: string, orderId: string, amountPaise: number): Promise<RzPayment | null> {
  let p = await provider.fetchPayment(paymentId);
  if (p.order_id !== orderId) return null;
  if (p.status === "authorized" && p.amount === amountPaise && p.currency === "INR") {
    try {
      p = await provider.capturePayment(paymentId, amountPaise);
    } catch (e) {
      if (!(e instanceof ProviderError)) throw e;
      p = await provider.fetchPayment(paymentId); // e.g. auto-capture won the race
    }
  }
  return p.status === "captured" ? p : null;
}

async function verifiedCapturedPayment(provider: PaymentProvider, paymentId: string, orderId: string, amountPaise: number) {
  let p: RzPayment | null;
  try {
    p = await capturedPayment(provider, paymentId, orderId, amountPaise);
  } catch (e) {
    if (e instanceof ProviderError) throw new BillingError("We could not reach the payment provider to confirm.");
    throw e;
  }
  if (!p) throw new BillingError("The payment is not complete yet.");
  return p;
}

export async function confirmPayment(owner: Owner, input: unknown, provider: PaymentProvider) {
  const i = confirmSchema.safeParse(input);
  if (!i.success) throw new BillingError("Invalid payment details.");
  if (!provider.verifyCheckoutSignature(i.data.orderId, i.data.paymentId, i.data.signature)) throw new BillingError("Payment signature is invalid.");
  const sub = await prisma.subscription.findFirst({ where: { providerOrderId: i.data.orderId, organizationId: owner.organizationId } });
  if (!sub) throw new BillingError("Purchase not found for your unit.");
  const p = await verifiedCapturedPayment(provider, i.data.paymentId, i.data.orderId, paise(sub.totalAmount));
  return activate(sub.id, p);
}

/** Razorpay webhook: raw body + signature header. Returns a status for logging; never throws on unknown events. */
export async function handleWebhook(rawBody: string, signature: string, provider: PaymentProvider) {
  if (!provider.verifyWebhookSignature(rawBody, signature)) return { ok: false as const, reason: "bad-signature" };
  let event: { event?: string; payload?: { payment?: { entity?: RzPayment } } };
  try {
    event = JSON.parse(rawBody);
  } catch {
    return { ok: false as const, reason: "bad-json" };
  }
  if (event.event !== "payment.captured" && event.event !== "order.paid" && event.event !== "payment.authorized") return { ok: true as const, reason: "ignored" };
  const pay = event.payload?.payment?.entity;
  if (!pay?.id || !pay.order_id) return { ok: false as const, reason: "no-payment" };
  const sub = await prisma.subscription.findFirst({ where: { providerOrderId: pay.order_id } });
  if (!sub) return { ok: true as const, reason: "unknown-order" };
  // Re-fetch from the API instead of trusting the webhook body's amounts.
  // An only-authorised payment (manual capture, tab closed) is captured here if the amount matches.
  const p = await capturedPayment(provider, pay.id, sub.providerOrderId!, paise(sub.totalAmount));
  if (!p) return { ok: true as const, reason: "not-captured" };
  const r = await activate(sub.id, p);
  return { ok: true as const, reason: r.activated ? "activated" : r.reason };
}

// ---------------------------------------------------------------------------
// Superadmin
// ---------------------------------------------------------------------------

const planEditSchema = z.object({
  name: z.string().trim().min(2).max(60),
  priceInr: z.string().regex(/^\d{1,8}(\.\d{1,2})?$/, "Price must be a number with at most 2 decimals"),
  periodDays: z.coerce.number().int().min(1).max(3660),
  creditsPerMonth: z.coerce.number().int().min(0).max(1_000_000),
  maxStaff: z.coerce.number().int().min(0).max(1000),
  aiMessagesPerMonth: z.coerce.number().int().min(0).max(10_000_000),
  inventory: z.boolean().optional(), // omitted = unchanged
  active: z.boolean(),
});

export async function updatePlan(admin: Superadmin, planId: string, input: unknown) {
  assertSuper(admin);
  const p = planEditSchema.safeParse(input);
  if (!p.success) throw new BillingError(p.error.issues[0]?.message ?? "Invalid plan");
  const plan = await prisma.plan.findUnique({ where: { id: planId } });
  if (!plan) throw new BillingError("Plan not found");
  if (plan.isFree && Number(p.data.priceInr) !== 0) throw new BillingError("The Free plan must stay at ₹0.");
  if (!plan.isFree && !(Number(p.data.priceInr) >= 1)) throw new BillingError("A paid plan must cost at least ₹1.");
  if (plan.isDefault && !p.data.active) throw new BillingError("The default plan cannot be deactivated.");
  return prisma.plan.update({ where: { id: planId }, data: { ...p.data, priceInr: new Prisma.Decimal(p.data.priceInr) } });
}

const couponSchema = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{3,20}$/, "Code: 3–20 letters, digits, - or _"),
  name: z.string().trim().min(2).max(60),
  planId: z.string().min(1),
  discountPct: z.string().regex(/^\d{1,3}(\.\d{1,2})?$/).refine((v) => Number(v) > 0 && Number(v) <= 100, "Discount must be 0–100 %"),
  validFrom: z.string().date(),
  validTo: z.string().date(),
  maxRedemptions: z.coerce.number().int().min(1).optional(),
});

export async function createCoupon(admin: Superadmin, input: unknown) {
  assertSuper(admin);
  const c = couponSchema.safeParse(input);
  if (!c.success) throw new BillingError(c.error.issues[0]?.message ?? "Invalid coupon");
  if (c.data.validTo < c.data.validFrom) throw new BillingError("The end date is before the start date.");
  try {
    return await prisma.coupon.create({
      data: { ...c.data, discountPct: new Prisma.Decimal(c.data.discountPct), validFrom: new Date(c.data.validFrom), validTo: new Date(c.data.validTo), maxRedemptions: c.data.maxRedemptions ?? null },
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw new BillingError("A coupon with this code exists.");
    throw e;
  }
}

export async function setCouponActive(admin: Superadmin, id: string, active: boolean) {
  assertSuper(admin);
  await prisma.coupon.updateMany({ where: { id: String(id) }, data: { active } });
}

const adjustSchema = z.object({
  organizationId: z.string().min(1),
  delta: z.coerce.number().int().refine((v) => v !== 0 && Math.abs(v) <= 100_000, "Enter a non-zero whole number"),
  note: z.string().trim().min(3, "A note is required").max(300),
  requestId: z.string().min(8).max(64),
});

/** ± bonus credits (never below 0), idempotent per requestId. */
export async function adjustCredits(admin: Superadmin, input: unknown) {
  assertSuper(admin);
  const a = adjustSchema.safeParse(input);
  if (!a.success) throw new BillingError(a.error.issues[0]?.message ?? "Invalid adjustment");
  return prisma.$transaction(async (tx) => {
    const org = await lockOrganization(tx, a.data.organizationId);
    if (await tx.creditLedger.findUnique({ where: { requestId: a.data.requestId } })) return { duplicate: true };
    if (org.bonusCredits + a.data.delta < 0) throw new CreditError(`Bonus credits cannot go below 0 (now ${org.bonusCredits}).`);
    await tx.creditLedger.create({
      data: { organizationId: org.id, delta: a.data.delta, bonusDelta: a.data.delta, reason: "ADMIN_ADJUST", bucket: "BONUS", requestId: a.data.requestId, createdById: admin.userId, note: a.data.note },
    });
    await tx.organization.update({ where: { id: org.id }, data: { bonusCredits: { increment: a.data.delta } } });
    return { duplicate: false };
  }, TX_OPTIONS);
}

/** Income by month. Readable by any platform admin (the page checks the "billing" area). */
export async function earningsByMonth(admin: { platformRole: string; userId?: string }) {
  if (admin.platformRole === "NONE") throw new BillingError("Admins only.");
  const refunded = new Set(
    (await prisma.paymentIssue.findMany({ where: { kind: "SUPERSEDED_BY_UPGRADE", subscriptionId: { not: null } }, select: { subscriptionId: true } })).map((i) => i.subscriptionId),
  );
  const rows = (await prisma.subscription.findMany({ where: { status: "SUCCESS", grantedByAdmin: false }, select: { id: true, createdAt: true, paidAt: true, totalAmount: true, gstAmount: true } }))
    .filter((r) => !refunded.has(r.id));
  const by: Record<string, { total: Prisma.Decimal; gst: Prisma.Decimal; count: number }> = {};
  for (const r of rows) {
    const k = istDate(r.paidAt ?? r.createdAt).toISOString().slice(0, 7); // IST month of payment
    by[k] ??= { total: new Prisma.Decimal(0), gst: new Prisma.Decimal(0), count: 0 };
    by[k].total = by[k].total.plus(r.totalAmount);
    by[k].gst = by[k].gst.plus(r.gstAmount);
    by[k].count++;
  }
  return Object.entries(by).sort(([a], [b]) => b.localeCompare(a)).map(([month, v]) => ({ month, total: v.total.toFixed(2), gst: v.gst.toFixed(2), count: v.count }));
}

/** Marks a payment issue (refund due etc.) as handled after the superadmin acted in the Razorpay dashboard. */
export async function resolveIssue(admin: Superadmin, id: string) {
  assertSuper(admin);
  await prisma.paymentIssue.updateMany({ where: { id: String(id), resolvedAt: null }, data: { resolvedAt: new Date() } });
}

const grantSchema = z.object({
  organizationId: z.string().min(1),
  planId: z.string().min(1),
  days: z.coerce.number().int().min(1).max(3660),
});

/**
 * Superadmin gives a unit a paid plan for free (₹0, grantedByAdmin). It starts now and replaces the
 * current period (like an upgrade), so the plan logic, monthly credits and expiry work as for a paid
 * plan; earnings exclude it. A later grant or purchase follows the normal renew / upgrade rules.
 */
export async function grantPlan(admin: Superadmin, input: unknown, now = new Date()) {
  assertSuper(admin);
  const g = grantSchema.safeParse(input);
  if (!g.success) throw new BillingError(g.error.issues[0]?.message ?? "Invalid grant");
  const plan = await prisma.plan.findUnique({ where: { id: g.data.planId } });
  if (!plan || plan.isFree) throw new BillingError("Choose a paid plan.");
  return prisma.$transaction(async (tx) => {
    let org = await lockOrganization(tx, g.data.organizationId);
    const current = await effectivePlan(tx, org.id, now);
    if (current.subscription) await tx.subscription.update({ where: { id: current.subscription.id }, data: { endsAt: now } });
    const sub = await tx.subscription.create({
      data: {
        organizationId: org.id, planId: plan.id, startsAt: now, endsAt: new Date(now.getTime() + g.data.days * DAY),
        baseAmount: 0, discountAmount: 0, gstAmount: 0, totalAmount: 0, periodDays: g.data.days, creditsPerMonth: plan.creditsPerMonth,
        provider: "admin", grantedByAdmin: true, status: "SUCCESS", paidAt: now,
      },
    });
    org = await syncPlan(tx, org, now);
    return sub;
  }, TX_OPTIONS);
}
