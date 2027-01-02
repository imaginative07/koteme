import Link from "next/link";
import { notFound } from "next/navigation";
import { requireSuperadmin } from "@/lib/auth/session";
import { prisma } from "@/lib/db/prisma";
import { displayValue, getTable, isVisiblePriceTable, oldFoilSize, type PriceData } from "@/modules/price-masters/registry";
import { listGlobal } from "@/modules/price-masters/service";
import { PriceEditor, type EditorRow } from "@/components/prices/price-editor";
import { deleteGlobalPriceInlineAction, saveGlobalPriceInlineAction } from "../actions";

type Props = { params: Promise<{ table: string }>; searchParams: Promise<{ saved?: string; error?: string }> };

export default async function GlobalPriceTablePage({ params, searchParams }: Props) {
  await requireSuperadmin();
  const { table } = await params;
  const flash = await searchParams;
  if (!isVisiblePriceTable(table)) notFound();
  const def = getTable(table);
  const rows = await listGlobal(table);
  // How many units hold their own price for each row (shown before a delete).
  const counts = await prisma.priceItem.groupBy({ by: ["baseId"], where: { baseId: { in: rows.map((r) => r.id) } }, _count: { _all: true } });
  const customised = new Map(counts.map((c) => [c.baseId, c._count._all]));
  const shown = def.fields.filter((f) => !f.hidden);

  const view: EditorRow[] = rows.map((r) => {
    const data = r.data as PriceData;
    const n = customised.get(r.id) ?? 0;
    const display = Object.fromEntries(shown.map((f) => [f.key, displayValue(f, data[f.key])]));
    const old = oldFoilSize(table, data);
    if (old) display.foil_type += ` (old price, ${old} only)`;
    return {
      id: r.id,
      readOnly: !!old,
      kind: "global",
      data,
      display,
      saveId: r.id,
      lockedKeys: [],
      canEdit: true,
      removeLabel: "Delete",
      removeConfirm: `Every unit without its own price loses this row.${n > 0 ? ` ${n} unit(s) with their own price keep it as a private row.` : ""}`,
    };
  });

  return (
    <main>
      <Link href="/admin/global-prices" className="text-sm underline">← Global prices</Link>
      <div className="mt-2 flex items-center justify-between">
        <h1 className="text-2xl font-semibold">{def.title}</h1>
        <Link href={`/admin/global-prices/${table}/edit`} className="rounded-md bg-neutral-900 px-4 py-2 text-sm text-white">Add a row</Link>
      </div>
      {def.description && <p className="mt-2 max-w-3xl text-sm text-neutral-600">{def.description}</p>}
      <p className="mt-2 max-w-3xl text-sm text-neutral-600">These are the <strong>standard</strong> prices. Press <strong>Edit</strong> on a row to change it: every unit without its own price for it uses the new value.</p>
      {flash.saved && <p className="mt-4 rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">Saved. Units without their own price now use it.</p>}
      {flash.error && <p className="mt-4 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{flash.error}</p>}
      <div className="mt-6">
        <PriceEditor
          editLabel="Edit"
          table={table}
          fields={def.fields}
          rows={view}
          saveAction={saveGlobalPriceInlineAction}
          removeAction={deleteGlobalPriceInlineAction}
          savedMessage="Saved. Units without their own price now use it."
          removedMessage="Deleted."
        />
      </div>
    </main>
  );
}
