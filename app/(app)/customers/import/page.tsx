import Link from "next/link";
import { CustomerImport } from "@/components/customers/customer-import";
import { requirePermission } from "@/lib/auth/session";
import { checkImportAction, importCustomersAction } from "../actions";

export default async function ImportCustomersPage() {
  await requirePermission("customers.edit");
  return (
    <main className="max-w-5xl">
      <Link href="/customers" className="text-sm underline">← Customers</Link>
      <h1 className="mt-2 text-2xl font-semibold">Import customers from Excel</h1>
      <p className="mt-1 mb-6 text-sm text-neutral-600">Upload the sheet you already have. Nothing is saved until you have seen every row. Customers already in Koteme are never changed.</p>
      <CustomerImport check={checkImportAction} save={importCustomersAction} />
    </main>
  );
}
