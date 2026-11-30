import Link from "next/link";
import { notFound } from "next/navigation";
import { ADJUST_REASONS, getItem, inventorySetup } from "@/modules/inventory/service";
import { archiveItemAction, movementAction, reverseAction, transferAction } from "../actions";
import { MOVEMENT_LABEL, NoAccess, Notices, STATUS_BADGE, UpgradeNote, btn, input, inventoryContext, qtyFmt, rs } from "../shared";

const when = (d: Date) => d.toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

export default async function ItemPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const ctx = await inventoryContext();
  if (!ctx.can("inventory.view")) return <NoAccess />;
  const [data, setup] = await Promise.all([getItem(ctx.actor, id), inventorySetup(ctx.actor)]);
  if (!data) notFound();
  const { item, qty, status, balances, movements } = data;
  const live = ctx.enabled && !item.archivedAt;
  const showCost = ctx.can("inventory.costs");
  const multi = setup.multiLocation && setup.locations.length > 1;
  const pack = item.purchaseUnit ? `${item.purchaseUnit} (${qtyFmt(Number(item.purchaseFactor))} ${item.stockUnit})` : null;

  const common = (
    <>
      <input type="hidden" name="itemId" value={item.id} />
      {multi && (
        <label className="block text-sm"><span>Store</span>
          <select name="locationId" className={input}>{setup.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>
        </label>
      )}
    </>
  );
  const qtyField = (
    <div className="flex gap-2">
      <label className="block flex-1 text-sm"><span>Quantity</span><input name="qty" required inputMode="decimal" className={input} /></label>
      {pack && (
        <label className="block text-sm"><span>In</span>
          <select name="unit" className={input}><option value="stock">{item.stockUnit}</option><option value="purchase">{item.purchaseUnit}</option></select>
        </label>
      )}
    </div>
  );
  const note = <label className="block text-sm"><span>Note (optional)</span><input name="note" maxLength={500} className={input} /></label>;

  return (
    <main>
      <Link href="/inventory" className="text-sm underline">← Inventory</Link>
      <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">{item.name}</h1>
          <p className="text-sm text-neutral-500">
            {item.category.name}{item.code ? ` · ${item.code}` : ""}{pack ? ` · bought in ${pack}` : ""}
            {item.paperQuality ? ` · paper: ${item.paperQuality}${item.paperGsm ? ` ${item.paperGsm} GSM` : ""}${item.sheetSize ? ` ${item.sheetSize}` : ""}` : ""}
          </p>
        </div>
        {ctx.enabled && ctx.can("inventory.items") && (
          <div className="flex gap-2">
            {!item.archivedAt && <Link href={`/inventory/${item.id}/edit`} className="rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm">Edit</Link>}
            <form action={archiveItemAction}>
              <input type="hidden" name="id" value={item.id} /><input type="hidden" name="archived" value={item.archivedAt ? "0" : "1"} />
              <button className="rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm">{item.archivedAt ? "Restore" : "Archive"}</button>
            </form>
          </div>
        )}
      </div>
      {!ctx.enabled && <UpgradeNote hasData />}
      {item.archivedAt && <p className="mt-4 rounded-md bg-neutral-100 px-3 py-2 text-sm text-neutral-700">This item is archived. Restore it to record stock.</p>}
      <Notices sp={sp} />

      <section className="mt-5 grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-neutral-200 bg-white p-4">
          <p className="text-sm text-neutral-500">In stock</p>
          <p className={`mt-1 text-3xl font-semibold tabular-nums ${qty.lt(0) ? "text-red-700" : ""}`}>{qtyFmt(qty)} <span className="text-base font-normal text-neutral-500">{item.stockUnit}</span></p>
          <span className={`mt-2 inline-block rounded-full px-2 py-0.5 text-xs ${STATUS_BADGE[status].cls}`}>{STATUS_BADGE[status].label}</span>
          {qty.lt(0) && <p className="mt-2 text-xs text-red-700">Below zero: more was taken out than recorded in. Record the missing stock in.</p>}
        </div>
        <div className="rounded-xl border border-neutral-200 bg-white p-4 text-sm">
          <p className="text-neutral-500">Reorder at</p>
          <p className="mt-1 text-xl font-semibold tabular-nums">{qtyFmt(Number(item.reorderLevel))} {item.stockUnit}</p>
          {showCost && <p className="mt-2 text-neutral-600">Average cost {rs(item.avgCost)} / {item.stockUnit}</p>}
        </div>
        {multi || balances.length > 1 ? (
          <div className="rounded-xl border border-neutral-200 bg-white p-4 text-sm">
            <p className="text-neutral-500">By store</p>
            <ul className="mt-1 space-y-0.5">{balances.map((b) => <li key={b.locationId} className="flex justify-between"><span>{b.location}</span><span className="tabular-nums">{qtyFmt(b.qty)}</span></li>)}</ul>
          </div>
        ) : null}
      </section>

      {live && (
        <section className="mt-6 grid gap-3 lg:grid-cols-2">
          {ctx.can("inventory.stock_in") && (
            <form action={movementAction} className="space-y-2 rounded-lg border border-neutral-200 bg-white p-4">
              <h2 className="font-medium">Add stock</h2>
              {common}
              <label className="block text-sm"><span>Type</span>
                <select name="kind" className={input}><option value="STOCK_IN">Stock in (received)</option><option value="OPENING">Opening stock (what you already have)</option></select>
              </label>
              {qtyField}
              <label className="block text-sm"><span>Rate ₹ per {pack ? "unit chosen above" : item.stockUnit} (optional, for stock value)</span><input name="rate" inputMode="decimal" className={input} /></label>
              {note}
              <button className={btn}>Add stock</button>
            </form>
          )}
          {ctx.can("inventory.issue") && (
            <form action={movementAction} className="space-y-2 rounded-lg border border-neutral-200 bg-white p-4">
              <h2 className="font-medium">Take stock out</h2>
              <p className="text-xs text-neutral-500">Used, sold or given — not for a job. Allowed even if it takes stock below zero.</p>
              <input type="hidden" name="kind" value="STOCK_OUT" />
              {common}
              {qtyField}
              {note}
              <button className={btn}>Take out</button>
            </form>
          )}
          {ctx.can("inventory.adjust") && (
            <form action={movementAction} className="space-y-2 rounded-lg border border-neutral-200 bg-white p-4">
              <h2 className="font-medium">Adjust</h2>
              <input type="hidden" name="kind" value="ADJUST" />
              {common}
              <div className="grid grid-cols-2 gap-2">
                <label className="block text-sm"><span>Add or remove</span><select name="direction" className={input}><option value="out">Remove</option><option value="in">Add</option></select></label>
                <label className="block text-sm"><span>Reason</span><select name="reason" className={input}>{Object.entries(ADJUST_REASONS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
              </div>
              {qtyField}
              {note}
              <button className={btn}>Save adjustment</button>
            </form>
          )}
          {ctx.can("inventory.adjust") && multi && (
            <form action={transferAction} className="space-y-2 rounded-lg border border-neutral-200 bg-white p-4">
              <h2 className="font-medium">Transfer between stores</h2>
              <input type="hidden" name="itemId" value={item.id} />
              <div className="grid grid-cols-2 gap-2">
                <label className="block text-sm"><span>From</span><select name="fromId" className={input}>{setup.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
                <label className="block text-sm"><span>To</span><select name="toId" defaultValue={setup.locations[1]?.id} className={input}>{setup.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
              </div>
              <label className="block text-sm"><span>Quantity ({item.stockUnit})</span><input name="qty" required inputMode="decimal" className={input} /></label>
              {note}
              <button className={btn}>Transfer</button>
            </form>
          )}
        </section>
      )}

      <section className="mt-8">
        <h2 className="font-medium">History</h2>
        {movements.length === 0 ? (
          <p className="mt-2 text-sm text-neutral-500">No entries yet.{live && ctx.can("inventory.stock_in") ? " Start with the opening stock above." : ""}</p>
        ) : (
          <div className="mt-2 overflow-x-auto rounded-lg border border-neutral-200 bg-white">
            <table className="w-full text-sm">
              <thead className="bg-neutral-50 text-left text-xs uppercase tracking-wide text-neutral-500">
                <tr><th className="px-3 py-2">When</th><th className="px-3 py-2">Entry</th><th className="px-3 py-2 text-right">Qty</th>{showCost && <th className="px-3 py-2 text-right">Rate</th>}{multi && <th className="px-3 py-2">Store</th>}<th className="px-3 py-2">By</th><th className="px-3 py-2">Note</th><th /></tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {movements.map((m) => (
                  <tr key={m.id} className={m.reversed ? "text-neutral-400 line-through" : ""}>
                    <td className="whitespace-nowrap px-3 py-2">{when(m.at)}</td>
                    <td className="px-3 py-2">{MOVEMENT_LABEL[m.type] ?? m.type}{m.reason ? ` · ${ADJUST_REASONS[m.reason as keyof typeof ADJUST_REASONS] ?? m.reason}` : ""}</td>
                    <td className={`px-3 py-2 text-right tabular-nums ${m.qty.lt(0) ? "text-red-700" : "text-green-700"}`}>{m.qty.gt(0) ? "+" : ""}{qtyFmt(m.qty)}</td>
                    {showCost && <td className="px-3 py-2 text-right tabular-nums">{rs(m.unitCost)}</td>}
                    {multi && <td className="px-3 py-2">{m.location}</td>}
                    <td className="px-3 py-2">{m.by}</td>
                    <td className="px-3 py-2 text-neutral-600">
                      {m.purchaseId ? <Link href={`/inventory/purchases/${m.purchaseId}`} className="underline">{m.note ?? "Purchase bill"}</Link> : m.note}
                      {m.jobId && <> · <Link href={`/jobs/${m.jobId}`} className="underline">job</Link></>}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {live && ctx.can("inventory.adjust") && !m.reversed && m.type !== "REVERSAL" && !m.linked && (
                        <form action={reverseAction}>
                          <input type="hidden" name="itemId" value={item.id} /><input type="hidden" name="movementId" value={m.id} />
                          <button className="text-xs text-red-700 underline">Reverse</button>
                        </form>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </main>
  );
}
