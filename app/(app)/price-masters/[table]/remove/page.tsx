import Link from "next/link";
import { notFound } from "next/navigation";
import { requireTenantWith } from "@/lib/auth/session";
import { redirect } from "next/navigation";
import { getTable, isPriceTable } from "@/modules/price-masters/registry";
import { listEffective } from "@/modules/price-masters/service";
import { removeUnitPriceAction } from "../../actions";

type Props = { params: Promise<{ table: string }>; searchParams: Promise<{ id?: string }> };

export default async function RemoveUnitPricePage({ params, searchParams }: Props) {
  const { table } = await params;
  const { id } = await searchParams;
  if (!isPriceTable(table) || !id) notFound();
  const { organization, can } = await requireTenantWith();
  if (!can("prices.edit")) redirect("/no-access?need=prices.edit");
  const row = (await listEffective(organization.id, table)).find((r) => r.id === id && r.source !== "global");
  if (!row) notFound();
  const def = getTable(table);
  const isOverride = row.source === "override";
  return (
    <main className="max-w-xl">
      <h1 className="text-2xl font-semibold">{isOverride ? "Reset to default?" : "Delete this row?"}</h1>
      <p className="mt-3 text-neutral-700">
        {isOverride
          ? "Your custom price is removed and the default price applies again."
          : "This private row is removed from your price list."}
      </p>
      <p className="mt-3 text-sm text-neutral-600">{def.keyFields.map((k) => row.data[k]).join(" · ") || def.title}</p>
      <form action={removeUnitPriceAction} className="mt-6 flex gap-3">
        <input type="hidden" name="table" value={table} />
        <input type="hidden" name="id" value={row.id} />
        <button className="rounded-md bg-red-700 px-4 py-2 text-white">{isOverride ? "Reset to default" : "Delete"}</button>
        <Link href={`/price-masters/${table}`} className="rounded-md border border-neutral-300 px-4 py-2">Cancel</Link>
      </form>
    </main>
  );
}
