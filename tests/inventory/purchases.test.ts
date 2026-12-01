import { beforeEach, describe, expect, it } from "vitest";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { prepareInventory, recordMovement, reverseMovement, saveItem, type InvActor } from "@/modules/inventory/service";
import { addPayment, cancelPurchase, deletePayment, listPurchases, listSuppliers, postPurchase, savePurchase, saveSupplier } from "@/modules/inventory/purchases";
import { resetDb } from "../helpers";

const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
let aId: string, bId: string, owner: InvActor, ownerB: InvActor;
const qtyOf = async (itemId: string) => D((await prisma.stockBalance.aggregate({ where: { itemId }, _sum: { qty: true } }))._sum.qty ?? 0).toNumber();
const avgOf = async (itemId: string) => D((await prisma.inventoryItem.findUniqueOrThrow({ where: { id: itemId } })).avgCost).toNumber();

beforeEach(async () => {
  await resetDb();
  const pro = await prisma.plan.create({ data: { code: "pro", name: "Pro", priceInr: D(1), periodDays: 365, creditsPerMonth: 1, maxStaff: 3, inventory: true } });
  aId = (await prisma.organization.create({ data: { name: "A" } })).id;
  bId = (await prisma.organization.create({ data: { name: "B" } })).id;
  for (const id of [aId, bId]) {
    await prisma.subscription.create({ data: { organizationId: id, planId: pro.id, startsAt: new Date(Date.now() - 86_400_000), endsAt: new Date(Date.now() + 86_400_000), baseAmount: D(1), discountAmount: D(0), gstAmount: D(0), totalAmount: D(1), status: "SUCCESS" } });
  }
  owner = { userId: "uA", organizationId: aId, role: "OWNER" };
  ownerB = { userId: "uB", organizationId: bId, role: "OWNER" };
  await prepareInventory(owner);
  await prepareInventory(ownerB);
});

async function paper(actor = owner) {
  const cat = await prisma.inventoryCategory.findFirstOrThrow({ where: { organizationId: actor.organizationId, name: "Paper" } });
  return saveItem(actor, null, { name: "Art paper 130", categoryId: cat.id, stockUnit: "sheet", purchaseUnit: "ream", purchaseFactor: "500" });
}
const bill = (itemId: string, over: Record<string, unknown> = {}) => ({
  supplierName: "Local market", billNo: "B-1", billDate: "2026-12-01",
  lines: [{ itemId, qty: "4", unit: "purchase", rate: "600", gstPercent: "12" }], ...over,
});

describe("purchase bills", () => {
  it("draft → post adds stock at the pre-GST rate per stock unit; totals computed on the server", async () => {
    const item = await paper();
    const { id } = await savePurchase(owner, null, bill(item.id));
    let p = await prisma.purchase.findUniqueOrThrow({ where: { id } });
    expect([D(p.subtotal).toNumber(), D(p.tax).toNumber(), D(p.total).toNumber()]).toEqual([2400, 288, 2688]);
    expect(await qtyOf(item.id)).toBe(0); // drafts do not move stock
    await postPurchase(owner, id);
    expect(await qtyOf(item.id)).toBe(2000);
    expect(await avgOf(item.id)).toBe(1.2);
    await expect(postPurchase(owner, id)).rejects.toThrow(/already posted/);
    await expect(savePurchase(owner, id, bill(item.id))).rejects.toThrow(/draft/);
    p = await prisma.purchase.findUniqueOrThrow({ where: { id } });
    expect(p.status).toBe("POSTED");
  });

  it("payments: only on posted bills, never above the balance; cancel refused while paid", async () => {
    const item = await paper();
    const { id } = await savePurchase(owner, null, bill(item.id));
    await expect(addPayment(owner, id, { amount: "100", paidOn: "2026-12-01" })).rejects.toThrow(/posted/);
    await postPurchase(owner, id);
    await addPayment(owner, id, { amount: "2000", paidOn: "2026-12-01", mode: "UPI" });
    await expect(addPayment(owner, id, { amount: "700", paidOn: "2026-12-01" })).rejects.toThrow(/688.00 is due/);
    await expect(cancelPurchase(owner, id)).rejects.toThrow(/Remove them first/);
    const pay = await prisma.purchasePayment.findFirstOrThrow({ where: { purchaseId: id } });
    await deletePayment(owner, pay.id);
    expect(D((await prisma.purchase.findUniqueOrThrow({ where: { id } })).paid).toNumber()).toBe(0);
  });

  it("cancelling a posted bill reverses its stock and rebuilds the average", async () => {
    const item = await paper();
    await recordMovement(owner, { itemId: item.id, kind: "OPENING", qty: "1000", rate: "1" });
    const { id } = await savePurchase(owner, null, bill(item.id, { lines: [{ itemId: item.id, qty: "1000", unit: "stock", rate: "100" }] })); // typo rate
    await postPurchase(owner, id);
    expect(await avgOf(item.id)).toBe(50.5);
    const purchaseMove = await prisma.stockMovement.findFirstOrThrow({ where: { type: "PURCHASE" } });
    await expect(reverseMovement(owner, purchaseMove.id)).rejects.toThrow(/purchase/); // only via the bill
    await cancelPurchase(owner, id);
    expect(await qtyOf(item.id)).toBe(1000);
    expect(await avgOf(item.id)).toBe(1);
    await expect(cancelPurchase(owner, id)).rejects.toThrow(/already cancelled/);
  });

  it("bought for a job: stock comes in and goes straight to the job", async () => {
    const item = await paper();
    const cust = await prisma.customer.create({ data: { organizationId: aId, companyName: "Cust" } });
    const job = await prisma.job.create({ data: { organizationId: aId, customerId: cust.id, title: "Flyers" } });
    const { id } = await savePurchase(owner, null, bill(item.id, { jobId: job.id }));
    await postPurchase(owner, id);
    expect(await qtyOf(item.id)).toBe(0);
    const issued = await prisma.stockMovement.findFirstOrThrow({ where: { type: "JOB_ISSUE", jobId: job.id } });
    expect([D(issued.qty).toNumber(), D(issued.unitCost!).toNumber()]).toEqual([-2000, 1.2]);
    await cancelPurchase(owner, id);
    expect(await prisma.stockMovement.count({ where: { type: "REVERSAL", jobId: job.id } })).toBe(1);
    expect(await qtyOf(item.id)).toBe(0);
  });

  it("validation: supplier or name, archived items, other unit's job/supplier/item", async () => {
    const item = await paper();
    await expect(savePurchase(owner, null, bill(item.id, { supplierName: "" }))).rejects.toThrow(/supplier/);
    await expect(savePurchase(owner, null, bill(item.id, { lines: [] }))).rejects.toThrow(/at least one/);
    const bItem = await paper(ownerB);
    await expect(savePurchase(owner, null, bill(bItem.id))).rejects.toThrow(/item not found/);
    const bSup = await saveSupplier(ownerB, null, { name: "B Paper Mart" });
    await expect(savePurchase(owner, null, bill(item.id, { supplierId: bSup.id }))).rejects.toThrow(/Supplier not found/);
    const bCust = await prisma.customer.create({ data: { organizationId: bId, companyName: "X" } });
    const bJob = await prisma.job.create({ data: { organizationId: bId, customerId: bCust.id, title: "B job" } });
    await expect(savePurchase(owner, null, bill(item.id, { jobId: bJob.id }))).rejects.toThrow(/Job not found/);
  });
});

describe("suppliers", () => {
  it("due per supplier, per-unit names, permissions", async () => {
    const item = await paper();
    const s = await saveSupplier(owner, null, { name: "Sharma Paper Mart", gstin: "27abcde1234f1z5", phone: "+91 98765 43210" });
    expect(s.gstin).toBe("27ABCDE1234F1Z5");
    await expect(saveSupplier(owner, null, { name: "Sharma Paper Mart" })).rejects.toThrow(/already exists/);
    await expect(saveSupplier(owner, null, { name: "Bad", gstin: "123" })).rejects.toThrow(/GSTIN/);
    const { id } = await savePurchase(owner, null, bill(item.id, { supplierId: s.id, supplierName: "" }));
    await postPurchase(owner, id);
    await addPayment(owner, id, { amount: "688", paidOn: "2026-12-01" });
    const [row] = await listSuppliers(owner);
    expect([row.bills, row.due.toNumber()]).toEqual([1, 2000]);
    expect(await listPurchases(ownerB)).toEqual([]);
    const viewer: InvActor = { userId: "s", organizationId: aId, role: "STAFF", permissions: ["inventory.view"] };
    await expect(listPurchases(viewer)).rejects.toThrow(/permission/);
    const accounts: InvActor = { ...viewer, permissions: ["inventory.view", "purchases.view"] };
    expect(await listPurchases(accounts, { due: true })).toHaveLength(1);
    await expect(postPurchase(accounts, id)).rejects.toThrow(/permission/);
  });
});

describe("end-review fixes (phase 3)", () => {
  it("save & post is one transaction: a failed post leaves no draft", async () => {
    const item = await paper();
    await expect(savePurchase(owner, null, bill(item.id, { lines: [{ itemId: item.id, qty: "999999999", unit: "purchase", rate: "0" }] }), { post: true })).rejects.toThrow(/out of range|too large/);
    expect(await prisma.purchase.count()).toBe(0);
  });
  it("posting records the stock qty actually added when the pack size changed", async () => {
    const item = await paper();
    const { id } = await savePurchase(owner, null, bill(item.id, { lines: [{ itemId: item.id, qty: "2", unit: "purchase", rate: "500" }] }));
    await prisma.inventoryItem.update({ where: { id: item.id }, data: { purchaseFactor: D(250) } });
    await postPurchase(owner, id);
    const line = await prisma.purchaseLine.findFirstOrThrow({ where: { purchaseId: id } });
    expect([D(line.stockQty).toNumber(), await qtyOf(item.id)]).toEqual([500, 500]);
  });
  it("a completed job cannot receive stock from a bill", async () => {
    const item = await paper();
    const cust = await prisma.customer.create({ data: { organizationId: aId, companyName: "C" } });
    const job = await prisma.job.create({ data: { organizationId: aId, customerId: cust.id, title: "Done", workStatus: "COMPLETED" } });
    await expect(savePurchase(owner, null, bill(item.id, { jobId: job.id }))).rejects.toThrow(/completed/);
  });
});
