import Link from "next/link";
import { requireTenantWith } from "@/lib/auth/session";
import { redirect } from "next/navigation";
import { CATEGORIES, VISIBLE_PRICE_TABLE_KEYS, getTable } from "@/modules/price-masters/registry";
import { countByTable, countEffectiveByTable } from "@/modules/price-masters/service";

/** Same card layout as the superadmin's Global prices page, plus how many rows this unit changed. */
export default async function PriceMastersPage() {
  const { organization, can } = await requireTenantWith();
  if (!can("quotations.edit") && !can("prices.edit")) redirect("/no-access?need=prices.edit");
  const [counts, rows] = await Promise.all([countByTable(organization.id), countEffectiveByTable(organization.id)]);
  return (
    <main>
      <h1 className="text-2xl font-semibold">Price lists</h1>
      <p className="mt-2 text-neutral-600">
        Open a list and press “Change price” on a row to set your own price. Only your unit sees it, and you can go back to standard any time.
      </p>
      {CATEGORIES.map((cat) => (
        <section key={cat} className="mt-8">
          <h2 className="text-lg font-medium">{cat}</h2>
          <ul className="mt-3 grid gap-3 sm:grid-cols-3">
            {VISIBLE_PRICE_TABLE_KEYS.filter((t) => getTable(t).category === cat).map((t) => {
              const own = counts[t]?.own ?? 0;
              return (
                <li key={t}>
                  <Link href={`/price-masters/${t}`} className="block h-full rounded-lg border border-neutral-200 bg-white p-4 hover:border-neutral-400">
                    <div className="font-medium">{getTable(t).title}</div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-neutral-500">
                      {rows[t] ?? 0} rows
                      {own > 0 && <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">{own} changed by you</span>}
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </main>
  );
}
