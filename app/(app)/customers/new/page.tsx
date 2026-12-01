import Link from "next/link";
import { CustomerForm } from "@/components/customers/customer-form";
import { saveCustomerAction } from "../actions";
import { requirePermission } from "@/lib/auth/session";

export default async function NewCustomerPage() {
  await requirePermission("customers.edit");
  return (
    <main className="max-w-2xl">
      <Link href="/customers" className="text-sm underline">← Customers</Link>
      <h1 className="mt-2 mb-6 text-2xl font-semibold">Add customer</h1>
      <div className="rounded-lg border border-neutral-200 bg-white p-6"><CustomerForm action={saveCustomerAction} /></div>
    </main>
  );
}
