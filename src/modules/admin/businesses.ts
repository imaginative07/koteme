import { Prisma } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { normaliseEmail } from "@/lib/auth/email";
import { hasOwnerChosenPassword } from "@/lib/auth/email-gate";
import { createToken } from "@/lib/auth/tokens";
import { sendEmail } from "@/lib/notify/email";
import { startCreditPeriod } from "@/modules/accounts/accounts";
import { AdminError, type Superadmin } from "./service";

// Superadmin manages businesses (printing units) and their owners.
// "Remove" is restorable: the unit is SUSPENDED with spamAt left null (spam sets spamAt too).
// Nothing here deletes a unit's data (owner rule).

function assertSuper(a: Superadmin) {
  if (a.platformRole !== "SUPERADMIN") throw new AdminError("Superadmin only.");
}
/** Server-log trail of who did what (ids only, no emails). There is no audit table yet. */
const audit = (admin: Superadmin, action: string, target: string) => console.info(`[admin-audit] ${action} by=${admin.userId} target=${target}`);

const phone = z.string().trim().regex(/^\+?[0-9 ]{8,16}$/, "Enter a valid phone number");
const optional = (max: number) => z.string().trim().max(max).optional().or(z.literal("")).transform((v) => v || null);

const businessSchema = z.object({
  ownerName: z.string().trim().min(2, "Enter the owner's name").max(100),
  email: z.string().trim().email("Enter a valid email").max(191),
  phone,
  unitName: z.string().trim().min(2, "Enter the printing unit name").max(120),
  city: optional(60),
  state: optional(60),
});

const slugify = (name: string) =>
  `${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "unit"}-${randomBytes(3).toString("hex")}`;

/** The units list's "Removed" tab and the restore check use this one rule (see org-state.ts). */
import { REMOVED, isRemoved } from "./org-state";
export { REMOVED, isRemoved };

export type CreatedBusiness = { organizationId: string; ownerEmail: string; setPasswordLink: string; emailed: boolean };

/**
 * Creates a printing unit and its owner, already verified (the superadmin vouches for the email) and
 * active on the default plan. The owner has no password yet: a one-time set-password link (1 hour) is
 * emailed when email works, and returned so the superadmin can pass it on.
 */
export async function createBusiness(admin: Superadmin, input: unknown, appUrl: (path: string) => string): Promise<CreatedBusiness> {
  assertSuper(admin);
  const parsed = businessSchema.safeParse(input);
  if (!parsed.success) throw new AdminError(parsed.error.issues[0]?.message ?? "Invalid details");
  const d = parsed.data;
  const email = normaliseEmail(d.email);
  const freePlan = await prisma.plan.findFirst({ where: { isDefault: true, active: true } });
  if (!freePlan) throw new AdminError("No default plan is set up.");

  let created: { userId: string; organizationId: string };
  try {
    created = await prisma.$transaction(async (tx) => {
      const now = new Date();
      const user = await tx.user.create({ data: { email, name: d.ownerName, phone: d.phone, emailVerified: now, onboardedAt: now } });
      const org = await tx.organization.create({
        data: { name: d.unitName, city: d.city, state: d.state, phone: d.phone, status: "ACTIVE", slug: slugify(d.unitName), planId: freePlan.id },
      });
      await tx.membership.create({ data: { userId: user.id, organizationId: org.id, role: "OWNER" } });
      await startCreditPeriod(tx, org.id, freePlan.creditsPerMonth, now);
      return { userId: user.id, organizationId: org.id };
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw new AdminError("An account with this email already exists.");
    throw e;
  }

  audit(admin, "business.create", created.organizationId);
  const token = await createToken("reset-password", created.userId);
  const setPasswordLink = appUrl(`/reset-password?token=${token}`);
  let emailed = true;
  try {
    await sendEmail({
      to: email,
      subject: "Your Koteme account is ready",
      text: `Hello ${d.ownerName},\n\nA Koteme account was created for ${d.unitName}. Set your password here:\n${setPasswordLink}\n\nThis link works once and expires in 1 hour. After that, use "Forgot password?" on the log in page.`,
    });
  } catch (error) {
    emailed = false;
    console.error(`[admin] set-password email for new unit ${created.organizationId} failed:`, error);
  }
  return { organizationId: created.organizationId, ownerEmail: email, setPasswordLink, emailed };
}

// Editing is lenient on phone (legacy numbers have dashes/brackets) so other fields can still be saved.
const editSchema = businessSchema.extend({
  email: businessSchema.shape.email.optional().or(z.literal("")),
  phone: z.string().trim().max(20).regex(/^[0-9 +()-]*$/, "Enter a valid phone number").transform((v) => v || null),
});

/**
 * Edits a unit's details and its owner. Changing the owner's email marks it verified (superadmin vouches),
 * ends the owner's sessions and unlinks Google sign-in (the link belonged to the old address).
 */
export async function updateBusiness(admin: Superadmin, organizationId: string, input: unknown) {
  assertSuper(admin);
  const parsed = editSchema.safeParse(input);
  if (!parsed.success) throw new AdminError(parsed.error.issues[0]?.message ?? "Invalid details");
  const d = parsed.data;
  try {
    return await prisma.$transaction(async (tx) => {
      const org = await tx.organization.findUnique({ where: { id: String(organizationId) }, select: { id: true, isArchive: true } });
      if (!org || org.isArchive) throw new AdminError("Unit not found.");
      const owner = await tx.membership.findFirst({ where: { organizationId: org.id, role: "OWNER" }, orderBy: { id: "asc" }, include: { user: true } });
      await tx.organization.update({ where: { id: org.id }, data: { name: d.unitName, city: d.city, state: d.state, phone: d.phone } });
      if (!owner) return { emailChanged: false };
      if (owner.user.platformRole !== "NONE") throw new AdminError("The owner is a platform admin; edit them from the admin team page.");
      const email = d.email ? normaliseEmail(d.email) : owner.user.email;
      const emailChanged = email !== owner.user.email;
      if (emailChanged && !email) throw new AdminError("Enter the owner's email.");
      await tx.user.update({
        where: { id: owner.user.id },
        data: {
          name: d.ownerName,
          ...(emailChanged ? { email, emailVerified: new Date(), needsMerge: false, sessionVersion: { increment: 1 } } : {}),
        },
      });
      if (emailChanged) {
        await tx.account.deleteMany({ where: { userId: owner.user.id } });
        await tx.verificationToken.deleteMany({ where: { identifier: { in: [`reset-password:${owner.user.id}`, `verify-email:${owner.user.id}`] } } });
      }
      return { emailChanged };
    }).then((r) => {
      audit(admin, r.emailChanged ? "business.update+owner-email" : "business.update", String(organizationId));
      return r;
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw new AdminError("Another account already uses that email.");
    throw e;
  }
}

/** What the superadmin must type to remove a unit: the owner's email, or the unit name when it has none. */
export async function removalPhrase(organizationId: string): Promise<string | null> {
  const owner = await prisma.membership.findFirst({ where: { organizationId, role: "OWNER" }, orderBy: { id: "asc" }, select: { user: { select: { email: true } } } });
  if (owner?.user.email) return owner.user.email;
  return (await prisma.organization.findUnique({ where: { id: organizationId }, select: { name: true } }))?.name ?? null;
}

/**
 * Removes a unit (restorable): suspended, its people signed out, left out of platform figures.
 * Quotations, jobs, customers and prices are kept. The typed phrase must match removalPhrase().
 */
export async function removeBusiness(admin: Superadmin, organizationId: string, typed: string) {
  assertSuper(admin);
  const id = String(organizationId);
  const phrase = await removalPhrase(id);
  if (!phrase || String(typed).trim().toLowerCase() !== phrase.trim().toLowerCase()) throw new AdminError("The text you typed does not match. Nothing was removed.");
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.organization.updateMany({ where: { id, isArchive: false, status: { not: "SUSPENDED" } }, data: { status: "SUSPENDED" } });
    if (count !== 1) throw new AdminError("Unit not found or already removed.");
    const members = await tx.membership.findMany({ where: { organizationId: id }, select: { userId: true } });
    await tx.user.updateMany({ where: { id: { in: members.map((m) => m.userId) }, platformRole: "NONE" }, data: { sessionVersion: { increment: 1 } } });
  });
  audit(admin, "business.remove", id);
}

/** Undoes removeBusiness (not spam: that has its own restore). */
export async function restoreBusiness(admin: Superadmin, organizationId: string) {
  assertSuper(admin);
  const { count } = await prisma.organization.updateMany({ where: { id: String(organizationId), ...REMOVED }, data: { status: "ACTIVE" } });
  if (count !== 1) throw new AdminError("Unit not found or not removed.");
  audit(admin, "business.restore", String(organizationId));
}

/** `free`: they may now join or create a unit. `otherUnits`: units they still belong to (old-app imports only). */
export type ReleasedStaff = { name: string; needsPassword: boolean; free: boolean; otherUnits: number };

/**
 * Frees a staff member from a unit, for when its owner cannot (unit removed or spam) or will not. One
 * account belongs to one unit, so until then they can neither join another unit nor create their own.
 * Their account and everything they made in the unit stay. Restoring the unit does not bring them back:
 * its owner invites them again.
 */
export async function releaseStaff(admin: Superadmin, organizationId: string, membershipId: string): Promise<ReleasedStaff> {
  assertSuper(admin);
  // The archive of deleted old accounts is left as it was imported.
  const where = { id: String(membershipId), organizationId: String(organizationId), role: "STAFF" as const, organization: { isArchive: false } };
  const released = await prisma.$transaction(async (tx) => {
    const m = await tx.membership.findFirst({ where, select: { userId: true, user: { select: { name: true, platformRole: true, emailVerified: true, legacySource: true } } } });
    const { count } = await tx.membership.deleteMany({ where });
    if (!m || count !== 1) throw new AdminError("Staff member not found.");
    const otherUnits = await tx.membership.count({ where: { userId: m.userId } });
    // Without onboardedAt their next login offers to create a unit; with it they would get "no printing unit".
    const mayOnboard = otherUnits === 0 && m.user.platformRole === "NONE";
    // In the old app the unit's owner typed the staff password, so it must not outlive the membership (the
    // owner could log in as them and open a new unit). A later change cannot be told apart: always cleared.
    // For staff added directly here, the unconfirmed email already blocks such a password (email-gate.ts).
    const fromOldApp = m.user.legacySource === "staff";
    await tx.user.update({
      where: { id: m.userId },
      data: {
        sessionVersion: { increment: 1 },
        ...(mayOnboard ? { onboardedAt: null } : {}),
        ...(fromOldApp ? { passwordHash: null, legacyPasswordWrapped: null } : {}),
      },
    });
    return { userId: m.userId, name: m.user.name, needsPassword: fromOldApp || m.user.emailVerified === null, free: mayOnboard, otherUnits };
  });
  const { userId, ...result } = released;
  audit(admin, "staff.release", `${userId} unit=${organizationId}`);
  return result;
}

/**
 * Marks a unit person's email as confirmed without the email link (superadmin vouches) and activates
 * the units they own that were waiting for it. Not for platform admins.
 */
export async function verifyUser(admin: Superadmin, userId: string) {
  assertSuper(admin);
  const id = String(userId);
  await prisma.$transaction(async (tx) => {
    const target = await tx.user.findUnique({ where: { id }, select: { id: true, platformRole: true, passwordHash: true, emailVerified: true, legacySource: true, onboardedAt: true } });
    if (target?.platformRole === "NONE" && (await hasOwnerChosenPassword(target))) {
      throw new AdminError("This person was added by their unit's owner and can already log in. They confirm the email themselves with “Forgot password?”.");
    }
    const { count } = await tx.user.updateMany({ where: { id, emailVerified: null, platformRole: "NONE", email: { not: null } }, data: { emailVerified: new Date() } });
    if (count !== 1) throw new AdminError("User not found or already confirmed.");
    const owned = await tx.membership.findMany({ where: { userId: id, role: "OWNER" }, select: { organizationId: true } });
    await tx.organization.updateMany({ where: { id: { in: owned.map((m) => m.organizationId) }, status: "PENDING_VERIFICATION" }, data: { status: "ACTIVE" } });
  });
  audit(admin, "user.verify", id);
}

/**
 * A fresh one-time set-password link (1 hour) for a unit's owner, for when email does not work.
 * Issuing it cancels any earlier reset link. The owner's current password keeps working until they use it.
 */
export async function ownerSetPasswordLink(admin: Superadmin, organizationId: string, appUrl: (path: string) => string): Promise<string> {
  assertSuper(admin);
  const org = await prisma.organization.findUnique({ where: { id: String(organizationId) }, select: { id: true, isArchive: true } });
  if (!org || org.isArchive) throw new AdminError("Unit not found.");
  const owner = await prisma.membership.findFirst({ where: { organizationId: org.id, role: "OWNER" }, orderBy: { id: "asc" }, select: { user: { select: { id: true, email: true, platformRole: true } } } });
  if (!owner?.user.email || owner.user.platformRole !== "NONE") throw new AdminError("This unit has no owner with an email.");
  const token = await createToken("reset-password", owner.user.id);
  audit(admin, "owner.set-password-link", org.id);
  return appUrl(`/reset-password?token=${token}`);
}
