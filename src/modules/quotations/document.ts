import { prisma } from "@/lib/db/prisma";
import type { TenantDb } from "@/lib/tenancy/tenant-db";
import { renderQuotationPdf, type PdfInput } from "./pdf";
import { getLogo } from "@/modules/settings/logo";
import { bankLines } from "@/modules/settings/bank-details";
import { quotationFile } from "./name";
import type { QuotationDoc } from "./service";

/** Builds the PDF for one of the unit's quotations (tenant-scoped). Returns null if not found. */
export async function quotationPdf(db: TenantDb, organizationId: string, id: string, opts: { compress?: boolean; onText?: (t: string) => void } = {}) {
  const q = await db.quotation.findFirst({ where: { id }, include: { customer: true } });
  if (!q) return null;
  const org = await db.organization.findFirst({ where: { id: organizationId }, include: { plan: true } });
  if (!org) return null;
  // The user who created the quotation; only the name is read.
  const author = q.createdById ? await prisma.user.findUnique({ where: { id: q.createdById }, select: { name: true } }) : null;
  const input: PdfInput = {
    unit: { name: org.name, address: org.address, city: org.city, state: org.state, gstin: org.gstin, phone: org.phone, altPhone: org.altPhone, termsText: org.termsText, bankLines: bankLines(org) },
    showBranding: !!org.plan && !org.plan.isFree,
    logo: org.logoUrl ? ((await getLogo(organizationId))?.data as Buffer | undefined) ?? null : null,
    quotation: {
      number: q.number,
      status: q.status,
      revision: q.revision,
      date: q.finalisedAt ?? q.createdAt,
      preparedBy: author?.name,
      subtotal: Number(q.subtotal),
      tax: Number(q.taxAmount),
      total: Number(q.total),
      doc: q.itemsJson as unknown as QuotationDoc,
    },
    customer: q.customer,
  };
  const pdf = await renderQuotationPdf(input, opts);
  const file = quotationFile(q);
  return { pdf, file, quotation: q, unitName: org.name };
}
