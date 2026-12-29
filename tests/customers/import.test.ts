import { beforeEach, describe, expect, it, vi } from "vitest";
import { strToU8, unzipSync, zipSync } from "fflate";
import { prisma } from "@/lib/db/prisma";
import { tenantDb } from "@/lib/tenancy/tenant-db";
import { buildXlsx } from "@/lib/xlsx";
import { checkCustomerImport, importCustomers } from "@/modules/customers/import";
import { MAX_IMPORT_ROWS, NO_HEADINGS, bestSheet, findHeaderRow, guessMapping, leftOutXlsx, readSheets, templateXlsx, toImportRows, tooBigToSend, type ImportRow } from "@/modules/customers/import-sheet";
import { createCustomer, customersCsv, deleteCustomer, listCustomers } from "@/modules/customers/service";
import { resetDb } from "../helpers";

const tenant = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("@/lib/auth/session", () => ({ requireTenantWith: async () => tenant.current }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
const { checkImportAction, importCustomersAction } = await import("../../app/(app)/customers/actions");

const row = (n: number, over: Partial<ImportRow> = {}): ImportRow => ({ row: n, companyName: `Shop ${n}`, contactPerson: "", mobile: "", taxNumber: "", email: "", address: "", ...over });
const csv = (text: string) => strToU8(text).buffer as ArrayBuffer;
const fieldsOf = (headings: string[], body?: string[][]) => Object.fromEntries(Object.entries(guessMapping(headings, body)).filter(([, v]) => v !== null).map(([k, v]) => [k, headings[v!]]));
/** Whole browser side: file → best sheet → headings → rows. */
async function open(name: string, bytes: ArrayBuffer) {
  const sheets = await readSheets(name, bytes);
  const { rows } = sheets[bestSheet(sheets)];
  const h = findHeaderRow(rows);
  return toImportRows(rows, h, guessMapping(rows[h], rows.slice(h + 1)));
}

describe("matching a person's own columns", () => {
  it.each([
    [["Party Name", "Contact", "Mob. No", "GSTIN", "Address"], { companyName: "Party Name", contactPerson: "Contact", mobile: "Mob. No", taxNumber: "GSTIN", address: "Address" }],
    [["Sr No", "Name", "Phone Number", "WhatsApp No.", "E-mail ID"], { companyName: "Name", mobile: "Phone Number", email: "E-mail ID" }],
    [["Company", "Name", "Contact No", "Company Address"], { companyName: "Company", contactPerson: "Name", mobile: "Contact No", address: "Company Address" }],
    [["Customer Mobile", "Customer Name", "Customer Email"], { companyName: "Customer Name", mobile: "Customer Mobile", email: "Customer Email" }],
    [["Company", "Contact person", "Mobile", "GST / TAX no", "Email", "Address", "Added on"], { companyName: "Company", contactPerson: "Contact person", mobile: "Mobile", taxNumber: "GST / TAX no", email: "Email", address: "Address" }],
    [["ग्राहक का नाम", "मोबाइल", "पता"], { companyName: "ग्राहक का नाम", mobile: "मोबाइल", address: "पता" }],
    [["Name", "Mobile / WhatsApp"], { companyName: "Name", mobile: "Mobile / WhatsApp" }],
    [["Name", "WhatsApp Number"], { companyName: "Name", mobile: "WhatsApp Number" }],
    [["Party", "GST %", "GST Amount", "Customer GST No"], { companyName: "Party", taxNumber: "Customer GST No" }],
    [["Name", "Tax ID", "PAN"], { companyName: "Name", taxNumber: "Tax ID" }],
    [["Item", "Qty", "Rate"], {}],
  ])("%j", (headings, expected) => expect(fieldsOf(headings)).toEqual(expected));

  it("“Contact” is a mobile when the column holds numbers", () => {
    expect(fieldsOf(["Name", "Contact"], [["A", "98765 43210"], ["B", "+91 9876543211"], ["C", ""]])).toEqual({ companyName: "Name", mobile: "Contact" });
    expect(fieldsOf(["Name", "Contact"], [["A", "Ravi"], ["B", "Asha"]])).toEqual({ companyName: "Name", contactPerson: "Contact" });
  });
});

describe("which column becomes the mobile", () => {
  const guess = (headings: string[], body: string[][]) => fieldsOf(headings, body);
  it("the WhatsApp column when “Phone” holds landlines or gaps, else the phone column", () => {
    const h = ["Name", "Phone", "WhatsApp No"];
    expect(guess(h, [["A", "022-23456789", "9876543210"], ["B", "", "+91 98765 43211"]]).mobile).toBe("WhatsApp No");
    expect(guess(h, [["A", "9876543210", "9876543210"], ["B", "9876543211", ""]]).mobile).toBe("Phone");
  });
  it("a “Contact” column of numbers is not taken for people when there is also a WhatsApp column", () => {
    expect(guess(["Name", "Contact", "WhatsApp"], [["A", "9876543210", ""], ["B", "9876543211", "9876543211"]])).toEqual({ companyName: "Name", mobile: "Contact" });
    expect(guess(["Name", "Contact", "WhatsApp"], [["A", "Ravi", "9876543210"]])).toEqual({ companyName: "Name", contactPerson: "Contact", mobile: "WhatsApp" });
  });
});

describe("reading files", () => {
  it("a full list with normal addresses can be sent; one with very long Hindi addresses must be split", () => {
    const list = (address: string) => Array.from({ length: MAX_IMPORT_ROWS }, (_, i) => row(i + 2, { companyName: "शर्मा ट्रेडर्स", mobile: "+91 98765 43210", taxNumber: "27ABCDE1234F1Z5", address }));
    expect(tooBigToSend(list("क".repeat(120)))).toBe(false);
    expect(tooBigToSend(list("क".repeat(300)))).toBe(true);
    expect(tooBigToSend(list("क".repeat(300)).slice(0, 1000))).toBe(false);
  });

  it("Excel: finds the right sheet and headings below a title, and keeps the file's own row numbers", async () => {
    const x = buildXlsx([
      { name: "Notes", widths: [10], rows: [["Remember to call"]] },
      { name: "A & B", widths: [10, 10], rows: [["My parties 2026"], [], ["Party", "Mobile No"], ["शर्मा <Traders>", "+91 98765 43210"], [], ["Verma", "9876543211"]] },
    ]);
    expect(await open("list.XLSX", x.buffer)).toMatchObject([
      { row: 4, companyName: "शर्मा <Traders>", mobile: "+91 98765 43210" },
      { row: 6, companyName: "Verma", mobile: "9876543211" },
    ]);
  });

  it("Excel: a mobile stored as a number keeps every digit", async () => {
    const files = unzipSync(buildXlsx([{ name: "S", widths: [], rows: [["x"]] }]));
    files["xl/worksheets/sheet1.xml"] = strToU8('<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Name</t></is></c><c r="B1" t="inlineStr"><is><t>Mobile</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>Asha</t></is></c><c r="B2"><v>9.1987654321E+11</v></c></row></sheetData></worksheet>');
    expect(await open("a.xlsx", zipSync(files).buffer)).toMatchObject([{ companyName: "Asha", mobile: "919876543210" }]);
  });

  it("CSV: quotes, blank rows, ; separators, Excel's Unicode text and old Windows letters", async () => {
    expect(await open("a.csv", csv('\uFEFFName,Address\r\n\r\n"Rao, Sons","Line 1\nLine 2"\r\n'))).toMatchObject([{ row: 3, companyName: "Rao, Sons", address: "Line 1\nLine 2" }]);
    expect(await open("a.csv", csv("Name;Mobile\nA1;9876543210\n"))).toMatchObject([{ companyName: "A1", mobile: "9876543210" }]);
    const utf16 = Buffer.from("\uFEFFName\tMobile\nशर्मा\t9876543210\n", "utf16le");
    expect(await open("a.txt", new Uint8Array(utf16).buffer)).toMatchObject([{ companyName: "शर्मा" }]);
    expect(await open("a.csv", new Uint8Array(Buffer.from("Name\nCafé\n", "latin1")).buffer)).toMatchObject([{ companyName: "Café" }]);
  });

  it("tabs win over the commas inside addresses", async () => {
    const lines = ["Name\tMobile\tAddress", ...Array.from({ length: 9 }, (_, i) => `Shop ${i}\t987654321${i}\t12, MG Road, Pune, MH`)];
    expect((await open("a.txt", csv(lines.join("\n"))))[0]).toMatchObject({ companyName: "Shop 0", mobile: "9876543210", address: "12, MG Road, Pune, MH" });
  });

  it("never takes a customer for the headings, and can read a sheet without headings", () => {
    const rows = [["Dealer", "City"], ["Asha", "Surat"], ["Verma Mobiles", "Pune"]];
    expect(findHeaderRow(rows)).toBe(0);
    expect(findHeaderRow([["My list"], [], ["Name"], ["Asha"]])).toBe(2);
    expect(toImportRows(rows.slice(1), NO_HEADINGS, { ...guessMapping([]), companyName: 0 }).map((r) => [r.row, r.companyName])).toEqual([[1, "Asha"], [2, "Verma Mobiles"]]);
  });

  it("says what is wrong with a file it cannot use", async () => {
    const big = new ArrayBuffer(5_000_001);
    await expect(readSheets("a.xls", csv("x"))).rejects.toThrow(/Save As/);
    await expect(readSheets("a.pdf", csv("x"))).rejects.toThrow(/Choose an Excel/);
    await expect(readSheets("a.xlsx", csv("not a zip"))).rejects.toThrow(/could not be read/);
    await expect(readSheets("a.csv", csv(" ,\n"))).rejects.toThrow(/empty/);
    await expect(readSheets("a.csv", big)).rejects.toThrow(/too large/);
  });

  it("our own format and the left-out file open again with every column matched", async () => {
    expect(await open("t.xlsx", templateXlsx().buffer)).toEqual([]);
    const sheets = await readSheets("t.xlsx", templateXlsx().buffer);
    expect(Object.values(guessMapping(sheets[bestSheet(sheets)].rows[0]))).toEqual([0, 1, 2, 3, 4, 5]);
    const left = row(2, { companyName: "=1+1", contactPerson: "C", mobile: "919876543210", taxNumber: "+91900", email: "x@", address: "Line 1\nLine 2 \u0001" });
    expect(await open("l.xlsx", leftOutXlsx([{ ...left, reason: "Email: bad." }]).buffer)).toEqual([{ ...left, address: "Line 1\nLine 2" }]);
  });
});

describe("checking and importing", () => {
  let A: ReturnType<typeof tenantDb>, B: ReturnType<typeof tenantDb>, aId: string;
  const statuses = async (rows: ImportRow[]) => (await checkCustomerImport(A, rows)).map((c) => c.status);
  const reason = async (over: Partial<ImportRow>) => (await checkCustomerImport(A, [row(2, over)]))[0].reason;

  beforeEach(async () => {
    await resetDb();
    aId = (await prisma.organization.create({ data: { name: "A" } })).id;
    A = tenantDb(aId);
    B = tenantDb((await prisma.organization.create({ data: { name: "B" } })).id);
  });

  it("adds ready rows to this unit with the same clean-up as the form, and says why others were left out", async () => {
    const r = await importCustomers(A, [
      row(2, { companyName: " Sharma Traders ", mobile: "+91 98765-43210", contactPerson: "N/A", email: "-", taxNumber: "NA" }),
      row(3, { companyName: "", mobile: "9876543211" }),
      row(5, { email: "nope" }),
    ], []);
    expect(r).toEqual({ added: 1, leftOut: [{ row: 3, status: "problem", reason: "No company / customer name." }, { row: 5, status: "problem", reason: "Email: Enter a valid email." }] });
    expect(await prisma.customer.findMany()).toMatchObject([{ organizationId: aId, companyName: "Sharma Traders", mobile: "+919876543210", contactPerson: null, email: null, taxNumber: null, whatsapp: null, deletedAt: null }]);
  });

  it("names Excel damage and wrong values", async () => {
    expect(await reason({ mobile: "9.87654E+09" })).toMatch(/Excel shortened/);
    expect(await reason({ mobile: "9876543210 / 9876543211" })).toMatch(/more than one number/);
    expect(await reason({ mobile: "022-2345678/79" })).toMatch(/more than one number/);
    expect(await reason({ mobile: "9876543210\n9876543211" })).toMatch(/more than one number/);
    await importCustomers(A, [row(2, { mobile: "9876543210.0", taxNumber: "27abcde1234f1z5" })], []);
    expect(await prisma.customer.findFirstOrThrow()).toMatchObject({ mobile: "9876543210", taxNumber: "27ABCDE1234F1Z5" });
    expect(await reason({ taxNumber: "9.87E+11" })).toMatch(/^GST \/ TAX no: Enter a valid/);
    expect(await reason({ mobile: "ask Ravi 9876543210" })).toMatch(/Mobile: enter only the number/);
    expect(await reason({ mobile: "12" })).toMatch(/Mobile: Enter a valid phone/);
    expect(await reason({ companyName: "????? ???" })).toMatch(/letters were lost/);
    expect(await reason({ companyName: "x".repeat(121) })).toBe("Name: too long.");
  });

  it("finds duplicates of saved customers and inside the file; only this unit's, and not removed ones", async () => {
    await createCustomer(A, { companyName: "Sharma Traders", mobile: "+919876543210" });
    const gone = await createCustomer(A, { companyName: "Gone Prints" });
    await deleteCustomer(A, gone.id);
    await createCustomer(B, { companyName: "Other Unit", mobile: "9000000009" });
    expect(await checkCustomerImport(A, [
      row(2, { companyName: "sharma  TRADERS" }),
      row(3, { mobile: "098765 43210" }),
      row(4, { companyName: "Gone Prints" }),
      row(5, { companyName: "Other Unit", mobile: "9000000009" }),
      row(6, { companyName: "other unit" }),
      row(7, { mobile: "90000 00009" }),
    ])).toEqual([
      { row: 2, status: "duplicate", reason: "Same name as a customer already in Koteme." },
      { row: 3, status: "duplicate", reason: "Same mobile as Sharma Traders, already in Koteme." },
      { row: 4, status: "ready", reason: "" },
      { row: 5, status: "ready", reason: "" },
      { row: 6, status: "duplicate", reason: "Same name as row 5." },
      { row: 7, status: "duplicate", reason: "Same mobile as row 5 (Other Unit)." },
    ]);
  });

  it("adds only the ticked duplicates, never a problem row, and never changes a saved customer", async () => {
    const saved = await createCustomer(A, { companyName: "Sharma Traders", mobile: "9876543210", address: "Pune" });
    const rows = [row(2, { companyName: "Sharma Traders", address: "Delhi" }), row(3, { mobile: "9876543210" }), row(4, { companyName: "" })];
    expect(await importCustomers(A, rows, [3, 4, 99])).toMatchObject({ added: 1, leftOut: [{ row: 2 }, { row: 4 }] });
    expect(await prisma.customer.findUniqueOrThrow({ where: { id: saved.id } })).toEqual(saved);
    expect((await listCustomers(A)).map((c) => c.companyName)).toEqual(["Sharma Traders", "Shop 3"]);
  });

  it("the same file twice adds nothing the second time; our own export comes back as duplicates", async () => {
    const rows = [row(2), row(3, { mobile: "+919876543210" })];
    expect(await importCustomers(A, rows, [])).toMatchObject({ added: 2 });
    expect(await importCustomers(A, rows, [])).toMatchObject({ added: 0 });
    const exported = await open("export.csv", csv(customersCsv(await listCustomers(A))));
    expect(exported[1].mobile).toBe("+919876543210");
    expect(await statuses(exported)).toEqual(["duplicate", "duplicate"]);
  });

  it("takes a full file, and refuses more rows or rows that are not ours", async () => {
    const full = Array.from({ length: MAX_IMPORT_ROWS }, (_, i) => row(i + 2));
    expect(await importCustomers(A, full, [])).toEqual({ added: MAX_IMPORT_ROWS, leftOut: [] });
    await expect(importCustomers(A, [...full, row(9999)], [])).rejects.toThrow(/At most 2000/);
    await expect(importCustomers(A, [], [])).rejects.toThrow(/no customers/);
    await expect(importCustomers(A, [{ row: 1 }], [])).rejects.toThrow(/could not be read/);
    expect(await prisma.customer.count()).toBe(MAX_IMPORT_ROWS);
  });

  it("needs the permission to add customers, and ignores a unit sent by the browser", async () => {
    tenant.current = { db: A, can: () => false };
    expect(await checkImportAction([row(2)])).toHaveProperty("error");
    expect(await importCustomersAction([row(2)], [])).toHaveProperty("error");
    expect(await prisma.customer.count()).toBe(0);
    tenant.current = { db: A, can: (k: string) => k === "customers.edit" };
    const bId = (await prisma.organization.findFirstOrThrow({ where: { name: "B" } })).id;
    expect(await importCustomersAction([{ ...row(2), organizationId: bId } as ImportRow], [])).toMatchObject({ added: 1 });
    expect((await prisma.customer.findFirstOrThrow()).organizationId).toBe(aId);
  });
});
