import Link from "next/link";
import { redirect } from "next/navigation";
import { IMPORT_COLUMNS } from "@/modules/inventory/import-export";
import { ImportForm } from "@/components/inventory/import-form";
import { importAction } from "../more-actions";
import { inventoryContext } from "../shared";

export default async function ImportPage() {
  const ctx = await inventoryContext();
  if (!ctx.enabled || !ctx.can("inventory.items")) redirect("/inventory");
  return (
    <main className="max-w-3xl">
      <Link href="/inventory" className="text-sm underline">← Inventory</Link>
      <h1 className="mt-2 text-2xl font-semibold">Import items from a spreadsheet</h1>
      <ol className="mt-3 list-decimal space-y-1 pl-5 text-sm text-neutral-700">
        <li><a href="/inventory/import/template" download className="underline">Download the template</a> and fill one row per item (Excel or Google Sheets → save as CSV).</li>
        <li>Required: <strong>name</strong>, <strong>category</strong>, <strong>stock unit</strong>. New categories are created. Optional: {IMPORT_COLUMNS.slice(2).filter((c) => c !== "stock unit").join(", ")}.</li>
        <li>“opening qty” and “opening rate” record what you have now (in stock units, rate per stock unit).</li>
        <li>Nothing is imported if any row has a problem, and existing items are never overwritten.</li>
      </ol>
      <ImportForm action={importAction} />
    </main>
  );
}
