import { describe, expect, it } from "vitest";
import { diffDraft } from "@/components/quotations/draft-state";
import { customerLines, itemText } from "@/modules/quotations/customer-lines";
import { renderQuotationPdf } from "@/modules/quotations/pdf";

const offset = { kind: "offset", sheetSize: "23X36", pressSize: "18X23", paper: { quality: "Art paper", gsm: 130 }, colors: 4, sides: "both", samePrinting: false, metpet: false };
const full = {
  product: "Brochures", quantity: 1000, pagesInItem: 16, itemSize: { kind: "standard", value: "1/8" }, printing: offset,
  lamination: { type: "Matt Lamination", kind: "Thermal", bothSides: false }, coating: { type: "Full UV Coating", bothSides: true }, specialEffect: { type: "Spot UV", bothSides: false },
  goldFoil: { type: "Digital", bothSides: false, width: 4, height: 3, quantity: 500 }, embossing: { dyeCharges: 900 },
  punching: { size: "Small", dieCharges: 800, quantity: 1000 }, binding: { type: "Center pinning", size: "small" }, creasingLines: 2, grinding: true,
  pasting: { table: "paper_bag_pasting", cardQuality: "SBS 300", size: "Large", rope: "Cotton" }, extras: { designing: 700 },
};

describe("what the customer reads (owner 2026-12-30)", () => {
  it("plain words, without press and sheet details", () => {
    expect(customerLines(full, "Annual report")).toEqual([
      "Brochures, 16 pages",
      "Size: 1/8 sheet",
      "Paper: Art paper, 130 GSM",
      "Printing: Offset, full colour, both sides",
      "Finish: Matt lamination on one side, full UV coating on both sides, spot UV on one side, digital foiling 4 × 3 inch on one side, embossing, cut to shape",
      "Binding: Center pinning",
      "Rope: Cotton",
    ]);
    expect(customerLines(full).join("\n")).not.toMatch(/23X36|18X23|thermal|different|creas|grind|SBS|500|small|₹|[789]00/i);
  });
  it("does not repeat a product that is also the item name", () => {
    expect(customerLines({ ...full, pagesInItem: 1 }, "brochures ")[0]).toBe("Size: 1/8 sheet");
    expect(customerLines(full, "Brochures")[0]).toBe("16 pages");
  });
  it("own size, colours, digital, no printing, half cut", () => {
    const lines = (over: object) => customerLines({ product: "Cards", itemSize: { kind: "custom", width: 90, height: 55, unit: "mm" }, printing: offset, ...over }, "Cards");
    expect(lines({})).toEqual(["Size: 90 × 55 mm", "Paper: Art paper, 130 GSM", "Printing: Offset, full colour, both sides"]);
    expect(lines({ printing: { ...offset, colors: 1, sides: "one" } })).toContain("Printing: Offset, single colour, one side");
    expect(lines({ printing: { ...offset, colors: 2 } })).toContain("Printing: Offset, 2 colours, both sides");
    expect(lines({ printing: { ...offset, colors: 4, metpet: true } })).toContain("Printing: Offset, both sides");
    expect(lines({ printing: { kind: "digital", item: "Sticker", sheetSize: "13X19", sides: "one" } })).toEqual(["Size: 90 × 55 mm", "Material: Sticker", "Printing: Digital, one side"]);
    expect(lines({ printing: { kind: "digital", item: "Sticker", sides: "one", paper: { quality: "Art paper", gsm: 130 } } })).toEqual(["Size: 90 × 55 mm", "Paper: Art paper, 130 GSM", "Material: Sticker", "Printing: Digital, one side"]);
    expect(lines({ printing: { kind: "digital", item: "Only Printing", sides: "one" } })).toEqual(["Size: 90 × 55 mm", "Printing: Digital, one side"]);
    expect(lines({ printing: { kind: "none", sheetSize: "23X36" }, punching: { size: "Small", halfCut: true } })).toEqual(["Size: 90 × 55 mm"]);
  });
  it("names the foiling type; one saved without a type is Regular", () => {
    expect(customerLines({ goldFoil: { bothSides: false, width: 5, height: 2 } })).toEqual(["Finish: Regular foiling 5 × 2 inch on one side"]);
  });
  it("fills the description box for the whole item, naming the parts when there are several", () => {
    const spec = { product: "Cards", printing: offset };
    const lines = ["Paper: Art paper, 130 GSM", "Printing: Offset, full colour, both sides"];
    expect(itemText([{ label: "Main", spec }], "Cards")).toBe(lines.join("\n"));
    expect(itemText([{ label: "Inner", spec }, { label: "Cover", spec }], "Cards")).toBe(["Inner:", ...lines, "Cover:", ...lines].join("\n"));
    expect(itemText([{ label: "Inner", spec: {} }, { label: "Cover", spec: {} }])).toBe("");
  });
  it("copes with an empty spec", () => {
    for (const s of [null, undefined, {}, { itemSize: {}, printing: {}, lamination: {} }]) expect(customerLines(s)).toEqual([]);
  });
});

describe("the item on the PDF", () => {
  const part = (over = {}) => ({ label: "Main", spec: full, error: null, price: 5000, result: { total: 5000 }, ...over });
  const item = async (i: object) => {
    const seen: string[] = [];
    await renderQuotationPdf({
      unit: { name: "Asha Offset" }, showBranding: true, customer: null,
      quotation: { number: "Q-1", status: "FINALISED", revision: 1, date: new Date(), subtotal: 0, tax: 0, total: 0, doc: { version: 1, items: [{ title: "Report", total: 1, parts: [part()], ...i }] } as never },
    }, { onText: (t) => seen.push(t) });
    return seen.filter((t) => t.startsWith("Report") || t.startsWith("Cover"));
  };
  const auto = customerLines(full).join("\n");
  it("prints the automatic lines, or the unit's own words when there are any", async () => {
    expect(await item({})).toEqual([`Report\n${auto}`]);
    expect(await item({ customerText: "A4 report\n\n Glossy cover " })).toEqual(["Report\nA4 report\nGlossy cover"]);
    expect(await item({ customerText: "  " })).toEqual([`Report\n${auto}`]);
  });
  it("with several parts the own words stand once, under the first", async () => {
    const parts = [part({ label: "Inner" }), part({ label: "Cover" })];
    expect(await item({ parts })).toEqual([`Report — Inner\n${auto}`, `Cover\n${auto}`]);
    expect(await item({ parts, customerText: "A4 report" })).toEqual(["Report — Inner\nA4 report", "Cover"]);
  });
  it("keeps the saved description of a quotation from the old app", async () => {
    expect(await item({ parts: [part({ legacyDescription: ["Item Size: 1/8"] })] })).toEqual(["Report\nItem Size: 1/8"]);
  });
});

it("typing a description counts as an unsaved change; an empty box does not", () => {
  const snap = (customerText?: string) => ({ customerId: null, items: [{ title: "Report", customerText, parts: [] }], notes: "", gst: "", extraRows: [] });
  expect(diffDraft(snap(), snap("A4"))).toEqual(["Report: Description for customer"]);
  expect(diffDraft(snap(), snap(""))).toEqual([]);
});
