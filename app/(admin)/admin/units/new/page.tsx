import Link from "next/link";
import { requireSuperadmin } from "@/lib/auth/session";
import { CreateBusinessForm } from "@/components/admin/business-forms";
import { createBusinessAction } from "../actions";

export default async function NewBusinessPage() {
  await requireSuperadmin();
  return (
    <main className="max-w-3xl space-y-4">
      <div>
        <Link href="/admin/units" className="text-sm text-neutral-500 hover:text-neutral-900">← Units</Link>
        <h1 className="mt-2 text-2xl font-semibold">Add business</h1>
        <p className="mt-1 text-sm text-neutral-600">Creates a printing unit and its owner&apos;s login. The account is active straight away (no email confirmation needed).</p>
      </div>
      <CreateBusinessForm action={createBusinessAction} />
    </main>
  );
}
