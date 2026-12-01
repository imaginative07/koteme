import Link from "next/link";
import { inventoryDashboard } from "@/modules/inventory/dashboard";
import type { InvActor } from "@/modules/inventory/service";

const rs = (v: unknown) => `₹${Number(v).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
const qty = (v: unknown) => Number(v).toLocaleString("en-IN", { maximumFractionDigits: 3 });
const day = (d: Date) => d.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });

/**
 * Dashboard inventory panel: four figures + up to 3 items needing attention + reminders.
 * Never breaks the dashboard: on any error the panel is simply left out (and logged).
 */
export async function InventoryPanel({ actor }: { actor: InvActor }) {
  let d: Awaited<ReturnType<typeof inventoryDashboard>>;
  try {
    d = await inventoryDashboard(actor);
  } catch (e) {
    console.error("[dashboard] inventory panel failed", e instanceof Error ? e.message : e);
    return null;
  }
  if (!d) return null;

  if (!d.enabled) {
    return (
      <Link href="/billing" className="block rounded-xl border border-dashed border-neutral-300 bg-white p-4 text-sm text-neutral-600 hover:border-neutral-400">
        <span className="font-medium text-neutral-800">Track paper and stock</span> — know what is in the store room, what is running low and what each job used. On the Pro and Max plans. <span className="underline">See plans →</span>
      </Link>
    );
  }
  if (d.empty) {
    return (
      <Link href="/inventory" className="block rounded-xl border border-neutral-200 bg-white p-4 text-sm text-neutral-600 hover:border-neutral-400">
        <span className="font-medium text-neutral-800">Inventory</span> — add the paper, ink and plates you keep, and jobs will take paper from stock automatically. <span className="underline">Set up inventory →</span>
      </Link>
    );
  }

  const attention = d.out + d.low;
  const reminders = [
    d.draftBills > 0 && { href: "/inventory/purchases?status=DRAFT", text: `${d.draftBills} draft bill${d.draftBills === 1 ? "" : "s"} not posted` },
    d.openCount && { href: `/inventory/counts/${d.openCount.id}`, text: `stock count open since ${day(d.openCount.createdAt)}` },
  ].filter(Boolean) as { href: string; text: string }[];

  return (
    <section aria-labelledby="inventory" className={`rounded-xl border bg-white p-5 ${attention ? "border-red-200" : "border-neutral-200"}`}>
      <div className="flex items-center justify-between">
        <h2 id="inventory" className="text-xs font-medium uppercase tracking-wide text-neutral-500">Inventory</h2>
        <Link href="/inventory" className="text-sm text-neutral-600 hover:underline">See all →</Link>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-4 lg:grid-cols-4">
        {d.value !== null && (
          <div><dt className="text-sm text-neutral-500">Stock value</dt><dd className="mt-1 text-xl font-semibold tabular-nums">{rs(d.value)}</dd><dd className="text-xs text-neutral-500">{d.items} item{d.items === 1 ? "" : "s"}</dd></div>
        )}
        <Link href={d.out ? "/inventory?status=empty" : d.low ? "/inventory?status=low" : "/inventory"} className="group">
          <dt className="text-sm text-neutral-500">Needs attention</dt>
          <dd className={`mt-1 text-xl font-semibold ${attention ? "text-red-700" : "text-green-700"} group-hover:underline`}>
            {attention ? <>{d.out > 0 && `${d.out} out`}{d.out > 0 && d.low > 0 && " · "}{d.low > 0 && <span className="text-amber-700">{d.low} low</span>}</> : "All stocked"}
          </dd>
          {d.value === null && <dd className="text-xs text-neutral-500">{d.items} item{d.items === 1 ? "" : "s"}</dd>}
        </Link>
        {d.owed !== null && (
          <Link href="/inventory/purchases?due=1" className="group">
            <dt className="text-sm text-neutral-500">Owed to suppliers</dt>
            <dd className={`mt-1 text-xl font-semibold tabular-nums ${d.owed.gt(0) ? "text-red-700" : ""} group-hover:underline`}>{rs(d.owed)}</dd>
            <dd className="text-xs text-neutral-500">{d.owedBills ? `${d.owedBills} bill${d.owedBills === 1 ? "" : "s"}` : "All paid"}</dd>
          </Link>
        )}
        <Link href="/inventory/reports?report=jobs" className="group">
          <dt className="text-sm text-neutral-500">Paper used this month</dt>
          <dd className="mt-1 text-xl font-semibold tabular-nums group-hover:underline">{qty(d.sheetsUsed)} sheets</dd>
          <dd className="text-xs text-neutral-500">{d.usedCost !== null ? `${rs(d.usedCost)} of materials on jobs` : "issued to jobs"}</dd>
        </Link>
      </dl>
      {d.attention.length > 0 && (
        <ul className="mt-4 flex flex-wrap gap-2 text-xs">
          {d.attention.map((i) => (
            <li key={i.id}>
              <Link href={`/inventory/${i.id}`} className={`inline-block rounded-full px-2 py-0.5 hover:underline ${i.status === "empty" ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-800"}`}>
                {i.name}: {qty(i.qty)} {i.unit}{i.status === "low" ? ` (reorder at ${qty(i.reorder)})` : ""}
              </Link>
            </li>
          ))}
          {attention > d.attention.length && <li className="self-center text-neutral-500">+{attention - d.attention.length} more</li>}
        </ul>
      )}
      {reminders.length > 0 && (
        <p className="mt-3 text-xs text-neutral-600">
          Reminders: {reminders.map((r, i) => <span key={r.href}>{i > 0 && " · "}<Link href={r.href} className="underline">{r.text}</Link></span>)}
        </p>
      )}
    </section>
  );
}
