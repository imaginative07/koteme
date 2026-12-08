import Link from "next/link";
import { requirePermission } from "@/lib/auth/session";
import { WORK_STATUS_LABEL, countJobs, listJobs } from "@/modules/jobs/service";
import { Pager, pageHref, pageOf } from "@/components/ui/pager";
import { JobStatusSelect } from "@/components/customers/job-status-select";

const fmt = (d: Date | null) => (d ? d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "—");
const rs = (v: unknown) => (v === null || v === undefined ? "—" : `₹${Number(v).toLocaleString("en-IN", { minimumFractionDigits: 2 })}`);

export default async function JobsPage({ searchParams }: { searchParams: Promise<{ status?: string; q?: string; customer?: string; page?: string; saved?: string; deleted?: string; error?: string }> }) {
  const sp = await searchParams;
  const { db, can } = await requirePermission("jobs.view");
  const money = can("jobs.money");
  const editable = can("jobs.edit");
  if (!money && sp.status === "due") sp.status = undefined;
  const page = pageOf(sp.page);
  const filter = { status: sp.status, search: sp.q, customerId: sp.customer };
  const dueTotal = sp.status === "due" ? Number((await db.job.aggregate({ where: { deletedAt: null, balance: { gt: 0 }, ...(sp.customer ? { customerId: sp.customer } : {}) }, _sum: { balance: true } }))._sum.balance ?? 0) : null;
  const forCustomer = sp.customer ? await db.customer.findFirst({ where: { id: sp.customer }, select: { id: true, companyName: true } }) : null;
  const [jobs, total] = await Promise.all([listJobs(db, filter, { skip: (page - 1) * 50, take: 50 }), countJobs(db, filter)]);
  const tabs = [["", "All"], ["open", "Open"], ...(money ? [["due", "Payment due"]] : []), ...Object.entries(WORK_STATUS_LABEL)];
  return (
    <main>
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Job works</h1>
        {editable && <Link href="/jobs/new" className="rounded-md bg-neutral-900 px-4 py-2 text-sm text-white">New job</Link>}
      </div>
      {(sp.saved || sp.deleted) && <p className="mt-4 rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">{sp.saved ? "Saved." : "Job removed."}</p>}
      {sp.error && <p role="alert" className="mt-4 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{sp.error}</p>}
      {sp.status === "due" && dueTotal !== null && (
        <p className="mt-3 rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">
          <strong>₹{dueTotal.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</strong> pending across {total} job{total === 1 ? "" : "s"}, largest balance first.
        </p>
      )}
      {forCustomer && (
        <p className="mt-3 text-sm text-neutral-600">
          Jobs for <Link href={`/customers/${forCustomer.id}`} className="font-medium text-neutral-900 underline">{forCustomer.companyName}</Link> · <Link href="/jobs" className="underline">show all customers</Link>
        </p>
      )}
      <nav className="mt-4 flex flex-wrap gap-2 text-sm">
        {tabs.map(([v, l]) => (
          <Link key={v} href={pageHref("/jobs", { status: v || undefined, customer: sp.customer }, 1)} className={`rounded-full border px-3 py-1 ${(sp.status ?? "") === v ? "border-neutral-900 bg-neutral-900 text-white" : ""}`}>{l}</Link>
        ))}
      </nav>
      <form className="mt-3">{sp.status && <input type="hidden" name="status" value={sp.status} />}{sp.customer && <input type="hidden" name="customer" value={sp.customer} />}<input name="q" defaultValue={sp.q ?? ""} placeholder="Search by job or customer" className="w-full max-w-md rounded-md border border-neutral-300 px-3 py-2 text-sm" /></form>
      {jobs.length === 0 ? (
        <div className="mt-4 rounded-lg border border-dashed border-neutral-300 bg-white px-4 py-10 text-center text-sm text-neutral-500">
          {sp.q || sp.status ? <>No jobs match. <Link href="/jobs" className="font-medium text-neutral-900 underline">Clear filters</Link></> : <>No jobs yet.{editable && <> <Link href="/jobs/new" className="font-medium text-neutral-900 underline">Add a job</Link></>}</>}
        </div>
      ) : (
        <>
          {/* Phones: one card per job */}
          <ul className="mt-4 space-y-2 md:hidden">
            {jobs.map((j) => (
              <li key={j.id} className="rounded-lg border border-neutral-200 bg-white p-3">
                <div className="flex items-start justify-between gap-3">
                  <Link href={`/jobs/${j.id}`} className="min-w-0">
                    <span className="block truncate font-medium">{j.title}</span>
                    <span className="block truncate text-sm text-neutral-600">{j.customer.companyName}</span>
                  </Link>
                  <JobStatusSelect id={j.id} value={j.workStatus} readOnly={!editable} />
                </div>
                <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-neutral-600">
                  {j.quantity !== null && <span>{j.quantity} pcs</span>}
                  {money && <span>Amount {rs(j.amount)}</span>}
                  {money && j.balance !== null && Number(j.balance) > 0 && <span className="text-red-700">Due {rs(j.balance)}</span>}
                  <span>Delivery {fmt(j.deliveryDate)}</span>
                </div>
              </li>
            ))}
          </ul>
          {/* Wider screens: table */}
          <div className="mt-4 hidden overflow-x-auto rounded-lg border border-neutral-200 bg-white md:block">
            <table className="min-w-full text-sm">
              <thead className="bg-neutral-50 text-left text-neutral-600">
                <tr>
                  {["Job", "Customer", "Qty", ...(money ? ["Amount", "Paid", "Balance"] : []), "Delivery", "Status"].map((h) => (
                    <th key={h} className={`px-3 py-2.5 font-medium ${["Qty", "Amount", "Paid", "Balance"].includes(h) ? "text-right" : ""}`}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {jobs.map((j) => (
                  <tr key={j.id} className="border-t border-neutral-100 hover:bg-neutral-50">
                    <td className="px-3 py-2"><Link className="font-medium hover:underline" href={`/jobs/${j.id}`}>{j.title}</Link></td>
                    <td className="max-w-[14rem] truncate px-3 py-2">{j.customer.companyName}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{j.quantity ?? "—"}</td>
                    {money && <td className="px-3 py-2 text-right tabular-nums">{rs(j.amount)}</td>}
                    {money && <td className="px-3 py-2 text-right tabular-nums">{rs(j.paid)}</td>}
                    {money && <td className={`px-3 py-2 text-right tabular-nums ${j.balance !== null && Number(j.balance) > 0 ? "font-medium text-red-700" : ""}`}>{rs(j.balance)}</td>}
                    <td className="whitespace-nowrap px-3 py-2">{fmt(j.deliveryDate)}</td>
                    <td className="px-3 py-2"><JobStatusSelect id={j.id} value={j.workStatus} readOnly={!editable} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <Pager page={page} size={50} total={total} href={(p) => pageHref("/jobs", { status: sp.status, q: sp.q, customer: sp.customer }, p)} />
    </main>
  );
}
