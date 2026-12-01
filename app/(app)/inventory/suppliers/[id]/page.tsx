import Link from "next/link";
import { notFound } from "next/navigation";
import { getSupplier, listPurchases } from "@/modules/inventory/purchases";
import { archiveSupplierAction, saveSupplierAction } from "../../purchases/actions";
import { NoAccess, Notices, btn, inventoryContext, rs } from "../../shared";
import { SupplierFields } from "../supplier-fields";

const day = (d: Date) => d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export default async function SupplierPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const ctx = await inventoryContext();
  if (!ctx.can("purchases.view") && !ctx.can("purchases.edit")) return <NoAccess />;
  const s = await getSupplier(ctx.actor, id);
  if (!s) notFound();
  const bills = await listPurchases(ctx.actor, { supplierId: id });
  const due = bills.filter((b) => b.status === "POSTED").reduce((a, b) => a + Number(b.due), 0);
  const edit = ctx.enabled && ctx.can("suppliers.edit");
  return (
    <main className="max-w-4xl">
      <Link href="/inventory/suppliers" className="text-sm underline">← Suppliers</Link>
      <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">{s.name}</h1>
          <p className="text-sm text-neutral-500">{s.archivedAt ? "Archived · " : ""}Owed: <strong className={due > 0 ? "text-red-700" : "text-neutral-800"}>{rs(due)}</strong></p>
        </div>
        <div className="flex gap-2">
          {ctx.enabled && ctx.can("purchases.edit") && !s.archivedAt && <Link href={`/inventory/purchases/new?supplier=${s.id}`} className={btn}>New purchase</Link>}
          {edit && <form action={archiveSupplierAction}><input type="hidden" name="id" value={s.id} /><input type="hidden" name="archived" value={s.archivedAt ? "0" : "1"} /><button className="rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm">{s.archivedAt ? "Restore" : "Archive"}</button></form>}
        </div>
      </div>
      <Notices sp={sp} />
      <h2 className="mt-6 font-medium">Bills</h2>
      {bills.length === 0 ? <p className="mt-1 text-sm text-neutral-500">No bills yet.</p> : (
        <ul className="mt-2 divide-y divide-neutral-100 rounded-lg border border-neutral-200 bg-white text-sm">
          {bills.map((b) => (
            <li key={b.id} className="flex justify-between px-3 py-2">
              <Link href={`/inventory/purchases/${b.id}`} className="underline-offset-2 hover:underline">{day(b.billDate)}{b.billNo ? ` · ${b.billNo}` : ""} · {b.status.toLowerCase()}</Link>
              <span className="tabular-nums">{rs(b.total)}{b.status === "POSTED" && b.due.gt(0) ? <span className="text-red-700"> · {rs(b.due)} due</span> : null}</span>
            </li>
          ))}
        </ul>
      )}
      <form action={saveSupplierAction} className="mt-8 space-y-3 rounded-lg border border-neutral-200 bg-white p-4">
        <h2 className="font-medium">Details</h2>
        <input type="hidden" name="id" value={s.id} />
        <SupplierFields s={s} disabled={!edit} />
        {edit && <button className={btn}>Save</button>}
      </form>
    </main>
  );
}
