import { beforeEach, describe, expect, it } from "vitest";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { tenantDb } from "@/lib/tenancy/tenant-db";
import { quotationPdf } from "@/modules/quotations/document";
import { describeSpec, renderQuotationPdf, scriptRuns, specLines, termLines } from "@/modules/quotations/pdf";
import { fontFile } from "@/modules/pdf/fonts";
import { amountInWords } from "@/modules/quotations/amount-in-words";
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
  const c = await prisma.customer.create({ data: { organizationId: aId, companyName: "Sharma Traders", contactPerson: "Ayub", address: "Hyderabad", mobile: "+919812345678" } });
  const author = await prisma.user.create({ data: { name: "Ravi", email: "ravi@asha.test" } });
  qid = (await prisma.quotation.create({ data: { organizationId: aId, createdById: author.id, customerId: c.id, number: "Q-2026-00007", status: "FINALISED", finalisedAt: new Date(), subtotal: new Prisma.Decimal(7395.08), taxAmount: new Prisma.Decimal(0), total: new Prisma.Decimal(7395.08), itemsJson: doc } })).id;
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
    expect(pro).toContain("Hyderabad");
    expect(pro).toContain("+919812345678");
    expect(pro).not.toMatch(/Attn|Ayub/); // the contact person is not printed (owner rule)
    expect(pro).toContain("Quotation no.: Q-2026-00007");
    expect(pro).toContain("7,396.00"); // 7395.08 rounded up to the rupee
    expect(pro).toContain("Rupees Seven Thousand Three Hundred Ninety-Six Only");
    expect(pro).toContain("Prepared by: Ravi");
  });
});

describe("unicode text and long quotations", () => {
  it("splits text into script runs (Devanagari, ₹, Latin)", () => {
    expect(scriptRuns("शर्मा प्रिंटर्स ₹500 Pune").map((r) => r.script)).toEqual(["dev", "latin"]);
    expect(scriptRuns("Café Ōsaka").map((r) => [r.script, r.text])).toEqual([["latin", "Café "], ["latinExt", "Ō"], ["latin", "saka"]]);
  });
  it("gives every character to a font file that has it (punctuation after Hindi or ₹ too)", async () => {
    const fontkit = (await import("fontkit" as string)) as { create(f: Buffer): { hasGlyphForCodePoint(c: number): boolean } };
    const text = `Total (₹) शर्मा, "प्रिंटर्स" (पुणे). हिंदी: क/ख - १! Ōsaka, (Ō) · — 50% | #?`;
    for (const w of [400, 700] as const) {
      for (const r of scriptRuns(text)) {
        const font = fontkit.create(fontFile(`${r.script}-${w}`));
        expect([...r.text].filter((c) => !font.hasGlyphForCodePoint(c.codePointAt(0)!)), `${r.script} "${r.text}"`).toEqual([]);
      }
    }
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

describe("new layout", () => {
  const render = async (doc: object, showBranding = true, termsText?: string) => {
    const seen: string[] = [];
    const pdf = await renderQuotationPdf({
      unit: { name: "Asha Offset", termsText }, showBranding, customer: null,
      quotation: { number: "Q-1", status: "FINALISED", revision: 2, date: new Date("2026-12-22T20:00:00Z"), subtotal: 0, tax: 0, total: 0, doc: { version: 1, items: [], ...doc } as never },
    }, { onText: (t) => seen.push(t) });
    return { seen, pages: (pdf.toString("latin1").match(/\/Type \/Page\b/g) ?? []).length };
  };
  it("totals the printed rows with GST, and prints the extra rows' typed price", async () => {
    const { seen, pages } = await render({ gstPercent: 18, extraRows: [{ description: "Labels", quantity: 1000, amount: 125 }, { description: "Delivery", amount: 250 }] });
    expect(seen).toEqual(expect.arrayContaining(["0.125", "125.00", "250.00", "375.00", "GST (18%)", "67.50", "442.50", "Quotation no.: Q-1 Rev 2", "Date: 23 Dec 2026"]));
    expect(pages).toBe(1);
  });
  it("puts the signatures under the totals instead of alone on a new page", async () => {
    const { seen, pages } = await render({ gstPercent: 18, extraRows: Array.from({ length: 11 }, (_, i) => ({ description: `Row ${i}`, amount: 10 })) }, true, "a\nb\nc\nd\ne\nf");
    expect(seen).toContain("Authorised signatory,");
    expect(pages).toBe(1);
  });
  it("ends an item longer than a page, an unbroken word and long terms on more pages", async () => {
    const part = { label: "Main", spec: {}, result: null, error: "x", price: null, legacyDescription: Array.from({ length: 150 }, (_, i) => `Line ${i}`) };
    const { seen, pages } = await render({ items: [{ title: "W".repeat(120), total: null, parts: [part] }], notes: "N".repeat(2000) }, true, Array.from({ length: 90 }, (_, i) => `Term ${i}`).join("\n"));
    expect(pages).toBeGreaterThan(3);
    expect(seen).toContain(`Thank you for your business | Page ${pages} of ${pages}`);
  });
  it("numbers terms once, keeping amounts and percentages", () => {
    expect(termLines("1. Valid 14 days\n\n2) 50% advance\n- Freight extra\n1.5% interest\n50 sheets free")).toEqual(["Valid 14 days", "50% advance", "Freight extra", "1.5% interest", "50 sheets free"]);
  });
  it("writes amounts in Indian words", () => {
    expect(amountInWords(115463)).toBe("Rupees One Lakh Fifteen Thousand Four Hundred Sixty-Three Only");
    expect(amountInWords(8727.28)).toBe("Rupees Eight Thousand Seven Hundred Twenty-Seven and Twenty-Eight Paise Only");
    expect(amountInWords(1_250_00_00_019)).toBe("Rupees One Thousand Two Hundred Fifty Crore Nineteen Only");
    expect(amountInWords(0)).toBe("Rupees Zero Only");
    expect(amountInWords(0.999)).toBe("Rupees One Only");
  });
});

describe("legacy quotation prices and descriptions", () => {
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
    const unprinted = { product: "Flyers", quantity: 10, printing: { kind: "none", sheetSize: "23X36", paper: { quality: "Art paper", gsm: 130 } } };
    expect(specLines(unprinted)).toEqual(["Flyers", "Paper: Art paper 130 GSM (23X36)"]);
    expect(describeSpec(unprinted)).toBe("Flyers · 10 pcs · no printing, Art paper 130 GSM");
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
