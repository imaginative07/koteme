import Link from "next/link";
import { listCounts } from "@/modules/inventory/counts";
import { inventorySetup } from "@/modules/inventory/service";
import { startCountAction } from "../more-actions";
import { NoAccess, Notices, UpgradeNote, btn, input, inventoryContext } from "../shared";

const when = (d: Date) => d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
const STATUS: Record<string, string> = { DRAFT: "Open", POSTED: "Posted", CANCELLED: "Cancelled" };

export default async function CountsPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const ctx = await inventoryContext();
  if (!ctx.can("inventory.view")) return <NoAccess />;
  const [counts, setup] = await Promise.all([listCounts(ctx.actor), inventorySetup(ctx.actor)]);
  const edit = ctx.enabled && ctx.can("inventory.adjust");
  return (
    <main className="max-w-3xl">
      <Link href="/inventory" className="text-sm underline">← Inventory</Link>
      <h1 className="mt-2 text-2xl font-semibold">Stock counts</h1>
      <p className="text-sm text-neutral-500">Count what is on the shelves; posting a count corrects the stock to match.</p>
      {!ctx.enabled && <UpgradeNote hasData={counts.length > 0} />}
      <Notices sp={sp} />
      {edit && (
        <form action={startCountAction} className="mt-4 flex flex-wrap items-end gap-2 rounded-lg border border-neutral-200 bg-white p-4">
          {setup.multiLocation && (
            <label className="block text-sm"><span>Store</span>
              <select name="locationId" className={input}>{setup.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>
            </label>
          )}
          <label className="block flex-1 text-sm"><span>Note (optional)</span><input name="note" maxLength={300} placeholder="e.g. Month-end count" className={input} /></label>
          <button className={btn}>Start a count</button>
        </form>
      )}
      <ul className="mt-4 divide-y divide-neutral-100 rounded-lg border border-neutral-200 bg-white text-sm">
        {counts.length === 0 && <li className="px-3 py-6 text-center text-neutral-500">No counts yet.</li>}
        {counts.map((c) => (
          <li key={c.id} className="flex justify-between px-3 py-2">
            <Link href={`/inventory/counts/${c.id}`} className="underline-offset-2 hover:underline">{when(c.createdAt)} · {c.location.name}{c.note ? ` · ${c.note}` : ""}</Link>
            <span className="text-neutral-600">{c._count.lines} counted · {STATUS[c.status] ?? c.status}</span>
          </li>
        ))}
      </ul>
    </main>
  );
}
