import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePermission } from "@/lib/auth/session";
import { customerWhatsApp, toE164 } from "@/lib/notify/whatsapp";
import { CustomerForm } from "@/components/customers/customer-form";
import { CustomerJobs, type JobRow } from "@/components/customers/customer-jobs";
import { ConfirmSubmit } from "@/components/ui/confirm-submit";
import { WORK_STATUS_LABEL } from "@/modules/jobs/service";
import { deleteCustomerAction, saveCustomerAction } from "../actions";

const money = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const date = (d: Date | null) => (d ? d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "—");
const STATUS: Record<string, string> = { DRAFT: "bg-amber-50 text-amber-800", FINALISED: "bg-green-50 text-green-800", CANCELLED: "bg-neutral-100 text-neutral-600" };
const WORK_TONE: Record<string, string> = { PENDING: "bg-amber-50 text-amber-800", ONGOING: "bg-blue-50 text-blue-800", COMPLETED: "bg-green-50 text-green-800", DELIVERED: "bg-neutral-100 text-neutral-600" };
/** wa.me needs the number with country code and digits only; 10-digit Indian mobiles get 91. */
const waNumber = (m: string) => {
  const d = m.replace(/\D/g, "");
  return d.length === 10 ? `91${d}` : d;
};

export default async function CustomerPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string }> }) {
  const { id } = await params;
  const { error } = await searchParams;
  const { db, can } = await requirePermission("customers.view");
  const seeQuotes = can("quotations.view");
  const seeJobs = can("jobs.view");
  const seeMoney = can("jobs.money");
  const c = await db.customer.findFirst({ where: { id, deletedAt: null } });
  if (!c) notFound();
  const [quotes, quoteCount, jobs, jobCount, sums, openJobs] = await Promise.all([
    seeQuotes ? db.quotation.findMany({ where: { customerId: id }, orderBy: { createdAt: "desc" }, take: 10 }) : [],
    seeQuotes ? db.quotation.count({ where: { customerId: id } }) : 0,
    seeJobs ? db.job.findMany({ where: { customerId: id, deletedAt: null }, orderBy: { createdAt: "desc" }, take: 10 }) : [],
    seeJobs ? db.job.count({ where: { customerId: id, deletedAt: null } }) : 0,
    seeMoney ? db.job.aggregate({ where: { customerId: id, deletedAt: null }, _sum: { amount: true, paid: true, balance: true } }) : { _sum: { amount: null, paid: null, balance: null } },
    seeJobs ? db.job.count({ where: { customerId: id, deletedAt: null, workStatus: { in: ["PENDING", "ONGOING"] } } }) : 0,
  ]);
  const balance = Number(sums._sum.balance ?? 0);
  const contact = [c.contactPerson, c.mobile, c.email].filter(Boolean).join(" · ");
  const wa = customerWhatsApp(c) ?? (c.mobile || c.whatsapp);
  const jobRows: JobRow[] = jobs.map((j) => ({
    id: j.id,
    title: j.title,
    subtitle: `${j.quantity ? `${j.quantity} pcs · ` : ""}delivery ${date(j.deliveryDate)}`,
    status: j.workStatus,
    statusLabel: WORK_STATUS_LABEL[j.workStatus],
    tone: WORK_TONE[j.workStatus],
    due: seeMoney && j.balance !== null && Number(j.balance) > 0 ? money(Number(j.balance)) : null,
  }));

  return (
    <main className="space-y-6">
      <div>
        <Link href="/customers" className="text-sm text-neutral-500 hover:text-neutral-900">← Customers</Link>
        <div className="mt-2 flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-2xl font-semibold">{c.companyName}</h1>
            {contact && <p className="mt-1 text-sm text-neutral-600">{contact}</p>}
            {!toE164(c.mobile) && toE164(c.whatsapp) && <p className="text-sm text-amber-800">WhatsApp messages go to an older saved number, {c.whatsapp}. Save a valid mobile below to replace it.</p>}
            {c.taxNumber && <p className="text-sm text-neutral-600">GST / TAX no: {c.taxNumber}</p>}
            {c.address && <p className="text-sm text-neutral-500">{c.address}</p>}
            <div className="mt-3 flex flex-wrap gap-2 text-sm">
              {c.mobile && <a href={`tel:${c.mobile.replace(/[^\d+]/g, "")}`} className="rounded-md border border-neutral-300 bg-white px-3 py-1.5 hover:bg-neutral-50">Call</a>}
              {wa && <a href={`https://wa.me/${waNumber(wa)}`} target="_blank" rel="noopener noreferrer" className="rounded-md border border-neutral-300 bg-white px-3 py-1.5 hover:bg-neutral-50">WhatsApp</a>}
              {c.email && <a href={`mailto:${c.email}`} className="rounded-md border border-neutral-300 bg-white px-3 py-1.5 hover:bg-neutral-50">Email</a>}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {can("quotations.edit") && <Link href={`/quotations/new?customerId=${c.id}`} className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800">New quotation</Link>}
            {can("jobs.edit") && <Link href={`/jobs/new?customerId=${c.id}`} className="rounded-md border border-neutral-300 bg-white px-4 py-2 text-sm hover:bg-neutral-50">New job</Link>}
          </div>
        </div>
      </div>
      {error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      {(seeMoney || seeJobs) && (
        <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {seeMoney && <Stat label="Billed (jobs)" value={money(Number(sums._sum.amount ?? 0))} />}
          {seeMoney && <Stat label="Paid" value={money(Number(sums._sum.paid ?? 0))} />}
          {seeMoney && <Stat label="Balance due" value={money(balance)} tone={balance > 0 ? "text-red-700" : undefined} />}
          {seeJobs && <Stat label="Open jobs" value={String(openJobs)} />}
        </dl>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        {seeQuotes && <section className="overflow-hidden rounded-lg border border-neutral-200 bg-white">
          <h2 className="border-b border-neutral-100 px-4 py-3 font-medium">Quotations <span className="text-sm font-normal text-neutral-500">({quoteCount})</span></h2>
          {quotes.length === 0 ? (
            <p className="px-4 py-6 text-sm text-neutral-500">None yet.</p>
          ) : (
            <ul className="divide-y divide-neutral-100">
              {quotes.map((q) => (
                <li key={q.id}>
                  <Link href={`/quotations/${q.id}`} className="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-neutral-50">
                    <span className="text-sm"><span className="font-medium">{q.number ?? "Draft"}</span> <span className="text-neutral-500">· {date(q.createdAt)}</span></span>
                    <span className="flex items-center gap-2 text-sm">{money(Number(q.total))}<span className={`rounded px-1.5 py-0.5 text-xs ${STATUS[q.status] ?? ""}`}>{q.status.toLowerCase()}</span></span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {quoteCount > quotes.length && (
            <Link href={`/quotations?q=${encodeURIComponent(c.companyName)}`} className="block border-t border-neutral-100 px-4 py-2 text-xs text-neutral-600 hover:bg-neutral-50">Showing the latest {quotes.length} · view all →</Link>
          )}
        </section>}
        {seeJobs && <section className="overflow-hidden rounded-lg border border-neutral-200 bg-white">
          <h2 className="border-b border-neutral-100 px-4 py-3 font-medium">Jobs <span className="text-sm font-normal text-neutral-500">({jobCount})</span></h2>
          {jobs.length === 0 ? (
            <p className="px-4 py-6 text-sm text-neutral-500">None yet.</p>
          ) : (
            <CustomerJobs customerId={c.id} jobs={jobRows} canPay={seeMoney && can("jobs.payments")} canEdit={can("jobs.edit")} canDelete={can("jobs.delete")} />
          )}
          {jobCount > jobs.length && (
            <Link href={`/jobs?customer=${c.id}`} className="block border-t border-neutral-100 px-4 py-2 text-xs text-neutral-600 hover:bg-neutral-50">Showing the latest {jobs.length} · view all {jobCount} jobs →</Link>
          )}
        </section>}
      </div>

      {can("customers.edit") && (
        <details className="rounded-lg border border-neutral-200 bg-white">
          <summary className="cursor-pointer px-4 py-3 font-medium">Edit customer details</summary>
          <div className="border-t border-neutral-100 p-6"><CustomerForm action={saveCustomerAction} customer={c} /></div>
        </details>
      )}

      {can("customers.delete") && (
        <form action={deleteCustomerAction}>
          <input type="hidden" name="id" value={c.id} />
          <ConfirmSubmit label="Remove customer (quotations and jobs are kept)" question={`Remove ${c.companyName}? Their quotations and jobs are kept.`} confirmLabel="Yes, remove customer" />
        </form>
      )}
    </main>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="rounded-lg border border-neutral-200 bg-white p-4">
      <dt className="text-sm text-neutral-500">{label}</dt>
      <dd className={`mt-1 text-xl font-semibold tabular-nums ${tone ?? ""}`}>{value}</dd>
    </div>
  );
}
