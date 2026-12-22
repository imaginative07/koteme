import Link from "next/link";
import { requireSuperadmin } from "@/lib/auth/session";
import { CATEGORIES, VISIBLE_PRICE_TABLE_KEYS, getTable } from "@/modules/price-masters/registry";
import { countByTable } from "@/modules/price-masters/service";

export default async function GlobalPricesPage() {
  await requireSuperadmin();
  const counts = await countByTable(null);
  return (
    <main>
      <h1 className="text-2xl font-semibold">Global prices</h1>
      <p className="mt-2 text-neutral-600">Every printing unit uses these unless it has customised a row. Changes apply at once to units without their own price.</p>
      {CATEGORIES.map((cat) => (
        <section key={cat} className="mt-8">
          <h2 className="text-lg font-medium">{cat}</h2>
          <ul className="mt-3 grid gap-3 sm:grid-cols-3">
            {VISIBLE_PRICE_TABLE_KEYS.filter((t) => getTable(t).category === cat).map((t) => (
              <li key={t}>
                <Link href={`/admin/global-prices/${t}`} className="block rounded-lg border border-neutral-200 bg-white p-4 hover:border-neutral-400">
                  <div className="font-medium">{getTable(t).title}</div>
                  <div className="mt-1 text-sm text-neutral-500">{counts[t]?.global ?? 0} rows</div>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </main>
  );
}
