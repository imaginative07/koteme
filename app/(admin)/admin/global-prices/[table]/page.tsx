import Link from "next/link";
import { notFound } from "next/navigation";
import { requireSuperadmin } from "@/lib/auth/session";
import { getTable, isPriceTable, type PriceData } from "@/modules/price-masters/registry";
import { listGlobal } from "@/modules/price-masters/service";
import { PriceTable } from "@/components/prices/price-table";

type Props = { params: Promise<{ table: string }>; searchParams: Promise<{ saved?: string; removed?: string; error?: string }> };

export default async function GlobalPriceTablePage({ params, searchParams }: Props) {
  await requireSuperadmin();
  const { table } = await params;
  const flash = await searchParams;
  if (!isPriceTable(table)) notFound();
  const def = getTable(table);
  const rows = await listGlobal(table);
  return (
    <main>
      <Link href="/admin/global-prices" className="text-sm underline">← Global prices</Link>
      <div className="mt-2 flex items-center justify-between">
        <h1 className="text-2xl font-semibold">{def.title}</h1>
        <Link href={`/admin/global-prices/${table}/edit`} className="rounded-md bg-neutral-900 px-4 py-2 text-sm text-white">Add row</Link>
      </div>
      {def.description && <p className="mt-2 max-w-3xl text-sm text-neutral-600">{def.description}</p>}
      {flash.saved && <p className="mt-4 rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">Saved. Units without their own price now use it.</p>}
      {flash.removed && <p className="mt-4 rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">Deleted.</p>}
      {flash.error && <p className="mt-4 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{flash.error}</p>}
      <div className="mt-6">
        <PriceTable
          fields={def.fields}
          rows={rows.map((r) => ({
            id: r.id,
            data: r.data as PriceData,
            editHref: `/admin/global-prices/${table}/edit?id=${r.id}`,
            removeHref: `/admin/global-prices/${table}/remove?id=${r.id}`,
          }))}
        />
      </div>
    </main>
  );
}
