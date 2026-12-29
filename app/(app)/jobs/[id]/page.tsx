import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePermission } from "@/lib/auth/session";
import { customerWhatsApp } from "@/lib/notify/whatsapp";
import { JobForm } from "@/components/customers/job-form";
import { JobStatusSelect } from "@/components/customers/job-status-select";
import { RecordPayment } from "@/components/customers/record-payment";
import { PAYMENT_METHOD_LABEL } from "@/modules/jobs/service";
import { quotationName } from "@/modules/quotations/name";
import { ProductionDetails } from "@/components/jobs/production-details";
import { jobCardQuotation } from "@/modules/jobs/job-card";
import { deleteJobAction, saveJobAction } from "../actions";
import { JobMaterials } from "./materials";

const d = (v: Date | null) => (v ? v.toISOString().slice(0, 10) : null);
const money = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const date = (v: Date | null) => (v ? v.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "—");
const waNumber = (m: string) => {
  const x = m.replace(/\D/g, "");
  return x.length === 10 ? `91${x}` : x;
};

export default async function JobPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; saved?: string; ok?: string }> }) {
  const { id } = await params;
  const { error, saved, ok } = await searchParams;
  const { db, role, user, organization, permissions, can } = await requirePermission("jobs.view");
  const seeMoney = can("jobs.money");
  const editable = can("jobs.edit");
  const j = await db.job.findFirst({ where: { id, deletedAt: null }, include: { customer: true } });
  if (!j) notFound();
  const [customers, payments, quotation, production] = await Promise.all([
    db.customer.findMany({ where: { OR: [{ deletedAt: null }, { id: j.customerId }] }, select: { id: true, companyName: true }, orderBy: { companyName: "asc" } }),
    seeMoney ? db.jobPayment.findMany({ where: { jobId: j.id }, orderBy: { receivedAt: "desc" } }) : [],
    j.quotationId && can("quotations.view") ? db.quotation.findFirst({ where: { id: j.quotationId }, select: { id: true, number: true, revision: true, total: true } }) : null,
    // What to make, without prices: everyone who sees the job may see it, also without access to quotations.
    jobCardQuotation(db, j.quotationId),
  ]);
  const amount = j.amount === null ? null : Number(j.amount);
  const paid = Number(j.paid ?? 0);
  const balance = j.balance === null ? null : Number(j.balance);
  const pct = amount ? Math.min(100, Math.round((paid / amount) * 100)) : 0;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  const late = j.deliveryDate && j.deliveryDate.toISOString().slice(0, 10) < today && (j.workStatus === "PENDING" || j.workStatus === "ONGOING");
  const c = j.customer;
  const wa = customerWhatsApp(c) ?? (c.mobile || c.whatsapp);
  const legacyPaid = paid - payments.reduce((a, p) => a + Number(p.amount), 0);

  return (
    <main className="space-y-6">
      <div>
        <Link href="/jobs" className="text-sm text-neutral-500 hover:text-neutral-900">← Job works</Link>
        <div className="mt-2 flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-2xl font-semibold">{j.title}</h1>
            <p className="mt-1 text-sm text-neutral-600">
              for <Link href={`/customers/${c.id}`} className="font-medium text-neutral-900 hover:underline">{c.companyName}</Link>
              {c.contactPerson ? ` · ${c.contactPerson}` : ""}
            </p>
            <div className="mt-3 flex flex-wrap gap-2 text-sm">
              {c.mobile && <a href={`tel:${c.mobile.replace(/[^\d+]/g, "")}`} className="rounded-md border border-neutral-300 bg-white px-3 py-1.5 hover:bg-neutral-50">Call</a>}
              {seeMoney && amount ? <a href={`/jobs/${j.id}/invoice`} target="_blank" rel="noopener noreferrer" className="rounded-md bg-neutral-900 px-3 py-1.5 text-white hover:bg-neutral-800">Create invoice</a> : null}
              <a href={`/jobs/${j.id}/job-card`} target="_blank" rel="noopener" className="rounded-md border border-neutral-300 bg-white px-3 py-1.5 hover:bg-neutral-50">Job card</a>
              {wa && <a href={`https://wa.me/${waNumber(wa)}`} target="_blank" rel="noopener noreferrer" className="rounded-md border border-neutral-300 bg-white px-3 py-1.5 hover:bg-neutral-50">WhatsApp</a>}
            </div>
          </div>
          <div className="text-right">
            <p className="mb-1 text-xs text-neutral-500">Work status</p>
            <JobStatusSelect id={j.id} value={j.workStatus} readOnly={!editable} />
          </div>
        </div>
      </div>
      {saved && <p role="status" className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">Job saved.</p>}
      {error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      {seeMoney && <section className="rounded-lg border border-neutral-200 bg-white p-5">
        <div className="grid grid-cols-3 gap-4">
          <div><p className="text-sm text-neutral-500">Amount</p><p className="mt-1 text-xl font-semibold tabular-nums">{amount === null ? "—" : money(amount)}</p></div>
          <div><p className="text-sm text-neutral-500">Received</p><p className="mt-1 text-xl font-semibold tabular-nums text-green-700">{money(paid)}</p></div>
          <div><p className="text-sm text-neutral-500">Balance due</p><p className={`mt-1 text-xl font-semibold tabular-nums ${balance && balance > 0 ? "text-red-700" : ""}`}>{balance === null ? "—" : money(balance)}</p></div>
        </div>
        {amount ? (
          <div className="mt-4">
            <div className="h-2 overflow-hidden rounded-full bg-neutral-100" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Paid">
              <div className="h-full rounded-full bg-green-600" style={{ width: `${pct}%` }} />
            </div>
            <p className="mt-1 text-xs text-neutral-500">{pct}% paid{balance === 0 ? " · fully paid" : ""}</p>
          </div>
        ) : null}
      </section>}

      <div className="grid gap-6 lg:grid-cols-5">
        <section className={`rounded-lg border border-neutral-200 bg-white p-5 ${seeMoney ? "lg:col-span-3" : "lg:col-span-5"}`}>
          <h2 className="font-medium">Job details</h2>
          <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:grid-cols-3">
            <div><dt className="text-neutral-500">Quantity</dt><dd className="font-medium">{j.quantity?.toLocaleString("en-IN") ?? "—"}</dd></div>
            <div><dt className="text-neutral-500">Order date</dt><dd className="font-medium">{date(j.orderDate)}</dd></div>
            <div><dt className="text-neutral-500">Delivery</dt><dd className={`font-medium ${late ? "text-red-700" : ""}`}>{date(j.deliveryDate)}{late ? " · late" : ""}</dd></div>
            {quotation && (
              <div className="col-span-2 sm:col-span-3"><dt className="text-neutral-500">From quotation</dt><dd><Link href={`/quotations/${quotation.id}`} className="font-medium hover:underline">{quotationName(quotation)}</Link>{seeMoney ? ` · ${money(Number(quotation.total))}` : ""}</dd></div>
            )}
          </dl>
          <h3 className="mt-5 text-sm text-neutral-500">Description</h3>
          {j.description ? (
            <p className="mt-1 whitespace-pre-wrap rounded-md bg-neutral-50 p-3 text-sm leading-relaxed">{j.description}</p>
          ) : (
            <p className="mt-1 text-sm text-neutral-400">No description.{editable ? " Add one with “Edit job” below." : ""}</p>
          )}
        </section>

        {seeMoney && <section className="rounded-lg border border-neutral-200 bg-white p-5 lg:col-span-2">
          <h2 className="font-medium">Payments</h2>
          {!can("jobs.payments") ? null : balance === null || balance > 0 ? (
            <div className="mt-3"><RecordPayment jobId={j.id} balance={balance} today={today} /></div>
          ) : (
            <p className="mt-2 rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">Fully paid.</p>
          )}
          <ul className="mt-5 divide-y divide-neutral-100 text-sm">
            {payments.map((p) => (
              <li key={p.id} className="flex items-start justify-between gap-3 py-2">
                <span className="min-w-0">
                  <span className="block">{date(p.receivedAt)}{p.method ? ` · ${PAYMENT_METHOD_LABEL[p.method as keyof typeof PAYMENT_METHOD_LABEL] ?? p.method}` : ""}</span>
                  {p.note && <span className="block truncate text-xs text-neutral-500">{p.note}</span>}
                </span>
                <span className={`shrink-0 tabular-nums font-medium ${Number(p.amount) < 0 ? "text-red-700" : "text-green-700"}`}>{Number(p.amount) < 0 ? "−" : "+"}{money(Math.abs(Number(p.amount)))}</span>
              </li>
            ))}
            {legacyPaid > 0.005 && (
              <li className="flex justify-between gap-3 py-2 text-neutral-500"><span>Received earlier (before payments were logged)</span><span className="tabular-nums">{money(legacyPaid)}</span></li>
            )}
            {payments.length === 0 && legacyPaid <= 0.005 && <li className="py-2 text-neutral-400">No payments yet.</li>}
          </ul>
        </section>}
      </div>

      {production && <ProductionDetails quotation={production} />}

      <JobMaterials
        actor={{ userId: user.id, organizationId: organization.id, role, permissions }}
        jobId={j.id}
        hasQuotation={!!j.quotationId}
        amount={seeMoney ? amount : null}
        sp={{ ok, error: undefined }}
      />

      {editable && <details className="rounded-lg border border-neutral-200 bg-white">
        <summary className="cursor-pointer px-5 py-3 font-medium">Edit job</summary>
        <div className="border-t border-neutral-100 p-6">
          <JobForm
            action={saveJobAction}
            customers={customers}
            showAmount={seeMoney}
            showPaid={can("jobs.payments")}
            job={{
              id: j.id, customerId: j.customerId, quotationId: j.quotationId, title: j.title, description: j.description, quantity: j.quantity,
              amount: j.amount?.toFixed(2) ?? null, paid: j.paid?.toFixed(2) ?? null, orderDate: d(j.orderDate), deliveryDate: d(j.deliveryDate), workStatus: j.workStatus,
            }}
          />
        </div>
      </details>}
      {can("jobs.delete") && (
        <form action={deleteJobAction}><input type="hidden" name="id" value={j.id} /><button className="text-sm text-red-700 underline">Remove job</button></form>
      )}
    </main>
  );
}
