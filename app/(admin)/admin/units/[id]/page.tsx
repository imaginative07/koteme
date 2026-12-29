import Link from "next/link";
import { notFound } from "next/navigation";
import { randomUUID } from "node:crypto";
import { requireAdminArea } from "@/lib/auth/session";
import { markSpamAction, unmarkSpamAction } from "../../team/actions";
import { prisma } from "@/lib/db/prisma";
import { adjustCreditsAction, grantPlanAction } from "../../billing/actions";
import { ownerLinkAction, releaseStaffAction, removeBusinessAction, restoreBusinessAction, updateBusinessAction, verifyUserAction } from "../actions";
import { OwnerLinkButton, ReleaseStaff, RemoveBusiness } from "@/components/admin/business-forms";
import { isRemoved, removalPhrase } from "@/modules/admin/businesses";
import { quotationName } from "@/modules/quotations/name";

const money = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
const date = (d: Date | null) => (d ? d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "—");
const input = "rounded-md border border-neutral-300 px-2 py-1.5 text-sm";
const REASON: Record<string, string> = { PLAN_GRANT: "Monthly credits", EXPIRY: "Unused credits expired", QUOTATION: "Quotation finalised", QUOTATION_REVISION: "Revision finalised", QUOTATION_REFUND: "Refund (cancelled)", ADMIN_ADJUST: "Adjusted by admin", MIGRATION: "Imported balance" };

export default async function AdminUnitPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  const { id } = await params;
  const flash = await searchParams;
  const { superadmin } = await requireAdminArea("units");
  const now = new Date();
  const o = await prisma.organization.findUnique({ where: { id }, include: { plan: true, members: { include: { user: { select: { id: true, name: true, email: true, phone: true, legacyPasswordWrapped: true, passwordHash: true, legacySource: true, createdAt: true, emailVerified: true, platformRole: true } } } } } });
  if (!o) notFound();
  const since30 = new Date(now.getTime() - 30 * 86_400_000);
  const [subs, ledger, quotes, quotes30, jobsOpen, jobMoney, customers, recentQuotes, plans] = await Promise.all([
    prisma.subscription.findMany({ where: { organizationId: id, status: "SUCCESS" }, orderBy: { startsAt: "desc" }, include: { plan: { select: { name: true } } } }),
    prisma.creditLedger.findMany({ where: { organizationId: id }, orderBy: { createdAt: "desc" }, take: 10 }),
    prisma.quotation.count({ where: { organizationId: id, status: "FINALISED" } }),
    prisma.quotation.count({ where: { organizationId: id, status: "FINALISED", finalisedAt: { gte: since30 } } }),
    prisma.job.count({ where: { organizationId: id, deletedAt: null, workStatus: { in: ["PENDING", "ONGOING"] } } }),
    prisma.job.aggregate({ where: { organizationId: id, deletedAt: null }, _sum: { paid: true, balance: true }, _count: true }),
    prisma.customer.count({ where: { organizationId: id, deletedAt: null } }),
    prisma.quotation.findMany({ where: { organizationId: id }, orderBy: { createdAt: "desc" }, take: 5, select: { number: true, revision: true, status: true, total: true, createdAt: true } }),
    prisma.plan.findMany({ where: { isFree: false, active: true }, orderBy: { sortOrder: "asc" }, select: { id: true, name: true, periodDays: true } }),
  ]);
  const removed = isRemoved(o);
  const owner = o.members.filter((m) => m.role === "OWNER").sort((a, b) => a.id.localeCompare(b.id))[0]?.user;
  const phrase = superadmin && !o.isArchive ? await removalPhrase(o.id) : null;
  const current = subs.find((s) => s.startsAt <= now && s.endsAt > now);
  const paidTotal = subs.filter((s) => !s.grantedByAdmin).reduce((a, s) => a + Number(s.totalAmount), 0);

  return (
    <main className="space-y-6">
      <div>
        <Link href="/admin/units" className="text-sm text-neutral-500 hover:text-neutral-900">← Units</Link>
        <h1 className="mt-2 text-2xl font-semibold">{o.name}</h1>
        <p className="mt-1 text-sm text-neutral-600">
          {[o.city, o.state].filter(Boolean).join(", ") || "No city"} · {o.phone ?? "no phone"} · joined {date(o.createdAt)}
          {o.legacyUserId ? ` · imported from the old app (user ${o.legacyUserId})` : ""}
          {o.isArchive ? " · archive of deleted old accounts" : ""}
          {o.status !== "ACTIVE" && !removed ? ` · ${o.status.toLowerCase().replaceAll("_", " ")}` : ""}
        </p>
        {removed && (
          <div className="mt-2 flex flex-wrap items-center justify-between gap-3 rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">
            <span>This business was removed: its people cannot log in and it is left out of the figures. Its data is kept.</span>
            {superadmin && (
              <form action={restoreBusinessAction}>
                <input type="hidden" name="organizationId" value={o.id} />
                <button className="rounded-md border border-red-300 bg-white px-3 py-1.5 text-red-800 hover:bg-red-100">Restore business</button>
              </form>
            )}
          </div>
        )}
        {o.spamAt && <p className="mt-2 rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">Marked as spam on {date(o.spamAt)}: suspended and left out of platform figures.</p>}
      </div>

      {flash.ok && <p role="status" className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">{flash.ok}</p>}
      {flash.error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{flash.error}</p>}
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Plan" value={o.plan?.name ?? "—"} hint={current ? `${current.grantedByAdmin ? "Admin grant" : "Paid"} until ${date(current.endsAt)}` : "No paid period now"} />
        <Stat label="Credits left" value={String(o.monthlyCredits + o.bonusCredits)} hint={`${o.monthlyCredits} monthly + ${o.bonusCredits} bonus`} />
        <Stat label="Quotations" value={String(quotes)} hint={`${quotes30} in the last 30 days`} />
        <Stat label="Jobs" value={String(jobMoney._count)} hint={`${jobsOpen} running · ${customers} customers`} />
        <Stat label="Units' money collected" value={money(Number(jobMoney._sum.paid ?? 0))} hint={`${money(Number(jobMoney._sum.balance ?? 0))} pending from customers`} />
        <Stat label="Paid to Koteme" value={money(paidTotal)} hint={`${subs.length} plan period${subs.length === 1 ? "" : "s"}`} />
      </dl>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-lg border border-neutral-200 bg-white p-4">
          <h2 className="font-medium">People</h2>
          <ul className="mt-2 divide-y divide-neutral-100 text-sm">
            {o.members.map((m) => (
              <li key={m.id} className="flex justify-between gap-3 py-2">
                <span className="min-w-0"><span className="block truncate font-medium">{m.user.name}</span><span className="block truncate text-neutral-500">{m.user.email ?? "no email"}{m.user.phone ? ` · ${m.user.phone}` : ""}</span></span>
                <span className="shrink-0 text-right text-xs text-neutral-500">
                  {m.role === "OWNER" ? "Owner" : "Staff"}<br />{!m.user.passwordHash && m.user.legacyPasswordWrapped ? "has not logged in since import" : ""}
                  {!m.user.emailVerified && m.user.email && (
                    superadmin && m.user.platformRole === "NONE" ? (
                      <form action={verifyUserAction} className="mt-1">
                        <input type="hidden" name="userId" value={m.user.id} />
                        <input type="hidden" name="back" value={`/admin/units/${o.id}`} />
                        <button className="rounded border border-amber-300 bg-amber-50 px-2 py-0.5 text-amber-800 hover:bg-amber-100">Confirm email</button>
                      </form>
                    ) : <span className="block text-amber-700">Email not confirmed</span>
                  )}
                  {superadmin && !o.isArchive && m.role === "STAFF" && <ReleaseStaff organizationId={o.id} membershipId={m.id} name={m.user.name} email={m.user.email} password={m.user.legacySource === "staff" ? "cleared" : m.user.emailVerified ? "kept" : "blocked"} action={releaseStaffAction} />}
                </span>
              </li>
            ))}
            {o.members.length === 0 && <li className="py-2 text-neutral-500">No members.</li>}
          </ul>
        </section>
        <section className="rounded-lg border border-neutral-200 bg-white p-4">
          <h2 className="font-medium">Plan periods</h2>
          <ul className="mt-2 divide-y divide-neutral-100 text-sm">
            {subs.map((s) => (
              <li key={s.id} className="flex justify-between gap-3 py-2">
                <span>{s.plan.name} · {date(s.startsAt)} – {date(s.endsAt)}</span>
                <span className="shrink-0 text-neutral-600">{s.grantedByAdmin ? "free grant" : `${money(Number(s.totalAmount))}${s.provider === "payu" ? " (old PayU)" : ""}`}</span>
              </li>
            ))}
            {subs.length === 0 && <li className="py-2 text-neutral-500">Always on the free plan.</li>}
          </ul>
        </section>
        <section className="rounded-lg border border-neutral-200 bg-white p-4">
          <h2 className="font-medium">Recent credit activity</h2>
          <ul className="mt-2 divide-y divide-neutral-100 text-sm">
            {ledger.map((l) => (
              <li key={l.id} className="flex justify-between gap-3 py-2">
                <span className="min-w-0 truncate">{REASON[l.reason] ?? l.reason}{l.note ? ` · ${l.note}` : ""}</span>
                <span className={`shrink-0 tabular-nums ${l.delta < 0 ? "text-red-700" : "text-green-700"}`}>{l.delta > 0 ? "+" : ""}{l.delta}</span>
              </li>
            ))}
          </ul>
        </section>
        <section className="rounded-lg border border-neutral-200 bg-white p-4">
          <h2 className="font-medium">Latest quotations</h2>
          <ul className="mt-2 divide-y divide-neutral-100 text-sm">
            {recentQuotes.map((q, i) => (
              <li key={i} className="flex justify-between gap-3 py-2"><span>{quotationName(q)} · {date(q.createdAt)}</span><span className="text-neutral-600">{money(Number(q.total))} · {q.status.toLowerCase()}</span></li>
            ))}
            {recentQuotes.length === 0 && <li className="py-2 text-neutral-500">None yet.</li>}
          </ul>
        </section>
      </div>

      {superadmin && !o.isArchive && !removed && (
        <section className="space-y-4 rounded-lg border border-neutral-200 bg-white p-4">
          <h2 className="font-medium">Business details</h2>
          <form action={updateBusinessAction} className="space-y-3">
            <input type="hidden" name="organizationId" value={o.id} />
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <Edit label="Printing unit name" name="unitName" value={o.name} required />
              <Edit label="Unit phone" name="phone" value={o.phone ?? owner?.phone ?? ""} type="tel" />
              <Edit label="City" name="city" value={o.city ?? ""} />
              <Edit label="State" name="state" value={o.state ?? ""} />
              {owner && <Edit label="Owner's name" name="ownerName" value={owner.name} required />}
              {owner && <Edit label="Owner's email (login)" name="email" value={owner.email ?? ""} type="email" />}
            </div>
            {!owner && <input type="hidden" name="ownerName" value={o.name} />}
            <p className="text-xs text-neutral-500">Changing the owner&apos;s email signs them out, removes their Google sign-in and marks the new email as confirmed. Their password stays the same.</p>
            <button className="rounded-md bg-neutral-900 px-4 py-2 text-sm text-white">Save details</button>
          </form>
          {owner?.email && owner.platformRole === "NONE" && <OwnerLinkButton organizationId={o.id} action={ownerLinkAction} />}
        </section>
      )}
      {superadmin && !o.isArchive && !removed && (
        <form action={o.spamAt ? unmarkSpamAction : markSpamAction} className="flex items-center gap-3 text-sm">
          <input type="hidden" name={o.spamAt ? "id" : "ids"} value={o.id} />
          <input type="hidden" name="back" value={`/admin/units/${o.id}`} />
          <button className={`rounded-md border px-3 py-1.5 ${o.spamAt ? "border-neutral-300" : "border-red-300 text-red-700 hover:bg-red-50"}`}>{o.spamAt ? "Restore this unit (not spam)" : "Mark as spam and suspend"}</button>
        </form>
      )}
      {superadmin && !o.isArchive && !removed && !o.spamAt && phrase && (
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-white p-4">
          <div>
            <h2 className="font-medium text-red-800">Delete business</h2>
            <p className="text-xs text-neutral-600">Its people can no longer log in. Quotations, jobs and customers are kept; you can restore it.</p>
          </div>
          <RemoveBusiness organizationId={o.id} unitName={o.name} phrase={phrase} action={removeBusinessAction} />
        </section>
      )}
      {superadmin && !o.isArchive && !o.spamAt && !removed && (
        <section className="grid gap-4 rounded-lg border border-neutral-200 bg-white p-4 lg:grid-cols-2">
          <form action={grantPlanAction} className="space-y-2">
            <h2 className="font-medium">Give a plan (free)</h2>
            <p className="text-xs text-neutral-500">Starts today and replaces the current period; ₹0, not counted as income.</p>
            <input type="hidden" name="organizationId" value={o.id} />
            <input type="hidden" name="back" value={`/admin/units/${o.id}`} />
            <div className="flex flex-wrap gap-2">
              <select name="planId" className={input}>{plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
              <input name="days" type="number" min={1} max={3660} defaultValue={plans[0]?.periodDays ?? 365} className={`${input} w-24`} aria-label="Days" />
              <button className="rounded-md bg-neutral-900 px-3 py-1.5 text-sm text-white">Grant</button>
            </div>
          </form>
          <form action={adjustCreditsAction} className="space-y-2">
            <h2 className="font-medium">Adjust bonus credits</h2>
            <p className="text-xs text-neutral-500">Bonus credits never expire and cannot go below 0. Logged with your note.</p>
            <input type="hidden" name="organizationId" value={o.id} />
            <input type="hidden" name="back" value={`/admin/units/${o.id}`} />
            <input type="hidden" name="requestId" value={randomUUID()} />
            <div className="flex flex-wrap gap-2">
              <input name="delta" type="number" required placeholder="± credits" className={`${input} w-28`} />
              <input name="note" required minLength={3} maxLength={300} placeholder="Reason" className={`${input} flex-1`} />
              <button className="rounded-md bg-neutral-900 px-3 py-1.5 text-sm text-white">Apply</button>
            </div>
          </form>
        </section>
      )}
    </main>
  );
}

function Edit({ label, name, value, required, type = "text" }: { label: string; name: string; value: string; required?: boolean; type?: string }) {
  return (
    <label className="block text-sm">
      <span className="font-medium">{label}</span>
      <input name={name} type={type} defaultValue={value} required={required} autoComplete="off" className="mt-1 block w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm" />
    </label>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className="rounded-lg border border-neutral-200 bg-white p-4">
      <dt className="text-sm text-neutral-500">{label}</dt>
      <dd className="mt-1 text-xl font-semibold tabular-nums">{value}</dd>
      <dd className="mt-1 truncate text-xs text-neutral-500">{hint}</dd>
    </div>
  );
}
