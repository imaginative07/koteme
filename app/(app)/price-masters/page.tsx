import Link from "next/link";
import { requireTenantWith } from "@/lib/auth/session";
import { redirect } from "next/navigation";
import { PRICE_TABLE_KEYS, getTable } from "@/modules/price-masters/registry";
import { countByTable } from "@/modules/price-masters/service";

export default async function PriceMastersPage() {
  const { organization, can } = await requireTenantWith();
  if (!can("quotations.edit") && !can("prices.edit")) redirect("/no-access?need=prices.edit");
  const counts = await countByTable(organization.id);
  const keys = PRICE_TABLE_KEYS as readonly string[];
  const groups: { title: string; note?: string; keys: string[] }[] = [
    ...(["Paper", "Printing", "Finishing"] as const).map((cat) => ({
      title: cat,
      keys: keys.filter((t) => getTable(t).category === cat && !SETUP.includes(t)),
    })),
    { title: "Sizes and choices", note: "No prices here. These decide what can be chosen on a quotation.", keys: SETUP.filter((t) => keys.includes(t)) },
  ];
  return (
    <main className="max-w-3xl">
      <h1 className="text-2xl font-semibold">Price lists</h1>
      <p className="mt-2 text-neutral-600">
        Open a list and press “Change price” on a row to set your own price. Only your unit sees it, and you can go back to standard any time.
      </p>
      {groups.map((g) => (
        <section key={g.title} className="mt-8">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-neutral-500">{g.title}</h2>
          {g.note && <p className="mt-1 text-sm text-neutral-500">{g.note}</p>}
          <ul className="mt-2 divide-y divide-neutral-100 overflow-hidden rounded-lg border border-neutral-200 bg-white">
            {g.keys.map((t) => {
              const def = getTable(t);
              const own = counts[t]?.own ?? 0;
              return (
                <li key={t}>
                  <Link href={`/price-masters/${t}`} className="flex items-center gap-3 px-4 py-3 hover:bg-neutral-50">
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">{def.title}</span>
                      {def.description && <span className="block truncate text-sm text-neutral-500">{firstSentence(def.description)}</span>}
                    </span>
                    {own > 0 && <span className="shrink-0 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">{own} changed by you</span>}
                    <span aria-hidden className="shrink-0 text-neutral-400">›</span>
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

/** Lists that hold no prices: they decide what can be chosen and how many sheets are needed. */
const SETUP = ["sheet", "paper_gsm", "size", "product", "printing"];

function firstSentence(text: string) {
  const end = text.search(/(?<!e\.g)[.;](\s|$)/);
  return end > 0 ? text.slice(0, end + 1) : text;
}
