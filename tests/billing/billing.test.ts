import { beforeEach, describe, expect, it } from "vitest";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { TX_OPTIONS, ensureCurrentPeriod, lockOrganization } from "@/modules/billing/credits";
import { activate, adjustCredits, confirmPayment, createCoupon, earningsByMonth, grantPlan, handleWebhook, istDate, startPurchase, updatePlan, type Owner } from "@/modules/billing/service";
import { resetDb } from "../helpers";
import { fakeProvider } from "./fake-provider";

const SUPER = { userId: "s", platformRole: "SUPERADMIN" as const };
const DAY = 86400000;
let owner: Owner, orgId: string, pro: string, max: string, rz: ReturnType<typeof fakeProvider>;

async function state() {
  const o = await prisma.organization.findUniqueOrThrow({ where: { id: orgId }, include: { plan: true } });
  const sum = (await prisma.creditLedger.aggregate({ where: { organizationId: orgId }, _sum: { delta: true } }))._sum.delta ?? 0;
  return { plan: o.plan?.code, monthly: o.monthlyCredits, bonus: o.bonusCredits, ledgerOk: sum === o.monthlyCredits + o.bonusCredits };
}
async function buy(planId: string, coupon?: string) {
  const s = await startPurchase(owner, { planId, couponCode: coupon }, rz.provider);
  const paid = rz.pay(s.orderId);
  await confirmPayment(owner, paid, rz.provider);
  return { s, paid };
}
const roll = (now = new Date()) => prisma.$transaction(async (tx) => ensureCurrentPeriod(tx, await lockOrganization(tx, orgId), now), TX_OPTIONS);

beforeEach(async () => {
  await resetDb();
  rz = fakeProvider();
  const free = await prisma.plan.findFirstOrThrow();
  await prisma.plan.update({ where: { id: free.id }, data: { sortOrder: 1 } });
  pro = (await prisma.plan.create({ data: { code: "pro", name: "Pro", priceInr: new Prisma.Decimal(10000), periodDays: 365, creditsPerMonth: 150, maxStaff: 3, sortOrder: 2 } })).id;
  max = (await prisma.plan.create({ data: { code: "max", name: "Max", priceInr: new Prisma.Decimal(14900), periodDays: 365, creditsPerMonth: 1000, maxStaff: 10, sortOrder: 3 } })).id;
  orgId = (await prisma.organization.create({ data: { name: "U", planId: free.id, monthlyCredits: 20, currentPeriodStart: new Date() } })).id;
  await prisma.creditLedger.create({ data: { organizationId: orgId, delta: 20, monthlyDelta: 20, reason: "PLAN_GRANT", bucket: "MONTHLY", periodStart: new Date(0) } });
  owner = { userId: "o", organizationId: orgId, role: "OWNER" };
});

describe("purchase and activation", () => {
  it("prices with GST, creates an order, activates Pro: plan + 150 monthly credits, ledger consistent", async () => {
    const s = await startPurchase(owner, { planId: pro }, rz.provider);
    expect(s.amountPaise).toBe(1180000); // 10000 + 18%
    await confirmPayment(owner, rz.pay(s.orderId), rz.provider);
    expect(await state()).toEqual({ plan: "pro", monthly: 150, bonus: 0, ledgerOk: true });
    const sub = await prisma.subscription.findFirstOrThrow({ where: { status: "SUCCESS" } });
    expect((sub.endsAt.getTime() - sub.startsAt.getTime()) / DAY).toBe(365);
  });
  it("only the owner can buy; Free cannot be bought", async () => {
    await expect(startPurchase({ ...owner, role: "STAFF" }, { planId: pro }, rz.provider)).rejects.toThrow(/owner/);
    const free = await prisma.plan.findFirstOrThrow({ where: { isFree: true } });
    await expect(startPurchase(owner, { planId: free.id }, rz.provider)).rejects.toThrow(/cannot be bought/);
  });
  it("a repeat click reuses the order; a different plan supersedes it; a late payment on the old order still activates", async () => {
    const a = await startPurchase(owner, { planId: pro }, rz.provider);
    const b = await startPurchase(owner, { planId: pro }, rz.provider);
    expect(b.orderId).toBe(a.orderId);
    const c = await startPurchase(owner, { planId: max }, rz.provider);
    expect(c.orderId).not.toBe(a.orderId);
    expect((await prisma.subscription.findUniqueOrThrow({ where: { id: a.subscriptionId } })).status).toBe("SUPERSEDED");
    await confirmPayment(owner, rz.pay(a.orderId), rz.provider);
    expect((await state()).plan).toBe("pro");
  });
  it("rejects a bad signature, another unit's order, and a short payment (recorded as an issue)", async () => {
    const s = await startPurchase(owner, { planId: pro }, rz.provider);
    const paid = rz.pay(s.orderId);
    await expect(confirmPayment(owner, { ...paid, signature: "0".repeat(64) }, rz.provider)).rejects.toThrow(/signature/);
    const otherOrg = await prisma.organization.create({ data: { name: "B" } });
    await expect(confirmPayment({ ...owner, organizationId: otherOrg.id }, paid, rz.provider)).rejects.toThrow(/not found/);
    const s2 = await startPurchase(owner, { planId: max }, rz.provider);
    const short = rz.pay(s2.orderId, { amount: 100 });
    await confirmPayment(owner, short, rz.provider);
    expect(await prisma.paymentIssue.count({ where: { kind: "AMOUNT_MISMATCH" } })).toBe(1);
    expect((await state()).plan).toBe("free");
  });
  it("captures an authorized payment instead of letting it lapse", async () => {
    const s = await startPurchase(owner, { planId: pro }, rz.provider);
    await confirmPayment(owner, rz.pay(s.orderId, { status: "authorized" }), rz.provider);
    expect((await state()).plan).toBe("pro");
  });
});

describe("idempotency", () => {
  it("confirm and webhook at the same time: activated once, credits granted once", async () => {
    const s = await startPurchase(owner, { planId: pro }, rz.provider);
    const paid = rz.pay(s.orderId);
    const wh = rz.webhook(paid.paymentId);
    await Promise.allSettled([confirmPayment(owner, paid, rz.provider), handleWebhook(wh.body, wh.signature, rz.provider), handleWebhook(wh.body, wh.signature, rz.provider)]);
    expect(await state()).toEqual({ plan: "pro", monthly: 150, bonus: 0, ledgerOk: true });
    expect(await prisma.creditLedger.count({ where: { organizationId: orgId, reason: "PLAN_GRANT" } })).toBe(2);
  });
  it("a second, different payment on a paid order is recorded as a refund-due issue", async () => {
    const s = await startPurchase(owner, { planId: pro }, rz.provider);
    await confirmPayment(owner, rz.pay(s.orderId), rz.provider);
    const second = rz.pay(s.orderId);
    await confirmPayment(owner, second, rz.provider);
    expect(await prisma.paymentIssue.findFirst({ where: { paymentId: second.paymentId } })).toMatchObject({ kind: "DUPLICATE_PAYMENT" });
  });
  it("webhook: bad signature refused; other events ignored; order.paid alone (closed tab) activates", async () => {
    expect((await handleWebhook("{}", "bad", rz.provider)).reason).toBe("bad-signature");
    const s = await startPurchase(owner, { planId: pro }, rz.provider);
    const paid = rz.pay(s.orderId);
    const refund = rz.webhook(paid.paymentId, "refund.created");
    expect((await handleWebhook(refund.body, refund.signature, rz.provider)).reason).toBe("ignored");
    const wh = rz.webhook(paid.paymentId, "order.paid");
    expect((await handleWebhook(wh.body, wh.signature, rz.provider)).reason).toBe("activated");
    expect(await state()).toEqual({ plan: "pro", monthly: 150, bonus: 0, ledgerOk: true });
    expect((await handleWebhook(wh.body, wh.signature, rz.provider)).reason).toBe("already-active");
  });
  it("webhook: an authorized payment for the wrong amount is not captured and does not activate", async () => {
    const s = await startPurchase(owner, { planId: pro }, rz.provider);
    const paid = rz.pay(s.orderId, { status: "authorized", amount: 100 });
    const wh = rz.webhook(paid.paymentId);
    expect((await handleWebhook(wh.body, wh.signature, rz.provider)).reason).toBe("not-captured");
    expect((await state()).plan).toBe("free");
  });
});

describe("plan timeline", () => {
  it("renewal of the same plan starts when the current one ends, and takes over automatically", async () => {
    await buy(pro);
    await buy(pro);
    const subs = await prisma.subscription.findMany({ where: { status: "SUCCESS" }, orderBy: { startsAt: "asc" } });
    expect(subs[1].startsAt.getTime()).toBe(subs[0].endsAt.getTime());
    await roll(new Date(subs[0].endsAt.getTime() + DAY)); // first year over → still Pro (renewal row)
    expect((await state()).plan).toBe("pro");
    await roll(new Date(subs[1].endsAt.getTime() + DAY)); // both over → Free, at once (not at the next 30-day roll)
    expect(await state()).toMatchObject({ plan: "free", monthly: 20, ledgerOk: true });
  });
  it("upgrade Pro → Max starts now, cuts Pro, grants Max credits; a prepaid Pro renewal becomes a refund-due issue", async () => {
    await buy(pro);
    await buy(pro); // prepaid renewal
    await buy(max);
    expect(await state()).toMatchObject({ plan: "max", monthly: 1000, ledgerOk: true });
    expect(await prisma.paymentIssue.count({ where: { kind: "SUPERSEDED_BY_UPGRADE" } })).toBe(1);
  });
  it("buying a cheaper plan while Max is active is queued after Max", async () => {
    await buy(max);
    await buy(pro);
    expect((await state()).plan).toBe("max");
    const [m, p] = await prisma.subscription.findMany({ where: { status: "SUCCESS" }, orderBy: { startsAt: "asc" } });
    expect(p.startsAt.getTime()).toBe(m.endsAt.getTime());
  });
  it("uses the purchase snapshot even if the superadmin edits the plan before activation", async () => {
    const s = await startPurchase(owner, { planId: pro }, rz.provider);
    await updatePlan(SUPER, pro, { name: "Pro", priceInr: "10000", periodDays: 30, creditsPerMonth: 5, maxStaff: 3, aiMessagesPerMonth: 0, active: true });
    // inventory flag: omitted = unchanged, explicit = set
    expect((await prisma.plan.findUniqueOrThrow({ where: { id: pro } })).inventory).toBe(false);
    await updatePlan(SUPER, pro, { name: "Pro", priceInr: "10000", periodDays: 30, creditsPerMonth: 5, maxStaff: 3, aiMessagesPerMonth: 0, inventory: true, active: true });
    await updatePlan(SUPER, pro, { name: "Pro", priceInr: "10000", periodDays: 30, creditsPerMonth: 5, maxStaff: 3, aiMessagesPerMonth: 0, active: true });
    expect((await prisma.plan.findUniqueOrThrow({ where: { id: pro } })).inventory).toBe(true);
    await confirmPayment(owner, rz.pay(s.orderId), rz.provider);
    const sub = await prisma.subscription.findFirstOrThrow({ where: { status: "SUCCESS" } });
    expect((sub.endsAt.getTime() - sub.startsAt.getTime()) / DAY).toBe(365);
    expect((await state()).monthly).toBe(150);
  });
});

describe("coupons", () => {
  const today = new Date().toISOString().slice(0, 10);
  it("discount applies; one use per unit; total must be ≥ ₹1", async () => {
    await createCoupon(SUPER, { code: "launch40", name: "Launch", planId: pro, discountPct: "40", validFrom: today, validTo: today });
    const s = await startPurchase(owner, { planId: pro, couponCode: "LAUNCH40" }, rz.provider);
    expect(s.amountPaise).toBe(708000); // 6000 + 18%
    await confirmPayment(owner, rz.pay(s.orderId), rz.provider);
    await expect(startPurchase(owner, { planId: pro, couponCode: "launch40" }, rz.provider)).rejects.toThrow(/already used/);
    await createCoupon(SUPER, { code: "FREE100", name: "All", planId: max, discountPct: "100", validFrom: today, validTo: today });
    await expect(startPurchase(owner, { planId: max, couponCode: "FREE100" }, rz.provider)).rejects.toThrow(/at least ₹1/);
  });
  it("live checkouts elsewhere count toward max redemptions", async () => {
    await createCoupon(SUPER, { code: "ONE", name: "One", planId: pro, discountPct: "10", validFrom: today, validTo: today, maxRedemptions: 1 });
    const otherOrg = await prisma.organization.create({ data: { name: "B", planId: (await prisma.plan.findFirstOrThrow({ where: { isFree: true } })).id } });
    await startPurchase({ userId: "b", organizationId: otherOrg.id, role: "OWNER" }, { planId: pro, couponCode: "ONE" }, rz.provider);
    await expect(startPurchase(owner, { planId: pro, couponCode: "ONE" }, rz.provider)).rejects.toThrow(/fully used/);
  });
});

describe("review fixes", () => {
  const today = istDate(new Date()).toISOString().slice(0, 10);
  it("coupon → no coupon → coupon reuses the first coupon order; paying both old orders is flagged", async () => {
    await createCoupon(SUPER, { code: "BIG90", name: "Big", planId: pro, discountPct: "90", validFrom: today, validTo: today });
    const a = await startPurchase(owner, { planId: pro, couponCode: "BIG90" }, rz.provider);
    await startPurchase(owner, { planId: pro }, rz.provider);
    const c = await startPurchase(owner, { planId: pro, couponCode: "BIG90" }, rz.provider);
    expect(c.orderId).toBe(a.orderId);
    expect(await prisma.subscription.count({ where: { couponId: { not: null } } })).toBe(1);
  });
  it("a second discounted payment by the same unit activates (money taken) but is recorded as COUPON_REUSE", async () => {
    await createCoupon(SUPER, { code: "BIG90", name: "Big", planId: pro, discountPct: "90", validFrom: today, validTo: today });
    const a = await startPurchase(owner, { planId: pro, couponCode: "BIG90" }, rz.provider);
    // simulate a second open coupon order (e.g. created before a price change)
    const row = await prisma.subscription.findUniqueOrThrow({ where: { id: a.subscriptionId } });
    const { id: _id, providerOrderId: _o, createdAt: _c, ...rest } = row;
    const order2 = await rz.provider.createOrder({ amountPaise: 118000, receipt: "x", notes: {} });
    await prisma.subscription.create({ data: { ...rest, status: "SUPERSEDED", providerOrderId: order2.id } });
    await confirmPayment(owner, rz.pay(a.orderId), rz.provider);
    await confirmPayment(owner, rz.pay(order2.id), rz.provider);
    expect(await prisma.paymentIssue.count({ where: { kind: "COUPON_REUSE" } })).toBe(1);
    expect((await prisma.coupon.findFirstOrThrow()).redemptions).toBe(2);
  });
  it("paying past the coupon limit is recorded as COUPON_OVER_LIMIT", async () => {
    await createCoupon(SUPER, { code: "ONE", name: "One", planId: pro, discountPct: "10", validFrom: today, validTo: today, maxRedemptions: 1 });
    const freeId = (await prisma.plan.findFirstOrThrow({ where: { isFree: true } })).id;
    const b = await prisma.organization.create({ data: { name: "B", planId: freeId } });
    const ownerB: Owner = { userId: "b", organizationId: b.id, role: "OWNER" };
    const sb = await startPurchase(ownerB, { planId: pro, couponCode: "ONE" }, rz.provider);
    await prisma.subscription.update({ where: { id: sb.subscriptionId }, data: { createdAt: new Date(Date.now() - 2 * DAY) } }); // old, abandoned
    const sa = await startPurchase(owner, { planId: pro, couponCode: "ONE" }, rz.provider);
    await confirmPayment(owner, rz.pay(sa.orderId), rz.provider);
    await confirmPayment(ownerB, rz.pay(sb.orderId), rz.provider); // old order paid late
    expect(await prisma.paymentIssue.count({ where: { kind: "COUPON_OVER_LIMIT" } })).toBe(1);
  });
  it("confirm reports a duplicate payment and a mismatch instead of claiming success", async () => {
    const s = await startPurchase(owner, { planId: pro }, rz.provider);
    expect(await confirmPayment(owner, rz.pay(s.orderId), rz.provider)).toMatchObject({ activated: true });
    expect(await confirmPayment(owner, rz.pay(s.orderId), rz.provider)).toMatchObject({ activated: false, reason: "duplicate-payment" });
    const s2 = await startPurchase(owner, { planId: max }, rz.provider);
    expect(await confirmPayment(owner, rz.pay(s2.orderId, { amount: 100 }), rz.provider)).toMatchObject({ activated: false, reason: "mismatch" });
  });
  it("provider errors during confirm become a friendly error; capture race (already captured) still activates", async () => {
    const s = await startPurchase(owner, { planId: pro }, rz.provider);
    const paid = rz.pay(s.orderId, { status: "authorized" });
    const { ProviderError } = await import("@/modules/billing/razorpay");
    const realCapture = rz.provider.capturePayment;
    rz.provider.capturePayment = async (id, amt) => { await realCapture(id, amt); throw new ProviderError("already captured"); };
    await confirmPayment(owner, paid, rz.provider);
    expect((await state()).plan).toBe("pro");
    rz.provider.fetchPayment = async () => { throw new ProviderError("timeout"); };
    const s2 = await startPurchase(owner, { planId: max }, rz.provider);
    await expect(confirmPayment(owner, rz.pay(s2.orderId), rz.provider)).rejects.toThrow(/could not reach/);
  });
  it("webhook payment.authorized (manual capture, tab closed) captures and activates", async () => {
    const s = await startPurchase(owner, { planId: pro }, rz.provider);
    const paid = rz.pay(s.orderId, { status: "authorized" });
    const wh = rz.webhook(paid.paymentId, "payment.authorized");
    expect((await handleWebhook(wh.body, wh.signature, rz.provider)).reason).toBe("activated");
  });
  it("coupon dates follow IST", () => {
    expect(istDate(new Date("2026-11-30T19:00:00Z")).toISOString().slice(0, 10)).toBe("2026-12-01"); // 00:30 IST
    expect(istDate(new Date("2026-11-30T18:00:00Z")).toISOString().slice(0, 10)).toBe("2026-11-30"); // 23:30 IST
  });
  it("a plan with the same sortOrder is queued, not an upgrade", async () => {
    await prisma.plan.update({ where: { id: max }, data: { sortOrder: 2 } });
    await buy(pro);
    await buy(max);
    expect((await state()).plan).toBe("pro");
  });
  it("a paid plan cannot be priced below ₹1", async () => {
    await expect(updatePlan(SUPER, pro, { name: "Pro", priceInr: "0", periodDays: 365, creditsPerMonth: 150, maxStaff: 3, aiMessagesPerMonth: 0, active: true })).rejects.toThrow(/at least ₹1/);
  });
  it("earnings exclude periods replaced by an upgrade", async () => {
    await buy(pro);
    await buy(pro);
    await buy(max);
    const [m] = await earningsByMonth(SUPER);
    expect(m.count).toBe(2);
    expect(m.total).toBe((11800 + 17582).toFixed(2));
  });
});

describe("superadmin plan grant", () => {
  it("gives Max now at ₹0: plan + Max credits, replaces the current period, not counted as earnings; superadmin only", async () => {
    await buy(pro);
    await expect(grantPlan({ userId: "x", platformRole: "ADMIN" }, { organizationId: orgId, planId: max, days: 365 })).rejects.toThrow(/Superadmin/);
    await grantPlan(SUPER, { organizationId: orgId, planId: max, days: 365 });
    expect(await state()).toMatchObject({ plan: "max", monthly: 1000, ledgerOk: true });
    const [e] = await earningsByMonth(SUPER);
    expect(e.count).toBe(1); // only the Pro purchase
    const free = await prisma.plan.findFirstOrThrow({ where: { isFree: true } });
    await expect(grantPlan(SUPER, { organizationId: orgId, planId: free.id, days: 30 })).rejects.toThrow(/paid plan/);
  });
});

describe("superadmin credit adjustment", () => {
  it("is superadmin-only, idempotent per request id, and never below zero", async () => {
    await expect(adjustCredits({ userId: "x", platformRole: "ADMIN" }, { organizationId: orgId, delta: 5, note: "gift", requestId: "req-00000001" })).rejects.toThrow(/Superadmin/);
    await adjustCredits(SUPER, { organizationId: orgId, delta: 5, note: "gift", requestId: "req-00000001" });
    await adjustCredits(SUPER, { organizationId: orgId, delta: 5, note: "gift", requestId: "req-00000001" });
    expect(await state()).toMatchObject({ bonus: 5, ledgerOk: true });
    await expect(adjustCredits(SUPER, { organizationId: orgId, delta: -6, note: "oops", requestId: "req-00000002" })).rejects.toThrow(/below 0/);
  });
});

void activate;
