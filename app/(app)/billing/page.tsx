import { requireTenant } from "@/lib/auth/session";
import { prisma } from "@/lib/db/prisma";
import { TX_OPTIONS, ensureCurrentPeriod, getCreditSettings, lockOrganization } from "@/modules/billing/credits";
import { purchasePrice } from "@/modules/billing/price";
import { BuyPlan, CheckoutScript } from "@/components/billing/buy-plan";

const inr = (v: { toFixed(n: number): string } | number) => `₹${typeof v === "number" ? v.toFixed(2) : v.toFixed(2)}`;
const date = (d: Date) => d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

export default async function BillingPage() {
  const { organization: o, role } = await requireTenant();
  const now = new Date();
  // Apply a plan expiry / prepaid renewal / monthly roll before showing the plan (same as any credit action).
  await prisma.$transaction(async (tx) => ensureCurrentPeriod(tx, await lockOrganization(tx, o.id), now), TX_OPTIONS);
  const organization = await prisma.organization.findUniqueOrThrow({ where: { id: o.id }, include: { plan: true } });
  const [plans, paid] = await Promise.all([
    prisma.plan.findMany({ where: { active: true, isFree: false }, orderBy: { sortOrder: "asc" } }),
    prisma.subscription.findMany({ where: { organizationId: organization.id, status: "SUCCESS" }, include: { plan: { select: { name: true } } }, orderBy: { startsAt: "desc" }, take: 50 }),
  ]);
  const current = paid.find((s) => s.startsAt <= now && s.endsAt > now);
  const queued = paid.filter((s) => s.startsAt > now).sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  const isOwner = role === "OWNER";
  const credits = organization.monthlyCredits + organization.bonusCredits;
  const { createCost, revisionCost, freeRevisions, revisionWindowDays } = await getCreditSettings();
  const low = credits < createCost;

  return (
    <main className="max-w-4xl">
      {isOwner && <CheckoutScript />}
      <h1 className="text-2xl font-semibold">Plan &amp; billing</h1>
      <section className="mt-4 grid gap-3 sm:grid-cols-2">
        <div className="rounded-lg border border-neutral-200 bg-white p-4 text-sm">
          <p className="text-neutral-500">Current plan</p>
          <p className="mt-1 text-xl font-semibold">{organization.plan?.name ?? "Free"}</p>
          {current && <p className="mt-1 text-neutral-600">Paid until {date(current.endsAt)}</p>}
          {queued.map((q) => (
            <p key={q.id} className="mt-1 text-neutral-600">Next: {q.plan.name} from {date(q.startsAt)} to {date(q.endsAt)} (already paid).</p>
          ))}
        </div>
        <div className="rounded-lg border border-neutral-200 bg-white p-4 text-sm">
          <p className="text-neutral-500">Credits left</p>
          <p className={`mt-1 text-xl font-semibold tabular-nums ${low ? "text-amber-700" : ""}`}>{credits}</p>
          <p className="mt-1 text-neutral-600">
            {organization.monthlyCredits} this month + {organization.bonusCredits} bonus
            {organization.currentPeriodStart && <> · renews around {date(new Date(organization.currentPeriodStart.getTime() + 30 * 86400000))}</>}
          </p>
          <p className="mt-2 text-xs text-neutral-500">
            A new quotation costs {createCost} credit{createCost === 1 ? "" : "s"}. A revision costs {revisionCost}
            {freeRevisions > 0 && <> (the first {freeRevisions} within {revisionWindowDays} days are free)</>}. Cancelling within 24 hours gives the credits back.
          </p>
          {low && <p className="mt-2 rounded-md bg-amber-50 px-2 py-1 text-amber-800">Not enough for a new quotation — pick a plan below to get more.</p>}
        </div>
      </section>

      {!isOwner && <p className="mt-6 text-neutral-600">Only the unit owner can buy or renew a plan.</p>}

      <div className="mt-6 grid gap-4 sm:grid-cols-2">
        {plans.map((p) => {
          const price = purchasePrice(p.priceInr, null);
          const label = current?.planId === p.id ? "Renew" : current && p.sortOrder > (organization.plan?.sortOrder ?? 0) ? "Upgrade" : null;
          return (
            <section key={p.id} className="rounded-lg border border-neutral-200 bg-white p-4">
              <h2 className="text-lg font-semibold">{p.name}{label && <span className="ml-2 rounded bg-neutral-100 px-2 py-0.5 text-xs font-normal">{label}</span>}</h2>
              <p className="mt-1 text-2xl font-semibold">{inr(price.total)}</p>
              <p className="text-xs text-neutral-500">{inr(price.base)} + 18% GST {inr(price.gst)} · {p.periodDays} days</p>
              <ul className="mt-3 list-disc pl-5 text-sm text-neutral-700">
                <li>{p.creditsPerMonth} credits every month{createCost > 0 && <> = {Math.floor(p.creditsPerMonth / createCost)} new quotations</>}</li>
                <li>{p.maxStaff} staff seat(s)</li>
                {p.aiMessagesPerMonth > 0 && <li>{p.aiMessagesPerMonth} assistant messages / month</li>}
              </ul>
              {isOwner && <BuyPlan planId={p.id} planName={p.name} unitName={organization.name} />}
            </section>
          );
        })}
      </div>
      <p className="mt-4 text-xs text-neutral-500">
        Upgrading starts the new plan today and replaces this month&apos;s unused credits with the new plan&apos;s credits (no pro-rata refund).
        Renewing, or buying a cheaper plan, starts when your current paid period ends.
      </p>

      {paid.length > 0 && (
        <>
          <h2 className="mt-8 font-medium">Payments</h2>
          <table className="mt-2 w-full rounded-lg border border-neutral-200 bg-white text-sm">
            <thead className="text-left text-neutral-500"><tr><th className="p-2">Paid on</th><th className="p-2">Plan</th><th className="p-2">Period</th><th className="p-2 text-right">Amount</th></tr></thead>
            <tbody className="divide-y divide-neutral-100">
              {paid.map((s) => (
                <tr key={s.id}>
                  <td className="p-2">{date(s.createdAt)}</td>
                  <td className="p-2">{s.plan.name}{s.couponCode && <span className="text-neutral-500"> · {s.couponCode}</span>}</td>
                  <td className="p-2">{date(s.startsAt)} – {date(s.endsAt)}</td>
                  <td className="p-2 text-right">{s.grantedByAdmin ? "Granted" : inr(s.totalAmount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </main>
  );
}
