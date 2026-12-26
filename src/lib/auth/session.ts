import { cache } from "react";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth/auth";
import { prisma } from "@/lib/db/prisma";
import { tenantDb } from "@/lib/tenancy/tenant-db";
import { adminAreas, type AdminArea } from "./admin-areas";
import { mayUseUnconfirmed } from "./email-gate";
import { can, type Permission } from "./permissions";

/**
 * The ONLY way pages, server actions and route handlers get the current user.
 * Rejects JWTs whose sessionVersion no longer matches the database (sign-out-everywhere,
 * password reset, role change). Cached per request.
 */
export const getCurrentUser = cache(async () => {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return null;
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true, name: true, platformRole: true, sessionVersion: true, emailVerified: true, legacySource: true, adminAccess: true, onboardedAt: true },
  });
  if (!user || user.sessionVersion !== session.sv) return null;
  // Email sign-ups must confirm their email before they can do anything. Login already refuses them;
  // this is the second lock, so no session (from any future login path) works for an unconfirmed account.
  // Exceptions (old-app accounts, staff added by their owner): see mayUseUnconfirmed.
  if (!user.emailVerified && !(await mayUseUnconfirmed(user))) return null;
  return user;
});

export async function requireUser() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return user;
}

/**
 * Current user + their printing unit + a tenant-scoped db client.
 * One unit per user for now (owner or staff); multi-unit switching can come later.
 */
export const requireTenant = cache(async () => {
  const user = await requireUser();
  const membership = await prisma.membership.findFirst({
    where: { userId: user.id },
    include: { organization: { include: { plan: true } } },
    orderBy: { organizationId: "asc" },
  });
  if (!membership) {
    if (user.platformRole !== "NONE") redirect("/admin");
    // Signed up with Google: no unit yet, so create one first.
    redirect(user.onboardedAt ? "/login?error=no_unit" : "/onboarding");
  }
  // A unit suspended by the superadmin (e.g. spam): no access to any of its pages or actions.
  if (membership.organization.status === "SUSPENDED" || membership.organization.spamAt) redirect("/suspended");
  return {
    user,
    role: membership.role,
    /** Membership id + STAFF permission keys (src/lib/auth/permissions.ts), read fresh every request. */
    membershipId: membership.id,
    permissions: membership.permissions,
    organization: membership.organization,
    db: tenantDb(membership.organizationId),
  };
});

/** Current unit member + a permission check helper bound to them. */
export async function requireTenantWith() {
  const t = await requireTenant();
  return { ...t, can: (key: Permission) => can({ role: t.role, permissions: t.permissions }, key) };
}

/** Pages / route handlers: redirect to the "no access" page unless the member has the key. */
export async function requirePermission(key: Permission) {
  const t = await requireTenantWith();
  if (!t.can(key)) redirect(`/no-access?need=${encodeURIComponent(key)}`);
  return t;
}

export async function requirePlatformAdmin() {
  const user = await requireUser();
  if (user.platformRole === "NONE") redirect("/dashboard");
  return user;
}

export { ADMIN_AREAS, adminAreas, type AdminArea } from "./admin-areas";

/** View access to an admin area (changes stay SUPERADMIN-only in the actions/services). */
export async function requireAdminArea(area: AdminArea) {
  const user = await requirePlatformAdmin();
  if (!adminAreas(user).includes(area)) redirect("/admin");
  return { user, superadmin: user.platformRole === "SUPERADMIN" };
}

/** Global prices, plans and credits: SUPERADMIN only (owner decision). */
export async function requireSuperadmin() {
  const user = await requireUser();
  if (user.platformRole !== "SUPERADMIN") redirect(user.platformRole === "NONE" ? "/dashboard" : "/admin");
  return user;
}
