import { requireTenant } from "@/lib/auth/session";
import { prisma } from "@/lib/db/prisma";
import { PERMISSIONS, PERMISSION_GROUPS, PERMISSION_PRESETS, permissionsOf } from "@/lib/auth/permissions";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth/password";
import { AddStaffForm } from "@/components/staff/add-staff-form";
import { StaffPermissions } from "@/components/staff/staff-permissions";
import { addStaffAction, inviteAction, permissionsAction, removeStaffAction, revokeInviteAction } from "./actions";

export default async function StaffPage({ searchParams }: { searchParams: Promise<{ error?: string; ok?: string }> }) {
  const sp = await searchParams;
  const { organization, role, db } = await requireTenant();
  if (role !== "OWNER") return <main><h1 className="text-2xl font-semibold">Staff</h1><p className="mt-4 text-neutral-600">Only the unit owner manages staff.</p></main>;
  const [members, invites] = await Promise.all([
    db.membership.findMany({ include: { user: { select: { name: true, email: true } } }, orderBy: { role: "asc" } }),
    prisma.invite.findMany({ where: { organizationId: organization.id, acceptedAt: null, expiresAt: { gt: new Date() } }, orderBy: { expiresAt: "asc" } }),
  ]);
  const staff = members.filter((m) => m.role === "STAFF");
  const max = organization.plan?.maxStaff ?? 0;
  const used = staff.length + invites.length;
  return (
    <main className="max-w-3xl">
      <h1 className="text-2xl font-semibold">Staff</h1>
      <p className="mt-1 text-sm text-neutral-600">{used} of {max} staff seat(s) used on the {organization.plan?.name ?? "current"} plan. Choose what each person can do under “Permissions”. New staff start with quotations, customers and jobs (as before); billing and staff are always yours only.</p>
      {sp.error && <p role="alert" className="mt-4 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{sp.error}</p>}
      {sp.ok && <p role="status" className="mt-4 rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">{sp.ok}</p>}
      <h2 className="mt-6 font-medium">Add staff</h2>
      <p className="mt-1 text-sm text-neutral-600">They can log in straight away with the password you set. Check the email address: password resets go there.</p>
      <AddStaffForm action={addStaffAction} disabled={used >= max} minPassword={MIN_PASSWORD_LENGTH} />
      <h2 className="mt-8 font-medium">Or send an invite</h2>
      <p className="mt-1 text-sm text-neutral-600">They get a link by email and set their own password. Use this if they already have a Koteme account.</p>
      <form action={inviteAction} className="mt-3 flex gap-2">
        <input name="email" type="email" required placeholder="staff@email.com" className="w-full max-w-sm rounded-md border border-neutral-300 px-3 py-2 text-sm" />
        <button disabled={used >= max} className="rounded-md bg-neutral-900 px-4 py-2 text-sm text-white disabled:opacity-50">Invite</button>
      </form>
      <h2 className="mt-8 font-medium">Team</h2>
      <ul className="mt-2 divide-y divide-neutral-100 rounded-lg border border-neutral-200 bg-white text-sm">
        {members.map((m) => (
          <li key={m.id} className="flex flex-wrap items-center justify-between gap-y-2 px-3 py-2">
            <span>{m.user.name} · {m.user.email} · <em>{m.role.toLowerCase()}</em></span>
            {m.role === "STAFF" && <form action={removeStaffAction}><input type="hidden" name="id" value={m.id} /><button className="text-red-700 underline">Remove</button></form>}
            {m.role === "STAFF" && (
              <StaffPermissions
                id={m.id}
                action={permissionsAction}
                granted={[...permissionsOf({ role: "STAFF", permissions: m.permissions })]}
                labels={PERMISSIONS}
                groups={PERMISSION_GROUPS}
                presets={PERMISSION_PRESETS}
                inventoryOnPlan={!!organization.plan?.inventory}
              />
            )}
          </li>
        ))}
      </ul>
      {invites.length > 0 && (
        <>
          <h2 className="mt-8 font-medium">Pending invites</h2>
          <ul className="mt-2 divide-y divide-neutral-100 rounded-lg border border-neutral-200 bg-white text-sm">
            {invites.map((i) => (
              <li key={i.id} className="flex items-center justify-between px-3 py-2">
                <span>{i.email} · expires {i.expiresAt.toLocaleDateString("en-IN")}</span>
                <form action={revokeInviteAction}><input type="hidden" name="id" value={i.id} /><button className="text-red-700 underline">Cancel invite</button></form>
              </li>
            ))}
          </ul>
        </>
      )}
    </main>
  );
}
