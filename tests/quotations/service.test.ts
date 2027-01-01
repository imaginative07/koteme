import { beforeEach, describe, expect, it } from "vitest";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { saveGlobal } from "@/modules/price-masters/service";
import {
  cancel, createDraft, deleteDraft, duplicate, finalise, previewFinalise, revise, saveDraft,
  type Actor,
} from "@/modules/quotations/service";
import { resetDb } from "../helpers";

const SUPER = { userId: "s", platformRole: "SUPERADMIN" as const };
const spec = (qty = 1000) => ({
  product: "Brochures", quantity: qty, pagesInItem: 12, itemSize: { kind: "standard", value: "1/16" },
  printing: { kind: "offset", sheetSize: "23X36", paper: { quality: "Art paper", gsm: 300 }, pressSize: "18X23", colors: 4, sides: "one", samePrinting: true },
});
const items = (qty = 1000) => [{ title: "Brochure", parts: [{ label: "Main", spec: spec(qty) }] }];

let owner: Actor, staff: Actor, other: Actor, customerId: string, customer2: string, orgId: string;

async function org(name: string, monthly = 20, bonus = 0) {
  const free = await prisma.plan.findFirstOrThrow();
  return prisma.organization.create({ data: { name, planId: free.id, monthlyCredits: monthly, bonusCredits: bonus, currentPeriodStart: new Date() } });
}
const balance = async () => {
  const o = await prisma.organization.findUniqueOrThrow({ where: { id: orgId } });
  return { monthly: o.monthlyCredits, bonus: o.bonusCredits };
};
const exp = async (id: string) => {
  const q = await prisma.quotation.findUniqueOrThrow({ where: { id } });
  return { revision: q.revision, version: q.version };
};
/** Finalise the way the screen does: with the version and the cost the user was shown. */
const fin = async (a: Actor, id: string) => finalise(a, id, { ...(await exp(id)), confirmedCost: (await previewFinalise(a, id)).cost });
/** Edit a finalised quotation the way the screen does: the whole form, at the cost shown. */
const rev = async (a: Actor, id: string, over: Record<string, unknown> = {}) =>
  revise(a, id, { ...(await exp(id)), confirmedCost: (await previewFinalise(a, id)).cost }, { customerId, items: items(), ...over });
/** A revision draft opened before 2026-12-24, when "Edit" already changed the quotation. */
const oldRevisionDraft = (id: string) => prisma.quotation.update({ where: { id }, data: { status: "DRAFT", revision: { increment: 1 }, version: { increment: 1 } } });
const ledgerSum = async () => (await prisma.creditLedger.aggregate({ where: { organizationId: orgId }, _sum: { delta: true } }))._sum.delta ?? 0;

beforeEach(async () => {
  await resetDb();
  // These tests check the credit MECHANICS at 1 credit per quotation/revision; the shipped defaults (4 and 2)
  // are covered in tests/billing/credit-costs.test.ts.
  await prisma.platformSetting.createMany({ data: [{ key: "credits.createCost", value: 1 }, { key: "credits.revisionCost", value: 1 }] });
  await saveGlobal(SUPER, "sheet", { sheet_size: "23X36", sheet_width: "22.5", sheet_height: "35", sheet_area: "534192", paper_type: 1, status: 0 });
  await saveGlobal(SUPER, "gsm_prices", { paper_quality: "Art paper", paper_price_per_kg: "85.00" });
  await saveGlobal(SUPER, "offsetprices", { paper_size: "18X23", sheet_area: "414", price: "2300.00", no_of_impressions: 1000, no_of_color: 4, price_difference: "300.00", printing_type: "Regular", status: 1 });
  const a = await org("A");
  orgId = a.id;
  owner = { userId: "owner", organizationId: a.id, role: "OWNER" };
  staff = { userId: "staff", organizationId: a.id, role: "STAFF" };
  other = { userId: "x", organizationId: (await org("B")).id, role: "OWNER" };
  customerId = (await prisma.customer.create({ data: { organizationId: a.id, companyName: "Cust 1" } })).id;
  customer2 = (await prisma.customer.create({ data: { organizationId: a.id, companyName: "Cust 2" } })).id;
});

describe("drafts", () => {
  it("prices on the server and ignores client totals", async () => {
    const q = await createDraft(owner, { customerId, items: items(), total: 1 } as never);
    expect(Number(q.total)).toBe(5096 + 2300); // 5095.08 rounded up to the rupee per part, as the old quotation did
    expect(q.number).toBeNull();
  });
  it("extra rows and GST: rows add to the subtotal, GST applies on top, both survive finalise and duplicate", async () => {
    const extraRows = [{ description: "Delivery", amount: 250 }, { description: "Plates", quantity: 4, amount: 800 }];
    const q = await createDraft(owner, { customerId, items: items(), extraRows, gstPercent: 18 });
    const sub = 5096 + 2300 + 1050;
    expect([Number(q.subtotal), Number(q.taxAmount), Number(q.total)]).toEqual([sub, Math.round(sub * 18) / 100, Math.round(sub * 118) / 100]);
    const f = await fin(owner, q.id);
    expect(Number(f.total)).toBe(Number(q.total));
    const d = await duplicate(owner, q.id);
    expect((d.itemsJson as { extraRows: unknown[] }).extraRows).toHaveLength(2);
    await expect(createDraft(owner, { customerId, items: items(), extraRows: [{ description: " ", amount: 5 }] })).rejects.toThrow(/Describe/);
  });
  it("the description for the customer survives saving, finalising, revising and duplicating; blank is not stored", async () => {
    const text = "A4 brochure, 12 pages\nGlossy cover";
    const withText = (customerText?: string) => items().map((i) => ({ ...i, customerText }));
    const stored = (q: { itemsJson: unknown }) => (q.itemsJson as { items: { customerText?: string }[] }).items[0];
    const q = await createDraft(owner, { customerId, items: withText(` ${text} `) });
    expect(stored(q).customerText).toBe(text);
    expect(stored(await saveDraft(owner, q.id, await exp(q.id), { customerId, items: withText(text) })).customerText).toBe(text);
    expect(stored(await fin(owner, q.id)).customerText).toBe(text);
    expect(stored(await duplicate(owner, q.id)).customerText).toBe(text);
    expect(stored(await rev(owner, q.id, { items: withText("New words") })).customerText).toBe("New words");
    expect(stored(await rev(owner, q.id, { items: withText("  ") }))).not.toHaveProperty("customerText");
    await expect(createDraft(owner, { customerId, items: withText("x".repeat(1001)) })).rejects.toThrow(/at most 1000/);
  });
  it("refuses a part with an oversized spec (it would be stored as sent)", async () => {
    const huge = [{ title: "Brochure", parts: [{ label: "Main", spec: { product: "x", junk: "y".repeat(25_000) } }] }];
    await expect(createDraft(owner, { customerId, items: huge })).rejects.toThrow(/too much data/);
    expect(await prisma.quotation.count()).toBe(0);
  });
  it("keeps an unpriceable part as an error, and blocks finalising it", async () => {
    const bad = [{ title: "X", parts: [{ label: "Main", spec: { ...spec(), printing: { ...spec().printing, paper: { quality: "Nope", gsm: 300 } } } }] }];
    const q = await createDraft(owner, { customerId, items: bad });
    expect((q.itemsJson as { items: { parts: { error: string }[] }[] }).items[0].parts[0].error).toMatch(/No price/);
    await expect(fin(owner, q.id)).rejects.toThrow(/cannot be priced/);
    expect(await balance()).toEqual({ monthly: 20, bonus: 0 });
  });
  it("only never-finalised drafts can be deleted", async () => {
    const q = await createDraft(owner, { customerId, items: items() });
    await fin(owner, q.id);
    await oldRevisionDraft(q.id);
    await expect(deleteDraft(owner, q.id, await exp(q.id))).rejects.toThrow(/cannot be deleted/);
    const d = await createDraft(owner, { customerId, items: items() });
    await deleteDraft(owner, d.id, await exp(d.id));
  });
});

describe("finalise and credits", () => {
  it("requires a customer", async () => {
    const q = await createDraft(owner, { items: items() });
    await expect(fin(owner, q.id)).rejects.toThrow(/customer/);
  });
  it("charges 1 credit, assigns the next number, and ledger = balances", async () => {
    const q1 = await fin(owner, (await createDraft(owner, { customerId, items: items() })).id);
    const q2 = await fin(staff, (await createDraft(staff, { customerId, items: items() })).id);
    const y = new Date().getFullYear();
    expect([q1.number, q2.number]).toEqual([`Q-${y}-00001`, `Q-${y}-00002`]);
    expect(await balance()).toEqual({ monthly: 18, bonus: 0 });
  });
  it("two simultaneous finalises of one draft charge once", async () => {
    const q = await createDraft(owner, { customerId, items: items() });
    const ex = { ...(await exp(q.id)), confirmedCost: 1 }; // both tabs saw the same screen
    const r = await Promise.allSettled([fin(owner, q.id), fin(staff, q.id)]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(await balance()).toEqual({ monthly: 19, bonus: 0 });
    expect(await prisma.creditLedger.count({ where: { quotationId: q.id } })).toBe(1);
  });
  it("refuses when out of credits and changes nothing", async () => {
    await prisma.organization.update({ where: { id: orgId }, data: { monthlyCredits: 0 } });
    const q = await createDraft(owner, { customerId, items: items() });
    await expect(fin(owner, q.id)).rejects.toThrow(/Not enough credits/);
    expect((await prisma.quotation.findUniqueOrThrow({ where: { id: q.id } })).status).toBe("DRAFT");
    expect(await prisma.creditLedger.count({ where: { quotationId: q.id } })).toBe(0);
  });
  it("spends monthly first, then bonus, and a refund returns each part to its bucket", async () => {
    await prisma.organization.update({ where: { id: orgId }, data: { monthlyCredits: 0, bonusCredits: 5 } });
    await prisma.platformSetting.update({ where: { key: "credits.createCost" }, data: { value: 2 } });
    await prisma.organization.update({ where: { id: orgId }, data: { monthlyCredits: 1 } });
    const q = await fin(owner, (await createDraft(owner, { customerId, items: items() })).id);
    expect(await balance()).toEqual({ monthly: 0, bonus: 4 });
    const row = await prisma.creditLedger.findFirstOrThrow({ where: { quotationId: q.id } });
    expect(row).toMatchObject({ delta: -2, monthlyDelta: -1, bonusDelta: -1, bucket: "MIXED" });
    await cancel(owner, q.id, await exp(q.id));
    expect(await balance()).toEqual({ monthly: 1, bonus: 5 });
  });
  it("the preview shows the exact cost and balance", async () => {
    const q = await createDraft(owner, { customerId, items: items() });
    expect(await previewFinalise(owner, q.id)).toMatchObject({ cost: 1, balance: 20, why: "New quotation" });
  });
});

describe("revisions", () => {
  async function finalised() {
    return fin(owner, (await createDraft(owner, { customerId, items: items() })).id);
  }
  it("first 2 revisions in 30 days are free, the 3rd costs 1", async () => {
    const q = await finalised();
    for (let n = 2; n <= 4; n++) {
      await rev(owner, q.id, { items: items(1000 + n) });
    }
    expect(await balance()).toEqual({ monthly: 18, bonus: 0 }); // 1 (create) + 0 + 0 + 1
    const final = await prisma.quotation.findUniqueOrThrow({ where: { id: q.id } });
    expect(final).toMatchObject({ revision: 4, freeRevisionsUsed: 2, number: q.number, status: "FINALISED" });
    expect((final.itemsJson as { items: { parts: { spec: { quantity: number } }[] }[] }).items[0].parts[0].spec.quantity).toBe(1004); // only the last edit is kept
    expect(await prisma.quotation.count()).toBe(1);
  });
  it("a revision after the 30-day window costs 1", async () => {
    const q = await finalised();
    await prisma.quotation.update({ where: { id: q.id }, data: { firstFinalisedAt: new Date(Date.now() - 31 * 86400000) } });
    expect(await previewFinalise(owner, q.id)).toMatchObject({ cost: 1 });
    await rev(owner, q.id);
    expect(await balance()).toEqual({ monthly: 18, bonus: 0 });
  });
  it("a revision cannot change the customer; duplicate-as-new can (and is charged)", async () => {
    const q = await finalised();
    await expect(rev(owner, q.id, { customerId: customer2 })).rejects.toThrow(/Duplicate as new/);
    await expect(rev(owner, q.id, { customerId: null })).rejects.toThrow(/Duplicate as new/);
    const d = await duplicate(owner, q.id, customer2);
    await fin(owner, d.id);
    expect(await balance()).toEqual({ monthly: 18, bonus: 0 });
  });
  it("a stale form (old revision) is rejected", async () => {
    const q = await finalised();
    const seen = { ...(await exp(q.id)), confirmedCost: 0 };
    await rev(owner, q.id, { items: items(2000) });
    await expect(revise(staff, q.id, seen, { customerId, items: items(3000) })).rejects.toThrow(/changed in the meantime/);
    await expect(saveDraft(staff, q.id, await exp(q.id), { customerId, items: items() })).rejects.toThrow(/changed in the meantime/); // finalised: not a draft
  });
  it("a refused edit leaves the finalised version, its credits and its revision untouched", async () => {
    const q = await finalised();
    await prisma.quotation.update({ where: { id: q.id }, data: { freeRevisionsUsed: 2 } });
    const before = await prisma.quotation.findUniqueOrThrow({ where: { id: q.id } });
    const seen = await exp(q.id);
    const bad = [{ title: "Brochure", parts: [{ label: "Main", spec: { ...spec(), printing: { ...spec().printing, paper: { quality: "Nope", gsm: 300 } } } }] }];
    await expect(rev(owner, q.id, { items: bad })).rejects.toThrow(/cannot be priced/);
    await expect(revise(owner, q.id, { ...seen, confirmedCost: 0 }, { customerId, items: items(2000) })).rejects.toThrow(/cost changed/);
    await prisma.organization.update({ where: { id: orgId }, data: { monthlyCredits: 0 } });
    await expect(rev(owner, q.id, { items: items(2000) })).rejects.toThrow(/Not enough credits/);
    expect(await prisma.quotation.findUniqueOrThrow({ where: { id: q.id } })).toEqual(before);
    expect(await prisma.creditLedger.count({ where: { quotationId: q.id } })).toBe(1);
  });
  it("two people finalising an edit at once: one wins, charged once", async () => {
    const q = await finalised();
    await prisma.quotation.update({ where: { id: q.id }, data: { freeRevisionsUsed: 2 } });
    const seen = { ...(await exp(q.id)), confirmedCost: 1 };
    const r = await Promise.allSettled([2000, 3000].map((n) => revise(owner, q.id, seen, { customerId, items: items(n) })));
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(await balance()).toEqual({ monthly: 18, bonus: 0 });
    expect((await prisma.quotation.findUniqueOrThrow({ where: { id: q.id } })).revision).toBe(2);
  });
  it("needs both edit and finalise; cancelling gives back that revision's credits", async () => {
    const q = await finalised();
    for (const permissions of [["quotations.edit"], ["quotations.finalise"]]) await expect(rev({ ...staff, permissions }, q.id)).rejects.toThrow(/permission/);
    await prisma.quotation.update({ where: { id: q.id }, data: { freeRevisionsUsed: 2 } });
    await rev({ ...staff, permissions: ["quotations.edit", "quotations.finalise"] }, q.id);
    expect(await balance()).toEqual({ monthly: 18, bonus: 0 });
    await cancel(owner, q.id, await exp(q.id));
    expect(await balance()).toEqual({ monthly: 19, bonus: 0 });
  });
  it("a revision draft opened before this change still saves and finalises by the revision rule", async () => {
    const q = await finalised();
    await oldRevisionDraft(q.id);
    await saveDraft(owner, q.id, await exp(q.id), { customerId, items: items(2000) });
    expect(await fin(owner, q.id)).toMatchObject({ status: "FINALISED", revision: 2, freeRevisionsUsed: 1, number: q.number });
    expect(await balance()).toEqual({ monthly: 19, bonus: 0 });
  });
  it("an imported legacy quotation's first edit is free and starts the window", async () => {
    const q = await prisma.quotation.create({
      data: { organizationId: orgId, customerId, number: "QTN-OLD1", status: "FINALISED", revision: 1, legacyId: 99,
        firstFinalisedAt: new Date("2021-01-01"), finalisedAt: new Date("2021-01-01"),
        subtotal: new Prisma.Decimal(0), taxAmount: new Prisma.Decimal(0), total: new Prisma.Decimal(0),
        itemsJson: { version: 1, items: [{ title: "Old", parts: [{ label: "Main", spec: spec(), result: null, error: null }], total: null }] } },
    });
    await rev(owner, q.id);
    let r = await prisma.quotation.findUniqueOrThrow({ where: { id: q.id } });
    expect(r).toMatchObject({ legacyFreeRevisionUsed: true, freeRevisionsUsed: 0, number: "QTN-OLD1" });
    expect(Date.now() - r.firstFinalisedAt!.getTime()).toBeLessThan(60_000);
    await rev(owner, q.id); // now a normal free revision
    r = await prisma.quotation.findUniqueOrThrow({ where: { id: q.id } });
    expect(r.freeRevisionsUsed).toBe(1);
    expect(await balance()).toEqual({ monthly: 20, bonus: 0 });
  });
});

describe("cancel", () => {
  it("owner only, within 24 h, refunds, and CANCELLED is final", async () => {
    const q = await fin(owner, (await createDraft(owner, { customerId, items: items() })).id);
    await expect(cancel(staff, q.id, await exp(q.id))).rejects.toThrow(/permission/);
    await cancel(owner, q.id, await exp(q.id));
    expect(await balance()).toEqual({ monthly: 20, bonus: 0 });
    await expect(rev(owner, q.id)).rejects.toThrow(/changed/);
    await expect(cancel(owner, q.id, await exp(q.id))).rejects.toThrow(/changed/);
    expect(await prisma.creditLedger.count({ where: { quotationId: q.id, reason: "QUOTATION_REFUND" } })).toBe(1);
  });
  it("staff need the matching keys; a granted cancel works", async () => {
    const q = await fin(owner, (await createDraft(owner, { customerId, items: items() })).id);
    const viewer = { ...staff, permissions: ["quotations.view"] };
    await expect(createDraft(viewer, { customerId, items: items() })).rejects.toThrow(/permission/);
    const d = await createDraft(owner, { customerId, items: items() });
    await expect(finalise(viewer, d.id, { ...(await exp(d.id)), confirmedCost: 1 })).rejects.toThrow(/permission/);
    await cancel({ ...staff, permissions: ["quotations.cancel"] }, q.id, await exp(q.id));
    expect((await prisma.quotation.findUniqueOrThrow({ where: { id: q.id } })).status).toBe("CANCELLED");
  });
  it("cancel-then-duplicate is charged in full (no free loophole)", async () => {
    const q = await fin(owner, (await createDraft(owner, { customerId, items: items() })).id);
    await cancel(owner, q.id, await exp(q.id));
    const d = await duplicate(owner, q.id);
    expect(await previewFinalise(owner, d.id)).toMatchObject({ cost: 1, why: "New quotation" });
  });
  it("not after 24 hours", async () => {
    const q = await fin(owner, (await createDraft(owner, { customerId, items: items() })).id);
    await prisma.quotation.update({ where: { id: q.id }, data: { finalisedAt: new Date(Date.now() - 25 * 3600000) } });
    await expect(cancel(owner, q.id, await exp(q.id))).rejects.toThrow(/24 hours/);
  });
  it("edit and cancel racing: exactly one wins", async () => {
    const q = await fin(owner, (await createDraft(owner, { customerId, items: items() })).id);
    const ex = await exp(q.id);
    const r = await Promise.allSettled([revise(owner, q.id, { ...ex, confirmedCost: 0 }, { customerId, items: items() }), cancel(owner, q.id, ex)]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  });
});

describe("monthly period rollover", () => {
  it("after 95 idle days: one expiry + one grant, start jumps to start + 90 days, ledger = balance", async () => {
    const start = new Date(Date.now() - 95 * 86400000);
    await prisma.organization.update({ where: { id: orgId }, data: { currentPeriodStart: start, monthlyCredits: 7, bonusCredits: 3 } });
    await fin(owner, (await createDraft(owner, { customerId, items: items() })).id);
    const o = await prisma.organization.findUniqueOrThrow({ where: { id: orgId } });
    expect(o.currentPeriodStart!.getTime()).toBe(start.getTime() + 90 * 86400000);
    expect({ monthly: o.monthlyCredits, bonus: o.bonusCredits }).toEqual({ monthly: 19, bonus: 3 }); // 20 granted − 1
    const rows = await prisma.creditLedger.findMany({ where: { organizationId: orgId, reason: { in: ["EXPIRY", "PLAN_GRANT"] } } });
    expect(rows.map((r) => [r.reason, r.delta]).sort()).toEqual([["EXPIRY", -7], ["PLAN_GRANT", 20]]);
  });
  it("ledger sum equals balances after a busy sequence", async () => {
    await prisma.creditLedger.create({ data: { organizationId: orgId, delta: 20, monthlyDelta: 20, reason: "PLAN_GRANT", bucket: "MONTHLY", periodStart: (await prisma.organization.findUniqueOrThrow({ where: { id: orgId } })).currentPeriodStart } });
    const q = await fin(owner, (await createDraft(owner, { customerId, items: items() })).id);
    await rev(owner, q.id);
    const q2 = await fin(owner, (await createDraft(owner, { customerId, items: items() })).id);
    await cancel(owner, q2.id, await exp(q2.id));
    const b = await balance();
    expect(await ledgerSum()).toBe(b.monthly + b.bonus);
  });
});

describe("tenancy", () => {
  it("another unit cannot touch the quotation", async () => {
    const q = await createDraft(owner, { customerId, items: items() });
    await expect(fin(other, q.id)).rejects.toThrow(/not found/);
    await expect(saveDraft(other, q.id, await exp(q.id), { items: items() })).rejects.toThrow(/not found/);
    await expect(revise(other, q.id, { ...(await exp(q.id)), confirmedCost: 9 }, { customerId, items: items() })).rejects.toThrow(/not found/);
    await expect(duplicate(other, q.id)).rejects.toThrow(/not found/);
    await expect(createDraft(other, { customerId, items: items() })).rejects.toThrow(/Customer not found/);
  });
});

describe("review fixes", () => {
  it("two saves from the same screen: the second is refused (no lost update)", async () => {
    const q = await createDraft(owner, { customerId, items: items() });
    const seen = await exp(q.id);
    await saveDraft(owner, q.id, seen, { customerId, items: items(2000) });
    await expect(saveDraft(staff, q.id, seen, { customerId, items: items(3000) })).rejects.toThrow(/changed in the meantime/);
    const doc = (await prisma.quotation.findUniqueOrThrow({ where: { id: q.id } })).itemsJson as { items: { parts: { spec: { quantity: number } }[] }[] };
    expect(doc.items[0].parts[0].spec.quantity).toBe(2000);
  });
  it("finalise is refused if someone saved after the user looked (content they never saw)", async () => {
    const q = await createDraft(owner, { customerId, items: items() });
    const seen = await exp(q.id);
    await saveDraft(staff, q.id, seen, { customerId, items: items(5000) });
    await expect(finalise(owner, q.id, { ...seen, confirmedCost: 1 })).rejects.toThrow(/changed in the meantime/);
  });
  it("finalise is refused if the cost rose above what the user confirmed", async () => {
    const q = await fin(owner, (await createDraft(owner, { customerId, items: items() })).id);
    await oldRevisionDraft(q.id);
    const shown = await previewFinalise(owner, q.id);
    expect(shown.cost).toBe(0);
    await prisma.quotation.update({ where: { id: q.id }, data: { firstFinalisedAt: new Date(Date.now() - 31 * 86400000) } }); // window passes
    await expect(finalise(owner, q.id, { ...(await exp(q.id)), confirmedCost: shown.cost })).rejects.toThrow(/cost changed/);
    expect(await balance()).toEqual({ monthly: 19, bonus: 0 });
  });
  it("the preview includes the next month's allowance once the period ended (no lock-out)", async () => {
    await prisma.organization.update({ where: { id: orgId }, data: { monthlyCredits: 0, currentPeriodStart: new Date(Date.now() - 31 * 86400000) } });
    const q = await createDraft(owner, { customerId, items: items() });
    const p = await previewFinalise(owner, q.id);
    expect(p.balance).toBe(20);
    await fin(owner, q.id);
    expect(await balance()).toEqual({ monthly: 19, bonus: 0 });
  });
  it("legacy rules apply only to imported quotations that carry their old number", async () => {
    const q = await prisma.quotation.create({
      data: { organizationId: orgId, customerId, number: null, status: "DRAFT", revision: 1, legacyId: 77,
        subtotal: new Prisma.Decimal(0), taxAmount: new Prisma.Decimal(0), total: new Prisma.Decimal(0),
        itemsJson: { version: 1, items: [{ title: "Old", parts: [{ label: "Main", spec: spec(), result: null, error: null }], total: null }] } },
    });
    expect(await previewFinalise(owner, q.id)).toMatchObject({ cost: 1, why: "New quotation" });
  });
});
