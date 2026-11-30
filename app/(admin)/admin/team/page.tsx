import { ADMIN_AREAS, requireSuperadmin, type AdminArea } from "@/lib/auth/session";
import { prisma } from "@/lib/db/prisma";
import { addAdminAction, removeAdminAction, setAdminAccessAction } from "./actions";

const input = "rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm";

function Areas({ value }: { value: AdminArea[] }) {
  return (
    <span className="flex flex-wrap gap-3">
      {(Object.entries(ADMIN_AREAS) as [AdminArea, string][]).map(([k, label]) => (
        <label key={k} className="flex items-center gap-1.5 text-sm"><input type="checkbox" name="areas" value={k} defaultChecked={value.includes(k)} />{label}</label>
      ))}
    </span>
  );
}

export default async function TeamPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const me = await requireSuperadmin();
  const admins = await prisma.user.findMany({ where: { platformRole: { not: "NONE" } }, orderBy: [{ platformRole: "desc" }, { createdAt: "asc" }], select: { id: true, name: true, email: true, platformRole: true, adminAccess: true, passwordHash: true } });

  return (
    <main className="max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Admin team</h1>
        <p className="mt-1 text-sm text-neutral-600">
          Admins can <strong>view</strong> the areas you give them. Changing plans, prices, credits, units and the team stays with the superadmin.
        </p>
      </div>
      {sp.ok && <p role="status" className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">{sp.ok}</p>}
      {sp.error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{sp.error}</p>}

      <section className="overflow-hidden rounded-lg border border-neutral-200 bg-white">
        <ul className="divide-y divide-neutral-100">
          {admins.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <p className="font-medium">{a.name} {a.id === me.id && <span className="text-xs font-normal text-neutral-500">(you)</span>}</p>
                <p className="text-sm text-neutral-500">{a.email}{!a.passwordHash && " · has not set a password yet"}</p>
              </div>
              {a.platformRole === "SUPERADMIN" ? (
                <span className="rounded bg-neutral-900 px-2 py-0.5 text-xs text-white">Superadmin · everything</span>
              ) : (
                <div className="flex flex-wrap items-center gap-3">
                  <form action={setAdminAccessAction} className="flex flex-wrap items-center gap-3">
                    <input type="hidden" name="userId" value={a.id} />
                    <Areas value={Array.isArray(a.adminAccess) ? (a.adminAccess as AdminArea[]) : []} />
                    <button className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm">Save</button>
                  </form>
                  <form action={removeAdminAction}>
                    <input type="hidden" name="userId" value={a.id} />
                    <button className="text-sm text-red-700 underline">Remove</button>
                  </form>
                </div>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section className="rounded-lg border border-neutral-200 bg-white p-4">
        <h2 className="font-medium">Add an admin</h2>
        <p className="mt-1 text-sm text-neutral-600">They get an email with a link to set their password. Use an email that is not a printing unit&apos;s login.</p>
        <form action={addAdminAction} className="mt-3 space-y-3">
          <div className="flex flex-wrap gap-2">
            <input name="name" required minLength={2} maxLength={80} placeholder="Name" className={`${input} w-48`} />
            <input name="email" type="email" required placeholder="Email" className={`${input} w-64`} />
          </div>
          <Areas value={["units"]} />
          <button className="rounded-md bg-neutral-900 px-4 py-2 text-sm text-white">Add admin</button>
        </form>
      </section>
    </main>
  );
}
