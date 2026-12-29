import type { TenantDb } from "@/lib/tenancy/tenant-db";
import { quotationFile, quotationName } from "@/modules/quotations/name";
import type { QuotationDoc } from "@/modules/quotations/service";
import { renderJobCardPdf, type JobCardInput } from "./job-card-pdf";
import { productionOf } from "./production";

export class JobCardError extends Error {}

type Opts = { compress?: boolean; onText?: (t: string) => void; now?: Date };

const WARNING: Record<string, string> = {
  CANCELLED: "This quotation is cancelled. Check before starting work.",
  DRAFT: "This quotation is not finalised. Check before starting work.",
};

/** The production side of a quotation: no prices and no customer contact details. */
export async function jobCardQuotation(db: TenantDb, quotationId: string | null) {
  if (!quotationId) return null;
  const q = await db.quotation.findFirst({ where: { id: quotationId }, select: { number: true, revision: true, status: true, itemsJson: true } });
  if (!q) return null;
  return { name: quotationName(q), file: quotationFile(q), status: q.status, warning: WARNING[q.status], production: productionOf(q.itemsJson as unknown as QuotationDoc) };
}

/** Like the invoice number: always the same for one job, nothing is stored. */
const jobNumber = (id: string) => `JOB-${id.slice(-6).toUpperCase()}`;

async function unitOf(db: TenantDb, organizationId: string) {
  const org = await db.organization.findFirst({ where: { id: organizationId }, include: { plan: true } });
  return org && { unitName: org.name, madeWithKoteme: !org.plan || org.plan.isFree };
}

/** Job card of one of the unit's jobs (tenant-scoped; null if not found). */
export async function jobCardForJob(db: TenantDb, organizationId: string, id: string, opts: Opts = {}) {
  const job = await db.job.findFirst({
    where: { id, deletedAt: null },
    select: { id: true, title: true, description: true, quantity: true, orderDate: true, deliveryDate: true, quotationId: true, customer: { select: { companyName: true } } },
  });
  if (!job) return null;
  const [unit, quotation] = await Promise.all([unitOf(db, organizationId), jobCardQuotation(db, job.quotationId)]);
  if (!unit) return null;
  const number = jobNumber(job.id);
  const input: JobCardInput = {
    ...unit,
    printedAt: opts.now ?? new Date(),
    jobNumber: number,
    quotation: quotation?.name,
    customer: job.customer.companyName,
    title: job.title,
    quantity: job.quantity,
    orderDate: job.orderDate,
    deliveryDate: job.deliveryDate,
    notes: job.description,
    warning: quotation?.warning,
    production: quotation?.production ?? { parts: [], extras: [] },
  };
  return { pdf: await renderJobCardPdf(input, opts), file: `Job-card-${number}.pdf` };
}

/** Job card straight from a finalised quotation, before a job exists. */
export async function jobCardForQuotation(db: TenantDb, organizationId: string, id: string, opts: Opts = {}) {
  const [unit, quotation, q] = await Promise.all([
    unitOf(db, organizationId),
    jobCardQuotation(db, id),
    db.quotation.findFirst({ where: { id }, select: { customer: { select: { companyName: true } } } }),
  ]);
  if (!unit || !quotation || !q) return null;
  if (quotation.status !== "FINALISED") throw new JobCardError("Only a finalised quotation has a job card.");
  const input: JobCardInput = {
    ...unit,
    printedAt: opts.now ?? new Date(),
    quotation: quotation.name,
    customer: q.customer?.companyName ?? "",
    title: [...new Set(quotation.production.parts.map((p) => p.title.split(" — ")[0]))].join(", "),
    production: quotation.production,
  };
  return { pdf: await renderJobCardPdf(input, opts), file: `Job-card-${quotation.file}` };
}
