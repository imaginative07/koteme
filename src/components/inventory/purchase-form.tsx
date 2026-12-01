"use client";

import { startTransition, useActionState, useMemo, useState } from "react";
import Link from "next/link";

type Item = { id: string; name: string; stockUnit: string; purchaseUnit: string | null; purchaseFactor: number };
type Option = { id: string; name?: string; label?: string };
type Line = { itemId: string; qty: string; unit: "stock" | "purchase"; rate: string; gstPercent: string };
export type PurchaseDraft = {
  id?: string; supplierId: string; supplierName: string; billNo: string; billDate: string; locationId: string; jobId: string; notes: string; lines: Line[];
};

const input = "mt-1 block w-full rounded-md border border-neutral-300 bg-white px-2 py-1.5 text-sm";
const rs = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const n = (v: string) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const r2 = (x: number) => Math.round(x * 100) / 100;

export function PurchaseForm(props: {
  action: (state: { error?: string } | undefined, f: FormData) => Promise<{ error?: string }>;
  items: Item[]; suppliers: Option[]; locations: Option[]; jobs: Option[]; initial: PurchaseDraft;
}) {
  const [state, formAction, pending] = useActionState(props.action, undefined);
  const [d, setD] = useState<PurchaseDraft>(props.initial);
  const [oneOff, setOneOff] = useState(!props.initial.supplierId && (!!props.initial.supplierName || props.suppliers.length === 0));
  const byId = useMemo(() => new Map(props.items.map((i) => [i.id, i])), [props.items]);
  const setLine = (k: number, patch: Partial<Line>) => setD({ ...d, lines: d.lines.map((l, i) => (i === k ? { ...l, ...patch } : l)) });
  const totals = d.lines.reduce(
    (t, l) => {
      const amount = r2(n(l.qty) * n(l.rate));
      return { sub: t.sub + amount, tax: t.tax + r2((amount * n(l.gstPercent)) / 100) };
    },
    { sub: 0, tax: 0 },
  );

  const submit = (post: boolean) => (e: React.MouseEvent) => {
    e.preventDefault();
    const f = new FormData();
    if (d.id) f.set("id", d.id);
    if (post) f.set("post", "1");
    f.set("payload", JSON.stringify({ ...d, supplierId: oneOff ? "" : d.supplierId, supplierName: oneOff ? d.supplierName : "" }));
    startTransition(() => formAction(f));
  };

  return (
    <form className="mt-6 space-y-5">
      <div className="grid gap-3 rounded-lg border border-neutral-200 bg-white p-4 sm:grid-cols-4">
        <div className="sm:col-span-2">
          <span className="text-sm font-medium">Bought from</span>
          <div className="mt-1 flex gap-3 text-sm">
            <label className="flex items-center gap-1"><input type="radio" checked={!oneOff} disabled={props.suppliers.length === 0} onChange={() => setOneOff(false)} />Saved supplier</label>
            <label className="flex items-center gap-1"><input type="radio" checked={oneOff} onChange={() => setOneOff(true)} />Outside / one-off seller</label>
          </div>
          {oneOff ? (
            <input className={input} maxLength={120} placeholder="Seller name, e.g. Local market" value={d.supplierName} onChange={(e) => setD({ ...d, supplierName: e.target.value })} />
          ) : (
            <select className={input} value={d.supplierId} onChange={(e) => setD({ ...d, supplierId: e.target.value })}>
              <option value="">Choose supplier…</option>
              {props.suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          )}
          {props.suppliers.length === 0 && <p className="mt-1 text-xs text-neutral-500">No suppliers yet. <Link href="/inventory/suppliers" className="underline">Add suppliers</Link> to reuse them.</p>}
        </div>
        <label className="block text-sm"><span className="font-medium">Bill no.</span><input className={input} maxLength={40} value={d.billNo} onChange={(e) => setD({ ...d, billNo: e.target.value })} /></label>
        <label className="block text-sm"><span className="font-medium">Bill date</span><input type="date" className={input} value={d.billDate} onChange={(e) => setD({ ...d, billDate: e.target.value })} /></label>
        {props.locations.length > 0 && (
          <label className="block text-sm"><span className="font-medium">Received in store</span>
            <select className={input} value={d.locationId} onChange={(e) => setD({ ...d, locationId: e.target.value })}>{props.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>
          </label>
        )}
        <label className="block text-sm sm:col-span-2"><span className="font-medium">Bought for a job? (optional)</span>
          <select className={input} value={d.jobId} onChange={(e) => setD({ ...d, jobId: e.target.value })}>
            <option value="">No — goes into stock</option>
            {props.jobs.map((j) => <option key={j.id} value={j.id}>{j.label}</option>)}
          </select>
          {d.jobId && <span className="mt-1 block text-xs text-neutral-500">On posting, the stock is added and issued to this job straight away.</span>}
        </label>
      </div>

      <div className="rounded-lg border border-neutral-200 bg-white p-4">
        <h2 className="font-medium">Items</h2>
        {props.items.length === 0 && <p className="mt-2 text-sm text-red-700">Add items first in <Link href="/inventory/new" className="underline">Inventory</Link>.</p>}
        <div className="mt-2 space-y-2">
          {d.lines.map((l, k) => {
            const it = byId.get(l.itemId);
            const amount = r2(n(l.qty) * n(l.rate));
            return (
              <div key={k} className="grid grid-cols-12 items-end gap-2 border-b border-neutral-100 pb-2">
                <label className="col-span-12 block text-sm sm:col-span-4"><span>Item</span>
                  <select className={input} value={l.itemId} onChange={(e) => setLine(k, { itemId: e.target.value, unit: "stock" })}>
                    <option value="">Choose…</option>
                    {props.items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
                  </select>
                </label>
                <label className="col-span-4 block text-sm sm:col-span-2"><span>Qty</span><input className={input} inputMode="decimal" value={l.qty} onChange={(e) => setLine(k, { qty: e.target.value })} /></label>
                <label className="col-span-4 block text-sm sm:col-span-2"><span>Unit</span>
                  <select className={input} value={l.unit} onChange={(e) => setLine(k, { unit: e.target.value as Line["unit"] })}>
                    <option value="stock">{it?.stockUnit ?? "unit"}</option>
                    {it?.purchaseUnit && <option value="purchase">{it.purchaseUnit} ({it.purchaseFactor})</option>}
                  </select>
                </label>
                <label className="col-span-4 block text-sm sm:col-span-2"><span>Rate ₹ (before GST)</span><input className={input} inputMode="decimal" value={l.rate} onChange={(e) => setLine(k, { rate: e.target.value })} /></label>
                <label className="col-span-4 block text-sm sm:col-span-1"><span>GST %</span><input className={input} inputMode="decimal" value={l.gstPercent} onChange={(e) => setLine(k, { gstPercent: e.target.value })} /></label>
                <div className="col-span-6 pb-2 text-right text-sm tabular-nums sm:col-span-1">{rs(amount)}</div>
                <button type="button" aria-label={`Remove line ${k + 1}`} className="col-span-2 pb-2 text-sm text-red-700 disabled:opacity-30" disabled={d.lines.length === 1} onClick={() => setD({ ...d, lines: d.lines.filter((_, i) => i !== k) })}>✕</button>
              </div>
            );
          })}
        </div>
        {d.lines.length < 100 && (
          <button type="button" className="mt-2 rounded-md border border-dashed border-neutral-300 px-3 py-1.5 text-sm" onClick={() => setD({ ...d, lines: [...d.lines, { itemId: "", qty: "", unit: "stock", rate: "", gstPercent: d.lines.at(-1)?.gstPercent ?? "0" }] })}>+ Add line</button>
        )}
        <dl className="ml-auto mt-3 max-w-xs space-y-1 text-sm">
          <div className="flex justify-between"><dt>Subtotal</dt><dd className="tabular-nums">{rs(totals.sub)}</dd></div>
          <div className="flex justify-between"><dt>GST</dt><dd className="tabular-nums">{rs(totals.tax)}</dd></div>
          <div className="flex justify-between font-semibold"><dt>Bill total</dt><dd className="tabular-nums">{rs(totals.sub + totals.tax)}</dd></div>
        </dl>
      </div>

      <label className="block text-sm"><span className="font-medium">Notes</span><textarea className={input} rows={2} maxLength={2000} value={d.notes} onChange={(e) => setD({ ...d, notes: e.target.value })} /></label>
      {state?.error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{state.error}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={pending} onClick={submit(true)} className="rounded-md bg-neutral-900 px-4 py-2 text-sm text-white disabled:opacity-60">{pending ? "Saving…" : "Save & post (add stock)"}</button>
        <button type="button" disabled={pending} onClick={submit(false)} className="rounded-md border border-neutral-300 bg-white px-4 py-2 text-sm">Save as draft</button>
        <Link href={d.id ? `/inventory/purchases/${d.id}` : "/inventory/purchases"} className="text-sm underline">Cancel</Link>
      </div>
    </form>
  );
}
