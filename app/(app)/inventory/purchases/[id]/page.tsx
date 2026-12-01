import Link from "next/link";
import { notFound } from "next/navigation";
import { getPurchase } from "@/modules/inventory/purchases";
import { addPaymentAction, cancelPurchaseAction, deletePaymentAction, postPurchaseAction } from "../actions";
import { NoAccess, Notices, UpgradeNote, btn, input, inventoryContext, qtyFmt, rs } from "../../shared";

const day = (d: Date) => d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const todayIst = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

export default async function PurchasePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const ctx = await inventoryContext();
  if (!ctx.can("purchases.view") && !ctx.can("purchases.edit")) return <NoAccess />;
  const bill = await getPurchase(ctx.actor, id);
  if (!bill) notFound();
  const edit = ctx.enabled && ctx.can("purchases.edit");
  const label = { DRAFT: "Draft — stock not added yet", POSTED: "Posted — stock added", CANCELLED: "Cancelled" }[bill.status];

  return (
    <main className="max-w-4xl">
      <Link href="/inventory/purchases" className="text-sm underline">← Purchases</Link>
      <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">{bill.supplierName}{bill.billNo ? ` · Bill ${bill.billNo}` : ""}</h1>
          <p className="text-sm text-neutral-500">
            {day(bill.billDate)} · {label}{bill.supplierId ? "" : " · outside purchase"} · store: {bill.location.name}
            {bill.job && <> · for job <Link href={`/jobs/${bill.job.id}`} className="underline">{bill.job.title}</Link></>}
          </p>
        </div>
        {edit && (
          <div className="flex flex-wrap gap-2">
            {bill.status === "DRAFT" && <Link href={`/inventory/purchases/${bill.id}/edit`} className="rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm">Edit</Link>}
            {bill.status === "DRAFT" && <form action={postPurchaseAction}><input type="hidden" name="id" value={bill.id} /><button className={btn}>Post (add stock)</button></form>}
            {bill.status !== "CANCELLED" && (
              <form action={cancelPurchaseAction}>
                <input type="hidden" name="id" value={bill.id} />
                <button className="rounded-md border border-red-300 bg-white px-3 py-2 text-sm text-red-700">{bill.status === "POSTED" ? "Cancel bill (remove its stock)" : "Discard draft"}</button>
              </form>
            )}
          </div>
        )}
      </div>
      {!ctx.enabled && <UpgradeNote hasData />}
      <Notices sp={sp} />

      <div className="mt-5 overflow-x-auto rounded-lg border border-neutral-200 bg-white">
        <table className="w-full text-sm">
          <thead className="bg-neutral-50 text-left text-xs uppercase tracking-wide text-neutral-500">
            <tr><th className="px-3 py-2">Item</th><th className="px-3 py-2 text-right">Qty</th><th className="px-3 py-2 text-right">Rate</th><th className="px-3 py-2 text-right">GST</th><th className="px-3 py-2 text-right">Amount</th></tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {bill.lines.map((l) => {
              const unit = l.unit === "purchase" ? l.item.purchaseUnit : l.item.stockUnit;
              return (
                <tr key={l.id}>
                  <td className="px-3 py-2"><Link href={`/inventory/${l.item.id}`} className="underline-offset-2 hover:underline">{l.item.name}</Link>
                    {l.unit === "purchase" && <span className="ml-1 text-xs text-neutral-500">= {qtyFmt(l.stockQty)} {l.item.stockUnit}</span>}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{qtyFmt(l.qty)} {unit}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{rs(l.rate)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{Number(l.gstPercent)}% · {rs(l.taxAmount)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{rs(l.amount)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <dl className="ml-auto max-w-xs space-y-1 p-3 text-sm">
          <div className="flex justify-between"><dt>Subtotal</dt><dd className="tabular-nums">{rs(bill.subtotal)}</dd></div>
          <div className="flex justify-between"><dt>GST</dt><dd className="tabular-nums">{rs(bill.tax)}</dd></div>
          <div className="flex justify-between font-semibold"><dt>Total</dt><dd className="tabular-nums">{rs(bill.total)}</dd></div>
          {bill.status === "POSTED" && <div className="flex justify-between"><dt>Paid</dt><dd className="tabular-nums">{rs(bill.paid)}</dd></div>}
          {bill.status === "POSTED" && <div className={`flex justify-between font-semibold ${bill.due.gt(0) ? "text-red-700" : "text-green-700"}`}><dt>Due</dt><dd className="tabular-nums">{rs(bill.due)}</dd></div>}
        </dl>
      </div>
      {bill.notes && <p className="mt-3 whitespace-pre-line text-sm text-neutral-600">{bill.notes}</p>}

      {bill.status !== "DRAFT" && (
        <section className="mt-8">
          <h2 className="font-medium">Payments to supplier</h2>
          {bill.payments.length === 0 ? <p className="mt-1 text-sm text-neutral-500">No payments recorded.</p> : (
            <ul className="mt-2 divide-y divide-neutral-100 rounded-lg border border-neutral-200 bg-white text-sm">
              {bill.payments.map((p) => (
                <li key={p.id} className="flex items-center justify-between px-3 py-2">
                  <span>{day(p.paidOn)} · <strong className="tabular-nums">{rs(p.amount)}</strong>{p.mode ? ` · ${p.mode}` : ""}{p.note ? ` · ${p.note}` : ""}</span>
                  {edit && <form action={deletePaymentAction}><input type="hidden" name="purchaseId" value={bill.id} /><input type="hidden" name="paymentId" value={p.id} /><button className="text-xs text-red-700 underline">Remove</button></form>}
                </li>
              ))}
            </ul>
          )}
          {edit && bill.status === "POSTED" && bill.due.gt(0) && (
            <form action={addPaymentAction} className="mt-3 grid gap-2 rounded-lg border border-neutral-200 bg-white p-3 sm:grid-cols-5">
              <input type="hidden" name="id" value={bill.id} />
              <label className="block text-sm"><span>Amount ₹</span><input name="amount" required inputMode="decimal" defaultValue={bill.due.toFixed(2)} className={input} /></label>
              <label className="block text-sm"><span>Paid on</span><input name="paidOn" type="date" required defaultValue={todayIst()} className={input} /></label>
              <label className="block text-sm"><span>Mode</span><input name="mode" list="pay-modes" maxLength={30} className={input} /></label>
              <label className="block text-sm"><span>Note</span><input name="note" maxLength={300} className={input} /></label>
              <button className={`${btn} self-end`}>Record payment</button>
              <datalist id="pay-modes"><option value="Cash" /><option value="UPI" /><option value="Bank transfer" /><option value="Cheque" /></datalist>
            </form>
          )}
        </section>
      )}
    </main>
  );
}
