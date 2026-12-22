import fs from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FONT_DATA } from "@/modules/pdf/font-data";
import { fontFile, type FontName } from "@/modules/pdf/fonts";
import { renderQuotationPdf } from "@/modules/quotations/pdf";

const FILES: Record<FontName, string> = {
  "latin-400": "noto-sans/files/noto-sans-latin-400-normal.woff",
  "latin-700": "noto-sans/files/noto-sans-latin-700-normal.woff",
  "latinExt-400": "noto-sans/files/noto-sans-latin-ext-400-normal.woff",
  "latinExt-700": "noto-sans/files/noto-sans-latin-ext-700-normal.woff",
  "dev-400": "noto-sans-devanagari/files/noto-sans-devanagari-devanagari-400-normal.woff",
  "dev-700": "noto-sans-devanagari/files/noto-sans-devanagari-devanagari-700-normal.woff",
};

describe("PDF fonts", () => {
  afterEach(() => vi.restoreAllMocks());

  it("are the installed @fontsource files (else run scripts/dev/embed-pdf-fonts.ts)", () => {
    expect(Object.keys(FONT_DATA).sort()).toEqual(Object.keys(FILES).sort());
    for (const [name, file] of Object.entries(FILES)) expect(fontFile(name as FontName).equals(fs.readFileSync(`node_modules/@fontsource/${file}`)), name).toBe(true);
  });

  it("make a PDF without reading any font file (hosted: PDF_FONTS_MISSING, 2026-12-23)", async () => {
    const read = fs.readFileSync;
    const opened: string[] = [];
    vi.spyOn(fs, "readFileSync").mockImplementation(((p: fs.PathOrFileDescriptor, o: never) => {
      opened.push(String(p));
      return read(p, o);
    }) as typeof fs.readFileSync);
    const pdf = await renderQuotationPdf({
      unit: { name: "शर्मा Ōsaka" }, showBranding: true, customer: null,
      quotation: { number: "Q-1", status: "FINALISED", revision: 1, date: new Date(), subtotal: 0, tax: 0, total: 0, doc: { version: 1, items: [] } },
    });
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(opened.filter((p) => /fontsource|\.woff/.test(p))).toEqual([]);
  });
});
