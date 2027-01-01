import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireTenantWith } from "@/lib/auth/session";
import { displayValue, getTable, isVisiblePriceTable, oldFoilSize } from "@/modules/price-masters/registry";
import { listEffective } from "@/modules/price-masters/service";
import { PriceEditor, type EditorRow } from "@/components/prices/price-editor";
import { removeUnitPriceInlineAction, saveUnitPriceInlineAction } from "../actions";

type Props = { params: Promise<{ table: string }>; searchParams: Promise<{ saved?: string; error?: string }> };

export default async function UnitPriceTablePage({ params, searchParams }: Props) {
  const { table } = await params;
  const flash = await searchParams;
  if (!isVisiblePriceTable(table)) notFound();
  const def = getTable(table);
  const { organization, can } = await requireTenantWith();
  if (!can("quotations.edit") && !can("prices.edit")) redirect("/no-access?need=prices.edit");
  const canEdit = can("prices.edit");
  const rows = await listEffective(organization.id, table);
  const shown = def.fields.filter((f) => !f.hidden);
  const text = (data: Record<string, string | number | null>) => Object.fromEntries(shown.map((f) => [f.key, displayValue(f, data[f.key])]));

  const view: EditorRow[] = rows.map((r) => ({
    id: r.id,
    readOnly: !!oldFoilSize(table, r.data),
    kind: r.source === "global" ? "standard" : r.source === "override" ? "yours" : "added",
    data: r.data,
    display: oldFoilSize(table, r.data)
      ? { ...text(r.data), foil_type: `${r.data.foil_type} (old price, ${oldFoilSize(table, r.data)} only)` }
      : text(r.data),
    // A standard row has no row of the unit's own yet: saving creates it (key fields stay fixed).
    saveId: r.source === "global" ? undefined : r.id,
    lockedKeys: r.source === "private" ? [] : [...def.keyFields],
    // Only what the unit changed, with its label: "Printable width (in) 12.50".
    standardText: r.globalData
      ? shown.filter((f) => String(r.globalData?.[f.key] ?? "") !== String(r.data[f.key] ?? "")).map((f) => `${f.label} ${displayValue(f, r.globalData?.[f.key])}`).join(" · ") || undefined
      : undefined,
    standardChanged: r.globalChangedSinceOverride,
    canEdit,
    removeLabel: r.source === "override" ? "Back to standard" : r.source === "private" ? "Delete" : undefined,
    removeConfirm: r.source === "override" ? "Your price is removed and the standard price applies again." : "This row is removed from your price list.",
  }));

  return (
    <main>
      <Link href="/price-masters" className="text-sm underline">← Price lists</Link>
      <div className="mt-2 flex items-center justify-between">
        <h1 className="text-2xl font-semibold">{def.title}</h1>
        {canEdit && <Link href={`/price-masters/${table}/edit`} className="rounded-md bg-neutral-900 px-4 py-2 text-sm text-white">Add a row</Link>}
      </div>
      {def.description && <p className="mt-2 max-w-3xl text-sm text-neutral-600">{def.description}</p>}
      <p className="mt-2 max-w-3xl text-sm text-neutral-600">
        <strong>Standard</strong> prices come with Koteme. Press <strong>Change price</strong> to set your own: only your unit uses it, and you can go back to standard any time.
      </p>
      {flash.saved && <p className="mt-4 rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">Saved. Only your unit uses this row.</p>}
      {flash.error && <p className="mt-4 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{flash.error}</p>}
      {!canEdit && <p className="mt-4 text-sm text-neutral-600">You can see prices; changing them needs the “Change price lists” permission.</p>}
      <div className="mt-6">
        <PriceEditor
          table={table}
          fields={def.fields}
          rows={view}
          saveAction={saveUnitPriceInlineAction}
          removeAction={removeUnitPriceInlineAction}
          savedMessage="Saved. Only your unit uses this price."
          removedMessage="Done."
          showFilter
        />
      </div>
    </main>
  );
}
