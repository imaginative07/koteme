import PDFDocument from "pdfkit";
import path from "node:path";
import { FONT_FILES, requireFontDir, rs, scriptRuns } from "@/modules/quotations/pdf";

/**
 * Invoice PDF for a job work (A4, same fonts, header and look as the quotation PDF). Nothing is stored:
 * the invoice is built from the job's own data every time (v1; saved, numbered invoices would need a table).
 */
export type InvoiceInput = {
  unit: { name: string; address?: string | null; city?: string | null; state?: string | null; gstin?: string | null; phone?: string | null; altPhone?: string | null; termsText?: string | null };
  showBranding: boolean; // false on Free: no logo / terms, "Made with Koteme" footer
  logo?: Buffer | null;
  invoice: { number: string; date: Date; jobTitle: string; description?: string | null; quantity?: number | null; orderDate?: Date | null; deliveryDate?: Date | null };
  customer: { companyName: string; contactPerson?: string | null; mobile?: string | null; email?: string | null; address?: string | null } | null;
  /** Amounts: `subtotal` + `gstPercent`/`tax` only when the linked quotation's GST split matches the job amount. */
  money: { subtotal: number; gstPercent: number; tax: number; total: number; paid: number; balance: number };
  payments: { date: Date; method: string | null; note: string | null; amount: number }[];
  /** Money received before payments were logged individually (legacy jobs). Negative: logged rows exceed the job's paid total (shown as an adjustment so the lines add up). */
  earlierPaid: number;
};

type Opts = PDFKit.Mixins.TextOptions;
const money2 = (n: number) => n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function renderInvoicePdf(input: InvoiceInput, opts: { compress?: boolean; onText?: (text: string) => void } = {}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 48, compress: opts.compress ?? true, info: { Title: `Invoice ${input.invoice.number}`, Producer: "Koteme" } });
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
    let weight: 400 | 700 = 400;
    let size = 9;
    const style = (w: 400 | 700, s: number) => {
      weight = w;
      size = s;
    };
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

    const { unit, invoice, customer, money, payments } = input;
    const width = doc.page.width - 96;
    const bottom = () => doc.page.height - 72;
    const ensure = (h: number) => {
      if (doc.y + h > bottom()) doc.addPage();
    };
    const amountLine = (label: string, amount: string, x: number) => {
      ensure(16);
      const y = doc.y;
      write(label, x, y, { width: width - (x - 48) - 110 });
      const after = doc.y;
      write(amount, 48, y, { width, align: "right" });
      doc.y = Math.max(after, doc.y);
    };

    // Header: logo + unit details on the left, invoice title block on the right.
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
    write("Invoice", 48, 48, { width, align: "right" });
    style(400, 9);
    write(`Invoice No.: ${invoice.number}`, 48, undefined, { width, align: "right" });
    write(`Date: ${invoice.date.toLocaleDateString("en-IN")}`, 48, undefined, { width, align: "right" });
    if (invoice.orderDate) write(`Order date: ${invoice.orderDate.toLocaleDateString("en-IN")}`, 48, undefined, { width, align: "right" });
    if (invoice.deliveryDate) write(`Delivery date: ${invoice.deliveryDate.toLocaleDateString("en-IN")}`, 48, undefined, { width, align: "right" });
    doc.y = Math.max(doc.y, leftBottom) + 8;
    doc.moveDown(1);

    if (customer) {
      style(700, 10);
      write("Bill to", 48);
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

    // The job as one line: Description | Quantity | Rate | Amount.
    const col = { desc: 48, qty: 48 + width - 230, unit: 48 + width - 160, price: 48 + width - 80 };
    const descW = col.qty - col.desc - 10;
    style(700, 9);
    doc.rect(48, doc.y - 3, width, 18).fill("#f1f1f1");
    doc.fillColor("#000");
    const hy = doc.y;
    write("Description", col.desc + 4, hy);
    write("Quantity", col.qty, hy, { width: 60, align: "right" });
    write("Rate", col.unit, hy, { width: 70, align: "right" });
    write("Amount", col.price, hy, { width: 76, align: "right" });
    doc.y = hy + 18;
    const top = doc.y + 4;
    style(700, 9);
    write(invoice.jobTitle, col.desc + 4, top, { width: descW });
    if (invoice.description) {
      style(400, 8.5);
      doc.fillColor("#333");
      write(invoice.description, col.desc + 4, undefined, { width: descW });
      doc.fillColor("#000");
    }
    const after = doc.y;
    style(400, 9);
    const qty = invoice.quantity ?? 0;
    if (qty) {
      write(qty.toLocaleString("en-IN"), col.qty, top, { width: 60, align: "right" });
      write(money2(money.subtotal / qty), col.unit, top, { width: 70, align: "right" });
    }
    write(rs(money.subtotal), col.price, top, { width: 76, align: "right" });
    doc.y = Math.max(after, top + 12) + 6;
    doc.moveTo(48, doc.y).lineTo(48 + width, doc.y).strokeColor("#ddd").stroke();
    doc.moveDown(0.5);

    ensure(80);
    style(400, 9);
    if (money.gstPercent > 0) {
      amountLine("Subtotal", rs(money.subtotal), col.unit - 60);
      amountLine(`GST ${money.gstPercent}%`, rs(money.tax), col.unit - 60);
    }
    doc.moveTo(col.unit - 60, doc.y).lineTo(48 + width, doc.y).strokeColor("#999").stroke();
    doc.moveDown(0.3);
    style(700, 11);
    amountLine("Total Amount", rs(money.total), col.unit - 60);
    style(400, 9);

    // Payments received.
    if (payments.length || Math.abs(input.earlierPaid) >= 0.005) {
      doc.moveDown();
      ensure(40);
      style(700, 9);
      write("Payments received", 48);
      style(400, 9);
      if (input.earlierPaid >= 0.005) amountLine("Earlier payments", rs(input.earlierPaid), 48);
      else if (input.earlierPaid <= -0.005) amountLine("Adjustment", `- ${rs(Math.abs(input.earlierPaid))}`, 48);
      for (const p of payments) {
        const label = `${p.date.toLocaleDateString("en-IN")}${p.method ? ` · ${p.method}` : ""}${p.note ? ` · ${p.note}` : ""}`;
        amountLine(label, `${p.amount < 0 ? "- " : ""}${rs(Math.abs(p.amount))}`, 48);
      }
    }
    doc.moveDown(0.3);
    doc.moveTo(col.unit - 60, doc.y).lineTo(48 + width, doc.y).strokeColor("#999").stroke();
    doc.moveDown(0.3);
    style(400, 9);
    amountLine("Total received", rs(money.paid), col.unit - 60);
    style(700, 11);
    amountLine(money.balance > 0 ? "Balance due" : "Balance", rs(money.balance), col.unit - 60);
    style(400, 9);

    if (input.showBranding && unit.termsText) {
      doc.moveDown();
      ensure(40);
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
