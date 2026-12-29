import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { tenantDb } from "@/lib/tenancy/tenant-db";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ProductionDetails } from "@/components/jobs/production-details";
import { JobCardError, jobCardForJob, jobCardForQuotation, jobCardQuotation } from "@/modules/jobs/job-card";
import { productionOf } from "@/modules/jobs/production";
import { computeItem } from "@/modules/pricing/compute";
import type { QuotationDoc } from "@/modules/quotations/service";
import { listsForLegacyUser } from "../pricing/legacy-harness";
import { resetDb } from "../helpers";

const session = { can: {} as Record<string, boolean>, db: null as unknown, org: "" };
vi.mock("@/lib/auth/session", () => ({ requireTenantWith: async () => ({ db: session.db, organization: { id: session.org }, user: { id: "u1" }, can: (k: string) => !!session.can[k] }) }));

const spec = {
  product: "Brochures", quantity: 5000, pagesInItem: 16, itemSize: { kind: "standard", value: "1/8" },
  printing: { kind: "offset", sheetSize: "23X36", paper: { quality: "Art paper", gsm: 130 }, pressSize: "18X23", colors: 4, sides: "both", samePrinting: false },
  lamination: { type: "Matt Lamination", kind: "Thermal", bothSides: true },
  goldFoil: { type: "Regular", bothSides: false, width: 4, height: 3, quantity: 3000 },
  punching: { size: "Medium", dieCharges: 7777, quantity: 2500 },
  embossing: { dyeCharges: 6666 }, creasingLines: 2, grinding: true,
  extras: { designing: 5555 }, serviceCharge: { kind: "rupees", value: 4444 },
};
const money = [7777, 6666, 5555, 4444, 98765, 91234];
const doc = (parts: unknown[], more = {}) => ({ version: 1, items: [{ title: "Annual report", total: 98765, parts }], ...more }) as unknown as QuotationDoc;
const part = { label: "Main", spec, error: null, price: 98765, result: { sheets: { size: "23X36", count: 5000 }, lines: [{ key: "paper", label: "Paper (Art paper, 130 GSM, 5000 × 23X36)", amount: 91234 }, { key: "offset", label: "Offset", amount: 91234, detail: { sets: 2, eachSetImpressions: 10000 } }, { key: "punching", label: "Punching (Medium, incl. die ₹7777)", amount: 91234 }], subtotal: 91234, serviceCharge: 4444, total: 98765, totalRounded: 98765 } };
const rows = (p: unknown) => Object.fromEntries(productionOf(doc([p])).parts[0].rows.map((r) => [r.label, r.value]));

describe("production details of a quotation", () => {
  it("lists everything the press needs", () => {
    expect(rows(part)).toEqual({
      Product: "Brochures", Size: "1/8 of the sheet", Pages: "16", Paper: "Art paper, 130 GSM", "Paper sheet": "23X36, 5,000 sheets (wastage not added)",
      Printing: "Offset, 4 colours", "Press size": "18X23", Sides: "Both sides (back to back)", Sets: "Different printing, 2 sets, 10,000 impressions per set",
      Lamination: "Matt Lamination, Thermal, both sides", Foiling: "Regular, one side, 4 × 3 inch, 3,000 pcs", "Creasing / half cutting": "2 lines",
      Punching: "Medium, 2,500 pcs", Embossing: "Yes", Grinding: "Yes", Designing: "Included",
    });
  });
  it("does not state colours for metpet: the form never asks them", () => {
    expect(rows({ ...part, spec: { ...spec, printing: { ...spec.printing, metpet: true } } }).Printing).toBe("Metpet offset");
  });
  it("matches what the pricing engine stores, for offset", () => {
    const base = { ...spec, goldFoil: undefined, punching: undefined, embossing: undefined, grinding: undefined, extras: {}, lamination: undefined, creasingLines: undefined };
    const result = computeItem(listsForLegacyUser(3), base);
    const r = rows({ label: "Main", spec: base, result, error: null });
    expect(r["Paper sheet"]).toBe(`23X36, ${result.sheets.count.toLocaleString("en-IN")} sheets (wastage not added)`);
    expect(r.Sets).toMatch(/^Different printing, \d+ sets?, [\d,]+ impressions per set$/);
  });
  it("digital: the paper sheet and the printing sheet are different sheets", () => {
    const digital = { label: "Main", spec: { product: "Cards", quantity: 100, printing: { kind: "digital", sheetSize: "13X19", item: "Only Printing", sides: "one", paper: { sheetSize: "23X36", quality: "Art paper", gsm: 300 } } }, error: null, result: { sheets: { size: "13X19", count: 10 }, lines: [{ key: "paper", label: "Paper (Art paper, 300 GSM, 4 × 23X36)", amount: 1 }] } };
    expect(rows(digital)).toMatchObject({ "Paper sheet": "23X36, 4 sheets (wastage not added)", Printing: "Digital, Only Printing", "Printing sheet": "13X19, 10 sheets (wastage not added)", Sides: "One side" });
  });
  it("no printing, an old import and an empty spec", () => {
    expect(rows({ label: "Main", spec: { product: "Flyers", printing: { kind: "none", sheetSize: "23X36" } }, result: null })).toEqual({ Product: "Flyers", Paper: "Not in the quotation", "Paper sheet": "23X36", Printing: "No printing" });
    expect(rows({ label: "Main", spec, result: null, legacyDescription: ["Selected Item: Books", "Binding Type: Perfect: strong", "loose"], legacyNotes: ["note"] })).toEqual({ "Selected Item": "Books", "Binding Type": "Perfect: strong", Details: "loose", Punching: "Medium, 2,500 pcs" });
    // Imported results have one "legacy" line; the old app's sheet count is kept beside it.
    const imported = { label: "Main", spec: null, legacyDescription: ["Selected Item: Books"], result: { sheets: { size: "23X36", count: 1250 }, lines: [{ key: "legacy", label: "Old total", amount: 98765 }] } };
    expect(rows(imported)).toEqual({ "Selected Item": "Books", Sheet: "23X36, 1,250 sheets (wastage not added)" });
    expect(() => rows({ label: "Main", spec: null, result: null })).not.toThrow();
    expect(productionOf(null)).toEqual({ parts: [], extras: [] });
  });
});

describe("job card PDF", () => {
  let A: ReturnType<typeof tenantDb>, B: ReturnType<typeof tenantDb>, aId: string, bId: string, customerId: string;
  const quote = (over = {}) =>
    prisma.quotation.create({ data: { organizationId: aId, customerId, number: "Q-2026-00007", status: "FINALISED", subtotal: "98765.00", taxAmount: "0", total: "98765.00", itemsJson: doc([part], { notes: "Pay 91234 first", extraRows: [{ description: "Delivery to site", quantity: 2, amount: 91234 }] }) as object, ...over } });
  const job = (over = {}) =>
    prisma.job.create({ data: { organizationId: aId, customerId, title: "Report 2026", description: "Deliver in boxes of 100", quantity: 5000, amount: "98765.00", paid: "91234.00", orderDate: new Date("2026-12-30"), deliveryDate: new Date("2027-01-05"), ...over } });
  const textOf = async (f: typeof jobCardForJob, id: string) => {
    const text: string[] = [];
    const r = await f(A, aId, id, { onText: (t) => text.push(t), now: new Date("2026-12-30T05:00:00Z") });
    return { r, text: text.join("\n") };
  };

  beforeEach(async () => {
    await resetDb();
    aId = (await prisma.organization.create({ data: { name: "Ravi Prints" } })).id;
    bId = (await prisma.organization.create({ data: { name: "Other Unit" } })).id;
    A = tenantDb(aId);
    B = tenantDb(bId);
    customerId = (await prisma.customer.create({ data: { organizationId: aId, companyName: "Sharma Traders", mobile: "9876543210", email: "s@sharma.test" } })).id;
    Object.assign(session, { db: A, org: aId, can: {} });
  });

  it("from a job: dates, details, notes and remarks, but no price and no contact details", async () => {
    const q = await quote();
    const { r, text } = await textOf(jobCardForJob, (await job({ quotationId: q.id })).id);
    expect(r!.pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(r!.file).toMatch(/^Job-card-JOB-[A-Z0-9]{6}\.pdf$/);
    for (const s of ["JOB CARD", "Ravi Prints", "Q-2026-00007", "Sharma Traders", "Report 2026", "Order date: 30 Dec 2026", "Delivery date: 05 Jan 2027", "1. Annual report | 5,000 pcs", "Press size: 18X23", "Delivery to site × 2", "Deliver in boxes of 100", "Remarks"]) expect(text).toContain(s);
    const plain = text.replace(/,/g, "");
    for (const m of money) expect(plain).not.toContain(String(m));
    expect(text).not.toMatch(/₹|Rs\.|9876543210|sharma\.test/);
  });
  it("from a quotation, only when it is finalised", async () => {
    const q = await quote({ revision: 2 });
    const { r, text } = await textOf(jobCardForQuotation, q.id);
    expect(r!.file).toBe("Job-card-Q-2026-00007-Rev-2.pdf");
    expect(text).toContain("Job: Annual report");
    expect(text).toContain("Delivery date: Not set");
    for (const m of money) expect(text.replace(/,/g, "")).not.toContain(String(m));
    await prisma.quotation.update({ where: { id: q.id }, data: { status: "CANCELLED" } });
    await expect(jobCardForQuotation(A, aId, q.id)).rejects.toThrow(JobCardError);
  });
  it("warns when the job's quotation was cancelled; works without a quotation", async () => {
    const q = await quote({ status: "CANCELLED" });
    expect((await textOf(jobCardForJob, (await job({ quotationId: q.id })).id)).text).toContain("This quotation is cancelled");
    expect((await textOf(jobCardForJob, (await job()).id)).text).toContain("Deliver in boxes of 100");
  });
  it("the section on the job page shows the same details, without prices", async () => {
    const q = await quote();
    const html = renderToStaticMarkup(createElement(ProductionDetails, { quotation: (await jobCardQuotation(A, q.id))! }));
    for (const s of ["Production details", "Q-2026-00007", "Annual report · 5,000 pcs", "18X23", "Delivery to site × 2"]) expect(html).toContain(s);
    for (const m of money) expect(html.replace(/,/g, "")).not.toContain(String(m));
    expect(html).not.toMatch(/₹|Rs\./);
    expect(await jobCardQuotation(B, q.id)).toBeNull();
  });
  it("long jobs run over several pages", async () => {
    const q = await quote({ itemsJson: doc(Array.from({ length: 12 }, () => part)) as object });
    expect((await textOf(jobCardForJob, (await job({ quotationId: q.id, description: "लंबा विवरण ".repeat(600) })).id)).text).toMatch(/Page 5 of \d+/);
  });
  it("another unit gets nothing, also with its own id", async () => {
    const q = await quote();
    const j = await job({ quotationId: q.id });
    expect(await jobCardForJob(B, bId, j.id)).toBeNull();
    expect(await jobCardForQuotation(B, bId, q.id)).toBeNull();
    expect(await jobCardForJob(A, aId, (await job({ deletedAt: new Date() })).id)).toBeNull();
  });
  it("routes: Production staff open a job's card, but not the one on the quotation", async () => {
    const q = await quote();
    const j = await job({ quotationId: q.id });
    const jobs = await import("../../app/(app)/jobs/[id]/job-card/route");
    const quotations = await import("../../app/(app)/quotations/[id]/job-card/route");
    const get = async (r: typeof jobs, id: string) => (await r.GET(new Request("http://x"), { params: Promise.resolve({ id }) })).status;
    expect(await get(jobs, j.id)).toBe(403);
    session.can = { "jobs.view": true };
    expect([await get(jobs, j.id), await get(jobs, "nope"), await get(quotations, q.id)]).toEqual([200, 404, 403]);
    session.can = { "quotations.view": true };
    expect([await get(quotations, q.id), await get(jobs, j.id)]).toEqual([200, 403]);
    await prisma.quotation.update({ where: { id: q.id }, data: { status: "CANCELLED" } });
    expect(await get(quotations, q.id)).toBe(422);
  });
});
