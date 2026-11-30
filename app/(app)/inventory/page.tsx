import Link from "next/link";
import { listItems, inventorySetup, prepareInventory, type StockStatus } from "@/modules/inventory/service";
import { hasSampleItems } from "@/modules/inventory/samples";
import { prisma } from "@/lib/db/prisma";
import { loadSamplesAction, removeSamplesAction } from "./more-actions";
import { NoAccess, Notices, STATUS_BADGE, UpgradeNote, inventoryContext, qtyFmt, rs } from "./shared";

export default async function InventoryPage({ searchParams }: { searchParams: Promise<{ q?: string; category?: string; status?: string; archived?: string; ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const ctx = await inventoryContext();
  if (!ctx.can("inventory.view")) return <NoAccess />;
  if (ctx.enabled) await prepareInventory(ctx.actor);
  const status = (["empty", "low", "ok"] as const).includes(sp.status as StockStatus) ? (sp.status as StockStatus) : undefined;
  const [items, setup, all] = await Promise.all([
    listItems(ctx.actor, { q: sp.q?.trim() || undefined, categoryId: sp.category || undefined, status, archived: sp.archived === "1" }),
    inventorySetup(ctx.actor),
    listItems(ctx.actor),
  ]);
  const showCost = ctx.can("inventory.costs");
  const samples = await hasSampleItems(ctx.actor.organizationId);
  const canLoadSamples = ctx.enabled && ctx.can("inventory.items") && ctx.can("inventory.stock_in") && !(await prisma.inventoryItem.count({ where: { organizationId: ctx.actor.organizationId, isSample: true } }));
  const totalValue = showCost ? all.reduce((a, i) => a + Number(i.value ?? 0), 0) : null;
  const counts = { empty: all.filter((i) => i.status === "empty").length, low: all.filter((i) => i.status === "low").length };
  const tabs: [string, string][] = [["", `All (${all.length})`], ["empty", `Out of stock (${counts.empty})`], ["low", `Low (${counts.low})`], ["ok", "In stock"]];
  const href = (p: Record<string, string | undefined>) => `/inventory?${new URLSearchParams(Object.entries({ q: sp.q, category: sp.category, status: sp.status, ...p }).filter(([, v]) => v) as [string, string][])}`;

  return (
    <main>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Inventory</h1>
          <p className="text-sm text-neutral-500">Paper, ink, plates and everything else you keep in stock.{totalValue !== null && <> Stock value <strong className="text-neutral-800">{rs(totalValue)}</strong>.</>}</p>
        </div>
        <div className="flex gap-2">
          <Link href="/inventory/reports" className="rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm">Reports</Link>
          <Link href="/inventory/counts" className="rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm">Stock counts</Link>
          {ctx.enabled && ctx.can("inventory.items") && <Link href="/inventory/import" className="rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm">Import</Link>}
          {(ctx.can("purchases.view") || ctx.can("purchases.edit")) && <Link href="/inventory/purchases" className="rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm">Purchases</Link>}
          {ctx.can("inventory.items") && <Link href="/inventory/settings" className="rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm">Categories &amp; stores</Link>}
          {ctx.enabled && ctx.can("inventory.items") && <Link href="/inventory/new" className="rounded-md bg-neutral-900 px-4 py-2 text-sm text-white">Add item</Link>}
        </div>
      </div>
      {!ctx.enabled && <UpgradeNote hasData={all.length > 0} />}
      <Notices sp={sp} />
      {samples && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-900">
          <span>You are looking at <strong>sample items</strong> (marked “sample”). They are never used for real jobs.</span>
          {ctx.enabled && ctx.can("inventory.items") && ctx.can("inventory.adjust") && (
            <form action={removeSamplesAction}><button className="rounded-md border border-sky-300 bg-white px-3 py-1">Remove sample items</button></form>
          )}
        </div>
      )}

      <nav className="mt-4 flex flex-wrap gap-2 text-sm">
        {tabs.map(([v, l]) => (
          <Link key={v} href={href({ status: v || undefined })} className={`rounded-full border px-3 py-1 ${(sp.status ?? "") === v ? "border-neutral-900 bg-neutral-900 text-white" : "border-neutral-300 bg-white"}`}>{l}</Link>
        ))}
      </nav>
      <form className="mt-3 flex flex-wrap gap-2">
        {sp.status && <input type="hidden" name="status" value={sp.status} />}
        <input name="q" defaultValue={sp.q ?? ""} placeholder="Search name or code" className="w-full max-w-xs rounded-md border border-neutral-300 px-3 py-2 text-sm" />
        <select name="category" defaultValue={sp.category ?? ""} className="rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm">
          <option value="">All categories</option>
          {setup.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <button className="rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm">Filter</button>
        <Link href={sp.archived === "1" ? "/inventory" : "/inventory?archived=1"} className="self-center text-sm text-neutral-600 underline">{sp.archived === "1" ? "Back to active items" : "Archived items"}</Link>
      </form>

      {items.length === 0 ? (
        <div className="mt-4 rounded-lg border border-dashed border-neutral-300 bg-white px-4 py-10 text-center text-sm text-neutral-500">
          {all.length === 0
            ? ctx.enabled && ctx.can("inventory.items") ? (
                <>
                  No items yet. <Link href="/inventory/new" className="font-medium text-neutral-900 underline">Add your first item</Link> — paper, ink, plates, anything you keep.
                  {canLoadSamples && (
                    <form action={loadSamplesAction} className="mt-4">
                      <button className="rounded-md border border-neutral-300 bg-white px-4 py-2 text-sm text-neutral-800">Load 10 sample items to try it</button>
                      <span className="mt-1 block text-xs">Paper, ink, plates, film, foil and glue with some stock — remove them in one click later.</span>
                    </form>
                  )}
                </>
              ) : "No items yet."
            : <>No items match. <Link href="/inventory" className="font-medium text-neutral-900 underline">Clear filters</Link></>}
        </div>
      ) : (
        <div className="mt-4 overflow-x-auto rounded-lg border border-neutral-200 bg-white">
          <table className="w-full text-sm">
            <thead className="bg-neutral-50 text-left text-xs uppercase tracking-wide text-neutral-500">
              <tr><th className="px-3 py-2">Item</th><th className="px-3 py-2">Category</th><th className="px-3 py-2 text-right">In stock</th><th className="px-3 py-2 text-right">Reorder at</th>{showCost && <th className="px-3 py-2 text-right">Value</th>}<th className="px-3 py-2">Status</th></tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {items.map((i) => (
                <tr key={i.id} className="hover:bg-neutral-50">
                  <td className="px-3 py-2"><Link href={`/inventory/${i.id}`} className="font-medium underline-offset-2 hover:underline">{i.name}</Link>{i.code && <span className="ml-1 text-xs text-neutral-500">{i.code}</span>}</td>
                  <td className="px-3 py-2 text-neutral-600">{i.category}</td>
                  <td className={`px-3 py-2 text-right tabular-nums ${i.qty.lt(0) ? "text-red-700" : ""}`}>{qtyFmt(i.qty)} {i.stockUnit}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-neutral-500">{qtyFmt(i.reorderLevel)}</td>
                  {showCost && <td className="px-3 py-2 text-right tabular-nums">{rs(i.value)}</td>}
                  <td className="px-3 py-2"><span className={`rounded-full px-2 py-0.5 text-xs ${STATUS_BADGE[i.status].cls}`}>{STATUS_BADGE[i.status].label}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}
