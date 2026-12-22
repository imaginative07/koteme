import Link from "next/link";
import { requirePermission } from "@/lib/auth/session";
import { listsForOrg } from "@/modules/pricing/lists";
import { builderOptions } from "@/modules/quotations/options";
import { previewNewFinalise } from "@/modules/quotations/service";
import { QuoteBuilder } from "@/components/quotations/builder";

export default async function NewQuotationPage({ searchParams }: { searchParams: Promise<{ customerId?: string }> }) {
  const { customerId } = await searchParams;
  const { organization, db, can } = await requirePermission("quotations.edit");
  const [lists, customers, finaliseCost] = await Promise.all([
    listsForOrg(organization.id),
    db.customer.findMany({ where: { deletedAt: null }, select: { id: true, companyName: true }, orderBy: { companyName: "asc" } }),
    can("quotations.finalise") ? previewNewFinalise({ organizationId: organization.id }) : null,
  ]);
  return (
    <main>
      <Link href="/quotations" className="text-sm underline">← Quotations</Link>
      <h1 className="mt-2 mb-6 text-2xl font-semibold">New quotation</h1>
      <QuoteBuilder id={null} revision={1} version={1} options={builderOptions(lists)} customers={customers} customerLocked={false} canAddCustomer={can("customers.edit")} finaliseCost={finaliseCost} defaultCustomerId={customers.some((c) => c.id === customerId) ? customerId : undefined} />
    </main>
  );
}
