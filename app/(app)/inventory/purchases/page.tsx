import Link from "next/link";
import type { PurchaseStatus } from "@prisma/client";
import { listPurchases } from "@/modules/inventory/purchases";
import { NoAccess, Notices, UpgradeNote, inventoryContext, rs } from "../shared";

const STATUS: Record<string, { label: string; cls: string }> = {
  DRAFT: { label: "Draft", cls: "bg-amber-50 text-amber-800" },
  POSTED: { label: "Posted", cls: "bg-green-50 text-green-800" },
  CANCELLED: { label: "Cancelled", cls: "bg-neutral-100 text-neutral-600" },
};
const day = (d: Date) => d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export default async function PurchasesPage({ searchParams }: { searchParams: Promise<{ status?: string; due?: string; ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const ctx = await inventoryContext();
  if (!ctx.can("purchases.view") && !ctx.can("purchases.edit")) return <NoAccess />;
  const status = (["DRAFT", "POSTED", "CANCELLED"] as const).includes(sp.status as PurchaseStatus) ? (sp.status as PurchaseStatus) : undefined;
  const [rows, owed] = await Promise.all([listPurchases(ctx.actor, { status, due: sp.due === "1" }), listPurchases(ctx.actor, { due: true })]);
  const dueTotal = owed.reduce((a, p) => a + Number(p.due), 0);
  const tabs: [string, string][] = [["", "All"], ["due=1", `Payment due (${owed.length})`], ["status=DRAFT", "Drafts"], ["status=POSTED", "Posted"], ["status=CANCELLED", "Cancelled"]];
  const current = sp.due === "1" ? "due=1" : sp.status ? `status=${sp.status}` : "";
  return (
    <main>
      <Link href="/inventory" className="text-sm underline">← Inventory</Link>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Purchases</h1>
          <p className="text-sm text-neutral-500">Bills from suppliers and outside purchases. Owed to suppliers: <strong className="text-neutral-800">{rs(dueTotal)}</strong></p>
        </div>
        <div className="flex gap-2">
          <Link href="/inventory/suppliers" className="rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm">Suppliers</Link>
          {ctx.enabled && ctx.can("purchases.edit") && <Link href="/inventory/purchases/new" className="rounded-md bg-neutral-900 px-4 py-2 text-sm text-white">New purchase</Link>}
        </div>
      </div>
      {!ctx.enabled && <UpgradeNote hasData={rows.length > 0} />}
      <Notices sp={sp} />
      <nav className="mt-4 flex flex-wrap gap-2 text-sm">
        {tabs.map(([q, l]) => <Link key={q} href={`/inventory/purchases${q ? `?${q}` : ""}`} className={`rounded-full border px-3 py-1 ${current === q ? "border-neutral-900 bg-neutral-900 text-white" : "border-neutral-300 bg-white"}`}>{l}</Link>)}
      </nav>
      {rows.length === 0 ? (
        <div className="mt-4 rounded-lg border border-dashed border-neutral-300 bg-white px-4 py-10 text-center text-sm text-neutral-500">No purchases here yet.</div>
      ) : (
        <div className="mt-4 overflow-x-auto rounded-lg border border-neutral-200 bg-white">
          <table className="w-full text-sm">
            <thead className="bg-neutral-50 text-left text-xs uppercase tracking-wide text-neutral-500">
              <tr><th className="px-3 py-2">Date</th><th className="px-3 py-2">From</th><th className="px-3 py-2">Bill no.</th><th className="px-3 py-2">For job</th><th className="px-3 py-2 text-right">Total</th><th className="px-3 py-2 text-right">Due</th><th className="px-3 py-2">Status</th></tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {rows.map((p) => (
                <tr key={p.id} className="hover:bg-neutral-50">
                  <td className="whitespace-nowrap px-3 py-2"><Link href={`/inventory/purchases/${p.id}`} className="underline-offset-2 hover:underline">{day(p.billDate)}</Link></td>
                  <td className="px-3 py-2"><Link href={`/inventory/purchases/${p.id}`} className="font-medium">{p.supplierName}</Link>{!p.supplierId && <span className="ml-1 text-xs text-neutral-500">(outside)</span>}</td>
                  <td className="px-3 py-2 text-neutral-600">{p.billNo ?? "—"}</td>
                  <td className="px-3 py-2 text-neutral-600">{p.job ? p.job.title : "—"}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{rs(p.total)}</td>
                  <td className={`px-3 py-2 text-right tabular-nums ${p.status === "POSTED" && p.due.gt(0) ? "text-red-700" : "text-neutral-500"}`}>{p.status === "POSTED" ? rs(p.due) : "—"}</td>
                  <td className="px-3 py-2"><span className={`rounded-full px-2 py-0.5 text-xs ${STATUS[p.status].cls}`}>{STATUS[p.status].label}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}
