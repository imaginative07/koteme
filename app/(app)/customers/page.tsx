import Link from "next/link";
import { requirePermission } from "@/lib/auth/session";
import { countCustomers, listCustomers } from "@/modules/customers/service";
import { LiveSearch } from "@/components/ui/live-search";
import { Pager, pageHref, pageOf } from "@/components/ui/pager";

export default async function CustomersPage({ searchParams }: { searchParams: Promise<{ q?: string; page?: string; saved?: string; deleted?: string; error?: string }> }) {
  const { q, page: rawPage, saved, deleted, error } = await searchParams;
  const page = pageOf(rawPage);
  const { db, can } = await requirePermission("customers.view");
  const [rows, total] = await Promise.all([listCustomers(db, q, { skip: (page - 1) * 50, take: 50 }), countCustomers(db, q)]);
  return (
    <main>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Customers</h1>
        <div className="flex flex-wrap gap-3">
          {can("customers.export") && (
            // A file download from a route handler: a plain link (no client navigation / prefetch) is intended.
            // eslint-disable-next-line @next/next/no-html-link-for-pages
            <a href="/customers/export" className="rounded-md border px-4 py-2 text-sm">Export CSV</a>
          )}
          {can("customers.edit") && <Link href="/customers/import" className="rounded-md border px-4 py-2 text-sm">Import from Excel</Link>}
          {can("customers.edit") && <Link href="/customers/new" className="rounded-md bg-neutral-900 px-4 py-2 text-sm text-white">Add customer</Link>}
        </div>
      </div>
      {(saved || deleted) && <p className="mt-4 rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">{saved ? "Saved." : "Customer removed."}</p>}
      {error && <p role="alert" className="mt-4 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      <LiveSearch path="/customers" q={q ?? ""} placeholder="Search name, contact, phone, email" className="mt-4" boxClassName="max-w-md" />
      <div className="mt-4 overflow-x-auto rounded-lg border border-neutral-200 bg-white">
        <table className="min-w-full text-sm">
          <thead className="bg-neutral-50 text-left"><tr>{["Customer", "Contact", "Mobile", "Email"].map((h) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr></thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.id} className="border-t border-neutral-100">
                <td className="px-3 py-2"><Link className="underline" href={`/customers/${c.id}`}>{c.companyName}</Link></td>
                <td className="px-3 py-2">{c.contactPerson ?? "—"}</td>
                <td className="px-3 py-2">{c.mobile ?? "—"}</td>
                <td className="px-3 py-2">{c.email ?? "—"}</td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={4} className="px-3 py-6 text-center text-neutral-500">No customers{q ? " match your search" : " yet"}.</td></tr>}
          </tbody>
        </table>
      </div>
      <Pager page={page} size={50} total={total} href={(p) => pageHref("/customers", { q }, p)} />
    </main>
  );
}
