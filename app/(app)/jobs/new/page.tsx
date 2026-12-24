import Link from "next/link";
import { requirePermission } from "@/lib/auth/session";
import { JobForm } from "@/components/customers/job-form";
import { saveJobAction } from "../actions";
import { quotationName } from "@/modules/quotations/name";

/** ?customerId= pre-selects a customer; ?quotationId= links a finalised quotation and pre-fills the amount. */
export default async function NewJobPage({ searchParams }: { searchParams: Promise<{ customerId?: string; quotationId?: string }> }) {
  const sp = await searchParams;
  const { db, can } = await requirePermission("jobs.edit");
  const customers = await db.customer.findMany({ where: { deletedAt: null }, select: { id: true, companyName: true }, orderBy: { companyName: "asc" } });
  const q = sp.quotationId && can("quotations.view") ? await db.quotation.findFirst({ where: { id: sp.quotationId, status: "FINALISED" } }) : null;
  const firstTitle = q ? ((q.itemsJson as { items?: { title: string }[] }).items?.map((i) => i.title).join(", ") ?? "") : "";
  return (
    <main className="max-w-2xl">
      <Link href="/jobs" className="text-sm underline">← Job works</Link>
      <h1 className="mt-2 mb-6 text-2xl font-semibold">New job{q?.number ? ` from ${quotationName(q)}` : ""}</h1>
      <div className="rounded-lg border border-neutral-200 bg-white p-6">
        <JobForm
          action={saveJobAction}
          customers={customers}
          showAmount={can("jobs.money")}
          showPaid={can("jobs.payments")}
          job={{
            customerId: q?.customerId ?? sp.customerId,
            quotationId: q?.id ?? null,
            title: firstTitle,
            amount: q && can("jobs.money") ? Number(q.total).toFixed(2) : null,
            orderDate: new Date().toISOString().slice(0, 10),
          }}
        />
      </div>
    </main>
  );
}
