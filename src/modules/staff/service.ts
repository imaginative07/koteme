import { createHash, randomBytes } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { normaliseEmail } from "@/lib/auth/email";
import { checkSignupEmailDomain } from "@/lib/auth/email-domain";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH, hashPassword } from "@/lib/auth/password";
import { TX_OPTIONS, lockOrganization } from "@/modules/billing/credits";
import { sendEmail } from "@/lib/notify/email";
import { BASELINE, normalisePermissions } from "@/lib/auth/permissions";

/**
 * Staff invites (docs/architecture/11-authentication.md "Staff invites" + 14 step 4):
 * - owner only; seats = STAFF memberships + pending invites ≤ plan.maxStaff (checked under the org lock);
 * - single-use link (sha256 of a random token stored), 7-day expiry, accepted with a conditional update;
 * - new email → the invitee sets name + password (email verified by the link);
 * - existing account → must be logged in as that account, and may not already belong to a unit;
 * - an invite link can never set or change an existing account's password.
 * The owner can also add a new person directly, without an invite: see addStaff.
 */

export class StaffError extends Error {}

const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const sha256 = (v: string) => createHash("sha256").update(v).digest("hex");

export type Owner = { userId: string; organizationId: string; role: "OWNER" | "STAFF" };

function assertOwner(a: Owner) {
  if (a.role !== "OWNER") throw new StaffError("Only the unit owner can manage staff.");
}

async function seats(tx: Prisma.TransactionClient, organizationId: string, now: Date) {
  const [staff, pending, org] = await Promise.all([
    tx.membership.count({ where: { organizationId, role: "STAFF" } }),
    tx.invite.count({ where: { organizationId, acceptedAt: null, expiresAt: { gt: now } } }),
    tx.organization.findUniqueOrThrow({ where: { id: organizationId }, include: { plan: true } }),
  ]);
  return { used: staff + pending, max: org.plan?.maxStaff ?? 0, unitName: org.name };
}

const noSeat = (max: number) => (max === 0 ? "Your plan has no staff seats. Upgrade to add staff." : `All ${max} staff seats are in use.`);

function appUrl(p: string) {
  return new URL(p, process.env.APP_URL ?? "http://localhost:3000").toString();
}

export async function createInvite(owner: Owner, emailInput: string, now = new Date()) {
  assertOwner(owner);
  const parsed = z.email().safeParse(normaliseEmail(emailInput));
  if (!parsed.success) throw new StaffError("Enter a valid email address.");
  const email = parsed.data;
  const raw = randomBytes(32).toString("base64url");

  const unitName = await prisma.$transaction(async (tx) => {
    await lockOrganization(tx, owner.organizationId);
    const member = await tx.membership.findFirst({ where: { organizationId: owner.organizationId, user: { email } } });
    if (member) throw new StaffError("This person is already in your unit.");
    // A new invite for the same email replaces the old one (does not use an extra seat).
    await tx.invite.deleteMany({ where: { organizationId: owner.organizationId, email, acceptedAt: null } });
    const s = await seats(tx, owner.organizationId, now);
    if (s.used >= s.max) {
      throw new StaffError(noSeat(s.max));
    }
    await tx.invite.create({
      data: { organizationId: owner.organizationId, email, role: "STAFF", tokenHash: sha256(raw), expiresAt: new Date(now.getTime() + INVITE_TTL_MS), invitedById: owner.userId },
    });
    return s.unitName;
  }, TX_OPTIONS);

  await sendEmail({
    to: email,
    subject: `You're invited to join ${unitName} on Koteme`,
    text: `Hello,\n\n${unitName} has invited you to join their team on Koteme.\nAccept here (link works once, for 7 days):\n${appUrl(`/invite/${raw}`)}\n\nIf you were not expecting this, ignore this email.`,
  });
}

const addStaffSchema = z.object({
  name: z.string().trim().min(2, "Enter their name").max(100, "Use at most 100 characters"),
  email: z.string().trim().max(191, "Enter a valid email address").pipe(z.email("Enter a valid email address")),
  phone: z.string().trim().regex(/^(\+?[0-9 ]{8,16})?$/, "Enter a valid phone number"),
  password: z.string().min(MIN_PASSWORD_LENGTH, `Use at least ${MIN_PASSWORD_LENGTH} characters`).max(MAX_PASSWORD_LENGTH, `Use at most ${MAX_PASSWORD_LENGTH} characters`),
});
export type StaffFieldErrors = Partial<Record<keyof z.infer<typeof addStaffSchema>, string>>;

/** Direct add refused; `fields` says which inputs to fix. */
export class StaffInputError extends StaffError {
  constructor(public fields: StaffFieldErrors) {
    super("Not added. Please fix the fields marked in red.");
  }
}

const ACCOUNT_EXISTS = "This email already has a Koteme account. Send them an invite instead.";

/**
 * Owner adds a staff member without an invite: they can log in at once with the password the owner
 * chose. Only ever creates a NEW account; an existing one must accept an invite itself. The email stays
 * unconfirmed, because nobody proved the inbox (what that means: src/lib/auth/email-gate.ts).
 */
export async function addStaff(owner: Owner, input: unknown, now = new Date()) {
  assertOwner(owner);
  const parsed = addStaffSchema.safeParse(input);
  if (!parsed.success) {
    const fields: StaffFieldErrors = {};
    for (const i of parsed.error.issues) fields[i.path[0] as keyof StaffFieldErrors] ??= i.message;
    throw new StaffInputError(fields);
  }
  const { name, phone, password } = parsed.data;
  const email = normaliseEmail(parsed.data.email);
  const blocked = await prisma.platformSetting.findUnique({ where: { key: "signup.blockedDomains" } });
  const domain = await checkSignupEmailDomain(email, Array.isArray(blocked?.value) ? (blocked.value as string[]) : []);
  if (!domain.ok) throw new StaffInputError({ email: domain.error });
  const passwordHash = await hashPassword(password);

  let added: { userId: string; unitName: string };
  try {
    added = await prisma.$transaction(async (tx) => {
      await lockOrganization(tx, owner.organizationId);
      if (await tx.user.findUnique({ where: { email }, select: { id: true } })) throw new StaffInputError({ email: ACCOUNT_EXISTS });
      // A pending invite for the same person is replaced, so it does not hold a second seat.
      await tx.invite.deleteMany({ where: { organizationId: owner.organizationId, email, acceptedAt: null } });
      const s = await seats(tx, owner.organizationId, now);
      if (s.used >= s.max) throw new StaffError(noSeat(s.max));
      const user = await tx.user.create({ data: { email, name, phone: phone || null, passwordHash } });
      await tx.membership.create({ data: { userId: user.id, organizationId: owner.organizationId, role: "STAFF", permissions: BASELINE } });
      return { userId: user.id, unitName: s.unitName };
    }, TX_OPTIONS);
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw new StaffInputError({ email: ACCOUNT_EXISTS });
    throw e;
  }

  // The person is added, so a failing or slow mail server must not hold up the page.
  void sendEmail({
    to: email,
    subject: `You were added to ${added.unitName} on Koteme`,
    text: `Hello ${name},\n\n${added.unitName} added you to their team on Koteme. They will give you your password. Log in here:\n${appUrl("/login")}\n\nTo set your own password instead, use this page with this email address:\n${appUrl("/forgot-password")}\n\nIf you were not expecting this, ask ${added.unitName} to remove you, or contact Koteme support.`,
  }).catch((error) => console.error(`[staff] added notice for user ${added.userId} failed:`, error));
  return { userId: added.userId, name };
}

export async function revokeInvite(owner: Owner, inviteId: string) {
  assertOwner(owner);
  const { count } = await prisma.invite.deleteMany({ where: { id: inviteId, organizationId: owner.organizationId, acceptedAt: null } });
  if (count !== 1) throw new StaffError("Invite not found.");
}

/** Removes a staff member and ends all their sessions immediately. */
export async function removeStaff(owner: Owner, membershipId: string) {
  assertOwner(owner);
  await prisma.$transaction(async (tx) => {
    const m = await tx.membership.findFirst({ where: { id: membershipId, organizationId: owner.organizationId, role: "STAFF" } });
    if (!m) throw new StaffError("Staff member not found.");
    await tx.membership.delete({ where: { id: m.id } });
    await tx.user.update({ where: { id: m.userId }, data: { sessionVersion: { increment: 1 } } });
  }, TX_OPTIONS);
}

/**
 * Owner sets what one staff member may do (inventory keys for now). Unknown keys are dropped.
 * Read fresh on every request (requireTenant), so the change applies on the staff member's next click.
 */
export async function setStaffPermissions(owner: Owner, membershipId: string, keys: unknown) {
  assertOwner(owner);
  const permissions = normalisePermissions(keys);
  const { count } = await prisma.membership.updateMany({ where: { id: membershipId, organizationId: owner.organizationId, role: "STAFF" }, data: { permissions } });
  if (count !== 1) throw new StaffError("Staff member not found.");
  return permissions;
}

/** Read-only lookup for the accept page (no state change). */
export async function findInvite(rawToken: string, now = new Date()) {
  const inv = await prisma.invite.findUnique({ where: { tokenHash: sha256(rawToken) } });
  if (!inv || inv.acceptedAt || inv.expiresAt <= now) return null;
  const [org, user] = await Promise.all([
    prisma.organization.findUnique({ where: { id: inv.organizationId }, select: { name: true } }),
    prisma.user.findUnique({ where: { email: inv.email }, select: { id: true } }),
  ]);
  return { email: inv.email, unitName: org?.name ?? "a printing unit", accountExists: !!user };
}

const newAccountSchema = z.object({
  name: z.string().trim().min(2, "Enter your name").max(100),
  password: z.string().min(MIN_PASSWORD_LENGTH, `Use at least ${MIN_PASSWORD_LENGTH} characters`).max(200),
});

/**
 * Accepts an invite.
 * - `session` = the logged-in user (required when an account with the invited email exists).
 * - `newAccount` = name + password (only when no account exists for the invited email).
 */
export async function acceptInvite(
  rawToken: string,
  args: { session?: { userId: string; email: string } | null; newAccount?: { name: string; password: string } },
  now = new Date(),
) {
  const tokenHash = sha256(rawToken);
  const preview = await prisma.invite.findUnique({ where: { tokenHash } });
  if (!preview || preview.acceptedAt || preview.expiresAt <= now) throw new StaffError("This invite link is invalid, used or expired.");
  const existing = await prisma.user.findUnique({ where: { email: preview.email } });

  let passwordHash: string | null = null;
  let name = "";
  if (!existing) {
    const p = newAccountSchema.safeParse(args.newAccount ?? {});
    if (!p.success) throw new StaffError(p.error.issues[0]?.message ?? "Enter your name and a password.");
    passwordHash = await hashPassword(p.data.password);
    name = p.data.name;
  } else if (!args.session || args.session.userId !== existing.id) {
    throw new StaffError("An account with this email exists. Log in as that account to accept the invite.");
  }

  return prisma.$transaction(async (tx) => {
    await lockOrganization(tx, preview.organizationId);
    // Single use: only one acceptance can flip acceptedAt.
    const { count } = await tx.invite.updateMany({ where: { id: preview.id, acceptedAt: null, expiresAt: { gt: now } }, data: { acceptedAt: now } });
    if (count !== 1) throw new StaffError("This invite link is invalid, used or expired.");

    let userId: string;
    if (existing) {
      // Lock the account row: two invites (different units) accepted at once must serialise here,
      // otherwise both could pass the "already in a unit" check (one unit per account).
      await tx.$queryRaw`SELECT id FROM User WHERE id = ${existing.id} FOR UPDATE`;
      const other = await tx.membership.findFirst({ where: { userId: existing.id } });
      if (other) throw new StaffError("Your account already belongs to a printing unit.");
      userId = existing.id;
    } else {
      try {
        const u = await tx.user.create({ data: { email: preview.email, name, passwordHash, emailVerified: now, onboardedAt: now } });
        userId = u.id;
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw new StaffError("An account with this email now exists. Log in to accept.");
        throw e;
      }
    }
    // Seats are re-checked here: the accepted invite itself no longer counts as pending.
    const s = await seats(tx, preview.organizationId, now);
    if (s.used >= s.max) throw new StaffError("This unit has no free staff seat any more. Ask the owner.");
    // New staff start with the same access staff always had; the owner changes it on the Staff page.
    await tx.membership.create({ data: { userId, organizationId: preview.organizationId, role: "STAFF", permissions: BASELINE } });
    return { organizationId: preview.organizationId, userId, created: !existing };
  }, TX_OPTIONS);
}
