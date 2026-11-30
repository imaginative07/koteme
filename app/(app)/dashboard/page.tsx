import Link from "next/link";
import { requireTenant } from "@/lib/auth/session";
import { stockAlerts } from "@/modules/inventory/service";

const money = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
const day = (d: Date) =>
  d.toLocaleDateString("en-IN", { day: "numeric", month: "short", ...(d.getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {}) });
const STATUS: Record<string, string> = { DRAFT: "bg-amber-50 text-amber-800", FINALISED: "bg-green-50 text-green-800", CANCELLED: "bg-neutral-100 text-neutral-600" };
const WORK: Record<string, string> = { PENDING: "Pending", ONGOING: "On-going", COMPLETED: "Completed", DELIVERED: "Delivered" };
const num = (v: unknown) => Number(v ?? 0);

/** Start of today and of this month in India time (the unit's business day). */
function istBounds(now: Date) {
  const ymd = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(now);
  return { today: new Date(`${ymd}T00:00:00+05:30`), month: new Date(`${ymd.slice(0, 8)}01T00:00:00+05:30`), ymd };
}

export default async function DashboardPage() {
  const { organization: o, user, db, role, permissions } = await requireTenant();
  const stock = await stockAlerts({ userId: user.id, organizationId: o.id, role, permissions });
  const now = new Date();
  const { today, month, ymd } = istBounds(now);
  const open = { deletedAt: null, workStatus: { in: ["PENDING", "ONGOING"] as ("PENDING" | "ONGOING")[] } };
  const [receivedToday, jobsToday, quotesToday, receivedMonth, quotesMonth, allPaid, pending, drafts, openJobs, recent, due, topDue] = await Promise.all([
    db.jobPayment.aggregate({ where: { receivedAt: { gte: today } }, _sum: { amount: true }, _count: true }),
    db.job.aggregate({ where: { deletedAt: null, createdAt: { gte: today } }, _sum: { amount: true }, _count: true }),
    db.quotation.aggregate({ where: { status: "FINALISED", finalisedAt: { gte: today } }, _sum: { total: true }, _count: true }),
    db.jobPayment.aggregate({ where: { receivedAt: { gte: month } }, _sum: { amount: true } }),
    db.quotation.aggregate({ where: { status: "FINALISED", finalisedAt: { gte: month } }, _sum: { total: true }, _count: true }),
    db.job.aggregate({ where: { deletedAt: null }, _sum: { paid: true } }),
    db.job.aggregate({ where: { deletedAt: null, balance: { gt: 0 } }, _sum: { balance: true }, _count: true }),
    db.quotation.count({ where: { status: "DRAFT" } }),
    db.job.count({ where: open }),
    db.quotation.findMany({ orderBy: { createdAt: "desc" }, take: 5, include: { customer: { select: { companyName: true } } } }),
    db.job.findMany({ where: { ...open, deliveryDate: { not: null } }, orderBy: { deliveryDate: "asc" }, take: 5, include: { customer: { select: { companyName: true } } } }),
    db.job.findMany({ where: { deletedAt: null, balance: { gt: 0 } }, orderBy: { balance: "desc" }, take: 3, include: { customer: { select: { companyName: true } } } }),
  ]);
  const credits = o.monthlyCredits + o.bonusCredits;
  const renews = o.currentPeriodStart ? new Date(o.currentPeriodStart.getTime() + 30 * 86400000) : null;
  const received = num(allPaid._sum.paid);
  const pendingAmt = num(pending._sum.balance);
  const billed = received + pendingAmt;
  const collected = billed ? Math.round((received / billed) * 100) : 0;
  const todayLabel = now.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Kolkata" });

  return (
    <main className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Hello, {user.name.split(" ")[0]}</h1>
          <p className="mt-1 text-sm text-neutral-500">{todayLabel}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/quotations/new" className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800">New quotation</Link>
          <Link href="/jobs/new" className="rounded-md border border-neutral-300 bg-white px-4 py-2 text-sm hover:bg-neutral-50">New job</Link>
          <Link href="/customers/new" className="rounded-md border border-neutral-300 bg-white px-4 py-2 text-sm hover:bg-neutral-50">Add customer</Link>
        </div>
      </div>

      {o.status === "PENDING_VERIFICATION" && <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">Confirm your email to activate your unit.</p>}
      {credits <= 3 && (
        <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">
          Only {credits} credit{credits === 1 ? "" : "s"} left this month. <Link href="/billing" className="font-medium underline">See plans</Link>
        </p>
      )}

      {stock && (stock.empty > 0 || stock.low > 0) && (
        <Link href={stock.empty ? "/inventory?status=empty" : "/inventory?status=low"} className="block rounded-xl border border-red-200 bg-white p-4 hover:border-red-400">
          <p className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span className="font-medium text-red-800">
              {stock.empty > 0 && `${stock.empty} item${stock.empty === 1 ? "" : "s"} out of stock`}
              {stock.empty > 0 && stock.low > 0 && " · "}
              {stock.low > 0 && <span className="text-amber-800">{stock.low} running low</span>}
            </span>
            <span className="text-red-700">See inventory →</span>
          </p>
          <ul className="mt-2 flex flex-wrap gap-2 text-xs">
            {stock.top.map((i) => (
              <li key={i.id} className={`rounded-full px-2 py-0.5 ${i.status === "empty" ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-800"}`}>
                {i.name}: {Number(i.qty).toLocaleString("en-IN", { maximumFractionDigits: 3 })} {i.unit}
              </li>
            ))}
          </ul>
        </Link>
      )}

      <section aria-labelledby="today">
        <h2 id="today" className="mb-3 text-xs font-medium uppercase tracking-wide text-neutral-500">Today</h2>
        <div className="grid gap-3 sm:grid-cols-3">
          <Card label="Money received" value={money(num(receivedToday._sum.amount))} hint={`${receivedToday._count} payment${receivedToday._count === 1 ? "" : "s"} recorded`} tone="text-green-700" href="/jobs" />
          <Card label="New jobs" value={String(jobsToday._count)} hint={`${money(num(jobsToday._sum.amount))} of work booked`} href="/jobs" />
          <Card label="Quotations sent" value={String(quotesToday._count)} hint={`${money(num(quotesToday._sum.total))} quoted`} href="/quotations?status=FINALISED" />
        </div>
      </section>

      <section aria-label="Money" className="grid gap-3 lg:grid-cols-2">
        <div className="rounded-xl border border-neutral-200 bg-white p-5">
          <p className="text-sm text-neutral-500">Money received</p>
          <p className="mt-1 text-3xl font-semibold tabular-nums text-green-700">{money(received)}</p>
          <p className="mt-1 text-sm text-neutral-500">{money(num(receivedMonth._sum.amount))} recorded this month</p>
          <div className="mt-4 h-2 overflow-hidden rounded-full bg-red-100" aria-hidden>
            <div className="h-full rounded-full bg-green-600" style={{ width: `${collected}%` }} />
          </div>
          <p className="mt-1 text-xs text-neutral-500">{collected}% of {money(billed)} billed on jobs is collected</p>
        </div>
        <Link href="/jobs?status=due" className="group rounded-xl border border-red-200 bg-white p-5 hover:border-red-400">
          <p className="flex items-center justify-between text-sm text-neutral-500">
            Payment pending <span className="text-red-700 group-hover:underline">See all jobs →</span>
          </p>
          <p className="mt-1 text-3xl font-semibold tabular-nums text-red-700">{money(pendingAmt)}</p>
          <p className="mt-1 text-sm text-neutral-500">across {pending._count} job{pending._count === 1 ? "" : "s"}</p>
          {topDue.length > 0 && (
            <ul className="mt-3 space-y-1 border-t border-neutral-100 pt-3 text-sm">
              {topDue.map((j) => (
                <li key={j.id} className="flex justify-between gap-3">
                  <span className="truncate text-neutral-700">{j.customer.companyName} · {j.title}</span>
                  <span className="shrink-0 tabular-nums text-red-700">{money(num(j.balance))}</span>
                </li>
              ))}
            </ul>
          )}
        </Link>
      </section>

      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Credits left" value={String(credits)} hint={`${o.plan?.name ?? "Free"} plan${renews ? ` · renews ${day(renews)}` : ""}`} href="/billing" />
        <Stat label="Quoted this month" value={money(num(quotesMonth._sum.total))} hint={`${quotesMonth._count} quotation${quotesMonth._count === 1 ? "" : "s"}`} href="/quotations?status=FINALISED" />
        <Stat label="Drafts to finish" value={String(drafts)} hint={drafts ? "Not sent yet" : "All caught up"} href="/quotations?status=DRAFT" />
        <Stat label="Open jobs" value={String(openJobs)} hint="Pending or on-going" href="/jobs?status=open" />
      </dl>

      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title="Recent quotations" href="/quotations">
          {recent.length === 0 ? (
            <Empty text="No quotations yet." action={{ href: "/quotations/new", label: "Create your first quotation" }} />
          ) : (
            <ul className="divide-y divide-neutral-100">
              {recent.map((q) => (
                <li key={q.id}>
                  <Link href={`/quotations/${q.id}`} className="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-neutral-50">
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium">{q.customer?.companyName ?? "No customer yet"}</span>
                      <span className="text-xs text-neutral-500">{q.number ?? "Draft"} · {day(q.createdAt)}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-2">
                      <span className="text-sm tabular-nums">{money(num(q.total))}</span>
                      <span className={`rounded px-1.5 py-0.5 text-xs ${STATUS[q.status] ?? ""}`}>{q.status.toLowerCase()}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel title="Jobs due for delivery" href="/jobs?status=open">
          {due.length === 0 ? (
            <Empty text="No open jobs with a delivery date." action={{ href: "/jobs/new", label: "Add a job" }} />
          ) : (
            <ul className="divide-y divide-neutral-100">
              {due.map((j) => {
                const late = j.deliveryDate!.toISOString().slice(0, 10) < ymd;
                return (
                  <li key={j.id}>
                    <Link href={`/jobs/${j.id}`} className="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-neutral-50">
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium">{j.title}</span>
                        <span className="text-xs text-neutral-500">{j.customer.companyName} · {WORK[j.workStatus]}</span>
                      </span>
                      <span className={`shrink-0 text-sm ${late ? "font-medium text-red-700" : "text-neutral-700"}`}>{late ? "Late · " : ""}{day(j.deliveryDate!)}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
      </div>
    </main>
  );
}

function Card({ label, value, hint, href, tone }: { label: string; value: string; hint: string; href: string; tone?: string }) {
  return (
    <Link href={href} className="rounded-xl border border-neutral-200 bg-white p-4 hover:border-neutral-400">
      <p className="text-sm text-neutral-500">{label}</p>
      <p className={`mt-1 text-2xl font-semibold tabular-nums ${tone ?? ""}`}>{value}</p>
      <p className="mt-1 text-xs text-neutral-500">{hint}</p>
    </Link>
  );
}
function Stat({ label, value, hint, href }: { label: string; value: string; hint: string; href: string }) {
  return (
    <Link href={href} className="rounded-lg border border-neutral-200 bg-white p-4 hover:border-neutral-400">
      <dt className="text-sm text-neutral-500">{label}</dt>
      <dd className="mt-1 text-xl font-semibold tabular-nums">{value}</dd>
      <dd className="mt-1 truncate text-xs text-neutral-500">{hint}</dd>
    </Link>
  );
}
function Panel({ title, href, children }: { title: string; href: string; children: React.ReactNode }) {
  return (
    <section className="overflow-hidden rounded-lg border border-neutral-200 bg-white">
      <div className="flex items-center justify-between border-b border-neutral-100 px-4 py-3">
        <h2 className="font-medium">{title}</h2>
        <Link href={href} className="text-sm text-neutral-500 hover:text-neutral-900">View all →</Link>
      </div>
      {children}
    </section>
  );
}
function Empty({ text, action }: { text: string; action: { href: string; label: string } }) {
  return (
    <div className="px-4 py-8 text-center text-sm text-neutral-500">
      {text} <Link href={action.href} className="font-medium text-neutral-900 underline">{action.label}</Link>
    </div>
  );
}
