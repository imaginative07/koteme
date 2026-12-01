import { beforeEach, describe, expect, it } from "vitest";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { prepareInventory, recordMovement, saveItem, type InvActor } from "@/modules/inventory/service";
import { inventoryDashboard } from "@/modules/inventory/dashboard";
import { issueToJob } from "@/modules/inventory/job-materials";
import { savePurchase } from "@/modules/inventory/purchases";
import { startCount } from "@/modules/inventory/counts";
import { resetDb } from "../helpers";

const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
let aId: string, owner: InvActor, proId: string;

beforeEach(async () => {
  await resetDb();
  proId = (await prisma.plan.create({ data: { code: "pro", name: "Pro", priceInr: D(1), periodDays: 365, creditsPerMonth: 1, maxStaff: 3, inventory: true } })).id;
  aId = (await prisma.organization.create({ data: { name: "A" } })).id;
  await prisma.subscription.create({ data: { organizationId: aId, planId: proId, startsAt: new Date(Date.now() - 86_400_000), endsAt: new Date(Date.now() + 86_400_000), baseAmount: D(1), discountAmount: D(0), gstAmount: D(0), totalAmount: D(1), status: "SUCCESS" } });
  owner = { userId: "uA", organizationId: aId, role: "OWNER" };
  await prepareInventory(owner);
});

async function item(name: string, over: Record<string, unknown> = {}) {
  const cat = await prisma.inventoryCategory.findFirstOrThrow({ where: { organizationId: aId, name: "Paper" } });
  return saveItem(owner, null, { name, categoryId: cat.id, stockUnit: "sheet", reorderLevel: "100", ...over });
}

describe("dashboard inventory panel", () => {
  it("figures: value, attention, supplier dues, sheets used this month, reminders", async () => {
    const paper = await item("Art paper");
    const ink = await item("Cyan ink", { stockUnit: "kg", reorderLevel: "2" });
    await recordMovement(owner, { itemId: paper.id, kind: "OPENING", qty: "1000", rate: "2" });
    await recordMovement(owner, { itemId: ink.id, kind: "OPENING", qty: "1", rate: "900" });
    const cust = await prisma.customer.create({ data: { organizationId: aId, companyName: "C" } });
    const job = await prisma.job.create({ data: { organizationId: aId, customerId: cust.id, title: "J" } });
    await issueToJob(owner, job.id, { itemId: paper.id, qty: "300" });
    await savePurchase(owner, null, { supplierName: "Mkt", billDate: "2026-12-01", lines: [{ itemId: ink.id, qty: "1", rate: "1000" }] }, { post: true });
    await savePurchase(owner, null, { supplierName: "Mkt", billDate: "2026-12-01", lines: [{ itemId: ink.id, qty: "1", rate: "1" }] });
    await startCount(owner, {});
    const d = await inventoryDashboard(owner);
    if (!d || !d.enabled || d.empty) throw new Error("expected figures");
    expect([d.items, d.out, d.low]).toEqual([2, 0, 1]); // ink 2 kg is at its reorder level (2) → low
    expect(d.owed!.toNumber()).toBe(1000);
    expect([d.owedBills, d.draftBills, !!d.openCount]).toEqual([1, 1, true]);
    expect([d.sheetsUsed.toNumber(), d.usedCost!.toNumber()]).toEqual([300, 600]);
    expect(d.value!.toNumber()).toBe(700 * 2 + 2 * 950);
  });
  it("permissions: no ₹ without costs, no dues without purchases, nothing without view; Free owner gets upgrade card", async () => {
    const paper = await item("Art paper");
    await recordMovement(owner, { itemId: paper.id, kind: "STOCK_OUT", qty: "5" });
    const viewer: InvActor = { userId: "s", organizationId: aId, role: "STAFF", permissions: ["inventory.view"] };
    const d = await inventoryDashboard(viewer);
    if (!d || !d.enabled || d.empty) throw new Error("expected figures");
    expect([d.value, d.owed, d.usedCost, d.draftBills, d.out]).toEqual([null, null, null, 0, 1]);
    expect(await inventoryDashboard({ ...viewer, permissions: [] })).toBeNull();
    await prisma.subscription.updateMany({ data: { endsAt: new Date(Date.now() - 1000) } });
    expect(await inventoryDashboard(owner)).toEqual({ enabled: false });
    expect(await inventoryDashboard(viewer)).toBeNull();
  });
  it("no items yet → setup prompt", async () => {
    expect(await inventoryDashboard(owner)).toEqual({ enabled: true, empty: true });
  });
});
