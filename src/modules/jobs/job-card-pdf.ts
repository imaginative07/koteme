import PDFDocument from "pdfkit";
import { registerFonts } from "@/modules/pdf/fonts";
import { INK, textTools, type Style } from "@/modules/pdf/text";
import type { Production } from "./production";

/** Job card (A4) for the press and finishing team: every production detail, never a price. */
export type JobCardInput = {
  unitName: string;
  madeWithKoteme: boolean; // Free plan
  printedAt: Date;
  jobNumber?: string;
  quotation?: string;
  customer: string;
  title: string;
  quantity?: number | null;
  orderDate?: Date | null; // calendar dates, stored as midnight UTC
  deliveryDate?: Date | null;
  notes?: string | null;
  warning?: string;
  production: Production;
};

const NAVY = "#103a75";
const GREY = "#5b616e";
const RULE = "#d9dce2";
const RED = "#b00000";
const date = (d: Date, timeZone: string) => d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone });

export function renderJobCardPdf(input: JobCardInput, opts: { compress?: boolean; onText?: (text: string) => void } = {}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 0, bufferPages: true, compress: opts.compress ?? true, info: { Title: `Job card ${input.jobNumber ?? input.quotation ?? ""}`.trim(), Producer: "Koteme" } });
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    registerFonts(doc);

    const { widthOf, leading, wrap, drawLine } = textTools(doc);
    const left = 36;
    const right = doc.page.width - 36;
    const footerY = doc.page.height - 42;
    const bottom = footerY - 10;
    const labelW = 150;
    let y = 34;
    const hline = (at: number) => doc.moveTo(left, at).lineTo(right, at).lineWidth(0.75).strokeColor(RULE).stroke();
    const room = (h: number) => {
      if (y + h <= bottom) return;
      doc.addPage();
      y = 36;
    };
    const flow = (text: string, x: number, w: number, s: Style) => {
      for (const l of wrap(text, w, s)) {
        room(leading(s));
        drawLine(l, { x }, y, s);
        y += leading(s);
      }
    };
    const label: Style = { size: 9.5, color: GREY };
    const value: Style = { size: 10.5, bold: true };
    const body: Style = { size: 10 };
    /** Label on the left, value on the right, a thin line below. */
    const row = (k: string, v: string) => {
      opts.onText?.(`${k}: ${v}`);
      const ks = wrap(k, labelW - 20, label);
      const vs = wrap(v, right - left - labelW - 16, value);
      const height = Math.max(ks.length * leading(label), vs.length * leading(value));
      if (height < bottom - 36) room(height + 7);
      const top = y;
      ks.forEach((l, i) => drawLine(l, { x: left + 8 }, top + 4 + i * leading(label), label));
      y = top + 3;
      for (const l of vs) {
        room(leading(value));
        drawLine(l, { x: left + labelW }, y, value);
        y += leading(value);
      }
      y += 4;
      hline(y);
    };
    const band = (text: string, end?: string) => {
      const s: Style = { size: 11, bold: true, color: "#ffffff" };
      const lines = wrap(text, right - left - 16 - (end ? widthOf(end, s) + 16 : 0), s);
      const h = lines.length * leading(s) + 9;
      room(h + 60); // never a heading alone at the foot of a page
      opts.onText?.([text, end].filter(Boolean).join(" | "));
      doc.rect(left, y, right - left, h).fill(NAVY);
      lines.forEach((l, i) => drawLine(l, { x: left + 8 }, y + 4 + i * leading(s), s));
      if (end) drawLine(end, { right: right - 8 }, y + 4, s);
      y += h;
    };

    opts.onText?.(`JOB CARD\n${input.unitName}`);
    drawLine("JOB CARD", { right }, y, { size: 22, bold: true, color: NAVY });
    flow(input.unitName, left, 340, { size: 15, bold: true, color: INK });
    y = Math.max(y, 70) + 6;
    hline(y);

    if (input.jobNumber) row("Job no.", input.jobNumber);
    if (input.quotation) row("Quotation no.", input.quotation);
    row("Customer", input.customer || "Not chosen");
    row("Job", input.title);
    if (input.quantity) row("Quantity", input.quantity.toLocaleString("en-IN"));
    if (input.orderDate) row("Order date", date(input.orderDate, "UTC"));
    row("Delivery date", input.deliveryDate ? date(input.deliveryDate, "UTC") : "Not set");
    if (input.warning) {
      y += 10;
      opts.onText?.(input.warning);
      flow(input.warning, left + 8, right - left - 16, { ...value, color: RED });
    }

    input.production.parts.forEach((p, i) => {
      y += 14;
      band(`${i + 1}. ${p.title}`, p.quantity ? `${p.quantity.toLocaleString("en-IN")} pcs` : undefined);
      for (const r of p.rows) row(r.label, r.value);
    });
    if (input.production.extras.length) {
      y += 14;
      band("Also on the quotation");
      input.production.extras.forEach((e, i) => row(String(i + 1), e));
    }
    if (input.notes?.trim()) {
      y += 14;
      band("Job notes");
      y += 5;
      opts.onText?.(input.notes);
      flow(input.notes, left + 8, right - left - 16, body);
    }

    // Space to write by hand.
    y += 14;
    room(100);
    band("Remarks");
    doc.rect(left, y, right - left, 64).lineWidth(0.75).strokeColor(RULE).stroke();

    const pages = doc.bufferedPageRange().count;
    const foot: Style = { size: 8, color: GREY };
    for (let i = 0; i < pages; i++) {
      doc.switchToPage(i);
      hline(footerY);
      const text = [input.jobNumber ?? input.quotation, `Printed ${date(input.printedAt, "Asia/Kolkata")}`, input.madeWithKoteme && "Made with Koteme", pages > 1 && `Page ${i + 1} of ${pages}`].filter(Boolean).join(" | ");
      opts.onText?.(text);
      drawLine(text, { x: (left + right - widthOf(text, foot)) / 2 }, footerY + 9, foot);
    }
    doc.end();
  });
}
