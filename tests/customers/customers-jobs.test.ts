import { beforeEach, describe, expect, it } from "vitest";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { tenantDb } from "@/lib/tenancy/tenant-db";
import { createCustomer, customersCsv, deleteCustomer, listCustomers, updateCustomer } from "@/modules/customers/service";
import { countJobs, createJob, deleteJob, listJobs, recordPayment, setWorkStatus, updateJob } from "@/modules/jobs/service";
import { resetDb } from "../helpers";

let A: ReturnType<typeof tenantDb>, B: ReturnType<typeof tenantDb>, aId: string, bId: string;

beforeEach(async () => {
  await resetDb();
  aId = (await prisma.organization.create({ data: { name: "A" } })).id;
  bId = (await prisma.organization.create({ data: { name: "B" } })).id;
  A = tenantDb(aId);
  B = tenantDb(bId);
});

describe("customers", () => {
  it("validates and normalises", async () => {
    const c = await createCustomer(A, { companyName: " Sharma Traders ", mobile: "+91 98765-43210", email: "", contactPerson: "" });
    expect(c).toMatchObject({ companyName: "Sharma Traders", mobile: "+919876543210", email: null, contactPerson: null, organizationId: aId });
    await expect(createCustomer(A, { companyName: "X" })).rejects.toThrow(/company/);
    await expect(createCustomer(A, { companyName: "Valid", mobile: "12" })).rejects.toThrow(/phone/);
    await expect(createCustomer(A, { companyName: "Valid", email: "nope" })).rejects.toThrow(/email/);
  });
  it("keeps a GST / TAX number in capitals, and never touches the old separate WhatsApp number", async () => {
    const c = await createCustomer(A, { companyName: "Sharma Traders", taxNumber: " 27abcde1234f1z5 " });
    expect(c.taxNumber).toBe("27ABCDE1234F1Z5");
    await prisma.customer.update({ where: { id: c.id }, data: { whatsapp: "9000000009" } });
    await updateCustomer(A, c.id, { companyName: "Sharma Traders", taxNumber: "", whatsapp: "" } as never);
    expect(await prisma.customer.findUniqueOrThrow({ where: { id: c.id } })).toMatchObject({ taxNumber: null, whatsapp: "9000000009" });
    await expect(createCustomer(A, { companyName: "Valid", taxNumber: "<b>" })).rejects.toThrow(/GST/);
    await expect(createCustomer(A, { companyName: "Valid", taxNumber: "1".repeat(31) })).rejects.toThrow(/30 characters/);
  });
  it("search, update and soft delete stay inside the unit", async () => {
    const c = await createCustomer(A, { companyName: "Alpha Prints", mobile: "9000000001" });
    await createCustomer(B, { companyName: "Alpha Other Unit" });
    expect((await listCustomers(A, "alpha")).map((x) => x.companyName)).toEqual(["Alpha Prints"]);
    await expect(updateCustomer(B, c.id, { companyName: "Hacked" })).rejects.toThrow(/not found/);
    await expect(deleteCustomer(B, c.id)).rejects.toThrow(/not found/);
    await updateCustomer(A, c.id, { companyName: "Alpha Printers" });
    await deleteCustomer(A, c.id);
    expect(await listCustomers(A)).toEqual([]);
    expect(await prisma.customer.findUniqueOrThrow({ where: { id: c.id } })).toMatchObject({ companyName: "Alpha Printers" });
  });
  it("CSV escapes formulas and quotes", () => {
    const csv = customersCsv([{ companyName: '=HYPERLINK("x")', contactPerson: "Ravi, Jr.", mobile: "+91900", taxNumber: "27ABCDE1234F1Z5", email: "@evil", address: "Line1\nLine2", createdAt: new Date("2026-01-02") }]);
    const line = csv.split("\r\n")[1];
    expect(line.startsWith(`"'=HYPERLINK(""x"")"`)).toBe(true);
    expect(line).toContain(`"Ravi, Jr."`);
    expect(line).toContain(`'+91900`);
    expect(line).toContain(`'@evil`);
    expect(csv.startsWith("﻿Company,")).toBe(true);
  });
});

describe("jobs", () => {
  let cust: string;
  beforeEach(async () => {
    cust = (await createCustomer(A, { companyName: "Cust" })).id;
  });
  it("computes the balance on the server and ignores a client balance", async () => {
    const j = await createJob(A, { customerId: cust, title: "Visiting cards", quantity: "1000", amount: "1500.50", paid: "500", balance: "0" } as never);
    expect(Number(j.balance)).toBe(1000.5);
    expect(j.workStatus).toBe("PENDING");
    await updateJob(A, j.id, { customerId: cust, title: "Visiting cards", amount: "1500.50", paid: "1500.50" });
    expect(Number((await prisma.job.findUniqueOrThrow({ where: { id: j.id } })).balance)).toBe(0);
  });
  it("payments: logged, add to paid, never above the amount, other units refused, form edits logged", async () => {
    const j = await createJob(A, { customerId: cust, title: "Boxes", amount: "1000", paid: "200" });
    const actor = { organizationId: aId, userId: "u" };
    await recordPayment(actor, j.id, { amount: "300", method: "upi", note: "part" });
    await expect(recordPayment(actor, j.id, { amount: "600" })).rejects.toThrow(/more than the balance due/);
    await expect(recordPayment({ organizationId: bId, userId: "x" }, j.id, { amount: "1" })).rejects.toThrow(/not found/);
    await expect(recordPayment(actor, j.id, { amount: "0" })).rejects.toThrow(/amount/);
    // two payments at once cannot overshoot
    const r = await Promise.allSettled([recordPayment(actor, j.id, { amount: "400" }), recordPayment(actor, j.id, { amount: "400" })]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    let row = await prisma.job.findUniqueOrThrow({ where: { id: j.id } });
    expect([Number(row.paid), Number(row.balance)]).toEqual([900, 100]);
    await updateJob(A, j.id, { customerId: cust, title: "Boxes", amount: "1000", paid: "850" }); // correction
    row = await prisma.job.findUniqueOrThrow({ where: { id: j.id } });
    const log = await prisma.jobPayment.findMany({ where: { jobId: j.id } });
    expect(log.reduce((a, p) => a + Number(p.amount), 0)).toBe(Number(row.paid)); // log matches paid
    expect(await B.jobPayment.count()).toBe(0);
    expect(await countJobs(A, { status: "due" })).toBe(1);
    expect((await listJobs(A, { status: "due" }))[0].id).toBe(j.id);
  });
  it("rejects paid > amount, bad numbers and dates", async () => {
    await expect(createJob(A, { customerId: cust, title: "Job", amount: "100", paid: "200" })).rejects.toThrow(/Paid/);
    await expect(createJob(A, { customerId: cust, title: "Job", amount: "-5" })).rejects.toThrow(/positive/);
    await expect(createJob(A, { customerId: cust, title: "Job", quantity: "1.5" })).rejects.toThrow(/whole/);
    await expect(createJob(A, { customerId: cust, title: "Job", deliveryDate: "not a date" })).rejects.toThrow(/date/);
  });
  it("cannot reference another unit's customer or quotation", async () => {
    const other = await createCustomer(B, { companyName: "B cust" });
    await expect(createJob(A, { customerId: other.id, title: "Job" })).rejects.toThrow(/Customer not found/);
    const bq = await prisma.quotation.create({
      data: { organizationId: bId, status: "DRAFT", subtotal: new Prisma.Decimal(0), taxAmount: new Prisma.Decimal(0), total: new Prisma.Decimal(0), itemsJson: {} },
    });
    await expect(createJob(A, { customerId: cust, quotationId: bq.id, title: "Job" })).rejects.toThrow(/Quotation not found/);
  });
  it("a job of a removed customer can still be edited (payments recorded); new jobs need an active customer", async () => {
    const j = await createJob(A, { customerId: cust, title: "Job", amount: "10000" });
    await deleteCustomer(A, cust);
    await updateJob(A, j.id, { customerId: cust, title: "Job", amount: "10000", paid: "10000" });
    expect(Number((await prisma.job.findUniqueOrThrow({ where: { id: j.id } })).balance)).toBe(0);
    await expect(createJob(A, { customerId: cust, title: "New" })).rejects.toThrow(/Customer not found/);
  });

  it("only a finalised quotation for the same customer can be linked", async () => {
    const mk = (status: string, customerId: string | null) =>
      prisma.quotation.create({ data: { organizationId: aId, customerId, status, subtotal: new Prisma.Decimal(0), taxAmount: new Prisma.Decimal(0), total: new Prisma.Decimal(0), itemsJson: {} } });
    await expect(createJob(A, { customerId: cust, quotationId: (await mk("DRAFT", cust)).id, title: "Job" })).rejects.toThrow(/finalised/);
    await expect(createJob(A, { customerId: cust, quotationId: (await mk("CANCELLED", cust)).id, title: "Job" })).rejects.toThrow(/finalised/);
    await expect(createJob(A, { customerId: cust, quotationId: (await mk("FINALISED", null)).id, title: "Job" })).rejects.toThrow(/different customer/);
    const ok = await createJob(A, { customerId: cust, quotationId: (await mk("FINALISED", cust)).id, title: "Job" });
    expect(ok.quotationId).not.toBeNull();
  });

  it("the database refuses a job linked to another unit's quotation", async () => {
    const bq = await prisma.quotation.create({ data: { organizationId: bId, status: "FINALISED", subtotal: new Prisma.Decimal(0), taxAmount: new Prisma.Decimal(0), total: new Prisma.Decimal(0), itemsJson: {} } });
    await expect(prisma.job.create({ data: { organizationId: aId, customerId: cust, quotationId: bq.id, title: "x" } })).rejects.toThrow();
  });

  it("a job's quotation must be for the same customer", async () => {
    const cust2 = (await createCustomer(A, { companyName: "Cust 2" })).id;
    const q = await prisma.quotation.create({
      data: { organizationId: aId, customerId: cust2, status: "FINALISED", subtotal: new Prisma.Decimal(0), taxAmount: new Prisma.Decimal(0), total: new Prisma.Decimal(0), itemsJson: {} },
    });
    await expect(createJob(A, { customerId: cust, quotationId: q.id, title: "Job" })).rejects.toThrow(/different customer/);
  });
  it("status change, filters and soft delete", async () => {
    const j1 = await createJob(A, { customerId: cust, title: "Brochures" });
    await createJob(A, { customerId: cust, title: "Letterheads" });
    await setWorkStatus(A, j1.id, "DELIVERED");
    await expect(setWorkStatus(A, j1.id, "SHIPPED")).rejects.toThrow(/Unknown/);
    await expect(setWorkStatus(B, j1.id, "PENDING")).rejects.toThrow(/not found/);
    expect((await listJobs(A, { status: "DELIVERED" })).map((j) => j.title)).toEqual(["Brochures"]);
    expect((await listJobs(A, { search: "letter" })).map((j) => j.title)).toEqual(["Letterheads"]);
    await deleteJob(A, j1.id);
    expect((await listJobs(A, {})).map((j) => j.title)).toEqual(["Letterheads"]);
    expect(await listJobs(B, {})).toEqual([]);
  });
});
