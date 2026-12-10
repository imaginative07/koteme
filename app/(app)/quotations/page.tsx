import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { requirePermission } from "@/lib/auth/session";
import { creditsLeft, getCreditSettings } from "@/modules/billing/credits";

const BADGE: Record<string, string> = {
  DRAFT: "bg-amber-50 text-amber-800",
  FINALISED: "bg-green-50 text-green-800",
  CANCELLED: "bg-neutral-100 text-neutral-600",
};
const TABS = [
  ["", "All"],
  ["DRAFT", "Drafts"],
  ["FINALISED", "Finalised"],
  ["CANCELLED", "Cancelled"],
] as const;
const PAGE = 25;

export default async function QuotationsPage({ searchParams }: { searchParams: Promise<{ q?: string; status?: string; page?: string }> }) {
  const sp = await searchParams;
  const { db, organization, can } = await requirePermission("quotations.view");
  const status = TABS.some(([v]) => v && v === sp.status) ? sp.status : undefined;
  const q = (sp.q ?? "").trim().slice(0, 80);
  const where: Prisma.QuotationWhereInput = {
    ...(status ? { status } : {}),
    ...(q ? { OR: [{ number: { contains: q } }, { customer: { companyName: { contains: q } } }] } : {}),
  };
  const page = Math.max(1, Number.parseInt(sp.page ?? "1", 10) || 1);
  const [total, rows] = await Promise.all([
    db.quotation.count({ where }),
    db.quotation.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * PAGE, take: PAGE, include: { customer: { select: { companyName: true } } } }),
  ]);
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const credits = creditsLeft(organization);
  const { createCost } = await getCreditSettings();
  const link = (p: Record<string, string | number | undefined>) => {
    const u = new URLSearchParams();
    const merged = { q: q || undefined, status, page: undefined, ...p };
    for (const [k, v] of Object.entries(merged)) if (v !== undefined && v !== "" && !(k === "page" && Number(v) === 1)) u.set(k, String(v));
    const s = u.toString();
    return s ? `/quotations?${s}` : "/quotations";
  };

  return (
    <main>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Quotations</h1>
          <p className="mt-1 text-sm text-neutral-500">{credits} credit{credits === 1 ? "" : "s"} left · finalising a new quotation uses {createCost}</p>
        </div>
        {can("quotations.edit") && <Link href="/quotations/new" className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800">New quotation</Link>}
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-3">
        <nav className="flex flex-wrap gap-1 text-sm" aria-label="Filter by status">
          {TABS.map(([v, l]) => (
            <Link key={v} href={link({ status: v || undefined })} aria-current={(status ?? "") === v ? "page" : undefined}
              className={`rounded-full px-3 py-1 ${(status ?? "") === v ? "bg-neutral-900 text-white" : "border border-neutral-300 bg-white hover:bg-neutral-50"}`}>{l}</Link>
          ))}
        </nav>
        <form className="ml-auto w-full sm:w-72" role="search">
          {status && <input type="hidden" name="status" value={status} />}
          <input name="q" defaultValue={q} placeholder="Search number or customer" aria-label="Search quotations" className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm" />
        </form>
      </div>

      {rows.length === 0 ? (
        <div className="mt-6 rounded-lg border border-dashed border-neutral-300 bg-white px-4 py-10 text-center text-sm text-neutral-500">
          {q || status ? (
            <>No quotations match. <Link href="/quotations" className="font-medium text-neutral-900 underline">Clear filters</Link></>
          ) : (
            <>No quotations yet.{can("quotations.edit") && <> <Link href="/quotations/new" className="font-medium text-neutral-900 underline">Create your first quotation</Link></>}</>
          )}
        </div>
      ) : (
        <div className="mt-4 overflow-x-auto rounded-lg border border-neutral-200 bg-white">
          <table className="min-w-full text-sm">
            <thead className="bg-neutral-50 text-left text-neutral-600">
              <tr>
                <th className="px-4 py-2.5 font-medium">Quotation</th>
                <th className="px-4 py-2.5 font-medium">Customer</th>
                <th className="px-4 py-2.5 text-right font-medium">Total</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
                <th className="px-4 py-2.5 font-medium">Date</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-neutral-100 hover:bg-neutral-50">
                  <td className="whitespace-nowrap px-4 py-2.5">
                    <Link href={`/quotations/${r.id}`} className="font-medium text-neutral-900 hover:underline">{r.number ?? "Draft"}</Link>
                    {r.revision > 1 && <span className="ml-1.5 text-xs text-neutral-500">rev {r.revision}</span>}
                  </td>
                  <td className="max-w-xs truncate px-4 py-2.5">{r.customer?.companyName ?? <span className="text-neutral-400">No customer</span>}</td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums">₹{Number(r.total).toLocaleString("en-IN", { minimumFractionDigits: 2 })}</td>
                  <td className="px-4 py-2.5"><span className={`rounded px-2 py-0.5 text-xs ${BADGE[r.status] ?? ""}`}>{r.status.toLowerCase()}</span></td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-neutral-600">{r.createdAt.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {total > PAGE && (
        <div className="mt-4 flex items-center justify-between text-sm text-neutral-600">
          <span>{(page - 1) * PAGE + 1}–{Math.min(page * PAGE, total)} of {total}</span>
          <div className="flex gap-2">
            {page > 1 ? <Link href={link({ page: page - 1 })} className="rounded-md border border-neutral-300 bg-white px-3 py-1.5 hover:bg-neutral-50">← Previous</Link> : null}
            {page < pages ? <Link href={link({ page: page + 1 })} className="rounded-md border border-neutral-300 bg-white px-3 py-1.5 hover:bg-neutral-50">Next →</Link> : null}
          </div>
        </div>
      )}
    </main>
  );
}
