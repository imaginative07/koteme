import Link from "next/link";
import { notFound } from "next/navigation";
import { requireTenantWith } from "@/lib/auth/session";
import { redirect } from "next/navigation";
import { getTable, isPriceTable } from "@/modules/price-masters/registry";
import { listEffective } from "@/modules/price-masters/service";
import { PriceTable, type PriceTableRow } from "@/components/prices/price-table";

type Props = { params: Promise<{ table: string }>; searchParams: Promise<{ saved?: string; removed?: string; error?: string }> };

export default async function UnitPriceTablePage({ params, searchParams }: Props) {
  const { table } = await params;
  const flash = await searchParams;
  if (!isPriceTable(table)) notFound();
  const def = getTable(table);
  const { organization, can } = await requireTenantWith();
  if (!can("quotations.edit") && !can("prices.edit")) redirect("/no-access?need=prices.edit");
  const canEdit = can("prices.edit");
  const rows = await listEffective(organization.id, table);

  const view: PriceTableRow[] = rows.map((r) => ({
    id: r.id,
    data: r.data,
    badge:
      r.source === "global"
        ? { label: "Default", tone: "neutral" }
        : r.source === "override"
          ? { label: "Custom", tone: "blue" }
          : { label: "Private", tone: "green" },
    note: r.globalChangedSinceOverride ? "Default price changed since you customised this row." : undefined,
    editHref: canEdit ? `/price-masters/${table}/edit?${r.source === "global" ? "from" : "id"}=${r.id}` : undefined,
    editLabel: r.source === "global" ? "Customise" : "Edit",
    removeHref: canEdit && r.source !== "global" ? `/price-masters/${table}/remove?id=${r.id}` : undefined,
    removeLabel: r.source === "override" ? "Reset to default" : "Delete",
  }));

  return (
    <main>
      <Link href="/price-masters" className="text-sm underline">← Price lists</Link>
      <div className="mt-2 flex items-center justify-between">
        <h1 className="text-2xl font-semibold">{def.title}</h1>
        {canEdit && <Link href={`/price-masters/${table}/edit`} className="rounded-md bg-neutral-900 px-4 py-2 text-sm text-white">Add row</Link>}
      </div>
      {def.description && <p className="mt-2 max-w-3xl text-sm text-neutral-600">{def.description}</p>}
      {flash.saved && <p className="mt-4 rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">Saved. Only your unit uses this price.</p>}
      {flash.removed && <p className="mt-4 rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">Done.</p>}
      {flash.error && <p className="mt-4 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{flash.error}</p>}
      {!canEdit && <p className="mt-4 text-sm text-neutral-600">You can see prices; changing them needs the “Change price lists” permission.</p>}
      <div className="mt-6"><PriceTable fields={def.fields} rows={view} /></div>
    </main>
  );
}
