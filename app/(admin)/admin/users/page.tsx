import Link from "next/link";
import { requireAdminArea } from "@/lib/auth/session";
import { prisma } from "@/lib/db/prisma";
import { Pager, pageHref, pageOf } from "@/components/ui/pager";
import { verifyUserAction } from "../units/actions";
import { USER_TABS, isDisabled, userListSelect, userListWhere } from "@/modules/admin/users-list";

const date = (d: Date | null) => (d ? d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "—");
const PAGE = 50;
const ROLE: Record<string, string> = { SUPERADMIN: "Superadmin", ADMIN: "Admin" };

export default async function AdminUsersPage({ searchParams }: { searchParams: Promise<{ q?: string; page?: string; show?: string; ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const { superadmin } = await requireAdminArea("units");
  const q = (sp.q ?? "").trim().slice(0, 80);
  const page = pageOf(sp.page);
  const where = userListWhere(sp.show, q);
  const [total, users] = await Promise.all([
    prisma.user.count({ where }),
    prisma.user.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * PAGE,
      take: PAGE,
      select: userListSelect,
    }),
  ]);

  return (
    <main>
      <h1 className="text-2xl font-semibold">Users</h1>
      <p className="mt-1 text-sm text-neutral-600">Everyone who can log in: unit owners and staff, and platform admins.</p>
      <nav className="mt-4 flex flex-wrap gap-1 text-sm">
        {USER_TABS.map(([v, l]) => (
          <Link key={v} href={pageHref("/admin/users", { show: v || undefined, q: q || undefined }, 1)} className={`rounded-full px-3 py-1 ${(sp.show ?? "") === v ? "bg-neutral-900 text-white" : "border border-neutral-300 bg-white"}`}>{l}</Link>
        ))}
      </nav>
      {sp.ok && <p role="status" className="mt-4 rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">{sp.ok}</p>}
      {sp.error && <p role="alert" className="mt-4 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{sp.error}</p>}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <form>
          {sp.show && <input type="hidden" name="show" value={sp.show} />}
          <input name="q" defaultValue={q} placeholder="Search name, email or phone" className="w-72 max-w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm" />
        </form>
        {superadmin && (
          // A plain link (not next/link): the response is a file download.
          <a href={pageHref("/admin/users/export", { show: sp.show, q: q || undefined }, 1)} download className="rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm hover:bg-neutral-50">
            Export to Excel ({total})
          </a>
        )}
      </div>
      <div className="mt-4 overflow-x-auto rounded-lg border border-neutral-200 bg-white">
        <table className="min-w-full text-sm">
          <thead className="bg-neutral-50 text-left text-neutral-600">
            <tr><th className="px-3 py-2.5 font-medium">Name</th><th className="px-3 py-2.5 font-medium">Email</th><th className="px-3 py-2.5 font-medium">Phone</th><th className="px-3 py-2.5 font-medium">Role</th><th className="px-3 py-2.5 font-medium">Account</th><th className="px-3 py-2.5 font-medium">Joined</th></tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id} className="border-t border-neutral-100">
                <td className="px-3 py-2 font-medium">{u.name}</td>
                <td className="max-w-[16rem] truncate px-3 py-2">{u.email ?? <span className="text-amber-700">no email (duplicate to merge)</span>}</td>
                <td className="whitespace-nowrap px-3 py-2 text-neutral-700">{u.phone ?? <span className="text-neutral-400">—</span>}</td>
                <td className="px-3 py-2">
                  {ROLE[u.platformRole] && <span className="mr-1 rounded bg-neutral-900 px-1.5 py-0.5 text-xs text-white">{ROLE[u.platformRole]}</span>}
                  {u.memberships.map((m) => (
                    <span key={m.organization.id} className="block text-xs">{m.role === "OWNER" ? "Owner" : "Staff"} of <Link href={`/admin/units/${m.organization.id}`} className="underline">{m.organization.name}</Link></span>
                  ))}
                  {!ROLE[u.platformRole] && u.memberships.length === 0 && <span className="text-xs text-neutral-500">No unit</span>}
                </td>
                <td className="px-3 py-2 text-xs">
                  {isDisabled(u) && <span className="block font-medium text-red-700">Disabled (business removed)</span>}
                  {!u.emailVerified && <span className="block text-amber-700">Email not confirmed</span>}
                  {!u.emailVerified && u.email && superadmin && u.platformRole === "NONE" && (
                    <form action={verifyUserAction} className="mt-1">
                      <input type="hidden" name="userId" value={u.id} />
                      <input type="hidden" name="back" value={pageHref("/admin/users", { show: sp.show, q: q || undefined }, page)} />
                      <button className="rounded border border-amber-300 bg-amber-50 px-2 py-0.5 text-amber-800 hover:bg-amber-100">Confirm email</button>
                    </form>
                  )}
                  {!u.passwordHash && u.legacyPasswordWrapped && <span className="block text-neutral-600">Old-app login, not used yet</span>}
                  {u.legacySource && <span className="block text-neutral-500">Imported ({u.legacySource})</span>}
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-neutral-600">{date(u.createdAt)}</td>
              </tr>
            ))}
            {users.length === 0 && <tr><td colSpan={6} className="px-3 py-6 text-center text-neutral-500">No users found.</td></tr>}
          </tbody>
        </table>
      </div>
      <Pager page={page} size={PAGE} total={total} href={(p) => pageHref("/admin/users", { q: q || undefined, show: sp.show }, p)} />
    </main>
  );
}
