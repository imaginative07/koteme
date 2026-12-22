import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireTenantWith } from "@/lib/auth/session";
import { getTable, isVisiblePriceTable } from "@/modules/price-masters/registry";
import { listEffective } from "@/modules/price-masters/service";
import { PriceForm } from "@/components/prices/price-form";
import { saveUnitPriceAction } from "../../actions";

type Props = { params: Promise<{ table: string }>; searchParams: Promise<{ id?: string; from?: string }> };

export default async function EditUnitPricePage({ params, searchParams }: Props) {
  const { table } = await params;
  const { id, from } = await searchParams;
  if (!isVisiblePriceTable(table)) notFound();
  const def = getTable(table);
  const { organization, can } = await requireTenantWith();
  if (!can("quotations.edit") && !can("prices.edit")) redirect("/no-access?need=prices.edit");
  if (!can("prices.edit")) redirect(`/price-masters/${table}`);

  // Only rows this unit can see are offered for editing.
  const rows = await listEffective(organization.id, table);
  const own = id ? rows.find((r) => r.id === id && r.source !== "global") : undefined;
  const global = from ? rows.find((r) => r.id === from && r.source === "global") : undefined;
  if ((id && !own) || (from && !global)) notFound();

  const title = own ? "Change your price" : global ? "Set your own price" : "Add a row";
  const locked = global || own?.source === "override" ? def.keyFields : [];
  return (
    <main className="max-w-3xl">
      <Link href={`/price-masters/${table}`} className="text-sm underline">← {def.title}</Link>
      <h1 className="mt-2 text-2xl font-semibold">{title}</h1>
      {global && <p className="mt-2 text-sm text-neutral-600">Your change is saved as your own price. Other units keep the standard price.</p>}
      {own?.globalData && (
        <p className="mt-2 text-sm text-neutral-600">
          Standard values: {def.fields.map((f) => `${f.label} ${own.globalData?.[f.key] ?? "—"}`).join(" · ")}
        </p>
      )}
      <div className="mt-6 rounded-lg border border-neutral-200 bg-white p-6">
        <PriceForm
          action={saveUnitPriceAction}
          fields={def.fields}
          values={own?.data ?? global?.data ?? {}}
          lockedFields={locked}
          hidden={{ table, ...(own ? { id: own.id } : {}) }}
          submitLabel="Save"
        />
      </div>
    </main>
  );
}
