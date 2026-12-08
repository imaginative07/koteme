import type { TenantDb } from "@/lib/tenancy/tenant-db";
import { getLogo } from "@/modules/settings/logo";
import type { QuotationDoc } from "@/modules/quotations/service";
import { renderInvoicePdf, type InvoiceInput } from "./invoice-pdf";

export class InvoiceError extends Error {}

/** The same job always gets the same number (nothing is stored yet): INV- plus the last 6 characters of its id. */
export const invoiceNumber = (jobId: string) => `INV-${jobId.slice(-6).toUpperCase()}`;

/** A free-text description can be very long: keep the invoice row on one page. */
const shorten = (text: string | null, max: number) => (text && text.length > max ? `${text.slice(0, max).trimEnd()}…` : text);
const dateOnly = (d: Date | null) => d;

/**
 * Builds the invoice PDF for one of the unit's jobs (tenant-scoped; null if not found). The job's amount is the
 * invoice total. If the linked quotation has GST and its total equals the job amount, the GST split is printed;
 * otherwise no tax breakdown is invented.
 */
export async function jobInvoicePdf(db: TenantDb, organizationId: string, id: string, opts: { compress?: boolean; onText?: (t: string) => void; now?: Date } = {}) {
  const job = await db.job.findFirst({ where: { id, deletedAt: null }, include: { customer: true } });
  if (!job) return null;
  if (job.amount === null || Number(job.amount) <= 0) throw new InvoiceError("Set the job amount before creating an invoice.");
  const [org, payments, quotation] = await Promise.all([
    db.organization.findFirst({ where: { id: organizationId }, include: { plan: true } }),
    db.jobPayment.findMany({ where: { jobId: job.id }, orderBy: { receivedAt: "asc" } }),
    job.quotationId ? db.quotation.findFirst({ where: { id: job.quotationId }, select: { status: true, subtotal: true, taxAmount: true, total: true, itemsJson: true } }) : null,
  ]);
  if (!org) return null;

  const total = Number(job.amount);
  const paid = Number(job.paid ?? 0);
  const logged = payments.reduce((a, p) => a + Number(p.amount), 0);
  let subtotal = total;
  let tax = 0;
  let gstPercent = 0;
  if (quotation && quotation.status !== "CANCELLED" && Number(quotation.total) === total && Number(quotation.taxAmount) > 0) {
    subtotal = Number(quotation.subtotal);
    tax = Number(quotation.taxAmount);
    gstPercent = Number((quotation.itemsJson as unknown as QuotationDoc | null)?.gstPercent ?? 0);
  }
  const input: InvoiceInput = {
    unit: { name: org.name, address: org.address, city: org.city, state: org.state, gstin: org.gstin, phone: org.phone, altPhone: org.altPhone, termsText: org.termsText },
    showBranding: !!org.plan && !org.plan.isFree,
    logo: org.logoUrl ? ((await getLogo(organizationId))?.data as Buffer | undefined) ?? null : null,
    invoice: {
      number: invoiceNumber(job.id),
      date: opts.now ?? new Date(),
      jobTitle: job.title,
      description: shorten(job.description, 600),
      quantity: job.quantity,
      orderDate: dateOnly(job.orderDate),
      deliveryDate: dateOnly(job.deliveryDate),
    },
    customer: job.customer,
    money: { subtotal, gstPercent, tax, total, paid, balance: Math.round((total - paid) * 100) / 100 },
    payments: payments.map((p) => ({ date: p.receivedAt, method: p.method, note: p.note, amount: Number(p.amount) })),
    earlierPaid: Math.round((paid - logged) * 100) / 100, // negative = the logged rows add up to more than the job's paid total
  };
  const pdf = await renderInvoicePdf(input, opts);
  return { pdf, file: `${input.invoice.number}.pdf`, job };
}
