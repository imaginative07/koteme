import Link from "next/link";
import { notFound } from "next/navigation";
import { requireSuperadmin } from "@/lib/auth/session";
import { prisma } from "@/lib/db/prisma";
import { getTable, isVisiblePriceTable, type PriceData } from "@/modules/price-masters/registry";
import { PriceForm } from "@/components/prices/price-form";
import { saveGlobalPriceAction } from "../../actions";

type Props = { params: Promise<{ table: string }>; searchParams: Promise<{ id?: string }> };

export default async function EditGlobalPricePage({ params, searchParams }: Props) {
  await requireSuperadmin();
  const { table } = await params;
  const { id } = await searchParams;
  if (!isVisiblePriceTable(table)) notFound();
  const def = getTable(table);
  const row = id ? await prisma.priceItem.findFirst({ where: { id, table, organizationId: null } }) : null;
  if (id && !row) notFound();
  const overrides = row ? await prisma.priceItem.count({ where: { baseId: row.id } }) : 0;
  return (
    <main className="max-w-3xl">
      <Link href={`/admin/global-prices/${table}`} className="text-sm underline">← {def.title}</Link>
      <h1 className="mt-2 text-2xl font-semibold">{row ? "Edit global row" : "Add global row"}</h1>
      {overrides > 0 && <p className="mt-2 text-sm text-amber-700">{overrides} unit(s) have their own price for this row and will keep it.</p>}
      <div className="mt-6 rounded-lg border border-neutral-200 bg-white p-6">
        <PriceForm
          action={saveGlobalPriceAction}
          fields={def.fields}
          values={(row?.data as PriceData) ?? {}}
          lockedFields={overrides > 0 ? def.keyFields : []}
          hidden={{ table, ...(row ? { id: row.id } : {}) }}
          submitLabel="Save"
        />
      </div>
    </main>
  );
}
