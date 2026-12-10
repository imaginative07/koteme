import Link from "next/link";
import { requireAdminArea } from "@/lib/auth/session";
import { prisma } from "@/lib/db/prisma";
import { Pager, pageHref, pageOf } from "@/components/ui/pager";
import { verifyUserAction } from "../units/actions";

const date = (d: Date | null) => (d ? d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "—");
const PAGE = 50;
const ROLE: Record<string, string> = { SUPERADMIN: "Superadmin", ADMIN: "Admin" };

export default async function AdminUsersPage({ searchParams }: { searchParams: Promise<{ q?: string; page?: string; show?: string; ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const { superadmin } = await requireAdminArea("units");
  const q = (sp.q ?? "").trim().slice(0, 80);
  const page = pageOf(sp.page);
  const where = {
    ...(q ? { OR: [{ name: { contains: q } }, { email: { contains: q } }, { phone: { contains: q } }] } : {}),
    ...(sp.show === "unverified" ? { emailVerified: null } : sp.show === "not-migrated" ? { passwordHash: null, legacyPasswordWrapped: { not: null } } : sp.show === "admins" ? { platformRole: { not: "NONE" as const } } : {}),
  };
  const [total, users] = await Promise.all([
    prisma.user.count({ where }),
    prisma.user.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * PAGE,
      take: PAGE,
      select: { id: true, name: true, email: true, phone: true, platformRole: true, emailVerified: true, passwordHash: true, legacyPasswordWrapped: true, legacySource: true, createdAt: true, memberships: { select: { role: true, organization: { select: { id: true, name: true } } } } },
    }),
  ]);
  const tabs = [["", "All"], ["admins", "Admins"], ["unverified", "Email not confirmed"], ["not-migrated", "Old app, not logged in yet"]] as const;

  return (
    <main>
      <h1 className="text-2xl font-semibold">Users</h1>
      <p className="mt-1 text-sm text-neutral-600">Everyone who can log in: unit owners and staff, and platform admins.</p>
      <nav className="mt-4 flex flex-wrap gap-1 text-sm">
        {tabs.map(([v, l]) => (
          <Link key={v} href={pageHref("/admin/users", { show: v || undefined, q: q || undefined }, 1)} className={`rounded-full px-3 py-1 ${(sp.show ?? "") === v ? "bg-neutral-900 text-white" : "border border-neutral-300 bg-white"}`}>{l}</Link>
        ))}
      </nav>
      {sp.ok && <p role="status" className="mt-4 rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">{sp.ok}</p>}
      {sp.error && <p role="alert" className="mt-4 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{sp.error}</p>}
      <form className="mt-3">
        {sp.show && <input type="hidden" name="show" value={sp.show} />}
        <input name="q" defaultValue={q} placeholder="Search name, email or phone" className="w-72 rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm" />
      </form>
      <div className="mt-4 overflow-x-auto rounded-lg border border-neutral-200 bg-white">
        <table className="min-w-full text-sm">
          <thead className="bg-neutral-50 text-left text-neutral-600">
            <tr><th className="px-3 py-2.5 font-medium">Name</th><th className="px-3 py-2.5 font-medium">Email</th><th className="px-3 py-2.5 font-medium">Role</th><th className="px-3 py-2.5 font-medium">Account</th><th className="px-3 py-2.5 font-medium">Joined</th></tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id} className="border-t border-neutral-100">
                <td className="px-3 py-2 font-medium">{u.name}{u.phone && <span className="block text-xs font-normal text-neutral-500">{u.phone}</span>}</td>
                <td className="max-w-[16rem] truncate px-3 py-2">{u.email ?? <span className="text-amber-700">no email (duplicate to merge)</span>}</td>
                <td className="px-3 py-2">
                  {ROLE[u.platformRole] && <span className="mr-1 rounded bg-neutral-900 px-1.5 py-0.5 text-xs text-white">{ROLE[u.platformRole]}</span>}
                  {u.memberships.map((m) => (
                    <span key={m.organization.id} className="block text-xs">{m.role === "OWNER" ? "Owner" : "Staff"} of <Link href={`/admin/units/${m.organization.id}`} className="underline">{m.organization.name}</Link></span>
                  ))}
                  {!ROLE[u.platformRole] && u.memberships.length === 0 && <span className="text-xs text-neutral-500">No unit</span>}
                </td>
                <td className="px-3 py-2 text-xs">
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
            {users.length === 0 && <tr><td colSpan={5} className="px-3 py-6 text-center text-neutral-500">No users found.</td></tr>}
          </tbody>
        </table>
      </div>
      <Pager page={page} size={PAGE} total={total} href={(p) => pageHref("/admin/users", { q: q || undefined, show: sp.show }, p)} />
    </main>
  );
}
