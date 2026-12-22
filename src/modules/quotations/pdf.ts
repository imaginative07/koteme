import PDFDocument from "pdfkit";
import fs from "node:fs";
import path from "node:path";
import type { QuotationDoc } from "./service";

/**
 * Quotation PDF (pdfkit) with embedded Noto Sans fonts so user text in Hindi/Marathi (Devanagari),
 * extended Latin and ₹ renders correctly. Amounts the code prints still use "Rs." (owner decision).
 * Plan rule (docs/architecture/08): Free → no logo / terms, "Made with Koteme" footer.
 */
export type PdfInput = {
  unit: { name: string; address?: string | null; city?: string | null; state?: string | null; gstin?: string | null; phone?: string | null; altPhone?: string | null; termsText?: string | null };
  showBranding: boolean; // false on Free
  logo?: Buffer | null; // printed only when showBranding
  quotation: { number: string | null; status: string; revision: number; date: Date; subtotal: number; tax: number; total: number; doc: QuotationDoc };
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
type Weight = 400 | 700;

/** Which font subset covers a character (fontsource unicode-range subsets). */
export function scriptOf(ch: string): Script {
  const c = ch.codePointAt(0)!;
  if ((c >= 0x0900 && c <= 0x097f) || (c >= 0xa8e0 && c <= 0xa8ff) || (c >= 0x1cd0 && c <= 0x1cf9) || c === 0x200c || c === 0x200d || c === 0x20b9 || c === 0x20a8 || c === 0x25cc) return "dev";
  if (c <= 0xff || (c >= 0x2000 && c <= 0x206f) || c === 0x20ac || c === 0x2122) return "latin";
  return "latinExt";
}

/** Splits text into runs of one script; spaces/punctuation join the current run (keeps words shaped together). */
export function scriptRuns(text: string): { script: Script; text: string }[] {
  const runs: { script: Script; text: string }[] = [];
  for (const ch of Array.from(text)) {
    const neutral = /[\s.,:;!?()\-/'"]/.test(ch);
    const script = neutral && runs.length ? runs[runs.length - 1].script : scriptOf(ch);
    const last = runs[runs.length - 1];
    if (last && last.script === script) last.text += ch;
    else runs.push({ script, text: ch });
  }
  return runs;
}

type Opts = PDFKit.Mixins.TextOptions;

/** `onText` receives every string written (tests check content; embedded fonts store glyph ids, not text). */
export function renderQuotationPdf(input: PdfInput, opts: { compress?: boolean; onText?: (text: string) => void } = {}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 48, compress: opts.compress ?? true, info: { Title: `Quotation ${input.quotation.number ?? "draft"}`, Producer: "Koteme" } });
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
    let weight: Weight = 400;
    let size = 9;
    const style = (w: Weight, s: number) => {
      weight = w;
      size = s;
    };
    /** Writes text with per-script fonts. x/y optional (continue at the cursor when omitted). */
    const write = (text: string, x?: number, y?: number, o: Opts = {}) => {
      opts.onText?.(text);
      const runs = scriptRuns(text || " ");
      runs.forEach((r, i) => {
        doc.font(`${r.script}-${weight}`).fontSize(size);
        const more = i < runs.length - 1;
        if (i === 0 && x !== undefined) doc.text(r.text, x, y, { ...o, continued: more });
        else doc.text(r.text, { ...o, continued: more });
      });
    };

    const { unit, quotation: q, customer } = input;
    const width = doc.page.width - 96;
    const bottom = () => doc.page.height - 72;
    /** A label + right-aligned amount on the same line; moves both to a new page together if needed. */
    const lineWithAmount = (label: string, amount: string, x: number) => {
      if (doc.y > bottom() - 14) doc.addPage();
      const y = doc.y;
      write(label, x, y, { width: width - (x - 48) - 110 });
      const after = doc.y;
      write(amount, 48, y, { width, align: "right" });
      doc.y = Math.max(after, doc.y);
    };

    // Header like the old quotation: logo top-left, unit name + address + contacts beside it (logo on
    // Pro/Max; an undecodable logo is skipped rather than failing the PDF). Title block on the right.
    let textX = 48;
    let logoBottom = 48;
    if (input.showBranding && input.logo) {
      try {
        doc.image(input.logo, 48, 48, { fit: [110, 60] });
        textX = 168;
        logoBottom = 108;
      } catch {
        textX = 48;
      }
    }
    const textW = 48 + width - 190 - textX;
    style(700, 15);
    write(unit.name, textX, 48, { width: textW });
    style(400, 9);
    doc.fillColor("#444");
    const addr = [unit.address, [unit.city, unit.state].filter(Boolean).join(", ")].filter(Boolean).join("\n");
    if (addr) write(addr, textX, undefined, { width: textW });
    const phones = [unit.phone, unit.altPhone].filter(Boolean).join(" / ");
    if (phones) write(`Phone: ${phones}`, textX, undefined, { width: textW });
    if (unit.gstin) write(`GSTIN: ${unit.gstin}`, textX, undefined, { width: textW });
    const leftBottom = Math.max(doc.y, logoBottom);
    doc.fillColor("#000");
    style(700, 14);
    write(q.status === "CANCELLED" ? "CANCELLED QUOTATION" : q.status === "FINALISED" ? "Quotation / Estimation" : "Draft Quotation / Estimation", 48, 48, { width, align: "right" });
    style(400, 9);
    if (q.number) write(`Quotation No.: ${q.number}${q.revision > 1 ? ` (revision ${q.revision})` : ""}`, 48, undefined, { width, align: "right" });
    write(`Issue date: ${q.date.toLocaleDateString("en-IN")}`, 48, undefined, { width, align: "right" });
    doc.y = Math.max(doc.y, leftBottom) + 8;
    doc.moveDown(1);

    // Customer
    if (customer) {
      style(700, 10);
      write("To", 48);
      style(400, 10);
      write(customer.companyName, 48);
      const lines = [customer.contactPerson, customer.address, customer.mobile, customer.email].filter(Boolean) as string[];
      if (lines.length) {
        style(400, 9);
        doc.fillColor("#444");
        write(lines.join("\n"), 48);
        doc.fillColor("#000");
      }
      doc.moveDown();
    }

    // Items — legacy Invoice.php layout: Description | Quantity | Unit cost | Price (price rounded up to
    // the rupee per part). The customer sees what is made and the price, not the internal cost lines.
    const col = { desc: 48, qty: 48 + width - 230, unit: 48 + width - 160, price: 48 + width - 80 };
    const descW = col.qty - col.desc - 10;
    const header = () => {
      style(700, 9);
      doc.rect(48, doc.y - 3, width, 18).fill("#f1f1f1");
      doc.fillColor("#000");
      const y = doc.y;
      write("Description", col.desc + 4, y);
      write("Quantity", col.qty, y, { width: 60, align: "right" });
      write("Unit cost", col.unit, y, { width: 70, align: "right" });
      write("Price", col.price, y, { width: 76, align: "right" });
      doc.y = y + 18;
    };
    header();
    let shown = 0; // sum of the prices printed, so the total always matches the rows (older quotations stored unrounded totals)
    q.doc.items.forEach((item, i) => {
      item.parts.forEach((part, j) => {
        const lines = part.legacyDescription?.length ? part.legacyDescription : specLines(part.spec);
        const qty = Number((part.spec as SpecLike)?.quantity) || 0;
        const price = part.price ?? (part.result ? roundUp(part.result.total) : null);
        const needed = 16 + lines.length * 11;
        if (doc.y + needed > bottom()) {
          doc.addPage();
          header();
        }
        const top = doc.y + 4;
        style(700, 9);
        const title = j === 0 ? `${i + 1}. ${item.title}` : "";
        write(`${title}${item.parts.length > 1 ? `${title ? " — " : ""}${part.label}` : ""}`, col.desc + 4, top, { width: descW });
        style(400, 8.5);
        doc.fillColor("#333");
        for (const l of lines) write(l, col.desc + 4, undefined, { width: descW });
        if (!part.result) {
          doc.fillColor("#b00");
          write(`Not priced: ${part.error ?? "missing price"}`, col.desc + 4, undefined, { width: descW });
        }
        doc.fillColor("#000");
        const after = doc.y;
        style(400, 9);
        if (price !== null) {
          shown += price;
          write(qty ? qty.toLocaleString("en-IN") : "", col.qty, top, { width: 60, align: "right" });
          write(qty ? (price / qty).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "", col.unit, top, { width: 70, align: "right" });
          write(rs(price), col.price, top, { width: 76, align: "right" });
        }
        doc.y = Math.max(after, top + 12) + 4;
        doc.moveTo(48, doc.y).lineTo(48 + width, doc.y).strokeColor("#ddd").stroke();
      });
    });

    // Extra rows typed on the quotation (legacy "Add Row").
    for (const row of q.doc.extraRows ?? []) {
      if (doc.y + 18 > bottom()) {
        doc.addPage();
        header();
      }
      const top = doc.y + 4;
      style(400, 9);
      write(row.description, col.desc + 4, top, { width: descW });
      const after = doc.y;
      if (row.quantity) {
        write(row.quantity.toLocaleString("en-IN"), col.qty, top, { width: 60, align: "right" });
        write((row.amount / row.quantity).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }), col.unit, top, { width: 70, align: "right" });
      }
      write(rs(row.amount), col.price, top, { width: 76, align: "right" });
      shown += row.amount;
      doc.y = Math.max(after, top + 12) + 4;
      doc.moveTo(48, doc.y).lineTo(48 + width, doc.y).strokeColor("#ddd").stroke();
    }
    shown = Math.round(shown * 100) / 100;

    doc.moveDown(0.5);
    if (doc.y > bottom() - 60) doc.addPage();
    const gst = q.doc.gstPercent ?? 0;
    const tax = gst ? Math.round(shown * gst) / 100 : 0;
    const total = Math.round((shown + tax) * 100) / 100;
    style(400, 9);
    if (gst > 0) {
      lineWithAmount("Subtotal", rs(shown), col.unit - 60);
      lineWithAmount(`GST ${gst}%`, rs(tax), col.unit - 60);
    }
    doc.moveTo(col.unit - 60, doc.y).lineTo(48 + width, doc.y).strokeColor("#999").stroke();
    doc.moveDown(0.3);
    style(700, 11);
    lineWithAmount("Total Amount", rs(total), col.unit - 60);
    style(400, 9);

    if (q.doc.notes) {
      doc.moveDown();
      style(700, 9);
      write("Notes", 48);
      style(400, 9);
      write(q.doc.notes, 48, undefined, { width });
    }
    if (input.showBranding && unit.termsText) {
      doc.moveDown();
      style(700, 9);
      write("Terms & conditions", 48);
      style(400, 9);
      write(unit.termsText, 48, undefined, { width });
    }
    if (!input.showBranding) {
      style(400, 8);
      doc.fillColor("#888");
      write("Made with Koteme", 48, doc.page.height - 60, { width, align: "center" });
    }
    doc.end();
  });
}
