import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { tenantDb } from "@/lib/tenancy/tenant-db";
import { BULK_JOB_LIMIT, bulkJobs } from "@/modules/jobs/bulk";
import { resetDb } from "../helpers";

let A: ReturnType<typeof tenantDb>, aId: string, bId: string, cust: string, other: string, actor: { organizationId: string; userId: string };

async function job(over: Record<string, unknown> = {}, org = aId, customer = cust) {
  const amount = over.amount === undefined ? "1000.00" : (over.amount as string | null);
  const paid = (over.paid as string | undefined) ?? "0.00";
  return prisma.job.create({ data: { organizationId: org, customerId: customer, title: "Job", amount, paid, balance: amount === null ? null : (Number(amount) - Number(paid)).toFixed(2), ...over } });
}

beforeEach(async () => {
  await resetDb();
  aId = (await prisma.organization.create({ data: { name: "A" } })).id;
  bId = (await prisma.organization.create({ data: { name: "B" } })).id;
  A = tenantDb(aId);
  cust = (await prisma.customer.create({ data: { organizationId: aId, companyName: "Cust" } })).id;
  other = (await prisma.customer.create({ data: { organizationId: aId, companyName: "Other customer" } })).id;
  actor = { organizationId: aId, userId: "u1" };
});

describe("bulk job actions", () => {
  it("mark as paid records a payment of each job's full balance and skips jobs with nothing due or no amount", async () => {
    const a = await job({ title: "A", amount: "1000.00", paid: "400.00" });
    const b = await job({ title: "B", amount: "500.00", paid: "500.00" });
    const c = await job({ title: "C", amount: null });
    const out = await bulkJobs(A, actor, { customerId: cust, ids: [a.id, b.id, c.id], op: "paid", method: "upi" });
    expect(out.map((o) => [o.title, o.outcome, o.reason])).toEqual([["A", "done", undefined], ["B", "skipped", "Nothing due"], ["C", "skipped", "No amount set"]]);
    const after = await prisma.job.findUniqueOrThrow({ where: { id: a.id } });
    expect([Number(after.paid), Number(after.balance)]).toEqual([1000, 0]);
    expect(await prisma.jobPayment.findMany({ where: { jobId: a.id } })).toEqual([expect.objectContaining({ method: "upi", organizationId: aId, createdById: "u1" })]);
    expect(Number((await prisma.jobPayment.findFirstOrThrow({ where: { jobId: a.id } })).amount)).toBe(600);
  });

  it("a second click cannot pay twice (balance is already 0)", async () => {
    const a = await job({ amount: "1000.00" });
    await bulkJobs(A, actor, { customerId: cust, ids: [a.id], op: "paid", method: "cash" });
    const again = await bulkJobs(A, actor, { customerId: cust, ids: [a.id], op: "paid", method: "cash" });
    expect(again[0]).toMatchObject({ outcome: "skipped", reason: "Nothing due" });
    expect(await prisma.jobPayment.count({ where: { jobId: a.id } })).toBe(1);
  });

  it("never touches another unit's jobs or another customer's jobs, even with their ids", async () => {
    const mine = await job({ title: "Mine" });
    const otherCustomerJob = await job({ title: "Other cust job" }, aId, other);
    const bCust = (await prisma.customer.create({ data: { organizationId: bId, companyName: "B cust" } })).id;
    const bJob = await job({ title: "B job" }, bId, bCust);
    const out = await bulkJobs(A, actor, { customerId: cust, ids: [mine.id, otherCustomerJob.id, bJob.id], op: "delete" });
    expect(out.map((o) => o.outcome)).toEqual(["done", "skipped", "skipped"]);
    expect((await prisma.job.findUniqueOrThrow({ where: { id: otherCustomerJob.id } })).deletedAt).toBeNull();
    expect((await prisma.job.findUniqueOrThrow({ where: { id: bJob.id } })).deletedAt).toBeNull();
    expect((await prisma.job.findUniqueOrThrow({ where: { id: mine.id } })).deletedAt).not.toBeNull();
  });

  it("a customer id of another unit changes nothing, and unit B's job is untouched", async () => {
    const bCust = (await prisma.customer.create({ data: { organizationId: bId, companyName: "B cust" } })).id;
    const bJob = await job({ title: "B job", amount: "100.00" }, bId, bCust);
    const out = await bulkJobs(A, actor, { customerId: bCust, ids: [bJob.id], op: "paid", method: "cash" });
    expect(out[0].outcome).toBe("skipped");
    expect(await prisma.jobPayment.count({ where: { jobId: bJob.id } })).toBe(0);
    expect(Number((await prisma.job.findUniqueOrThrow({ where: { id: bJob.id } })).paid)).toBe(0);
  });

  it("an unexpected error on one job is reported for that job and the rest still go through", async () => {
    const a = await job({ title: "First" });
    const b = await job({ title: "Second" });
    const spy = vi.spyOn(prisma, "$transaction").mockRejectedValueOnce(new Error("deadlock found"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const out = await bulkJobs(A, actor, { customerId: cust, ids: [a.id, b.id], op: "paid", method: "cash" });
    spy.mockRestore();
    log.mockRestore();
    expect(out.map((o) => [o.title, o.outcome])).toEqual([["First", "failed"], ["Second", "done"]]);
    expect(out[0].reason).not.toContain("deadlock"); // internals stay in the server log
    expect(await prisma.jobPayment.count({ where: { jobId: a.id } })).toBe(0);
    expect(await prisma.jobPayment.count({ where: { jobId: b.id } })).toBe(1);
  });

  it("status changes work, are reported when nothing changed, and send no WhatsApp message", async () => {
    const a = await job({ workStatus: "PENDING" });
    const b = await job({ workStatus: "DELIVERED" });
    const out = await bulkJobs(A, actor, { customerId: cust, ids: [a.id, b.id], op: "status", status: "DELIVERED" });
    expect(out.map((o) => o.outcome)).toEqual(["done", "skipped"]);
    expect((await prisma.job.findUniqueOrThrow({ where: { id: a.id } })).workStatus).toBe("DELIVERED");
    expect(await prisma.messageLog.count()).toBe(0); // the bulk path never calls the WhatsApp notifier
  });

  it("refuses an empty or oversized selection and an unknown payment method; duplicate ids count once", async () => {
    const a = await job();
    await expect(bulkJobs(A, actor, { customerId: cust, ids: [], op: "delete" })).rejects.toThrow(/at least one/);
    const many = Array.from({ length: BULK_JOB_LIMIT + 1 }, (_, i) => `id${i}`);
    await expect(bulkJobs(A, actor, { customerId: cust, ids: many, op: "delete" })).rejects.toThrow(/at most/);
    await expect(bulkJobs(A, actor, { customerId: cust, ids: [a.id], op: "paid", method: "bitcoin" })).rejects.toThrow(/how the payment/);
    const out = await bulkJobs(A, actor, { customerId: cust, ids: [a.id, a.id, a.id], op: "paid", method: "cash" });
    expect(out).toHaveLength(1);
  });
});
