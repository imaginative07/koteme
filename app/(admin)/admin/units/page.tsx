import Link from "next/link";
import { requireAdminArea } from "@/lib/auth/session";
import { markSpamAction } from "../team/actions";
import { prisma } from "@/lib/db/prisma";
import { Pager, pageHref, pageOf } from "@/components/ui/pager";

const date = (d: Date | null | undefined) => (d ? d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "—");
const PAGE = 50;

export default async function AdminUnitsPage({ searchParams }: { searchParams: Promise<{ q?: string; plan?: string; page?: string; show?: string; error?: string; ok?: string }> }) {
  const sp = await searchParams;
  const { superadmin } = await requireAdminArea("units");
  const show = ["inactive", "spam", "removed"].includes(sp.show ?? "") ? sp.show : "";
  const q = (sp.q ?? "").trim().slice(0, 60);
  const page = pageOf(sp.page);
  const now = new Date();
  const since30 = new Date(now.getTime() - 30 * 86_400_000);
  const plans = await prisma.plan.findMany({ orderBy: { sortOrder: "asc" }, select: { id: true, name: true } });
  const where = {
    isArchive: false,
    ...(q ? { OR: [{ name: { contains: q } }, { city: { contains: q } }, { members: { some: { user: { email: { contains: q } } } } }] } : {}),
    ...(sp.plan ? { planId: sp.plan } : {}),
    // Spam and removed units are hidden unless asked for; "inactive" = never made a quotation, customer or price.
    ...(show === "spam" ? { spamAt: { not: null } } : show === "removed" ? { spamAt: null, status: "SUSPENDED" as const } : { spamAt: null, status: { not: "SUSPENDED" as const } }),
    ...(show === "inactive" ? { quotations: { none: {} }, customers: { none: {} }, priceItems: { none: {} } } : {}),
  };
  const [total, units, archive] = await Promise.all([
    prisma.organization.count({ where }),
    prisma.organization.findMany({
      where,
      include: {
        plan: { select: { name: true } },
        subscriptions: { where: { status: "SUCCESS", startsAt: { lte: now }, endsAt: { gt: now } }, orderBy: { endsAt: "desc" }, take: 1, select: { endsAt: true, grantedByAdmin: true } },
        members: { where: { role: "OWNER" }, take: 1, select: { user: { select: { email: true } } } },
        _count: { select: { quotations: { where: { status: "FINALISED", finalisedAt: { gte: since30 } } } } },
      },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * PAGE,
      take: PAGE,
    }),
    prisma.organization.findFirst({ where: { isArchive: true }, select: { id: true } }),
  ]);

  return (
    <main>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Units</h1>
          <p className="mt-1 text-sm text-neutral-600">Open a unit to see its people, plan history and credits, give it a plan or adjust credits.</p>
        </div>
        <div className="flex items-center gap-4">
          {archive && <Link href={`/admin/units/${archive.id}`} className="text-sm text-neutral-600 underline">Archived legacy data →</Link>}
          {superadmin && <Link href="/admin/units/new" className="rounded-md bg-neutral-900 px-4 py-2 text-sm text-white">Add business</Link>}
        </div>
      </div>
      {sp.error && <p role="alert" className="mt-4 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{sp.error}</p>}
      {sp.ok && <p role="status" className="mt-4 rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">{sp.ok}</p>}
      <nav className="mt-4 flex flex-wrap gap-1 text-sm">
        {[["", "Active units"], ["inactive", "No activity ever"], ["spam", "Marked as spam"], ["removed", "Removed"]].map(([v, l]) => (
          <Link key={v} href={pageHref("/admin/units", { show: v || undefined }, 1)} className={`rounded-full px-3 py-1 ${show === v ? "bg-neutral-900 text-white" : "border border-neutral-300 bg-white"}`}>{l}</Link>
        ))}
      </nav>
      {show === "removed" && <p className="mt-2 text-sm text-neutral-600">Removed businesses: their people cannot log in and they are left out of the figures. Their quotations, jobs and customers are kept. Open one to restore it.</p>}
      {show === "inactive" && <p className="mt-2 text-sm text-neutral-600">Units that never made a quotation, added a customer or changed a price — often bot sign-ups. Tick and mark them as spam to suspend them and leave them out of the figures.</p>}
      <form className="mt-3 flex flex-wrap gap-2">
        {show && <input type="hidden" name="show" value={show} />}
        <input name="q" defaultValue={q} placeholder="Search name, city or owner email" className="w-72 rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm" />
        <select name="plan" defaultValue={sp.plan ?? ""} className="rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm">
          <option value="">All plans</option>
          {plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <button className="rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm">Filter</button>
      </form>
      <form id="spam" action={markSpamAction}>
        <input type="hidden" name="back" value={pageHref("/admin/units", { show: show || undefined }, 1)} />
      </form>
      {superadmin && show !== "spam" && show !== "removed" && (
        <div className="mt-3 flex items-center gap-3 text-sm">
          <button form="spam" className="rounded-md border border-red-300 bg-white px-3 py-1.5 text-red-700 hover:bg-red-50">Mark selected as spam</button>
          <span className="text-neutral-500">Suspends the unit (its users cannot log in). Nothing is deleted; it can be restored.</span>
        </div>
      )}
      <div className="mt-4 overflow-x-auto rounded-lg border border-neutral-200 bg-white">
        <table className="min-w-full text-sm">
          <thead className="bg-neutral-50 text-left text-neutral-600">
            <tr>{superadmin && show !== "spam" && show !== "removed" && <th className="w-8 px-3 py-2.5"><span className="sr-only">Select</span></th>}<th className="px-3 py-2.5 font-medium">Unit</th><th className="px-3 py-2.5 font-medium">Owner</th><th className="px-3 py-2.5 font-medium">Plan</th><th className="px-3 py-2.5 font-medium">Plan until</th><th className="px-3 py-2.5 text-right font-medium">Credits</th><th className="px-3 py-2.5 text-right font-medium">Quotations (30 d)</th><th className="px-3 py-2.5 font-medium">Joined</th></tr>
          </thead>
          <tbody>
            {units.map((u) => (
              <tr key={u.id} className="border-t border-neutral-100 hover:bg-neutral-50">
                {superadmin && show !== "spam" && show !== "removed" && <td className="px-3 py-2"><input type="checkbox" name="ids" value={u.id} form="spam" aria-label={`Select ${u.name}`} /></td>}
                <td className="px-3 py-2"><Link href={`/admin/units/${u.id}`} className="font-medium hover:underline">{u.name}</Link>{u.city && <span className="text-neutral-500"> · {u.city}</span>}</td>
                <td className="max-w-[14rem] truncate px-3 py-2 text-neutral-600">{u.members[0]?.user.email ?? "—"}</td>
                <td className="px-3 py-2">{u.plan?.name ?? "—"}{u.subscriptions[0]?.grantedByAdmin && <span className="ml-1 text-xs text-neutral-500">(grant)</span>}</td>
                <td className="px-3 py-2">{date(u.subscriptions[0]?.endsAt)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{u.monthlyCredits + u.bonusCredits}</td>
                <td className="px-3 py-2 text-right tabular-nums">{u._count.quotations}</td>
                <td className="whitespace-nowrap px-3 py-2 text-neutral-600">{date(u.createdAt)}</td>
              </tr>
            ))}
            {units.length === 0 && <tr><td colSpan={8} className="px-3 py-6 text-center text-neutral-500">No units found.</td></tr>}
          </tbody>
        </table>
      </div>
      <Pager page={page} size={PAGE} total={total} href={(p) => pageHref("/admin/units", { q: q || undefined, plan: sp.plan, show: show || undefined }, p)} />
    </main>
  );
}
