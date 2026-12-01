import Link from "next/link";
import { listSuppliers } from "@/modules/inventory/purchases";
import { saveSupplierAction } from "../purchases/actions";
import { NoAccess, Notices, UpgradeNote, btn, inventoryContext, rs } from "../shared";
import { SupplierFields } from "./supplier-fields";

export default async function SuppliersPage({ searchParams }: { searchParams: Promise<{ archived?: string; ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const ctx = await inventoryContext();
  if (!ctx.can("purchases.view") && !ctx.can("purchases.edit")) return <NoAccess />;
  const suppliers = await listSuppliers(ctx.actor, { archived: sp.archived === "1" });
  const edit = ctx.enabled && ctx.can("suppliers.edit");
  return (
    <main className="max-w-4xl">
      <Link href="/inventory/purchases" className="text-sm underline">← Purchases</Link>
      <h1 className="mt-2 text-2xl font-semibold">Suppliers</h1>
      {!ctx.enabled && <UpgradeNote hasData={suppliers.length > 0} />}
      <Notices sp={sp} />
      <p className="mt-2 text-sm"><Link href={sp.archived === "1" ? "/inventory/suppliers" : "/inventory/suppliers?archived=1"} className="text-neutral-600 underline">{sp.archived === "1" ? "Back to active suppliers" : "Archived suppliers"}</Link></p>
      {suppliers.length === 0 ? (
        <p className="mt-3 rounded-lg border border-dashed border-neutral-300 bg-white px-4 py-8 text-center text-sm text-neutral-500">No suppliers yet.</p>
      ) : (
        <ul className="mt-3 divide-y divide-neutral-100 rounded-lg border border-neutral-200 bg-white text-sm">
          {suppliers.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
              <span><Link href={`/inventory/suppliers/${s.id}`} className="font-medium underline-offset-2 hover:underline">{s.name}</Link>{s.phone ? <span className="text-neutral-500"> · {s.phone}</span> : null}</span>
              <span className="text-neutral-600">{s.bills} bill{s.bills === 1 ? "" : "s"} · <span className={s.due.gt(0) ? "font-medium text-red-700" : ""}>{rs(s.due)} due</span></span>
            </li>
          ))}
        </ul>
      )}
      {edit && (
        <form action={saveSupplierAction} className="mt-6 space-y-3 rounded-lg border border-neutral-200 bg-white p-4">
          <h2 className="font-medium">Add supplier</h2>
          <SupplierFields />
          <button className={btn}>Add supplier</button>
        </form>
      )}
    </main>
  );
}
