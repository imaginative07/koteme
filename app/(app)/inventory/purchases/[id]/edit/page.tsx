import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getPurchase, purchaseFormOptions } from "@/modules/inventory/purchases";
import { PurchaseForm } from "@/components/inventory/purchase-form";
import { savePurchaseAction } from "../../actions";
import { inventoryContext } from "../../../shared";

export default async function EditPurchasePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await inventoryContext();
  if (!ctx.enabled || !ctx.can("purchases.edit")) redirect(`/inventory/purchases/${id}`);
  const [bill, o] = await Promise.all([getPurchase(ctx.actor, id), purchaseFormOptions(ctx.actor)]);
  if (!bill) notFound();
  if (bill.status !== "DRAFT") redirect(`/inventory/purchases/${id}`);
  return (
    <main>
      <Link href={`/inventory/purchases/${id}`} className="text-sm underline">← Bill</Link>
      <h1 className="mt-2 text-2xl font-semibold">Edit draft purchase</h1>
      <PurchaseForm
        action={savePurchaseAction}
        items={o.items} suppliers={o.suppliers} locations={o.locations}
        jobs={bill.job && !o.jobs.some((j) => j.id === bill.job!.id) ? [{ id: bill.job.id, label: `${bill.job.title} (not open — choose another)` }, ...o.jobs] : o.jobs}
        initial={{
          id: bill.id, supplierId: bill.supplierId ?? "", supplierName: bill.supplierId ? "" : bill.supplierName, billNo: bill.billNo ?? "",
          billDate: bill.billDate.toISOString().slice(0, 10), locationId: bill.locationId, jobId: bill.jobId ?? "", notes: bill.notes ?? "",
          lines: bill.lines.map((l) => ({ itemId: l.itemId, qty: String(Number(l.qty)), unit: l.unit as "stock" | "purchase", rate: String(Number(l.rate)), gstPercent: String(Number(l.gstPercent)) })),
        }}
      />
    </main>
  );
}
