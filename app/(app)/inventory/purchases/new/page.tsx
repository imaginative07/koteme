import Link from "next/link";
import { redirect } from "next/navigation";
import { purchaseFormOptions } from "@/modules/inventory/purchases";
import { PurchaseForm } from "@/components/inventory/purchase-form";
import { savePurchaseAction } from "../actions";
import { inventoryContext } from "../../shared";

const todayIst = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

export default async function NewPurchasePage({ searchParams }: { searchParams: Promise<{ supplier?: string; job?: string }> }) {
  const sp = await searchParams;
  const ctx = await inventoryContext();
  if (!ctx.enabled || !ctx.can("purchases.edit")) redirect("/inventory/purchases");
  const o = await purchaseFormOptions(ctx.actor);
  return (
    <main>
      <Link href="/inventory/purchases" className="text-sm underline">← Purchases</Link>
      <h1 className="mt-2 text-2xl font-semibold">New purchase</h1>
      <PurchaseForm
        action={savePurchaseAction}
        items={o.items} suppliers={o.suppliers} locations={o.locations} jobs={o.jobs}
        initial={{
          supplierId: o.suppliers.some((s) => s.id === sp.supplier) ? sp.supplier! : "", supplierName: "", billNo: "", billDate: todayIst(),
          locationId: o.locations[0]?.id ?? "", jobId: o.jobs.some((j) => j.id === sp.job) ? sp.job! : "", notes: "",
          lines: [{ itemId: "", qty: "", unit: "stock", rate: "", gstPercent: "12" }],
        }}
      />
    </main>
  );
}
