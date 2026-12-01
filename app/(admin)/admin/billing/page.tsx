import { requireAdminArea } from "@/lib/auth/session";
import { prisma } from "@/lib/db/prisma";
import { earningsByMonth } from "@/modules/billing/service";
import { createCouponAction, resolveIssueAction, setCouponActiveAction, updatePlanAction } from "./actions";

const input = "rounded-md border border-neutral-300 px-2 py-1.5 text-sm";
const btn = "rounded-md bg-neutral-900 px-3 py-1.5 text-sm text-white";
const day = (d: Date) => d.toISOString().slice(0, 10);

export default async function AdminBillingPage({ searchParams }: { searchParams: Promise<{ error?: string; ok?: string }> }) {
  const sp = await searchParams;
  const { user, superadmin } = await requireAdminArea("billing");
  const [plans, coupons, issues, earnings] = await Promise.all([
    prisma.plan.findMany({ orderBy: { sortOrder: "asc" } }),
    prisma.coupon.findMany({ include: { plan: { select: { name: true } } }, orderBy: { validTo: "desc" }, take: 200 }),
    prisma.paymentIssue.findMany({ where: { resolvedAt: null }, orderBy: { createdAt: "desc" }, take: 200 }),
    earningsByMonth({ userId: user.id, platformRole: user.platformRole }),
  ]);
  const orgNames = new Map((await prisma.organization.findMany({ where: { id: { in: issues.map((i) => i.organizationId) } }, select: { id: true, name: true } })).map((o) => [o.id, o.name]));
  const today = day(new Date());

  return (
    <main className="space-y-10">
      {!superadmin && <p className="rounded-md bg-neutral-100 px-3 py-2 text-sm text-neutral-700">View only: changes to plans, coupons and payments are made by the superadmin.</p>}
      <fieldset disabled={!superadmin} className="contents">
      <div>
        <h1 className="text-2xl font-semibold">Billing</h1>
        {sp.error && <p role="alert" className="mt-4 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{sp.error}</p>}
        {sp.ok && <p role="status" className="mt-4 rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">{sp.ok}</p>}
      </div>

      {issues.length > 0 && (
        <section>
          <h2 className="font-medium text-red-700">Payments needing action ({issues.length})</h2>
          <p className="text-sm text-neutral-600">Refund these in the Razorpay dashboard, then mark them handled.</p>
          <ul className="mt-2 divide-y divide-neutral-100 rounded-lg border border-red-200 bg-white text-sm">
            {issues.map((i) => (
              <li key={i.id} className="flex items-center justify-between gap-4 px-3 py-2">
                <span>
                  <strong>{i.kind.replaceAll("_", " ").toLowerCase()}</strong> · {orgNames.get(i.organizationId) ?? i.organizationId} · ₹{(i.amountPaise / 100).toFixed(2)} ·{" "}
                  <code>{i.paymentId}</code> · {i.createdAt.toLocaleDateString("en-IN")}{i.note && <> · {i.note}</>}
                </span>
                <form action={resolveIssueAction}><input type="hidden" name="id" value={i.id} /><button className="underline">Mark handled</button></form>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <h2 className="font-medium">Plans</h2>
        <p className="text-sm text-neutral-600">Prices exclude 18% GST. Changes apply to new purchases only; paid periods keep the terms they were bought with.</p>
        <div className="mt-2 space-y-2">
          {plans.map((p) => (
            <form key={p.id} action={updatePlanAction} className="flex flex-wrap items-end gap-2 rounded-lg border border-neutral-200 bg-white p-3 text-sm">
              <input type="hidden" name="id" value={p.id} />
              <label>Name<br /><input name="name" defaultValue={p.name} className={`${input} w-28`} /></label>
              <label>Price ₹<br /><input name="priceInr" defaultValue={p.priceInr.toFixed(2)} readOnly={p.isFree} className={`${input} w-28`} /></label>
              <label>Days<br /><input name="periodDays" type="number" defaultValue={p.periodDays} className={`${input} w-20`} /></label>
              <label>Credits/mo<br /><input name="creditsPerMonth" type="number" defaultValue={p.creditsPerMonth} className={`${input} w-24`} /></label>
              <label>Staff<br /><input name="maxStaff" type="number" defaultValue={p.maxStaff} className={`${input} w-16`} /></label>
              <label>AI msgs/mo<br /><input name="aiMessagesPerMonth" type="number" defaultValue={p.aiMessagesPerMonth} className={`${input} w-24`} /></label>
              <label className="flex items-center gap-1 pb-2"><input name="inventory" type="checkbox" defaultChecked={p.inventory} />Inventory</label>
              <label className="flex items-center gap-1 pb-2"><input name="active" type="checkbox" defaultChecked={p.active} disabled={p.isDefault} />Active</label>
              {p.isDefault && <input type="hidden" name="active" value="on" />}
              <span className="pb-2 text-neutral-500">{p.code}{p.isFree && " · free"}</span>
              <button className={btn}>Save</button>
            </form>
          ))}
        </div>
      </section>

      <section>
        <h2 className="font-medium">Coupons</h2>
        <form action={createCouponAction} className="mt-2 flex flex-wrap items-end gap-2 rounded-lg border border-neutral-200 bg-white p-3 text-sm">
          <label>Code<br /><input name="code" required className={`${input} w-28 uppercase`} /></label>
          <label>Name<br /><input name="name" required className={`${input} w-36`} /></label>
          <label>Plan<br />
            <select name="planId" className={input}>{plans.filter((p) => !p.isFree).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
          </label>
          <label>Discount %<br /><input name="discountPct" required className={`${input} w-20`} /></label>
          <label>From<br /><input name="validFrom" type="date" required defaultValue={today} className={input} /></label>
          <label>To<br /><input name="validTo" type="date" required defaultValue={today} className={input} /></label>
          <label>Max uses<br /><input name="maxRedemptions" type="number" min={1} placeholder="no limit" className={`${input} w-24`} /></label>
          <button className={btn}>Create</button>
        </form>
        <table className="mt-2 w-full rounded-lg border border-neutral-200 bg-white text-sm">
          <thead className="text-left text-neutral-500"><tr><th className="p-2">Code</th><th className="p-2">Plan</th><th className="p-2">Off</th><th className="p-2">Valid</th><th className="p-2">Used</th><th className="p-2" /></tr></thead>
          <tbody className="divide-y divide-neutral-100">
            {coupons.map((c) => (
              <tr key={c.id} className={c.active ? "" : "text-neutral-400"}>
                <td className="p-2 font-mono">{c.code} <span className="font-sans text-neutral-500">{c.name}</span></td>
                <td className="p-2">{c.plan.name}</td>
                <td className="p-2">{c.discountPct.toString()}%</td>
                <td className="p-2">{day(c.validFrom)} – {day(c.validTo)}</td>
                <td className="p-2">{c.redemptions}{c.maxRedemptions !== null && ` / ${c.maxRedemptions}`}</td>
                <td className="p-2 text-right">
                  <form action={setCouponActiveAction}><input type="hidden" name="id" value={c.id} /><input type="hidden" name="active" value={c.active ? "0" : "1"} /><button className="underline">{c.active ? "Deactivate" : "Activate"}</button></form>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section>
        <h2 className="font-medium">Earnings (paid plans, incl. GST)</h2>
        <table className="mt-2 w-full max-w-lg rounded-lg border border-neutral-200 bg-white text-sm">
          <thead className="text-left text-neutral-500"><tr><th className="p-2">Month</th><th className="p-2 text-right">Payments</th><th className="p-2 text-right">Total ₹</th><th className="p-2 text-right">GST ₹</th></tr></thead>
          <tbody className="divide-y divide-neutral-100">
            {earnings.map((e) => (
              <tr key={e.month}><td className="p-2">{e.month}</td><td className="p-2 text-right">{e.count}</td><td className="p-2 text-right">{e.total}</td><td className="p-2 text-right">{e.gst}</td></tr>
            ))}
            {earnings.length === 0 && <tr><td colSpan={4} className="p-2 text-neutral-500">No payments yet.</td></tr>}
          </tbody>
        </table>
      </section>
      </fieldset>
    </main>
  );
}
