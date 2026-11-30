import { beforeEach, describe, expect, it } from "vitest";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { prepareInventory, recordMovement, saveItem, type InvActor } from "@/modules/inventory/service";
import { autoIssueForJob, issueToJob, jobMaterials, paperNeeds, returnFromJob, withWastage } from "@/modules/inventory/job-materials";
import type { QuotationDoc } from "@/modules/quotations/service";
import { resetDb } from "../helpers";

const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
let aId: string, owner: InvActor, proId: string, custId: string;
const qtyOf = async (itemId: string) => D((await prisma.stockBalance.aggregate({ where: { itemId }, _sum: { qty: true } }))._sum.qty ?? 0).toNumber();

const part = (label: string, detail?: Record<string, unknown>) => ({ label: "Main", spec: {}, error: null, result: { sheets: { size: "23X36", count: 63 }, lines: [{ key: "paper", label, amount: 1, detail }], subtotal: 1, serviceCharge: 0, total: 1, totalRounded: 1 } });
const doc = (parts: unknown[]): QuotationDoc => ({ version: 1, items: [{ title: "Flyers", total: 1, parts: parts as never }] });

async function jobWithQuote(d: QuotationDoc) {
  const q = await prisma.quotation.create({ data: { organizationId: aId, customerId: custId, status: "FINALISED", itemsJson: d as never, subtotal: D(1), taxAmount: D(0), total: D(1) } });
  return prisma.job.create({ data: { organizationId: aId, customerId: custId, title: "Flyers", quotationId: q.id } });
}

beforeEach(async () => {
  await resetDb();
  proId = (await prisma.plan.create({ data: { code: "pro", name: "Pro", priceInr: D(1), periodDays: 365, creditsPerMonth: 1, maxStaff: 3, inventory: true } })).id;
  aId = (await prisma.organization.create({ data: { name: "A" } })).id;
  await prisma.subscription.create({ data: { organizationId: aId, planId: proId, startsAt: new Date(Date.now() - 86_400_000), endsAt: new Date(Date.now() + 86_400_000), baseAmount: D(1), discountAmount: D(0), gstAmount: D(0), totalAmount: D(1), status: "SUCCESS" } });
  owner = { userId: "uA", organizationId: aId, role: "OWNER" };
  custId = (await prisma.customer.create({ data: { organizationId: aId, companyName: "Cust" } })).id;
  await prepareInventory(owner);
});

async function artPaper(over: Record<string, unknown> = {}) {
  const cat = await prisma.inventoryCategory.findFirstOrThrow({ where: { organizationId: aId, name: "Paper" } });
  return saveItem(owner, null, { name: "Art paper 130 23X36", categoryId: cat.id, stockUnit: "sheet", paperQuality: "Art paper", paperGsm: "130", sheetSize: "23x36", ...over });
}

describe("paper needs", () => {
  it("reads structured detail, falls back to the label, merges same paper", () => {
    const needs = paperNeeds(doc([
      part("Paper (Art paper, 130 GSM, 63 × 23X36)", { quality: "Art paper", gsm: 130, sheetSize: "23X36", sheets: 63 }),
      part("Paper (Art paper, 130 GSM, 40 × 23X36)"),
      part("Paper (Maplitho, 70 GSM, 10 × 20X30)"),
    ]));
    expect(needs).toEqual([{ quality: "Art paper", gsm: 130, sheetSize: "23X36", sheets: 103 }, { quality: "Maplitho", gsm: 70, sheetSize: "20X30", sheets: 10 }]);
    expect(withWastage(63, 5)).toBe(67);
    expect(withWastage(100, 5)).toBe(105);
  });
});

describe("auto issue at job creation", () => {
  it("issues paper + 5% wastage once, matching quality/GSM/sheet case-insensitively; unmatched kept", async () => {
    const item = await artPaper();
    await recordMovement(owner, { itemId: item.id, kind: "OPENING", qty: "1000", rate: "2" });
    const job = await jobWithQuote(doc([part("Paper (ART PAPER, 130 GSM, 63 × 23X36)"), part("Paper (Maplitho, 70 GSM, 10 × 20X30)")]));
    expect(await autoIssueForJob(owner, job.id)).toEqual({ issued: 1, unmatched: 1 });
    expect(await qtyOf(item.id)).toBe(1000 - 67);
    expect(await autoIssueForJob(owner, job.id)).toEqual({ skipped: "done" }); // never twice
    const view = await jobMaterials(owner, job.id);
    expect(view!.items[0].issued.toNumber()).toBe(67);
    expect(view!.totalCost!.toNumber()).toBe(134);
    expect(view!.materials.filter((m) => !m.itemId)).toHaveLength(1);
  });
  it("negative stock allowed; Free unit skips; job without quotation skips", async () => {
    const item = await artPaper();
    const job = await jobWithQuote(doc([part("Paper (Art paper, 130 GSM, 100 × 23X36)")]));
    await autoIssueForJob(owner, job.id);
    expect(await qtyOf(item.id)).toBe(-105);
    const plain = await prisma.job.create({ data: { organizationId: aId, customerId: custId, title: "No quote" } });
    expect(await autoIssueForJob(owner, plain.id)).toEqual({ skipped: "no-quotation" });
    await prisma.subscription.updateMany({ data: { endsAt: new Date(Date.now() - 1000) } });
    const job2 = await jobWithQuote(doc([part("Paper (Art paper, 130 GSM, 100 × 23X36)")]));
    expect(await autoIssueForJob(owner, job2.id)).toEqual({ skipped: "plan" });
  });
  it("items counted in reams are not auto-matched (would issue sheets as reams)", async () => {
    await artPaper({ stockUnit: "ream" });
    const job = await jobWithQuote(doc([part("Paper (Art paper, 130 GSM, 100 × 23X36)")]));
    expect(await autoIssueForJob(owner, job.id)).toEqual({ issued: 0, unmatched: 1 });
  });
});

describe("manual issue and return", () => {
  it("links an unmatched need, returns at the job's issue cost, never more than issued", async () => {
    const item = await artPaper({ paperQuality: "" });
    await recordMovement(owner, { itemId: item.id, kind: "OPENING", qty: "500", rate: "3" });
    const job = await jobWithQuote(doc([part("Paper (Art paper, 130 GSM, 100 × 23X36)")]));
    await autoIssueForJob(owner, job.id);
    const need = await prisma.jobMaterial.findFirstOrThrow({ where: { jobId: job.id } });
    await issueToJob(owner, job.id, { itemId: item.id, qty: "105", materialId: need.id });
    await expect(issueToJob(owner, job.id, { itemId: item.id, qty: "1", materialId: need.id })).rejects.toThrow(/already linked/);
    await expect(returnFromJob(owner, job.id, { itemId: item.id, qty: "106" })).rejects.toThrow(/Only 105/);
    await returnFromJob(owner, job.id, { itemId: item.id, qty: "5" });
    const view = await jobMaterials(owner, job.id);
    expect([view!.items[0].issued.toNumber(), view!.totalCost!.toNumber(), await qtyOf(item.id)]).toEqual([100, 300, 400]);
  });
  it("staff need inventory.issue for manual steps; view hidden without inventory.view", async () => {
    const item = await artPaper();
    const job = await prisma.job.create({ data: { organizationId: aId, customerId: custId, title: "J" } });
    const staff: InvActor = { userId: "s", organizationId: aId, role: "STAFF", permissions: ["inventory.view"] };
    await expect(issueToJob(staff, job.id, { itemId: item.id, qty: "1" })).rejects.toThrow(/permission/);
    expect(await jobMaterials({ ...staff, permissions: [] }, job.id)).toBeNull();
    const other = await prisma.organization.create({ data: { name: "B" } });
    await expect(issueToJob({ userId: "b", organizationId: other.id, role: "OWNER" }, job.id, { itemId: item.id, qty: "1" })).rejects.toThrow(/Pro and Max|Job not found/);
  });
});

describe("end-review fixes (phase 4)", () => {
  it("a bill for a job does not issue paper the job already got automatically", async () => {
    const { savePurchase } = await import("@/modules/inventory/purchases");
    const item = await artPaper();
    const job = await jobWithQuote(doc([part("Paper (Art paper, 130 GSM, 100 × 23X36)")]));
    await autoIssueForJob(owner, job.id); // -105
    await savePurchase(owner, null, { supplierName: "Mkt", billDate: "2026-12-01", jobId: job.id, lines: [{ itemId: item.id, qty: "105", rate: "2" }] }, { post: true });
    expect(await qtyOf(item.id)).toBe(0); // bill refilled stock
    expect((await jobMaterials(owner, job.id))!.items[0].issued.toNumber()).toBe(105);
  });
  it("cannot cancel a for-job bill after part of it was returned; returns use net cost", async () => {
    const { savePurchase, cancelPurchase } = await import("@/modules/inventory/purchases");
    const item = await artPaper();
    const job = await prisma.job.create({ data: { organizationId: aId, customerId: custId, title: "J" } });
    const { id } = await savePurchase(owner, null, { supplierName: "Mkt", billDate: "2026-12-01", jobId: job.id, lines: [{ itemId: item.id, qty: "100", rate: "10" }] }, { post: true });
    await returnFromJob(owner, job.id, { itemId: item.id, qty: "30" });
    await expect(cancelPurchase(owner, id)).rejects.toThrow(/returned from the job/);
    const view = await jobMaterials(owner, job.id);
    expect([view!.items[0].issued.toNumber(), view!.totalCost!.toNumber()]).toEqual([70, 700]);
  });
  it("unmatched sheet need cannot be issued from an item counted in another unit", async () => {
    const item = await artPaper({ stockUnit: "ream", paperQuality: "" });
    const job = await jobWithQuote(doc([part("Paper (Art paper, 130 GSM, 100 × 23X36)")]));
    await autoIssueForJob(owner, job.id);
    const need = await prisma.jobMaterial.findFirstOrThrow({ where: { jobId: job.id } });
    await expect(issueToJob(owner, job.id, { itemId: item.id, qty: "105", materialId: need.id })).rejects.toThrow(/counted in ream/);
  });
  it("a job holding issued stock cannot be deleted until it is returned", async () => {
    const { tenantDb } = await import("@/lib/tenancy/tenant-db");
    const { deleteJob } = await import("@/modules/jobs/service");
    const item = await artPaper();
    const job = await prisma.job.create({ data: { organizationId: aId, customerId: custId, title: "J" } });
    await issueToJob(owner, job.id, { itemId: item.id, qty: "10" });
    await expect(deleteJob(tenantDb(aId), job.id)).rejects.toThrow(/Return the unused stock/);
    await returnFromJob(owner, job.id, { itemId: item.id, qty: "10" });
    await deleteJob(tenantDb(aId), job.id);
  });
});
