import { beforeEach, describe, expect, it } from "vitest";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { can, normalisePermissions } from "@/lib/auth/permissions";
import {
  getItem, listItems, nextAverage, prepareInventory, recordMovement, reverseMovement, saveItem, saveLocation, setMultiLocation,
  stockAlerts, transferStock, type InvActor,
} from "@/modules/inventory/service";
import { setStaffPermissions } from "@/modules/staff/service";
import { resetDb } from "../helpers";

const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
let aId: string, bId: string, owner: InvActor, ownerB: InvActor, proId: string;

async function givePro(orgId: string, endsAt = new Date(Date.now() + 86_400_000)) {
  await prisma.subscription.create({
    data: { organizationId: orgId, planId: proId, startsAt: new Date(Date.now() - 86_400_000), endsAt, baseAmount: D(1), discountAmount: D(0), gstAmount: D(0), totalAmount: D(1), status: "SUCCESS" },
  });
}
async function paperCategory(orgId: string) {
  return (await prisma.inventoryCategory.findFirstOrThrow({ where: { organizationId: orgId, name: "Paper" } })).id;
}
const balanceSum = async (itemId: string) => D((await prisma.stockBalance.aggregate({ where: { itemId }, _sum: { qty: true } }))._sum.qty ?? 0);
const ledgerSum = async (itemId: string) => D((await prisma.stockMovement.aggregate({ where: { itemId }, _sum: { qty: true } }))._sum.qty ?? 0);

beforeEach(async () => {
  await resetDb();
  proId = (await prisma.plan.create({ data: { code: "pro", name: "Pro", priceInr: D(1), periodDays: 365, creditsPerMonth: 150, maxStaff: 3, inventory: true } })).id;
  aId = (await prisma.organization.create({ data: { name: "A" } })).id;
  bId = (await prisma.organization.create({ data: { name: "B" } })).id;
  owner = { userId: "uA", organizationId: aId, role: "OWNER" };
  ownerB = { userId: "uB", organizationId: bId, role: "OWNER" };
  await givePro(aId);
  await givePro(bId);
  await prepareInventory(owner);
  await prepareInventory(ownerB);
});

async function newItem(actor = owner, over: Record<string, unknown> = {}) {
  return saveItem(actor, null, { name: "Art paper 130 GSM 23X36", categoryId: await paperCategory(actor.organizationId), stockUnit: "sheet", purchaseUnit: "ream", purchaseFactor: "500", reorderLevel: "1000", ...over });
}

describe("permissions", () => {
  it("owner has everything; staff only stored known keys; view implied", () => {
    expect(can({ role: "OWNER" }, "inventory.costs")).toBe(true);
    expect(can({ role: "STAFF", permissions: ["inventory.view", "bogus"] }, "inventory.view")).toBe(true);
    expect(can({ role: "STAFF", permissions: ["inventory.view"] }, "inventory.stock_in")).toBe(false);
    expect(can({ role: "STAFF", permissions: "inventory.view" }, "inventory.view")).toBe(false);
    expect(normalisePermissions(["inventory.issue", "x"])).toEqual(["inventory.view", "inventory.issue"]);
  });
  it("services refuse staff without the key", async () => {
    const item = await newItem();
    const viewer: InvActor = { userId: "s1", organizationId: aId, role: "STAFF", permissions: ["inventory.view"] };
    await expect(recordMovement(viewer, { itemId: item.id, kind: "STOCK_IN", qty: "10" })).rejects.toThrow(/permission/);
    await expect(newItem(viewer, { name: "Other" })).rejects.toThrow(/permission/);
    const none: InvActor = { userId: "s2", organizationId: aId, role: "STAFF" };
    await expect(listItems(none)).rejects.toThrow(/permission/);
    expect(await stockAlerts(none)).toBeNull();
    // costs hidden without inventory.costs
    expect((await listItems(viewer))[0].avgCost).toBeNull();
  });
});

describe("plan gate", () => {
  it("Free (no active Pro/Max) cannot write, even if planId still says Pro", async () => {
    const item = await newItem();
    await prisma.subscription.updateMany({ where: { organizationId: aId }, data: { endsAt: new Date(Date.now() - 1000) } });
    await prisma.organization.update({ where: { id: aId }, data: { planId: proId } }); // stale cached plan
    await expect(recordMovement(owner, { itemId: item.id, kind: "STOCK_IN", qty: "1" })).rejects.toThrow(/Pro and Max/);
    expect(await listItems(owner)).toHaveLength(1); // read-only access to existing data
  });
});

describe("ledger", () => {
  it("purchase units, weighted average, negative stock allowed, balance = ledger", async () => {
    const item = await newItem();
    await recordMovement(owner, { itemId: item.id, kind: "OPENING", qty: "2", unit: "purchase", rate: "500" }); // 1000 sheets @ 1.00
    await recordMovement(owner, { itemId: item.id, kind: "STOCK_IN", qty: "1000", rate: "2" }); // avg 1.5
    expect(D((await prisma.inventoryItem.findUniqueOrThrow({ where: { id: item.id } })).avgCost).toNumber()).toBe(1.5);
    const out = await recordMovement(owner, { itemId: item.id, kind: "STOCK_OUT", qty: "2500" }); // goes to -500
    expect(D(out.unitCost!).toNumber()).toBe(1.5); // outflow snapshots the average
    expect((await balanceSum(item.id)).toNumber()).toBe(-500);
    expect((await ledgerSum(item.id)).toNumber()).toBe(-500);
    const alerts = await stockAlerts(owner);
    expect(alerts).toMatchObject({ empty: 1, low: 0 });
  });
  it("adjust needs a reason; out reduces stock", async () => {
    const item = await newItem();
    await expect(recordMovement(owner, { itemId: item.id, kind: "ADJUST", direction: "out", qty: "5" })).rejects.toThrow(/reason/);
    await recordMovement(owner, { itemId: item.id, kind: "ADJUST", direction: "out", qty: "5", reason: "wastage" });
    expect((await balanceSum(item.id)).toNumber()).toBe(-5);
  });
  it("reversing a mistyped costed stock-in restores qty and the average", async () => {
    const item = await newItem();
    await recordMovement(owner, { itemId: item.id, kind: "STOCK_IN", qty: "1000", rate: "1" });
    const wrong = await recordMovement(owner, { itemId: item.id, kind: "STOCK_IN", qty: "1000", rate: "100" });
    await recordMovement(owner, { itemId: item.id, kind: "STOCK_OUT", qty: "1500" });
    await reverseMovement(owner, wrong.id);
    expect((await balanceSum(item.id)).toNumber()).toBe(-500);
    expect(D((await prisma.inventoryItem.findUniqueOrThrow({ where: { id: item.id } })).avgCost).toNumber()).toBe(1);
    await expect(reverseMovement(owner, wrong.id)).rejects.toThrow(/already reversed/);
    const rev = await prisma.stockMovement.findFirstOrThrow({ where: { reversesId: wrong.id } });
    await expect(reverseMovement(owner, rev.id)).rejects.toThrow(/cannot be reversed/);
  });
  it("transfers need multi-store; both legs reverse together", async () => {
    const item = await newItem();
    await recordMovement(owner, { itemId: item.id, kind: "STOCK_IN", qty: "100" });
    await setMultiLocation(owner, true);
    await saveLocation(owner, null, { name: "Godown 2" });
    const locs = await prisma.inventoryLocation.findMany({ where: { organizationId: aId }, orderBy: { isDefault: "desc" } });
    const [outLeg] = await transferStock(owner, { itemId: item.id, fromId: locs[0].id, toId: locs[1].id, qty: "40" });
    await expect(setMultiLocation(owner, false)).rejects.toThrow(/Transfer it/);
    await reverseMovement(owner, outLeg.id);
    const view = await getItem(owner, item.id);
    expect(view!.balances.find((b) => b.locationId === locs[1].id)!.qty.toNumber()).toBe(0);
    expect(view!.qty.toNumber()).toBe(100);
    await setMultiLocation(owner, false);
  });
  it("concurrent stock-outs keep balance = ledger", async () => {
    const item = await newItem();
    await recordMovement(owner, { itemId: item.id, kind: "STOCK_IN", qty: "100", rate: "1" });
    await Promise.all(Array.from({ length: 8 }, () => recordMovement(owner, { itemId: item.id, kind: "STOCK_OUT", qty: "7" })));
    expect((await balanceSum(item.id)).toNumber()).toBe(44);
    expect((await ledgerSum(item.id)).toNumber()).toBe(44);
  });
  it("average math: negative stock weighted as zero", () => {
    expect(nextAverage(D(-100), D(5), D(100), D(2)).toNumber()).toBe(2);
    expect(nextAverage(D(100), D(1), D(100), D(3)).toNumber()).toBe(2);
  });
});

describe("tenant isolation", () => {
  it("unit B cannot see, move or reverse unit A's stock", async () => {
    const item = await newItem();
    const mv = await recordMovement(owner, { itemId: item.id, kind: "STOCK_IN", qty: "10" });
    expect(await listItems(ownerB)).toEqual([]);
    expect(await getItem(ownerB, item.id)).toBeNull();
    await expect(recordMovement(ownerB, { itemId: item.id, kind: "STOCK_OUT", qty: "1" })).rejects.toThrow(/not found/);
    await expect(reverseMovement(ownerB, mv.id)).rejects.toThrow(/not found/);
    await expect(saveItem(ownerB, item.id, { name: "Hijack", categoryId: await paperCategory(bId), stockUnit: "sheet" })).rejects.toThrow(/not found/);
    // B's own location cannot receive A's item (composite FK / scoped lookup)
    const bLoc = await prisma.inventoryLocation.findFirstOrThrow({ where: { organizationId: bId } });
    await prisma.organization.update({ where: { id: aId }, data: { inventoryMultiLocation: true } });
    await expect(recordMovement(owner, { itemId: item.id, kind: "STOCK_IN", qty: "1", locationId: bLoc.id })).rejects.toThrow(/Store not found/);
  });
  it("duplicate item names are refused per unit, allowed across units", async () => {
    await newItem();
    await expect(newItem()).rejects.toThrow(/already exists/);
    await expect(newItem(ownerB)).resolves.toBeTruthy();
  });
});

describe("owner manages staff permissions", () => {
  it("only the owner, only own unit's staff, only known keys", async () => {
    const u = await prisma.user.create({ data: { email: "s@x.in", name: "S" } });
    const m = await prisma.membership.create({ data: { userId: u.id, organizationId: aId, role: "STAFF" } });
    const ownerA = { userId: "uA", organizationId: aId, role: "OWNER" as const };
    expect(await setStaffPermissions(ownerA, m.id, ["inventory.issue", "admin.everything"])).toEqual(["inventory.view", "inventory.issue"]);
    await expect(setStaffPermissions({ ...ownerA, role: "STAFF" }, m.id, [])).rejects.toThrow(/owner/);
    await expect(setStaffPermissions({ userId: "uB", organizationId: bId, role: "OWNER" }, m.id, ["inventory.items"])).rejects.toThrow(/not found/);
    const stored = await prisma.membership.findUniqueOrThrow({ where: { id: m.id } });
    expect(stored.permissions).toEqual(["inventory.view", "inventory.issue"]);
  });
});

describe("end-review fixes", () => {
  it("reversing a typo ignores later no-rate stock-ins when rebuilding the average", async () => {
    const item = await newItem();
    await recordMovement(owner, { itemId: item.id, kind: "OPENING", qty: "100", rate: "10" });
    const typo = await recordMovement(owner, { itemId: item.id, kind: "STOCK_IN", qty: "100", rate: "1000" });
    const noRate = await recordMovement(owner, { itemId: item.id, kind: "STOCK_IN", qty: "100" });
    expect(noRate.unitCost).toBeNull();
    await reverseMovement(owner, typo.id);
    expect(D((await prisma.inventoryItem.findUniqueOrThrow({ where: { id: item.id } })).avgCost).toNumber()).toBe(10);
  });
  it("renaming the main store or deleting categories never re-creates defaults", async () => {
    const main = await prisma.inventoryLocation.findFirstOrThrow({ where: { organizationId: aId, isDefault: true } });
    await saveLocation(owner, main.id, { name: "Shop floor" });
    await newItem();
    expect(await prisma.inventoryLocation.count({ where: { organizationId: aId, isDefault: true } })).toBe(1);
  });
  it("huge numbers are refused with a message", async () => {
    const item = await newItem();
    await expect(recordMovement(owner, { itemId: item.id, kind: "STOCK_IN", qty: "1", rate: "99999999999" })).rejects.toThrow(/Rate/);
    await expect(recordMovement(owner, { itemId: item.id, kind: "STOCK_IN", qty: "9999999999", unit: "purchase" })).rejects.toThrow(/too large/);
  });
  it("no reversal into a hidden store; archived items cannot be transferred or reversed", async () => {
    const item = await newItem();
    await recordMovement(owner, { itemId: item.id, kind: "STOCK_IN", qty: "10" });
    await setMultiLocation(owner, true);
    await saveLocation(owner, null, { name: "Godown 2" });
    const locs = await prisma.inventoryLocation.findMany({ where: { organizationId: aId }, orderBy: { isDefault: "desc" } });
    const [there] = await transferStock(owner, { itemId: item.id, fromId: locs[0].id, toId: locs[1].id, qty: "4" });
    await transferStock(owner, { itemId: item.id, fromId: locs[1].id, toId: locs[0].id, qty: "4" });
    await setMultiLocation(owner, false);
    await expect(reverseMovement(owner, there.id)).rejects.toThrow(/multiple stores/);
    await setMultiLocation(owner, true);
    await prisma.inventoryItem.update({ where: { id: item.id }, data: { archivedAt: new Date() } });
    await expect(transferStock(owner, { itemId: item.id, fromId: locs[0].id, toId: locs[1].id, qty: "1" })).rejects.toThrow(/archived/);
    await expect(reverseMovement(owner, there.id)).rejects.toThrow(/archived/);
  });
});
