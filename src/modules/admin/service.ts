import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { createToken } from "@/lib/auth/tokens";
import { sendEmail } from "@/lib/notify/email";
import type { AdminArea } from "@/lib/auth/admin-areas";

export class AdminError extends Error {}
export type Superadmin = { userId: string; platformRole: string };

function assertSuper(a: Superadmin) {
  if (a.platformRole !== "SUPERADMIN") throw new AdminError("Superadmin only.");
}

// ---------------------------------------------------------------------------
// Spam units
// ---------------------------------------------------------------------------

/**
 * Marks units as spam: suspended (no access; members' sessions end) and left out of platform
 * figures. Nothing is deleted (owner rule) and it can be undone. Archive / unknown ids are ignored.
 */
export async function markSpam(admin: Superadmin, organizationIds: string[]) {
  assertSuper(admin);
  const ids = [...new Set(organizationIds.map(String))].slice(0, 500);
  if (!ids.length) throw new AdminError("Select at least one unit.");
  return prisma.$transaction(async (tx) => {
    const { count } = await tx.organization.updateMany({ where: { id: { in: ids }, isArchive: false, spamAt: null }, data: { spamAt: new Date(), status: "SUSPENDED" } });
    const members = await tx.membership.findMany({ where: { organizationId: { in: ids } }, select: { userId: true } });
    await tx.user.updateMany({ where: { id: { in: members.map((m) => m.userId) }, platformRole: "NONE" }, data: { sessionVersion: { increment: 1 } } });
    return count;
  });
}

export async function unmarkSpam(admin: Superadmin, organizationId: string) {
  assertSuper(admin);
  const { count } = await prisma.organization.updateMany({ where: { id: String(organizationId), spamAt: { not: null } }, data: { spamAt: null, status: "ACTIVE" } });
  if (count !== 1) throw new AdminError("Unit not found or not marked as spam.");
}

// ---------------------------------------------------------------------------
// Admin team
// ---------------------------------------------------------------------------

const areaSchema = z.array(z.enum(["units", "billing"])).min(1, "Choose at least one area");
const addSchema = z.object({
  name: z.string().trim().min(2, "Enter the name").max(80),
  email: z.string().trim().toLowerCase().email("Enter a valid email"),
  areas: areaSchema,
});

/** Adds a platform ADMIN (view access to chosen areas) and emails them a link to set their password. */
export async function addAdmin(admin: Superadmin, input: unknown, appUrl: (path: string) => string) {
  assertSuper(admin);
  const a = addSchema.safeParse(input);
  if (!a.success) throw new AdminError(a.error.issues[0]?.message ?? "Invalid details");
  const existing = await prisma.user.findUnique({ where: { email: a.data.email }, include: { _count: { select: { memberships: true } } } });
  if (existing && existing._count.memberships > 0) throw new AdminError("This email belongs to a printing unit's account. Use a separate email for admin work.");
  if (existing && existing.platformRole !== "NONE") throw new AdminError("This person is already an admin.");
  // Promoting an existing person ends their sessions and deletes any Google link (admins use email + password).
  const user = existing
    ? await prisma.$transaction(async (tx) => {
        await tx.account.deleteMany({ where: { userId: existing.id } });
        return tx.user.update({ where: { id: existing.id }, data: { platformRole: "ADMIN", adminAccess: a.data.areas, sessionVersion: { increment: 1 } } });
      })
    : await prisma.user.create({ data: { name: a.data.name, email: a.data.email, platformRole: "ADMIN", adminAccess: a.data.areas, emailVerified: new Date(), onboardedAt: new Date() } });
  const token = await createToken("reset-password", user.id);
  await sendEmail({
    to: a.data.email,
    subject: "You have been added as a Koteme admin",
    text: `Hello ${user.name},\n\nYou now have admin access to Koteme. Set your password here:\n${appUrl(`/reset-password?token=${token}`)}\n\nThis link works once and expires in 1 hour; after that use "Forgot password" on the login page.`,
  });
  return user;
}

export async function setAdminAccess(admin: Superadmin, userId: string, areas: unknown) {
  assertSuper(admin);
  const a = areaSchema.safeParse(areas);
  if (!a.success) throw new AdminError(a.error.issues[0]?.message ?? "Invalid areas");
  const { count } = await prisma.user.updateMany({ where: { id: String(userId), platformRole: "ADMIN" }, data: { adminAccess: a.data as AdminArea[] } });
  if (count !== 1) throw new AdminError("Admin not found.");
}

/** Removes admin access (the account stays; it can no longer open the admin area). */
export async function removeAdmin(admin: Superadmin, userId: string) {
  assertSuper(admin);
  if (String(userId) === admin.userId) throw new AdminError("You cannot remove yourself.");
  const { count } = await prisma.user.updateMany({ where: { id: String(userId), platformRole: "ADMIN" }, data: { platformRole: "NONE", adminAccess: undefined, sessionVersion: { increment: 1 } } });
  if (count !== 1) throw new AdminError("Admin not found (a superadmin cannot be removed here).");
}

// ---------------------------------------------------------------------------
// Sign-up settings
// ---------------------------------------------------------------------------

export async function signupSettings() {
  const rows = await prisma.platformSetting.findMany({ where: { key: { in: ["signup.open", "signup.blockedDomains", "auth.google"] } } });
  const get = (k: string) => rows.find((r) => r.key === k)?.value;
  return { open: get("signup.open") !== false, google: get("auth.google") !== false, blockedDomains: Array.isArray(get("signup.blockedDomains")) ? (get("signup.blockedDomains") as string[]) : [] };
}

export async function setSignupOpen(admin: Superadmin, open: boolean) {
  assertSuper(admin);
  await prisma.platformSetting.upsert({ where: { key: "signup.open" }, create: { key: "signup.open", value: open, updatedBy: admin.userId }, update: { value: open, updatedBy: admin.userId } });
}

/** "Continue with Google" on the login and sign-up pages (also needs AUTH_GOOGLE_ID / AUTH_GOOGLE_SECRET on the server). */
export async function setGoogleLogin(admin: Superadmin, on: boolean) {
  assertSuper(admin);
  await prisma.platformSetting.upsert({ where: { key: "auth.google" }, create: { key: "auth.google", value: on, updatedBy: admin.userId }, update: { value: on, updatedBy: admin.userId } });
}

/** Superadmin's own blocked email domains (one per line); each also blocks its subdomains. */
export async function setBlockedDomains(admin: Superadmin, text: string) {
  assertSuper(admin);
  const domains = [...new Set(String(text).split(/[\s,]+/).map((d) => d.trim().toLowerCase().replace(/^@/, "")).filter(Boolean))];
  const bad = domains.find((d) => !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d));
  if (bad) throw new AdminError(`"${bad}" is not a domain (e.g. spamdomain.com).`);
  if (domains.length > 1000) throw new AdminError("At most 1000 domains.");
  await prisma.platformSetting.upsert({
    where: { key: "signup.blockedDomains" },
    create: { key: "signup.blockedDomains", value: domains, updatedBy: admin.userId },
    update: { value: domains, updatedBy: admin.userId },
  });
  return domains.length;
}
