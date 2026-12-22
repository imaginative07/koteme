import { beforeEach, describe, expect, it } from "vitest";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { tenantDb } from "@/lib/tenancy/tenant-db";
import { quotationPdf } from "@/modules/quotations/document";
import { describeSpec, renderQuotationPdf, scriptRuns, specLines } from "@/modules/quotations/pdf";
import { roundUpRupee, totalsOf } from "@/modules/quotations/service";
import { checkAndLogQuotationEmail, EMAIL_LIMITS } from "@/modules/quotations/email-limits";
import { updateUnitProfile } from "@/modules/settings/unit-profile";
import { resetDb } from "../helpers";

let aId: string, bId: string, qid: string;
const doc = {
  version: 1,
  notes: "Delivery in 5 days",
  items: [{ title: "Brochure", total: 7395.08, parts: [{ label: "Main", spec: { product: "Brochures", quantity: 1000, itemSize: { kind: "standard", value: "1/16" }, printing: { kind: "offset", colors: 4, sides: "one", paper: { quality: "Art paper", gsm: 300 } } },
    result: { sheets: { size: "23X36", count: 375 }, lines: [{ key: "paper", label: "Paper", amount: 5095.08 }, { key: "offset", label: "Offset printing", amount: 2300 }], subtotal: 7395.08, serviceCharge: 0, total: 7395.08, totalRounded: 7395.08 }, error: null }] }],
};

async function setup(planFree: boolean) {
  await resetDb();
  const free = await prisma.plan.findFirstOrThrow();
  const plan = planFree ? free : await prisma.plan.create({ data: { code: "pro", name: "Pro", priceInr: new Prisma.Decimal(1), periodDays: 365, creditsPerMonth: 150, maxStaff: 3 } });
  aId = (await prisma.organization.create({ data: { name: "Asha Offset", planId: plan.id, termsText: "TERMS-MARKER 50% advance" } })).id;
  bId = (await prisma.organization.create({ data: { name: "Other unit" } })).id;
  const c = await prisma.customer.create({ data: { organizationId: aId, companyName: "Sharma Traders" } });
  qid = (await prisma.quotation.create({ data: { organizationId: aId, customerId: c.id, number: "Q-2026-00007", status: "FINALISED", finalisedAt: new Date(), subtotal: new Prisma.Decimal(7395.08), taxAmount: new Prisma.Decimal(0), total: new Prisma.Decimal(7395.08), itemsJson: doc } })).id;
}

describe("quotation PDF", () => {
  beforeEach(() => setup(false));
  it("renders a real PDF for the unit's quotation, and nothing for another unit", async () => {
    const r = await quotationPdf(tenantDb(aId), aId, qid);
    expect(r!.pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(r!.file).toBe("Q-2026-00007.pdf");
    expect(r!.pdf.length).toBeGreaterThan(1500);
    expect(await quotationPdf(tenantDb(bId), bId, qid)).toBeNull();
  });
  it("describes a spec without internal ids", () => {
    expect(describeSpec(doc.items[0].parts[0].spec)).toBe("Brochures · 1000 pcs · 1/16 sheet · offset 4 colour, one side, Art paper 300 GSM");
  });
});

describe("plan branding", () => {
  const textOf = async () => {
    const seen: string[] = [];
    await quotationPdf(tenantDb(aId), aId, qid, { onText: (t) => seen.push(t) });
    return seen.join("\n");
  };
  it("Free: no terms, 'Made with Koteme' footer; Pro: terms, no footer", async () => {
    await setup(true);
    const free = await textOf();
    expect(free).not.toContain("TERMS-MARKER");
    expect(free).toContain("Made with Koteme");
    await setup(false);
    const pro = await textOf();
    expect(pro).toContain("TERMS-MARKER");
    expect(pro).not.toContain("Made with Koteme");
    expect(pro).toContain("Sharma Traders");
    expect(pro).toContain("Quotation No.: Q-2026-00007");
  });
});

describe("unicode text and long quotations", () => {
  it("splits text into script runs (Devanagari, ₹, Latin)", () => {
    expect(scriptRuns("शर्मा प्रिंटर्स ₹500 Pune").map((r) => r.script)).toEqual(["dev", "latin"]);
    expect(scriptRuns("Café Ōsaka").map((r) => [r.script, r.text])).toEqual([["latin", "Café "], ["latinExt", "Ō"], ["latin", "saka"]]);
  });
  it("renders Devanagari, ₹ and many pages without error", async () => {
    const many = Array.from({ length: 80 }, (_, i) => ({ key: `l${i}`, label: `लाइन ${i} — line with a long description that may wrap`, amount: i * 10 }));
    const pdf = await renderQuotationPdf({
      unit: { name: "शर्मा प्रिंटर्स", termsText: "५०% अग्रिम ₹ advance" },
      showBranding: true,
      customer: { companyName: "मराठी ग्राहक" },
      quotation: {
        number: "Q-1", status: "FINALISED", revision: 1, date: new Date(), subtotal: 80, tax: 14.4, total: 94.4,
        doc: {
          version: 1, notes: "नोट ₹", gstPercent: 18,
          items: Array.from({ length: 80 }, (_, i) => ({ title: `आइटम ${i}`, total: 1, parts: [{ label: "Main", spec: { product: "Flyers", quantity: 100, lamination: { type: "Matt", bothSides: true } }, error: null, price: 1, result: { sheets: { size: "23X36", count: 1 }, lines: many.slice(0, 3), subtotal: 1, serviceCharge: 0, total: 1, totalRounded: 1 } }] })),
        },
      },
    });
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect((pdf.toString("latin1").match(/\/Type \/Page\b/g) ?? []).length).toBeGreaterThan(1);
    expect(pdf.toString("latin1")).toContain("NotoSansDevanagari");
    // Every page is A4 (210 × 297 mm = 595.28 × 841.89 pt) for printing.
    const boxes = new Set(pdf.toString("latin1").match(/\/MediaBox \[[^\]]*\]/g));
    expect([...boxes]).toEqual(["/MediaBox [0 0 595.28 841.89]"]);
  });
});

describe("legacy quotation layout", () => {
  it("prices round UP to the rupee per part (legacy ceil of the 2-decimal value); GST on the subtotal", () => {
    expect(roundUpRupee(10499.78)).toBe(10500);
    expect(roundUpRupee(10500)).toBe(10500);
    expect(roundUpRupee(10500.001)).toBe(10500); // below a paisa: legacy bcdiv truncates first
    expect(totalsOf(10500, 18)).toEqual({ subtotal: 10500, tax: 1890, total: 12390 });
    expect(totalsOf(10500)).toEqual({ subtotal: 10500, tax: 0, total: 10500 });
  });
  it("describes every choice like the old quotation, without prices", () => {
    const lines = specLines({
      product: "Brochures", quantity: 1000, pagesInItem: 12, itemSize: { kind: "standard", value: "1/16" },
      printing: { kind: "offset", sheetSize: "23X36", paper: { quality: "Art paper", gsm: 300 }, colors: 4, sides: "one", samePrinting: true },
      lamination: { type: "Matt Lamination", bothSides: true }, binding: { type: "Centre pin", size: "small" }, creasingLines: 2,
    });
    expect(lines).toEqual([
      "Brochures · 1/16 sheet · 12 pages",
      "Paper: Art paper 300 GSM (23X36)",
      "Printing: offset, 4 colour, one side",
      "Lamination: Matt Lamination, both sides",
      "Binding: Centre pin (small)",
      "Creasing / half cutting: 2 line(s)",
    ]);
    expect(specLines({ plotter: { size: "13X19", material: "Sticker" } })).toContain("Plotter / Shape cutting: Sticker, 13X19");
    expect(specLines({ lamination: { type: "Matt Lamination", kind: "Thermal", bothSides: false } })).toContain("Lamination: Matt Lamination, Thermal, one side");
  });
});

describe("unit profile", () => {
  beforeEach(() => setup(false));
  it("validates GSTIN and saves only allowed fields", async () => {
    await expect(updateUnitProfile(tenantDb(aId), aId, { name: "Asha", address: "", city: "", state: "", gstin: "BAD", termsText: "" })).rejects.toThrow(/GSTIN/);
    await expect(updateUnitProfile(tenantDb(aId), aId, { name: "Asha", address: "", city: "", state: "", gstin: "", phone: "call me", termsText: "" })).rejects.toThrow(/phone/);
    await updateUnitProfile(tenantDb(aId), aId, { name: "Asha Offset Printers", address: "1 MG Road", city: "Pune", state: "MH", gstin: "27abcde1234f1z5", phone: "+91 98765 43210", altPhone: "", termsText: "" });
    const saved = await prisma.organization.findUniqueOrThrow({ where: { id: aId } });
    expect([saved.phone, saved.altPhone]).toEqual(["+91 98765 43210", null]);
    expect(await prisma.organization.findUniqueOrThrow({ where: { id: aId } })).toMatchObject({ name: "Asha Offset Printers", gstin: "27ABCDE1234F1Z5", termsText: null });
  });
  it("cannot update another unit", async () => {
    await expect(updateUnitProfile(tenantDb(aId), bId, { name: "Hijack", address: "", city: "", state: "", gstin: "", termsText: "" })).rejects.toThrow();
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: bId } })).name).toBe("Other unit");
  });
});

describe("email limits (database-backed)", () => {
  beforeEach(() => setup(false));
  it("max 3 extra recipients per quotation per day; the customer's own email is not limited by that", async () => {
    const db = tenantDb(aId);
    const send = (to: string) => checkAndLogQuotationEmail(db, { quotationId: qid, to, customerEmail: "owner@cust.test", userId: "u" });
    for (const to of ["a@x.test", "b@x.test", "c@x.test", "A@x.test"]) await send(to); // A@ = a@ (case-insensitive)
    await expect(send("d@x.test")).rejects.toThrow(/3 other addresses/);
    await send("OWNER@cust.test");
    expect(await prisma.emailLog.count({ where: { organizationId: aId } })).toBe(5);
  });
  it("per-unit hourly limit, counted in the database", async () => {
    await prisma.emailLog.createMany({ data: Array.from({ length: EMAIL_LIMITS.perUnitHour }, () => ({ organizationId: aId, recipient: "x@x.test" })) });
    await expect(checkAndLogQuotationEmail(tenantDb(aId), { quotationId: qid, to: "x@x.test", customerEmail: "x@x.test", userId: "u" })).rejects.toThrow(/this hour/);
    await checkAndLogQuotationEmail(tenantDb(bId), { quotationId: "other", to: "x@x.test", customerEmail: null, userId: "u" }); // other unit unaffected
  });
});
