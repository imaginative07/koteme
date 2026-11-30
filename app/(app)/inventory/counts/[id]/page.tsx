import Link from "next/link";
import { notFound } from "next/navigation";
import { getCount } from "@/modules/inventory/counts";
import { cancelCountAction, saveCountAction } from "../../more-actions";
import { NoAccess, Notices, btn, inventoryContext, qtyFmt } from "../../shared";

export default async function CountPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; error?: string; category?: string }> }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const ctx = await inventoryContext();
  if (!ctx.can("inventory.view")) return <NoAccess />;
  const data = await getCount(ctx.actor, id);
  if (!data) notFound();
  const { count, rows } = data;
  const open = count.status === "DRAFT" && ctx.enabled && ctx.can("inventory.adjust");
  const counted = rows.filter((r) => r.counted !== null);
  const off = counted.filter((r) => r.diff && !r.diff.isZero());
  return (
    <main>
      <Link href="/inventory/counts" className="text-sm underline">← Stock counts</Link>
      <h1 className="mt-2 text-2xl font-semibold">Count · {count.location.name}</h1>
      <p className="text-sm text-neutral-500">
        {count.status === "DRAFT" ? "Open — enter counted quantities; leave blank what you did not count." : count.status === "POSTED" ? `Posted — ${off.length} item(s) corrected.` : "Cancelled."}
        {count.note ? ` · ${count.note}` : ""}
      </p>
      <Notices sp={sp} />
      <form action={saveCountAction} className="mt-4">
        <input type="hidden" name="id" value={count.id} />
        <div className="overflow-x-auto rounded-lg border border-neutral-200 bg-white">
          <table className="w-full text-sm">
            <thead className="bg-neutral-50 text-left text-xs uppercase tracking-wide text-neutral-500">
              <tr><th className="px-3 py-2">Item</th><th className="px-3 py-2">Category</th><th className="px-3 py-2 text-right">{count.status === "POSTED" ? "System had" : "System now"}</th><th className="px-3 py-2 text-right">Counted</th><th className="px-3 py-2 text-right">Difference</th></tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {rows.map((r) => (
                <tr key={r.itemId}>
                  <td className="px-3 py-1.5">{r.name}</td>
                  <td className="px-3 py-1.5 text-neutral-500">{r.category}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{qtyFmt(r.system)} {r.unit}</td>
                  <td className="px-3 py-1.5 text-right">
                    {open ? (
                      <>
                        <input type="hidden" name={`o:${r.itemId}`} value={r.counted === null ? "" : String(Number(r.counted))} />
                        <input name={`c:${r.itemId}`} inputMode="decimal" defaultValue={r.counted === null ? "" : String(Number(r.counted))} aria-label={`Counted ${r.name}`} className="w-28 rounded-md border border-neutral-300 px-2 py-1 text-right text-sm" />
                      </>
                    ) : r.counted === null ? "—" : <span className="tabular-nums">{qtyFmt(r.counted)}</span>}
                  </td>
                  <td className={`px-3 py-1.5 text-right tabular-nums ${r.diff && r.diff.lt(0) ? "text-red-700" : r.diff && r.diff.gt(0) ? "text-green-700" : "text-neutral-400"}`}>{r.diff === null ? "" : `${r.diff.gt(0) ? "+" : ""}${qtyFmt(r.diff)}`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {open && (
          <div className="mt-4 flex flex-wrap gap-2">
            <button className="rounded-md border border-neutral-300 bg-white px-4 py-2 text-sm">Save counts</button>
            <button name="post" value="1" className={btn}>Save &amp; post (correct the stock)</button>
          </div>
        )}
      </form>
      {open && <form action={cancelCountAction} className="mt-3"><input type="hidden" name="id" value={count.id} /><button className="text-sm text-red-700 underline">Cancel this count</button></form>}
    </main>
  );
}
