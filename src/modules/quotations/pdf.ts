import PDFDocument from "pdfkit";
import fs from "node:fs";
import path from "node:path";
import { amountInWords } from "./amount-in-words";
import { unitPrice } from "./extra-rows";
import type { QuotationDoc } from "./service";

/**
 * Quotation PDF (pdfkit) with embedded Noto Sans fonts so user text in Hindi/Marathi (Devanagari),
 * extended Latin and ₹ renders correctly. Layout: the owner's sample of 2026-12-22, which replaced the legacy one.
 * Plan rule (docs/architecture/08): Free → no logo / terms, "Made with Koteme" footer.
 */
export type PdfInput = {
  unit: { name: string; address?: string | null; city?: string | null; state?: string | null; gstin?: string | null; phone?: string | null; altPhone?: string | null; termsText?: string | null };
  showBranding: boolean; // false on Free
  logo?: Buffer | null; // printed only when showBranding
  quotation: { number: string | null; status: string; revision: number; date: Date; preparedBy?: string | null; subtotal: number; tax: number; total: number; doc: QuotationDoc };
  customer: { companyName: string; contactPerson?: string | null; mobile?: string | null; email?: string | null; address?: string | null } | null;
};

export const rs = (n: number) => `Rs. ${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

type SpecLike = {
  product?: string;
  quantity?: number;
  pagesInItem?: number;
  itemSize?: { kind: string; value?: string; width?: number; height?: number; unit?: string };
  printing?: { kind?: string; sides?: string; colors?: number; metpet?: boolean; item?: string; paper?: { quality?: string; gsm?: number } };
};

const roundUp = (n: number) => Math.ceil(Math.trunc(Math.round(n * 1000) / 10) / 100);

type Extra = { type?: string; material?: string; kind?: string; bothSides?: boolean; size?: string; table?: string; cardQuality?: string; rope?: string; halfCut?: boolean; dyeCharges?: number };
const sides = (b?: boolean) => (b ? "both sides" : "one side");

/**
 * Detail lines for the quotation description, like the old quotation's "Name : value" list
 * (item, size, pages, sheet, paper, printing and every finishing chosen). No prices, no internal ids.
 */
export function specLines(spec: unknown): string[] {
  const s = (spec ?? {}) as SpecLike & Record<string, unknown>;
  const out: string[] = [];
  const size = s.itemSize?.kind === "standard" ? `${s.itemSize.value} sheet` : s.itemSize ? `${s.itemSize.width} × ${s.itemSize.height} ${s.itemSize.unit}` : "";
  out.push([s.product, size].filter(Boolean).join(" · ") + (s.pagesInItem && s.pagesInItem > 1 ? ` · ${s.pagesInItem} pages` : ""));
  const p = (s.printing ?? {}) as NonNullable<SpecLike["printing"]> & { sheetSize?: string; pressSize?: string; samePrinting?: boolean; paper?: { quality?: string; gsm?: number; sheetSize?: string } };
  if (p.paper?.quality) out.push(`Paper: ${p.paper.quality} ${p.paper.gsm ?? ""} GSM${p.paper.sheetSize ?? p.sheetSize ? ` (${p.paper.sheetSize ?? p.sheetSize})` : ""}`);
  if (p.kind === "digital") out.push(`Printing: digital on ${p.item ?? ""}, ${p.sides === "both" ? "both sides" : "one side"}`);
  else if (p.kind) out.push(`Printing: ${p.metpet ? "metpet offset" : `offset, ${p.colors ?? ""} colour`}, ${p.sides === "both" ? "back to back" : "one side"}${p.samePrinting === false ? ", different printing" : ""}`);
  const x = (k: string) => s[k] as Extra | undefined;
  if (x("lamination")) out.push(`Lamination: ${x("lamination")!.type}${x("lamination")!.kind ? `, ${x("lamination")!.kind}` : ""}, ${sides(x("lamination")!.bothSides)}`);
  if (x("coating")) out.push(`Coating: ${x("coating")!.type}, ${sides(x("coating")!.bothSides)}`);
  if (x("specialEffect")) out.push(`Special effect: ${x("specialEffect")!.type}, ${sides(x("specialEffect")!.bothSides)}`);
  if (x("goldFoil")) out.push(`Foiling: ${x("goldFoil")!.type ?? "Regular"}, ${sides(x("goldFoil")!.bothSides)}`);
  if (x("binding")) out.push(`Binding: ${x("binding")!.type} (${x("binding")!.size})`);
  if (x("punching")) out.push(`Punching: ${x("punching")!.size}${x("punching")!.halfCut ? ", half cut" : ""}`);
  if (s.creasingLines) out.push(`Creasing / half cutting: ${s.creasingLines} line(s)`);
  if (x("plotter")) out.push(`Plotter / Shape cutting: ${x("plotter")!.material}, ${x("plotter")!.size}`);
  if (x("embossing")) out.push("Embossing");
  if (x("pasting")) {
    const pa = x("pasting")!;
    const kind = pa.table === "box_pasting" ? "box" : pa.table === "paper_bag_pasting" ? "paper bag" : "envelope";
    out.push(`Pasting: ${kind}, ${pa.cardQuality} (${pa.size})${pa.table === "paper_bag_pasting" && pa.rope ? `, rope: ${pa.rope}` : ""}`);
  }
  if (x("pouch")) out.push(`Pouch: ${x("pouch")!.type}`);
  if (s.grinding) out.push("Grinding");
  return out.filter(Boolean);
}

/** One-line human description of a part's spec (no internal ids). */
export function describeSpec(spec: unknown): string {
  const s = (spec ?? {}) as SpecLike;
  const size = s.itemSize?.kind === "standard" ? `${s.itemSize.value} sheet` : s.itemSize ? `${s.itemSize.width} x ${s.itemSize.height} ${s.itemSize.unit}` : "";
  const p = s.printing ?? {};
  const printing =
    p.kind === "digital"
      ? `digital (${p.item}), ${p.sides === "both" ? "back to back" : "one side"}`
      : `${p.metpet ? "metpet offset" : `offset ${p.colors ?? ""} colour`}, ${p.sides === "both" ? "back to back" : "one side"}`;
  const paper = p.paper?.quality ? `, ${p.paper.quality} ${p.paper.gsm} GSM` : "";
  const pages = s.pagesInItem && s.pagesInItem > 1 ? `, ${s.pagesInItem} pages` : "";
  return [`${s.product ?? "Item"}`, `${s.quantity ?? ""} pcs`, size].filter(Boolean).join(" · ") + pages + ` · ${printing}${paper}`;
}

// Fontsource ships fonts split by script; each text is cut into runs and each run uses the font that
// has its characters. Files are read at runtime from node_modules (keep @fontsource/* in the deploy).
/** True when every registered font file exists under this `@fontsource` folder. */
function hasAllFonts(dir: string): boolean {
  return Object.values(FONT_FILES).every((file) => [400, 700].every((w) => fs.existsSync(path.join(dir, file.replace("{w}", String(w))))));
}

/** First `node_modules/@fontsource` that holds ALL the fonts, walking up from each start folder (hosts differ in cwd and layout). */
export function findFontDir(starts: (string | undefined)[] = [process.cwd(), typeof __dirname === "string" ? __dirname : undefined]): string | null {
  for (const start of starts) {
    if (!start) continue;
    let dir = path.resolve(start);
    for (let i = 0; i < 8; i++) {
      const candidate = path.join(dir, "node_modules/@fontsource");
      if (hasAllFonts(candidate)) return candidate;
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  return null;
}
let fontDir: string | null | undefined;
export function requireFontDir(): string {
  fontDir ??= findFontDir();
  if (!fontDir) throw Object.assign(new Error(`PDF fonts not found (looked up from ${process.cwd()}). Deploy node_modules/@fontsource/noto-sans*.`), { code: "PDF_FONTS_MISSING" });
  return fontDir;
}
export const FONT_FILES = {
  latin: "noto-sans/files/noto-sans-latin-{w}-normal.woff",
  latinExt: "noto-sans/files/noto-sans-latin-ext-{w}-normal.woff",
  dev: "noto-sans-devanagari/files/noto-sans-devanagari-devanagari-{w}-normal.woff",
} as const;
type Script = keyof typeof FONT_FILES;

/** Which font subset covers a character (fontsource unicode-range subsets). */
export function scriptOf(ch: string): Script {
  const c = ch.codePointAt(0)!;
  if ((c >= 0x0900 && c <= 0x097f) || (c >= 0xa8e0 && c <= 0xa8ff) || (c >= 0x1cd0 && c <= 0x1cf9) || c === 0x200c || c === 0x200d || c === 0x20b9 || c === 0x20a8 || c === 0x25cc) return "dev";
  if (c <= 0xff || (c >= 0x2000 && c <= 0x206f) || c === 0x20ac || c === 0x2122) return "latin";
  return "latinExt";
}

/** Splits text into runs of one script; spaces join the current run. Punctuation does not: only the latin files have it. */
export function scriptRuns(text: string): { script: Script; text: string }[] {
  const runs: { script: Script; text: string }[] = [];
  for (const ch of Array.from(text)) {
    const neutral = /\s/.test(ch);
    const script = neutral && runs.length ? runs[runs.length - 1].script : scriptOf(ch);
    const last = runs[runs.length - 1];
    if (last && last.script === script) last.text += ch;
    else runs.push({ script, text: ch });
  }
  return runs;
}

type Opts = { compress?: boolean; onText?: (text: string) => void };

const NAVY = "#103a75";
const BLUE = "#2360c4";
const INK = "#16181d";
const GREY = "#5b616e";
const RULE = "#d9dce2";

const amountText = (n: number, maxDecimals = 2) => n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: maxDecimals });

/** Terms typed one per line; numbers or bullets the unit typed itself are dropped because the PDF numbers them. */
export const termLines = (terms: string) =>
  terms.split(/\r?\n/).map((l) => l.replace(/^\s*(?:\d{1,2}[.)](?!\d)|[-•*])\s*/, "").trim()).filter(Boolean);

/**
 * A4 quotation: unit and title, customer and details boxes, items table, totals, terms, signatures.
 * Every line is placed by hand (own wrapping and page breaks), so mixed scripts align and pdfkit never adds pages.
 * `onText` receives every string written (tests check content; embedded fonts store glyph ids, not text).
 */
export function renderQuotationPdf(input: PdfInput, opts: Opts = {}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 0, bufferPages: true, compress: opts.compress ?? true, info: { Title: `Quotation ${input.quotation.number ?? "draft"}`, Producer: "Koteme" } });
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    try {
      const fontRoot = requireFontDir();
      for (const [script, file] of Object.entries(FONT_FILES)) {
        for (const w of [400, 700]) doc.registerFont(`${script}-${w}`, path.join(fontRoot, file.replace("{w}", String(w))));
      }
    } catch (error) {
      reject(error);
      return;
    }

    type Style = { size: number; bold?: boolean; color?: string; spacing?: number };
    const setFont = (script: Script, s: Style) => doc.font(`${script}-${s.bold ? 700 : 400}`).fontSize(s.size);
    const widthOf = (text: string, s: Style) =>
      scriptRuns(text).reduce((a, r) => a + setFont(r.script, s).widthOfString(r.text, { characterSpacing: s.spacing ?? 0 }), 0);
    const leading = (s: Style) => s.size * 1.5;

    const graphemes = new Intl.Segmenter("en", { granularity: "grapheme" });
    const wrap = (text: string, w: number, s: Style): string[] => {
      const out: string[] = [];
      for (const paragraph of text.split(/\r?\n/)) {
        let line = "";
        for (const word of paragraph.split(/\s+/).filter(Boolean)) {
          const next = line ? `${line} ${word}` : word;
          if (widthOf(next, s) <= w) {
            line = next;
            continue;
          }
          if (line) out.push(line);
          line = "";
          // A word wider than the column is cut between characters.
          for (const { segment } of graphemes.segment(word)) {
            if (line && widthOf(line + segment, s) > w) {
              out.push(line);
              line = "";
            }
            line += segment;
          }
        }
        out.push(line);
      }
      return out;
    };
    /** One line with its top at y; `right` = the x it ends at. */
    const drawLine = (text: string, at: { x: number } | { right: number }, y: number, s: Style) => {
      let x = "x" in at ? at.x : at.right - widthOf(text, s);
      for (const r of scriptRuns(text)) {
        setFont(r.script, s).fillColor(s.color ?? INK);
        const w = doc.widthOfString(r.text, { characterSpacing: s.spacing ?? 0 });
        doc.text(r.text, x, y + s.size * 1.1, { lineBreak: false, baseline: "alphabetic", characterSpacing: s.spacing ?? 0 });
        x += w;
      }
    };
    const put = (text: string, at: { x: number } | { right: number }, y: number, s: Style) => {
      opts.onText?.(text);
      drawLine(text, at, y, s);
    };
    const hline = (x1: number, x2: number, y: number, color = RULE, w = 0.75) => doc.moveTo(x1, y).lineTo(x2, y).lineWidth(w).strokeColor(color).stroke();

    const { unit, quotation: q, customer } = input;
    const left = 36;
    const right = doc.page.width - 36;
    const footerY = doc.page.height - 42;
    const bottom = footerY - 10;
    let y = 36;
    const newPage = () => {
      doc.addPage();
      y = 36;
    };
    /** Wrapped text from y down, moving to a new page when needed. */
    const flow = (text: string, x: number, w: number, s: Style) => {
      opts.onText?.(text);
      for (const l of wrap(text, w, s)) {
        if (y + leading(s) > bottom) newPage();
        drawLine(l, { x }, y, s);
        y += leading(s);
      }
    };
    const body: Style = { size: 8.5, color: GREY };
    const label: Style = { size: 8.5, bold: true, color: BLUE, spacing: 0.6 };

    // Unit (its logo on Pro/Max; an undecodable logo is skipped rather than failing the PDF).
    const unitW = 280;
    if (input.showBranding && input.logo) {
      try {
        const img = (doc as unknown as { openImage(b: Buffer): { width: number; height: number } }).openImage(input.logo);
        const scale = Math.min(170 / img.width, 48 / img.height);
        doc.image(input.logo, left, y, { width: img.width * scale, height: img.height * scale });
        y += img.height * scale + 6;
      } catch {
        // no logo
      }
    }
    flow(unit.name, left, unitW, { size: y > 36 ? 11 : 17, bold: true });
    const phones = [unit.phone, unit.altPhone].filter(Boolean).join(" / ");
    const place = [unit.address, [unit.city, unit.state].filter(Boolean).join(", ")].filter(Boolean).join("\n");
    if (place) flow(place, left, unitW, body);
    if (phones) flow(`Phone: ${phones}`, left, unitW, body);
    if (unit.gstin) flow(`GSTIN: ${unit.gstin}`, left, unitW, body);

    const title = q.status === "CANCELLED" ? "CANCELLED QUOTATION" : q.status === "FINALISED" ? "QUOTATION" : "DRAFT QUOTATION";
    const titleStyle: Style = { size: q.status === "FINALISED" ? 28 : 17, bold: true, color: NAVY, spacing: 0.8 };
    put(title, { right }, 34, titleStyle);
    put("Printing and packaging estimate", { right }, 36 + leading(titleStyle), { size: 9.5, color: GREY });
    y = Math.max(y, 96) + 10;
    hline(left, right, y, BLUE, 2);
    y += 16;

    // Customer and quotation details, in two boxes of the same height.
    const boxW = (right - left - 16) / 2;
    const pad = 12;
    const box2 = left + boxW + 16;
    const inner = boxW - pad * 2;
    const nameStyle: Style = { size: 11, bold: true };
    const nameLines = wrap(customer?.companyName ?? "No customer chosen yet", inner, nameStyle);
    const contact = customer
      ? [customer.contactPerson && `Attn: ${customer.contactPerson}`, customer.address, [customer.mobile, customer.email].filter(Boolean).join(" | ")].filter(Boolean).join("\n")
      : "";
    const contactLines = contact ? wrap(contact, inner, body) : [];
    const details: [string, string][] = [
      ["Quotation no.", q.number ? `${q.number}${q.revision > 1 ? ` (revision ${q.revision})` : ""}` : "Draft"],
      ["Date", q.date.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" })],
    ];
    if (q.preparedBy) details.push(["Prepared by", q.preparedBy]);
    const strong: Style = { size: 9, bold: true };
    const detailRows = details.map(([k, v]) => ({ k, v, lines: wrap(v, inner - 90, strong) }));
    const detailH = detailRows.reduce((a, r) => a + r.lines.length * leading(strong) + 4, 0);
    const boxH = pad * 2 + 16 + Math.max(nameLines.length * leading(nameStyle) + contactLines.length * leading(body), detailH);
    for (const x of [left, box2]) doc.roundedRect(x, y, boxW, boxH, 5).lineWidth(0.75).strokeColor(RULE).stroke();
    put("QUOTATION FOR", { x: left + pad }, y + pad, label);
    put("QUOTATION DETAILS", { x: box2 + pad }, y + pad, label);
    let cy = y + pad + 16;
    opts.onText?.([customer?.companyName, contact].filter(Boolean).join("\n"));
    for (const l of nameLines) {
      drawLine(l, { x: left + pad }, cy, nameStyle);
      cy += leading(nameStyle);
    }
    for (const l of contactLines) {
      drawLine(l, { x: left + pad }, cy, body);
      cy += leading(body);
    }
    cy = y + pad + 16;
    for (const r of detailRows) {
      opts.onText?.(`${r.k}: ${r.v}`);
      drawLine(r.k, { x: box2 + pad }, cy, { ...strong, bold: false, color: GREY });
      for (const l of r.lines) {
        drawLine(l, { right: box2 + boxW - pad }, cy, strong);
        cy += leading(strong);
      }
      cy += 4;
    }
    y += boxH + 16;

    // Items. The customer sees what is made and the price, not the internal cost lines.
    const col = { no: left + 12, item: left + 37, qty: left + 338, rate: left + 411, amount: right - 8 };
    const itemW = col.qty - 62 - col.item;
    const header = () => {
      doc.rect(left, y, right - left, 26).fill(NAVY);
      const h: Style = { size: 8.5, bold: true, color: "#ffffff" };
      put("#", { x: col.no }, y + 7, h);
      put("Item and specification", { x: col.item }, y + 7, h);
      put("Quantity", { right: col.qty }, y + 7, h);
      put("Rate (₹)", { right: col.rate }, y + 7, h);
      put("Amount (₹)", { right: col.amount }, y + 7, h);
      y += 26;
    };
    const cell: Style = { size: 9 };
    const spec: Style = { size: 8, color: GREY };
    type Row = { no: string; title: string; lines: string[]; error?: string; quantity?: string; rate?: string; amount: number | null };
    const row = (r: Row) => {
      const texts = [
        ...wrap(r.title, itemW, strong).map((t) => ({ t, s: strong })),
        ...r.lines.flatMap((l) => wrap(l, itemW, spec)).map((t) => ({ t, s: spec })),
        ...(r.error ? wrap(r.error, itemW, spec).map((t) => ({ t, s: { ...spec, color: "#b00000" } })) : []),
      ];
      const height = 16 + texts.reduce((a, l) => a + leading(l.s), 0);
      if (y + height > bottom) {
        newPage();
        header();
      }
      opts.onText?.([r.title, ...r.lines, r.error].filter(Boolean).join("\n"));
      const top = y + 8;
      if (r.no) put(r.no, { x: col.no }, top, { ...cell, color: GREY });
      if (r.quantity) put(r.quantity, { right: col.qty }, top, cell);
      if (r.rate) put(r.rate, { right: col.rate }, top, cell);
      if (r.amount !== null) put(amountText(r.amount), { right: col.amount }, top, strong);
      y = top;
      for (const l of texts) {
        // Only an item longer than a whole page gets here with no room left.
        if (y + leading(l.s) > bottom) {
          newPage();
          header();
          y += 8;
        }
        drawLine(l.t, { x: col.item }, y, l.s);
        y += leading(l.s);
      }
      y += 8;
      hline(left, right, y);
    };

    header();
    let shown = 0; // sum of the prices printed, so the total always matches the rows (older quotations stored unrounded totals)
    q.doc.items.forEach((item, i) => {
      item.parts.forEach((part, j) => {
        const qty = Number((part.spec as SpecLike)?.quantity) || 0;
        const price = part.price ?? (part.result ? roundUp(part.result.total) : null);
        if (price !== null) shown += price;
        row({
          no: j === 0 ? String(i + 1) : "",
          title: item.parts.length > 1 ? (j === 0 ? `${item.title} — ${part.label}` : part.label) : item.title,
          lines: part.legacyDescription?.length ? part.legacyDescription : specLines(part.spec),
          error: part.result ? undefined : `Not priced: ${part.error ?? "missing price"}`,
          quantity: price !== null && qty ? `${qty.toLocaleString("en-IN")} pcs` : undefined,
          rate: price !== null && qty ? amountText(price / qty) : undefined,
          amount: price,
        });
      });
    });
    // Extra rows typed on the quotation (legacy "Add Row").
    (q.doc.extraRows ?? []).forEach((r, k) => {
      shown += r.amount;
      row({
        no: String(q.doc.items.length + k + 1),
        title: r.description,
        lines: [],
        quantity: r.quantity ? r.quantity.toLocaleString("en-IN") : undefined,
        rate: r.quantity ? amountText(unitPrice(r).price, 4) : undefined,
        amount: r.amount,
      });
    });
    shown = Math.round(shown * 100) / 100;

    // Totals on the right; amount in words, notes and terms on the left.
    const gst = q.doc.gstPercent ?? 0;
    const tax = gst ? Math.round(shown * gst) / 100 : 0;
    const total = Math.round((shown + tax) * 100) / 100;
    const boxX = right - 218;
    const leftW = boxX - 24 - left;
    const words = amountInWords(total);
    const wordStyle: Style = { size: 9.5, bold: true };
    const totalsH = (gst > 0 ? 50 : 0) + 25;
    y += 14;
    if (y + Math.max(totalsH, 15 + wrap(words, leftW, wordStyle).length * leading(wordStyle)) > bottom) newPage();
    let ty = y;
    if (gst > 0) {
      for (const [k, v] of [["Subtotal", shown], [`GST (${gst}%)`, tax]] as const) {
        put(k, { x: boxX + 8 }, ty + 6, cell);
        put(amountText(v), { right: right - 8 }, ty + 6, cell);
        ty += 25;
        hline(boxX, right, ty);
      }
    }
    doc.rect(boxX, ty, right - boxX, 25).fill(NAVY);
    const totalStyle: Style = { size: 9.5, bold: true, color: "#ffffff" };
    put("Total (₹)", { x: boxX + 8 }, ty + 5.5, totalStyle);
    put(amountText(total), { right: right - 8 }, ty + 5.5, totalStyle);
    ty += 25;

    const totalsPage = doc.bufferedPageRange().count;
    const heading = (text: string) => {
      if (y + 30 > bottom) newPage(); // never a heading alone at the foot of a page
      put(text, { x: left }, y, label);
      y += 15;
    };
    heading("AMOUNT IN WORDS");
    flow(words, left, leftW, wordStyle);
    if (q.doc.notes) {
      y += 8;
      heading("NOTES");
      flow(q.doc.notes, left, leftW, body);
    }
    const terms = input.showBranding && unit.termsText ? termLines(unit.termsText) : [];
    if (terms.length) {
      y += 8;
      heading("TERMS AND CONDITIONS");
      terms.forEach((t, i) => {
        if (y + leading(body) > bottom) newPage();
        put(`${i + 1}.`, { right: left + 14 }, y, body);
        flow(t, left + 18, leftW - 18, body);
      });
    }

    // Signatures
    const samePage = doc.bufferedPageRange().count === totalsPage;
    if (samePage) y = Math.max(y, ty);
    let signW = 140;
    let signLines = wrap(unit.name, signW, body);
    const signH = () => 57 + (signLines.length + 1) * leading(body);
    if (y + signH() > bottom) {
      // No room below the terms: use the free space under the totals rather than a page with signatures only.
      signW = 99;
      signLines = wrap(unit.name, signW, body);
      if (samePage && ty + signH() <= bottom) y = ty;
      else newPage();
    }
    y += 52;
    hline(right - signW * 2 - 20, right - signW - 20, y, INK);
    hline(right - signW, right, y, INK);
    y += 5;
    put("Customer acceptance", { x: right - signW * 2 - 20 }, y, body);
    put("Authorised signatory,", { x: right - signW }, y, body);
    for (const l of signLines) {
      y += leading(body);
      drawLine(l, { x: right - signW }, y, body);
    }

    // Footer on every page
    const pages = doc.bufferedPageRange().count;
    for (let i = 0; i < pages; i++) {
      doc.switchToPage(i);
      hline(left, right, footerY);
      const text = ["Thank you for your business", !input.showBranding && "Made with Koteme", pages > 1 && `Page ${i + 1} of ${pages}`].filter(Boolean).join(" | ");
      put(text, { x: (left + right - widthOf(text, body)) / 2 }, footerY + 9, body);
    }
    doc.end();
  });
}
