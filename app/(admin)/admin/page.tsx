import Link from "next/link";
import { adminAreas, requirePlatformAdmin } from "@/lib/auth/session";
import { prisma } from "@/lib/db/prisma";
import { earningsByMonth } from "@/modules/billing/service";

const money = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
const num = (v: unknown) => Number(v ?? 0);
const day = (d: Date) => d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
const DAY = 86_400_000;

function istMonthStart(now: Date) {
  const ymd = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(now);
  return { start: new Date(`${ymd.slice(0, 8)}01T00:00:00+05:30`), key: ymd.slice(0, 7) };
}

export default async function AdminHome() {
  const user = await requirePlatformAdmin();
  const areas = adminAreas(user);
  const superadmin = areas.includes("billing"); // income figures: superadmin or admins with Billing & income
  const canUnits = areas.includes("units");
  const now = new Date();
  const { start: monthStart, key: monthKey } = istMonthStart(now);
  const since30 = new Date(now.getTime() - 30 * DAY);
  const units = { isArchive: false, spamAt: null, status: { not: "SUSPENDED" as const } };
  // The archive (deleted old accounts), units marked as spam and removed units are not platform activity.
  const archiveIds = (await prisma.organization.findMany({ where: { OR: [{ isArchive: true }, { spamAt: { not: null } }, { status: "SUSPENDED" }] }, select: { id: true } })).map((o) => o.id);
  const live = { organizationId: { notIn: archiveIds } };

  const [
    unitCount, newUnits, pendingVerify, planGroups, plans, activeQ, activeJ,
    paidNow, grantedNow, expiring, issues,
    quotesAll, quotesMonth, jobsOpen, jobMoney, paymentsMonth, creditsMonth,
    recentUnits, topUnits, userCount,
  ] = await Promise.all([
    prisma.organization.count({ where: units }),
    prisma.organization.count({ where: { ...units, createdAt: { gte: monthStart } } }),
    prisma.organization.count({ where: { ...units, status: "PENDING_VERIFICATION" } }),
    prisma.organization.groupBy({ by: ["planId"], where: units, _count: true }),
    prisma.plan.findMany({ select: { id: true, name: true, sortOrder: true } }),
    prisma.quotation.groupBy({ by: ["organizationId"], where: { createdAt: { gte: since30 } } }),
    prisma.job.groupBy({ by: ["organizationId"], where: { createdAt: { gte: since30 } } }),
    prisma.subscription.findMany({ where: { status: "SUCCESS", grantedByAdmin: false, startsAt: { lte: now }, endsAt: { gt: now } }, select: { organizationId: true }, distinct: ["organizationId"] }),
    prisma.subscription.findMany({ where: { status: "SUCCESS", grantedByAdmin: true, startsAt: { lte: now }, endsAt: { gt: now } }, select: { organizationId: true }, distinct: ["organizationId"] }),
    prisma.subscription.findMany({
      where: { status: "SUCCESS", endsAt: { gt: now, lte: new Date(now.getTime() + 30 * DAY) } },
      orderBy: { endsAt: "asc" }, take: 6, include: { organization: { select: { id: true, name: true } }, plan: { select: { name: true } } },
    }),
    prisma.paymentIssue.count({ where: { resolvedAt: null } }),
    prisma.quotation.aggregate({ where: { status: "FINALISED", organization: units }, _count: true, _sum: { total: true } }),
    prisma.quotation.aggregate({ where: { status: "FINALISED", finalisedAt: { gte: monthStart }, organization: units }, _count: true, _sum: { total: true } }),
    prisma.job.aggregate({ where: { ...live, deletedAt: null, workStatus: { in: ["PENDING", "ONGOING"] } }, _count: true, _sum: { amount: true } }),
    prisma.job.aggregate({ where: { ...live, deletedAt: null }, _sum: { paid: true, balance: true } }),
    prisma.jobPayment.aggregate({ where: { ...live, receivedAt: { gte: monthStart } }, _sum: { amount: true } }),
    prisma.creditLedger.aggregate({ where: { reason: { in: ["QUOTATION", "QUOTATION_REVISION"] }, createdAt: { gte: monthStart } }, _sum: { delta: true } }),
    prisma.organization.findMany({ where: units, orderBy: { createdAt: "desc" }, take: 6, include: { plan: { select: { name: true } } } }),
    prisma.quotation.groupBy({ by: ["organizationId"], where: { ...live, status: "FINALISED", finalisedAt: { gte: since30 } }, _count: true, _sum: { total: true }, orderBy: { _count: { organizationId: "desc" } }, take: 6 }),
    prisma.user.count(),
  ]);
  const earnings = superadmin ? await earningsByMonth({ userId: user.id, platformRole: user.platformRole }) : [];
  const active30 = new Set([...activeQ, ...activeJ].map((r) => r.organizationId).filter((id) => !archiveIds.includes(id))).size;
  const planName = new Map(plans.map((p) => [p.id, p]));
  const byPlan = planGroups
    .map((g) => ({ name: g.planId ? planName.get(g.planId)?.name ?? "—" : "No plan", order: g.planId ? planName.get(g.planId)?.sortOrder ?? 9 : 9, n: g._count }))
    .sort((a, b) => a.order - b.order);
  const totalIncome = earnings.reduce((a, e) => a + Number(e.total), 0);
  const thisMonth = earnings.find((e) => e.month === monthKey);
  const thisYear = earnings.filter((e) => e.month.startsWith(monthKey.slice(0, 4)));
  const gstYear = thisYear.reduce((a, e) => a + Number(e.gst), 0);
  // Last 12 months, oldest first, with empty months shown as 0.
  const months = Array.from({ length: 12 }, (_, i) => {
    const d = new Date(Date.UTC(Number(monthKey.slice(0, 4)), Number(monthKey.slice(5, 7)) - 1 - (11 - i), 1));
    const key = d.toISOString().slice(0, 7);
    const e = earnings.find((x) => x.month === key);
    return { key, label: d.toLocaleDateString("en-IN", { month: "short", timeZone: "UTC" }), total: e ? Number(e.total) : 0, count: e?.count ?? 0 };
  });
  const maxMonth = Math.max(1, ...months.map((m) => m.total));
  const topNames = new Map((await prisma.organization.findMany({ where: { id: { in: topUnits.map((t) => t.organizationId) } }, select: { id: true, name: true } })).map((o) => [o.id, o.name]));

  return (
    <main className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Overview</h1>
          <p className="mt-1 text-sm text-neutral-500">{now.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" })}</p>
        </div>
        {issues > 0 && superadmin && (
          <Link href="/admin/billing" className="rounded-md bg-red-50 px-3 py-2 text-sm font-medium text-red-800 hover:bg-red-100">{issues} payment{issues === 1 ? "" : "s"} need action →</Link>
        )}
      </div>

      {superadmin && (
        <section aria-labelledby="income" className="grid gap-4 lg:grid-cols-3">
          <h2 id="income" className="sr-only">Income</h2>
          <div className="grid gap-3 sm:grid-cols-3 lg:col-span-3">
            <Card label="Income this month" value={money(Number(thisMonth?.total ?? 0))} hint={`${thisMonth?.count ?? 0} plan payment${thisMonth?.count === 1 ? "" : "s"}`} tone="text-green-700" href="/admin/billing" />
            <Card label={`Income ${monthKey.slice(0, 4)}`} value={money(thisYear.reduce((a, e) => a + Number(e.total), 0))} hint={`GST collected ${money(gstYear)}`} href="/admin/billing" />
            <Card label="Income all time" value={money(totalIncome)} hint="Plan payments incl. old PayU history" href="/admin/billing" />
          </div>
          <figure className="rounded-xl border border-neutral-200 bg-white p-5 lg:col-span-3">
            <figcaption className="flex items-baseline justify-between text-sm">
              <span className="font-medium">Plan income, last 12 months</span>
              <span className="text-neutral-500">{months.some((m) => m.total) ? `peak ${money(maxMonth)}` : ""}</span>
            </figcaption>
            {!months.some((m) => m.total) && (
              <p className="mt-3 text-sm text-neutral-500">No plan payments in the last 12 months{earnings[0] ? ` — the last one was in ${earnings[0].month}` : ""}.</p>
            )}
            <div className="mt-4 flex h-40 items-end gap-1.5" role="img" aria-label="Monthly plan income for the last 12 months">
              {months.map((m) => (
                <div key={m.key} className="group relative flex h-full flex-1 flex-col justify-end">
                  <div
                    className="w-full rounded-t bg-blue-600 transition-opacity group-hover:opacity-80"
                    style={{ height: m.total ? `${Math.max(3, (m.total / maxMonth) * 100)}%` : "2px", opacity: m.total ? 1 : 0.25 }}
                  />
                  <span className="pointer-events-none absolute -top-9 left-1/2 hidden -translate-x-1/2 whitespace-nowrap rounded bg-neutral-900 px-2 py-1 text-xs text-white group-hover:block">
                    {m.label}: {money(m.total)} · {m.count} payment{m.count === 1 ? "" : "s"}
                  </span>
                </div>
              ))}
            </div>
            <div className="mt-1 flex gap-1.5 text-center text-[11px] text-neutral-500">{months.map((m) => <span key={m.key} className="flex-1">{m.label}</span>)}</div>
            <details className="mt-3 text-sm">
              <summary className="cursor-pointer text-neutral-500">Show as table</summary>
              <table className="mt-2 w-full max-w-md"><tbody>{months.map((m) => <tr key={m.key}><td className="py-0.5">{m.key}</td><td className="text-right tabular-nums">{money(m.total)}</td><td className="pl-3 text-right text-neutral-500">{m.count}</td></tr>)}</tbody></table>
            </details>
          </figure>
        </section>
      )}

      {!canUnits && !superadmin && <p className="text-sm text-neutral-600">You have no admin areas yet. Ask the superadmin for access.</p>}
      {canUnits && (<>
      <section aria-labelledby="units">
        <h2 id="units" className="mb-3 text-xs font-medium uppercase tracking-wide text-neutral-500">Printing units</h2>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Card label="Units" value={String(unitCount)} hint={`${newUnits} new this month · ${userCount} users`} href="/admin/units" />
          <Card label="Active (last 30 days)" value={String(active30)} hint="Made a quotation or job" href="/admin/units" />
          <Card label="On a paid plan now" value={String(paidNow.length)} hint={`${grantedNow.length} more on a free admin grant`} href="/admin/units" />
          <Card label="Awaiting email check" value={String(pendingVerify)} hint="Signed up, email not confirmed" href="/admin/users" />
        </div>
        <p className="mt-3 text-sm text-neutral-600">
          By plan: {byPlan.map((p, i) => <span key={p.name}>{i ? " · " : ""}<strong>{p.n}</strong> {p.name}</span>)}
        </p>
      </section>

      <section aria-labelledby="work">
        <h2 id="work" className="mb-3 text-xs font-medium uppercase tracking-wide text-neutral-500">Work across all units</h2>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Card label="Quotations this month" value={String(quotesMonth._count)} hint={`${money(num(quotesMonth._sum.total))} quoted · ${quotesAll._count} all time`} />
          <Card label="Jobs running" value={String(jobsOpen._count)} hint={`${money(num(jobsOpen._sum.amount))} of open work`} />
          <Card label="Units' money pending" value={money(num(jobMoney._sum.balance))} hint={`${money(num(jobMoney._sum.paid))} collected by units`} />
          <Card label="Credits used this month" value={String(Math.abs(num(creditsMonth._sum.delta)))} hint={`${money(num(paymentsMonth._sum.amount))} job payments recorded`} />
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-3">
        <Panel title="Most active (30 days)" href="/admin/units">
          {topUnits.length === 0 ? <Empty text="No quotations in the last 30 days." /> : (
            <ul className="divide-y divide-neutral-100">
              {topUnits.map((t) => (
                <li key={t.organizationId}>
                  <Link href={`/admin/units/${t.organizationId}`} className="flex justify-between gap-3 px-4 py-2.5 text-sm hover:bg-neutral-50">
                    <span className="truncate font-medium">{topNames.get(t.organizationId) ?? "—"}</span>
                    <span className="shrink-0 text-neutral-600">{t._count} · {money(num(t._sum.total))}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel title="Plans ending in 30 days" href="/admin/units">
          {expiring.length === 0 ? <Empty text="No plans end in the next 30 days." /> : (
            <ul className="divide-y divide-neutral-100">
              {expiring.map((s) => (
                <li key={s.id}>
                  <Link href={`/admin/units/${s.organization.id}`} className="flex justify-between gap-3 px-4 py-2.5 text-sm hover:bg-neutral-50">
                    <span className="truncate"><span className="font-medium">{s.organization.name}</span> <span className="text-neutral-500">· {s.plan.name}</span></span>
                    <span className="shrink-0 text-amber-700">{day(s.endsAt)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel title="Newest units" href="/admin/units">
          <ul className="divide-y divide-neutral-100">
            {recentUnits.map((o) => (
              <li key={o.id}>
                <Link href={`/admin/units/${o.id}`} className="flex justify-between gap-3 px-4 py-2.5 text-sm hover:bg-neutral-50">
                  <span className="truncate font-medium">{o.name}</span>
                  <span className="shrink-0 text-neutral-500">{o.plan?.name ?? "—"} · {day(o.createdAt)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Panel>
      </div>
      </>)}
    </main>
  );
}

function Card({ label, value, hint, href, tone }: { label: string; value: string; hint: string; href?: string; tone?: string }) {
  const body = (
    <>
      <p className="text-sm text-neutral-500">{label}</p>
      <p className={`mt-1 text-2xl font-semibold tabular-nums ${tone ?? ""}`}>{value}</p>
      <p className="mt-1 truncate text-xs text-neutral-500">{hint}</p>
    </>
  );
  return href ? <Link href={href} className="rounded-xl border border-neutral-200 bg-white p-4 hover:border-neutral-400">{body}</Link> : <div className="rounded-xl border border-neutral-200 bg-white p-4">{body}</div>;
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
function Empty({ text }: { text: string }) {
  return <p className="px-4 py-6 text-center text-sm text-neutral-500">{text}</p>;
}
