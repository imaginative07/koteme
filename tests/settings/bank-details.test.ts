import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { tenantDb } from "@/lib/tenancy/tenant-db";
import { quotationPdf } from "@/modules/quotations/document";
import PDFDocument from "pdfkit";
import { registerFonts } from "@/modules/pdf/fonts";
import { renderQuotationPdf, scriptOf } from "@/modules/quotations/pdf";
import { PRINTABLE, bankLines, updateBankDetails } from "@/modules/settings/bank-details";
import { updateUnitProfile } from "@/modules/settings/unit-profile";
import { resetDb } from "../helpers";

const tenant = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock("@/lib/auth/session", () => ({ requireTenant: async () => tenant.current, requireTenantWith: async () => tenant.current }));
vi.mock("@/lib/auth/auth", () => ({ signOut: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
const { saveBankDetailsAction } = await import("../../app/(app)/settings/actions");

const empty = { bankAccountName: "", bankName: "", bankAccountNumber: "", bankIfsc: "", bankBranch: "", upiId: "" };
const full = { bankAccountName: "Asha Offset", bankName: "State Bank of India", bankAccountNumber: "1234 5678-9012", bankIfsc: "sbin0001234", bankBranch: "MG Road", upiId: "asha@okbank" };
const saved = { ...full, bankAccountNumber: "123456789012", bankIfsc: "SBIN0001234" };
const none = Object.fromEntries(Object.keys(empty).map((k) => [k, null]));

let aId: string, bId: string;
const row = (id: string) => prisma.organization.findUniqueOrThrow({ where: { id } });

beforeEach(async () => {
  await resetDb();
  aId = (await prisma.organization.create({ data: { name: "Asha Offset" } })).id; // no plan: nothing about bank details depends on it
  bId = (await prisma.organization.create({ data: { name: "Other unit" } })).id;
});

describe("saving bank details", () => {
  it("tidies the numbers, saves, and clears when everything is emptied", async () => {
    await updateBankDetails(tenantDb(aId), aId, full);
    expect(await row(aId)).toMatchObject(saved);
    expect(await row(bId)).toMatchObject(none);
    await updateBankDetails(tenantDb(aId), aId, empty);
    expect(await row(aId)).toMatchObject(none);
  });
  it("refuses wrong or half-filled details and keeps the saved ones", async () => {
    const db = tenantDb(aId);
    await updateBankDetails(db, aId, full);
    const cases: [object, RegExp][] = [
      [{ bankAccountNumber: "12345678" }, /9 to 18 digits/],
      [{ bankAccountNumber: "12345678901A" }, /9 to 18 digits/],
      [{ bankIfsc: "SBINO001234" }, /IFSC should/],
      [{ bankIfsc: "" }, /Enter the IFSC/],
      [{ bankAccountNumber: "" }, /Enter the account number/],
      [{ upiId: "asha.bank" }, /UPI ID/],
      [{ bankName: "x".repeat(121) }, /Bank name/],
      [{ bankAccountName: "આશા ઓફસેટ" }, /Account holder name: use English/],
      [{ bankBranch: "MG Road 🙂" }, /Branch: use English/],
    ];
    for (const [change, message] of cases) await expect(updateBankDetails(db, aId, { ...full, ...change })).rejects.toThrow(message);
    await expect(updateBankDetails(db, aId, { ...empty, bankName: "SBI" })).rejects.toThrow(/Enter the account number/);
    expect(await row(aId)).toMatchObject(saved);
    await updateBankDetails(db, aId, { ...empty, upiId: "9876543210@ybl" }); // UPI alone is fine
    expect(bankLines(await row(aId))).toEqual(["UPI ID: 9876543210@ybl"]);
  });
  it("cannot change another unit", async () => {
    await expect(updateBankDetails(tenantDb(aId), bId, full)).rejects.toThrow();
    expect(await row(bId)).toMatchObject(none);
  });
});

describe("who may change them", () => {
  const form = () => Object.entries(full).reduce((f, [k, v]) => (f.set(k, v), f), new FormData());
  const as = (role: string) => (tenant.current = { db: tenantDb(aId), organization: { id: aId }, role, can: () => true });
  it("the owner can; staff cannot, even with every permission", async () => {
    as("STAFF");
    expect(await saveBankDetailsAction(undefined, form())).toEqual({ error: "Only the unit owner can change the bank details." });
    expect(await row(aId)).toMatchObject(none);
    as("OWNER");
    expect(await saveBankDetailsAction(undefined, form())).toEqual({ message: "Bank details saved." });
    expect(await row(aId)).toMatchObject(saved);
  });
  it("the unit details form, which staff may use, ignores bank fields", async () => {
    await updateUnitProfile(tenantDb(aId), aId, { name: "Asha", address: "", city: "", state: "", gstin: "", termsText: "", ...full });
    expect(await row(aId)).toMatchObject({ name: "Asha", ...none });
  });
});

describe("on the quotation PDF", () => {
  it("every character the names may contain exists in the PDF fonts", () => {
    const doc = new PDFDocument();
    registerFonts(doc);
    const missing: string[] = [];
    for (let c = 0x20; c <= 0xffff; c++) {
      const ch = String.fromCharCode(c);
      if (!PRINTABLE.test(ch)) continue;
      doc.font(`${scriptOf(ch)}-400`);
      const font = (doc as unknown as { _font: { font: { hasGlyphForCodePoint(c: number): boolean } } })._font.font;
      if (!font.hasGlyphForCodePoint(c)) missing.push(c.toString(16));
    }
    expect(missing).toEqual([]);
  });
  it("prints the saved details without a paid plan, and no heading when there are none", async () => {
    const q = await prisma.quotation.create({ data: { organizationId: aId, subtotal: 100, taxAmount: 0, total: 100, itemsJson: { version: 1, items: [], extraRows: [{ description: "Labels", amount: 100 }] } } as never });
    const print = async () => {
      const seen: string[] = [];
      await quotationPdf(tenantDb(aId), aId, q.id, { onText: (t) => seen.push(t) });
      return seen;
    };
    expect(await print()).not.toContain("BANK DETAILS");
    await updateBankDetails(tenantDb(aId), aId, full);
    const seen = await print();
    expect(seen.slice(seen.indexOf("BANK DETAILS"), seen.indexOf("BANK DETAILS") + 6)).toEqual([
      "BANK DETAILS", "Account name: Asha Offset", "Bank: State Bank of India, MG Road", "Account no.: 123456789012", "IFSC: SBIN0001234", "UPI ID: asha@okbank",
    ]);
  });
  it("prints every line and the signatures however full the page is", async () => {
    for (let n = 0; n <= 16; n++) {
      const seen: string[] = [];
      await renderQuotationPdf({
        unit: { name: "Asha Offset", bankLines: bankLines(saved), termsText: "a\nb\nc" }, showBranding: true, customer: null,
        quotation: { number: "Q-1", status: "FINALISED", revision: 1, date: new Date(), subtotal: 0, tax: 0, total: 0, doc: { version: 1, items: [], gstPercent: 18, extraRows: Array.from({ length: n }, (_, i) => ({ description: `Row ${i}`, amount: 10 })) } as never },
      }, { onText: (t) => seen.push(t) });
      expect(seen).toEqual(expect.arrayContaining([...bankLines(saved), "Authorised signatory,"]));
    }
  });
});
