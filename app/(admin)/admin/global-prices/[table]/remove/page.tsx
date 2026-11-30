import Link from "next/link";
import { notFound } from "next/navigation";
import { requireSuperadmin } from "@/lib/auth/session";
import { prisma } from "@/lib/db/prisma";
import { getTable, isPriceTable, type PriceData } from "@/modules/price-masters/registry";
import { deleteGlobalPriceAction } from "../../actions";

type Props = { params: Promise<{ table: string }>; searchParams: Promise<{ id?: string }> };

export default async function RemoveGlobalPricePage({ params, searchParams }: Props) {
  await requireSuperadmin();
  const { table } = await params;
  const { id } = await searchParams;
  if (!isPriceTable(table) || !id) notFound();
  const row = await prisma.priceItem.findFirst({ where: { id, table, organizationId: null } });
  if (!row) notFound();
  const def = getTable(table);
  const overrides = await prisma.priceItem.count({ where: { baseId: row.id } });
  const data = row.data as PriceData;
  return (
    <main className="max-w-xl">
      <h1 className="text-2xl font-semibold">Delete global row?</h1>
      <p className="mt-3 text-neutral-700">
        Every unit without its own price loses this row. {overrides > 0 && `${overrides} unit(s) with their own price keep it as a private row.`}
      </p>
      <p className="mt-3 text-sm text-neutral-600">{def.keyFields.map((k) => data[k]).join(" · ") || def.title}</p>
      <form action={deleteGlobalPriceAction} className="mt-6 flex gap-3">
        <input type="hidden" name="table" value={table} />
        <input type="hidden" name="id" value={row.id} />
        <button className="rounded-md bg-red-700 px-4 py-2 text-white">Delete for all units</button>
        <Link href={`/admin/global-prices/${table}`} className="rounded-md border border-neutral-300 px-4 py-2">Cancel</Link>
      </form>
    </main>
  );
}
