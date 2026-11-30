import { beforeEach, describe, expect, it } from "vitest";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { prepareInventory, recordMovement, saveItem, type InvActor } from "@/modules/inventory/service";
import { cancelCount, getCount, postCount, saveCountLines, startCount } from "@/modules/inventory/counts";
import { consumptionByJob, csvCell, istRange, movementsReport, stockAsOf, toCsv } from "@/modules/inventory/reports";
import { importItems, parseCsv, sendLowStockDigest, setInventorySettings } from "@/modules/inventory/import-export";
import { resetDb } from "../helpers";

const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
let aId: string, bId: string, owner: InvActor, ownerB: InvActor;
const qtyOf = async (itemId: string) => D((await prisma.stockBalance.aggregate({ where: { itemId }, _sum: { qty: true } }))._sum.qty ?? 0).toNumber();

beforeEach(async () => {
  await resetDb();
  const pro = await prisma.plan.create({ data: { code: "pro", name: "Pro", priceInr: D(1), periodDays: 365, creditsPerMonth: 1, maxStaff: 3, inventory: true } });
  aId = (await prisma.organization.create({ data: { name: "A", status: "ACTIVE" } })).id;
  bId = (await prisma.organization.create({ data: { name: "B", status: "ACTIVE" } })).id;
  for (const id of [aId, bId]) {
    await prisma.subscription.create({ data: { organizationId: id, planId: pro.id, startsAt: new Date(Date.now() - 86_400_000), endsAt: new Date(Date.now() + 86_400_000), baseAmount: D(1), discountAmount: D(0), gstAmount: D(0), totalAmount: D(1), status: "SUCCESS" } });
  }
  owner = { userId: "uA", organizationId: aId, role: "OWNER" };
  ownerB = { userId: "uB", organizationId: bId, role: "OWNER" };
  await prepareInventory(owner);
  await prepareInventory(ownerB);
});

async function item(name = "Art paper", actor = owner, over: Record<string, unknown> = {}) {
  const cat = await prisma.inventoryCategory.findFirstOrThrow({ where: { organizationId: actor.organizationId, name: "Paper" } });
  return saveItem(actor, null, { name, categoryId: cat.id, stockUnit: "sheet", reorderLevel: "100", ...over });
}

describe("stock counts", () => {
  it("posts the difference against the balance at posting time, once", async () => {
    const a = await item("Item A");
    const b = await item("Item B");
    await recordMovement(owner, { itemId: a.id, kind: "OPENING", qty: "500", rate: "2" });
    const c = await startCount(owner, {});
    await expect(startCount(owner, {})).rejects.toThrow(/already open/);
    await saveCountLines(owner, c.id, [{ itemId: a.id, counted: "480" }, { itemId: b.id, counted: "10" }]);
    await recordMovement(owner, { itemId: a.id, kind: "STOCK_OUT", qty: "20" }); // after counting started
    expect(await postCount(owner, c.id)).toEqual({ adjusted: 1, counted: 2 }); // a: 480 vs 480 → none; b: +10
    expect([await qtyOf(a.id), await qtyOf(b.id)]).toEqual([480, 10]);
    await expect(postCount(owner, c.id)).rejects.toThrow(/already posted/);
    await expect(saveCountLines(owner, c.id, [])).rejects.toThrow(/already posted/);
    const sheet = await getCount(owner, c.id);
    expect(sheet!.rows.find((r) => r.itemId === b.id)!.diff!.toNumber()).toBe(10);
  });
  it("blank removes a line; other unit's items refused; cancel only drafts; needs inventory.adjust", async () => {
    const a = await item("Item A");
    const bItem = await item("Item X", ownerB);
    const c = await startCount(owner, {});
    await saveCountLines(owner, c.id, [{ itemId: a.id, counted: "5" }]);
    await saveCountLines(owner, c.id, [{ itemId: a.id, counted: "" }]);
    await expect(postCount(owner, c.id)).rejects.toThrow(/at least one/);
    await expect(saveCountLines(owner, c.id, [{ itemId: bItem.id, counted: "1" }])).rejects.toThrow(/not found/);
    await expect(startCount({ userId: "s", organizationId: aId, role: "STAFF", permissions: ["inventory.view"] }, {})).rejects.toThrow(/permission/);
    await cancelCount(owner, c.id);
    await expect(cancelCount(owner, c.id)).rejects.toThrow(/open count/);
  });
});

describe("reports", () => {
  it("stock as of a past day, movements in range, IST day bounds", async () => {
    const a = await item("Item A");
    const m = await recordMovement(owner, { itemId: a.id, kind: "OPENING", qty: "100", rate: "2" });
    await prisma.stockMovement.update({ where: { id: m.id }, data: { createdAt: new Date("2026-11-29T20:00:00Z") } }); // 30 Nov 01:30 IST
    await recordMovement(owner, { itemId: a.id, kind: "STOCK_OUT", qty: "40" });
    const past = await stockAsOf(owner, "2026-11-30");
    expect(past.rows[0].qty.toNumber()).toBe(100);
    expect(past.total!.toNumber()).toBe(200);
    expect((await stockAsOf(owner, "2026-11-29")).rows[0].qty.toNumber()).toBe(0);
    const r = istRange({ from: "2026-11-30", to: "2026-11-30" });
    expect([r.from.toISOString(), r.to.toISOString()]).toEqual(["2026-11-29T18:30:00.000Z", "2026-11-30T18:30:00.000Z"]);
    expect((await movementsReport(owner, { from: "2026-11-30", to: "2026-11-30" })).rows).toHaveLength(1);
    expect((await movementsReport(ownerB, { from: "2026-11-01", to: "2026-12-31" })).rows).toHaveLength(0);
    await expect(movementsReport(owner, { from: "2026-12-02", to: "2026-12-01" })).rejects.toThrow(/From/);
  });
  it("consumption by job nets returns; values hidden without inventory.costs", async () => {
    const { issueToJob, returnFromJob } = await import("@/modules/inventory/job-materials");
    const a = await item("Item A");
    await recordMovement(owner, { itemId: a.id, kind: "OPENING", qty: "100", rate: "3" });
    const cust = await prisma.customer.create({ data: { organizationId: aId, companyName: "C" } });
    const job = await prisma.job.create({ data: { organizationId: aId, customerId: cust.id, title: "Flyers" } });
    await issueToJob(owner, job.id, { itemId: a.id, qty: "50" });
    await returnFromJob(owner, job.id, { itemId: a.id, qty: "10" });
    const r = await consumptionByJob(owner, {});
    expect([r.rows[0].lines[0].qty.toNumber(), r.rows[0].cost!.toNumber()]).toEqual([40, 120]);
    const viewer = { userId: "s", organizationId: aId, role: "STAFF" as const, permissions: ["inventory.view"] };
    const hidden = (await consumptionByJob(viewer, {})).rows[0];
    expect([hidden.cost, hidden.amount, hidden.lines[0].cost]).toEqual([null, null, null]); // customer price hidden too
    expect(r.rows[0].lines[0].cost!.toNumber()).toBe(120);
  });
  it("CSV escapes formulas but keeps negative numbers", () => {
    expect(csvCell("=SUM(A1)")).toBe("'=SUM(A1)");
    expect(csvCell("-40")).toBe("-40");
    expect(csvCell("@x")).toBe("'@x");
    expect(toCsv(["a"], [["x,y"]])).toBe('﻿a\r\n"x,y"\r\n');
  });
});

describe("CSV import", () => {
  const head = "name,category,code,stock unit,pack name,pack size,reorder level,paper quality,gsm,sheet size,opening qty,opening rate\r\n";
  it("parses quotes and imports all rows with new categories and opening stock", async () => {
    expect(parseCsv('a,"b,c","d ""q"""\r\n\r\n1,2,3')).toEqual([["a", "b,c", 'd "q"'], ["1", "2", "3"]]);
    const r = await importItems(owner, head + "Art 130,Paper,AP,sheet,ream,500,1000,Art paper,130,23X36,2000,1.2\nFoil gold,Hot foil,,roll,,,2,,,,3,450\n");
    expect(r).toEqual({ created: 2, errors: [], moreErrors: 0 });
    const foil = await prisma.inventoryItem.findFirstOrThrow({ where: { organizationId: aId, name: "Foil gold" }, include: { category: true } });
    expect([foil.category.name, await qtyOf(foil.id), Number(foil.avgCost)]).toEqual(["Hot foil", 3, 450]);
  });
  it("all-or-nothing: any bad row or existing name imports nothing", async () => {
    const bad = await importItems(owner, head + "Good,Paper,,sheet,,,,,,,,\nX,,,sheet,,,,,,,abc,\nGood,Paper,,sheet,,,,,,,,\n");
    expect(bad.created).toBe(0);
    expect(bad.errors.join(" | ")).toMatch(/Row 3: .*Row 3: opening qty|category/);
    expect(bad.errors.join(" | ")).toMatch(/appears twice/);
    expect(await prisma.inventoryItem.count({ where: { organizationId: aId } })).toBe(0);
    await item("Existing");
    const dup = await importItems(owner, head + "Existing,Paper,,sheet,,,,,,,,\n");
    expect(dup.errors[0]).toMatch(/already exists/);
    await expect(importItems(owner, "foo,bar\n1,2\n")).rejects.toThrow(/columns/);
    const noStockIn: InvActor = { userId: "s", organizationId: aId, role: "STAFF", permissions: ["inventory.view", "inventory.items"] };
    await expect(importItems(noStockIn, head + "New,Paper,,sheet,,,,,,,5,\n")).rejects.toThrow(/permission/);
  });
});

describe("settings and low-stock email", () => {
  it("owner-only settings with bounds", async () => {
    await setInventorySettings(owner, { wastagePct: "7.5", lowStockEmail: false });
    const o = await prisma.organization.findUniqueOrThrow({ where: { id: aId } });
    expect([Number(o.inventoryWastagePct), o.inventoryLowStockEmail]).toEqual([7.5, false]);
    await expect(setInventorySettings(owner, { wastagePct: "60" })).rejects.toThrow(/0 and 50/);
    await expect(setInventorySettings({ ...owner, role: "STAFF" }, { wastagePct: "1" })).rejects.toThrow(/owner/);
  });
  it("digest: once per IST day, only when something is low, respects the toggle", async () => {
    const u = await prisma.user.create({ data: { email: "o@a.in", name: "O" } });
    await prisma.membership.create({ data: { userId: u.id, organizationId: aId, role: "OWNER" } });
    await prisma.subscription.updateMany({ where: { organizationId: aId }, data: { endsAt: new Date(Date.now() + 10 * 86_400_000) } });
    expect(await sendLowStockDigest(aId)).toBe("nothing");
    await item("Item A");
    expect(await sendLowStockDigest(aId)).toBe("sent");
    expect(await sendLowStockDigest(aId)).toBe("already");
    expect(await sendLowStockDigest(aId, new Date(Date.now() + 86_400_000))).toBe("sent");
    await setInventorySettings(owner, { lowStockEmail: false });
    expect(await sendLowStockDigest(aId, new Date(Date.now() + 2 * 86_400_000))).toBe("off");
  });
});

describe("end-review fixes (phase 5)", () => {
  it("an opening rate without an opening qty is refused", async () => {
    const head = "name,category,stock unit,opening qty,opening rate\n";
    const r = await importItems(owner, head + "Cyan ink,Ink,kg,,950\n");
    expect(r.errors[0]).toMatch(/needs an opening qty/);
    expect(r.created).toBe(0);
  });
});
