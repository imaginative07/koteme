import Link from "next/link";
import { requireTenantWith } from "@/lib/auth/session";
import { redirect } from "next/navigation";
import { CATEGORIES, PRICE_TABLE_KEYS, getTable } from "@/modules/price-masters/registry";
import { countByTable } from "@/modules/price-masters/service";

export default async function PriceMastersPage() {
  const { organization, can } = await requireTenantWith();
  if (!can("quotations.edit") && !can("prices.edit")) redirect("/no-access?need=prices.edit");
  const counts = await countByTable(organization.id);
  return (
    <main>
      <h1 className="text-2xl font-semibold">Price lists</h1>
      <p className="mt-2 text-neutral-600">
        You start with the default prices. Change any row to make it yours — your changes are private to your unit.
      </p>
      <details className="mt-4 max-w-3xl rounded-lg border border-neutral-200 bg-white" open>
        <summary className="cursor-pointer px-4 py-3 text-sm font-medium">Which list sets which price on a quotation?</summary>
        <table className="w-full border-t border-neutral-100 text-sm">
          <tbody className="divide-y divide-neutral-100">
            {[
              ["Paper (regular)", "gsm_prices", "Regular paper price per kg — weight is worked out from sheet size, GSM and sheets needed"],
              ["Paper (special)", "special_paper", "Special paper (price per sheet)"],
              ["Offset printing", "offsetprices", "Offset printing (metpet: Offset on metpet)"],
              ["Digital printing", "digital_printing", "Digital printing"],
              ["Lamination / coating / special effects", "lamination_prices", "Lamination, Coating, Special effects — per square inch of sheet"],
              ["Binding", "binding_price", "Binding (by size and pages) and Binding & folding"],
              ["Pasting, creasing, punching, embossing, pouch, grinding", "pasting", "Their own lists under Finishing"],
            ].map(([line, href, where]) => (
              <tr key={line}>
                <td className="whitespace-nowrap px-4 py-2 font-medium">{line}</td>
                <td className="px-4 py-2 text-neutral-600"><Link href={`/price-masters/${href}`} className="underline">{where}</Link></td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="border-t border-neutral-100 px-4 py-2 text-xs text-neutral-500">Sheet sizes, item sizes, GSM choices and products have no prices: they decide what can be chosen and how many sheets are needed.</p>
      </details>
      {CATEGORIES.map((cat) => (
        <section key={cat} className="mt-8">
          <h2 className="text-lg font-medium">{cat}</h2>
          <ul className="mt-3 grid gap-3 sm:grid-cols-2">
            {PRICE_TABLE_KEYS.filter((t) => getTable(t).category === cat).map((t) => (
              <li key={t}>
                <Link href={`/price-masters/${t}`} className="block rounded-lg border border-neutral-200 bg-white p-4 hover:border-neutral-400">
                  <div className="font-medium">{getTable(t).title}</div>
                  <div className="mt-1 text-sm text-neutral-500">
                    {counts[t]?.global ?? 0} default · {counts[t]?.own ?? 0} yours
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </main>
  );
}
