import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { tenantDb } from "@/lib/tenancy/tenant-db";
import { InvoiceError, invoiceNumber, jobInvoicePdf } from "@/modules/jobs/invoice";
import { resetDb } from "../helpers";

let A: ReturnType<typeof tenantDb>, B: ReturnType<typeof tenantDb>, aId: string, customerId: string;
const NOW = new Date("2026-12-09T05:00:00Z");

async function makeJob(over: Record<string, unknown> = {}) {
  return prisma.job.create({ data: { organizationId: aId, customerId, title: "Wedding cards", quantity: 500, amount: "11800.00", paid: "5000.00", ...over } });
}
const render = async (jobId: string) => {
  const text: string[] = [];
  const r = await jobInvoicePdf(A, aId, jobId, { compress: false, onText: (t) => text.push(t), now: NOW });
  return { r, text: text.join("\n") };
};

beforeEach(async () => {
  await resetDb();
  const free = await prisma.plan.findFirstOrThrow();
  aId = (await prisma.organization.create({ data: { name: "Ravi Prints", address: "12 Main Road", city: "Hyderabad", state: "Telangana", gstin: "36AAAAA0000A1Z5", phone: "9000000001", planId: free.id } })).id;
  const bId = (await prisma.organization.create({ data: { name: "Other Unit" } })).id;
  A = tenantDb(aId);
  B = tenantDb(bId);
  customerId = (await prisma.customer.create({ data: { organizationId: aId, companyName: "Sharma Traders", mobile: "9876543210" } })).id;
});

describe("job invoice PDF", () => {
  it("prints the unit, customer, job, total, payments and balance due on an A4 PDF", async () => {
    const job = await makeJob();
    await prisma.jobPayment.create({ data: { organizationId: aId, jobId: job.id, amount: "3000.00", method: "upi", receivedAt: new Date("2026-12-01T00:00:00Z") } });
    const { r, text } = await render(job.id);
    expect(r!.pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(r!.file).toBe(`${invoiceNumber(job.id)}.pdf`);
    for (const s of ["Ravi Prints", "Invoice", invoiceNumber(job.id), "Sharma Traders", "Wedding cards", "Rs. 11,800.00", "upi", "Rs. 3,000.00", "Earlier payments", "Rs. 2,000.00", "Total received", "Rs. 5,000.00", "Balance due", "Rs. 6,800.00"]) {
      expect(text).toContain(s);
    }
    expect(text).not.toContain("Subtotal"); // no linked quotation: no tax breakdown is invented
  });

  it("the invoice number is stable per job and different between jobs", async () => {
    const a = await makeJob();
    const b = await makeJob({ title: "Flyers" });
    expect(invoiceNumber(a.id)).toBe(invoiceNumber(a.id));
    expect(invoiceNumber(a.id)).not.toBe(invoiceNumber(b.id));
    expect(invoiceNumber(a.id)).toMatch(/^INV-[A-Z0-9]{6}$/);
  });

  it("prints the GST split only when the linked quotation's total equals the job amount", async () => {
    const q = await prisma.quotation.create({ data: { organizationId: aId, customerId, status: "FINALISED", subtotal: "10000.00", taxAmount: "1800.00", total: "11800.00", itemsJson: { items: [], gstPercent: 18 } } });
    const matching = await makeJob({ quotationId: q.id });
    const t1 = (await render(matching.id)).text;
    expect(t1).toContain("GST 18%");
    expect(t1).toContain("Rs. 10,000.00");
    expect(t1).toContain("Rs. 1,800.00");
    const edited = await makeJob({ quotationId: q.id, amount: "9000.00" }); // job amount was changed after the quotation
    expect((await render(edited.id)).text).not.toContain("Subtotal");
  });

  it("another unit's payments and jobs never appear on this unit's invoice", async () => {
    const bId = (await prisma.organization.findFirstOrThrow({ where: { name: "Other Unit" } })).id;
    const bCustomer = await prisma.customer.create({ data: { organizationId: bId, companyName: "Secret Client" } });
    const bJob = await prisma.job.create({ data: { organizationId: bId, customerId: bCustomer.id, title: "Secret job", amount: "777.00", paid: "777.00" } });
    await prisma.jobPayment.create({ data: { organizationId: bId, jobId: bJob.id, amount: "777.00", method: "cash", receivedAt: NOW } });
    const job = await makeJob();
    const { text } = await render(job.id);
    for (const s of ["Secret", "777"]) expect(text).not.toContain(s);
    expect(await jobInvoicePdf(A, aId, bJob.id)).toBeNull(); // A cannot open B's job at all
  });

  it("a very long description is cut so the row stays on one page", async () => {
    const job = await makeJob({ description: "word ".repeat(2000) });
    const { r, text } = await render(job.id);
    expect(text).toContain("…");
    const pages = (r!.pdf.toString("latin1").match(/\/Type \/Page\b/g) ?? []).length;
    expect(pages).toBe(1);
  });

  it("payment lines add up to Total received: logged rows exceeding the job's paid total show an adjustment", async () => {
    const job = await makeJob({ paid: "1000.00" });
    await prisma.jobPayment.create({ data: { organizationId: aId, jobId: job.id, amount: "1500.00", receivedAt: NOW } });
    const { text } = await render(job.id);
    expect(text).toContain("Adjustment");
    expect(text).toContain("Rs. 500.00");
    expect(text).toContain("Rs. 1,000.00"); // total received
  });

  it("a fully paid job says Balance, not Balance due", async () => {
    const job = await makeJob({ paid: "11800.00" });
    const { text } = await render(job.id);
    expect(text).toContain("Balance");
    expect(text).not.toContain("Balance due");
  });

  it("refuses a job with no amount, and never finds another unit's job or a removed job", async () => {
    const noAmount = await makeJob({ amount: null });
    await expect(jobInvoicePdf(A, aId, noAmount.id)).rejects.toThrow(InvoiceError);
    const job = await makeJob();
    expect(await jobInvoicePdf(B, (await prisma.organization.findFirstOrThrow({ where: { name: "Other Unit" } })).id, job.id)).toBeNull();
    await prisma.job.update({ where: { id: job.id }, data: { deletedAt: new Date() } });
    expect(await jobInvoicePdf(A, aId, job.id)).toBeNull();
  });
});
