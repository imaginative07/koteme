import { Prisma } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { prisma, type Tx } from "@/lib/db/prisma";
import { normaliseEmail } from "@/lib/auth/email";
import { hasOwnerChosenPassword, mayUseUnconfirmed } from "@/lib/auth/email-gate";
import {
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  burnPasswordCheck,
  hashPassword,
  verifyLegacyPassword,
  verifyPassword,
} from "@/lib/auth/password";
import { consumeToken, createToken } from "@/lib/auth/tokens";
import { sendEmail } from "@/lib/notify/email";
import { checkSignupEmailDomain } from "@/lib/auth/email-domain";
import { isDisabledUser, notifyDisabledAttempt } from "./disabled";

// ---------------------------------------------------------------------------
// Sign-up (printing unit + owner) — docs/architecture/11-authentication.md
// ---------------------------------------------------------------------------

export const signupSchema = z.object({
  name: z.string().trim().min(2, "Enter your name").max(100),
  email: z.string().trim().email("Enter a valid email").max(191),
  phone: z
    .string()
    .trim()
    .regex(/^\+?[0-9 ]{8,16}$/, "Enter a valid phone number"),
  password: z.string().min(MIN_PASSWORD_LENGTH, `Use at least ${MIN_PASSWORD_LENGTH} characters`).max(MAX_PASSWORD_LENGTH),
  unitName: z.string().trim().min(2, "Enter your business name").max(120),
  city: z.string().trim().max(60).optional().or(z.literal("")),
  state: z.string().trim().max(60).optional().or(z.literal("")),
});
export type SignupInput = z.infer<typeof signupSchema>;

export type SignupResult = { ok: true; userId: string; organizationId: string } | { ok: false; error: string };

function slugify(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
  return `${base || "unit"}-${randomBytes(3).toString("hex")}`;
}

/** Gives a unit its first monthly allowance from its plan. Idempotent per period (ledger unique key). */
export async function startCreditPeriod(tx: Tx, organizationId: string, planCredits: number, periodStart: Date) {
  await tx.creditLedger.create({
    data: {
      organizationId,
      delta: planCredits,
      monthlyDelta: planCredits,
      reason: "PLAN_GRANT",
      bucket: "MONTHLY",
      periodStart,
      note: "Monthly plan allowance",
    },
  });
  await tx.organization.update({
    where: { id: organizationId },
    data: { monthlyCredits: planCredits, currentPeriodStart: periodStart },
  });
}

export async function signUp(input: unknown): Promise<SignupResult> {
  const parsed = signupSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid input" };
  const data = parsed.data;
  const email = normaliseEmail(data.email);

  const setting = await prisma.platformSetting.findUnique({ where: { key: "signup.open" } });
  if (setting && setting.value === false) return { ok: false, error: "Sign-up is closed at the moment." };

  // Real email domains only (no test / throwaway / blocked domains; must have a mail server).
  const blocked = await prisma.platformSetting.findUnique({ where: { key: "signup.blockedDomains" } });
  const domainCheck = await checkSignupEmailDomain(email, Array.isArray(blocked?.value) ? (blocked.value as string[]) : []);
  if (!domainCheck.ok) return { ok: false, error: domainCheck.error };

  const freePlan = await prisma.plan.findFirst({ where: { isDefault: true, active: true } });
  if (!freePlan) throw new Error("No default plan configured: run the seed");

  const passwordHash = await hashPassword(data.password);

  try {
    const result = await prisma.$transaction(async (tx) => {
      const now = new Date();
      const user = await tx.user.create({
        data: { email, name: data.name, phone: data.phone, passwordHash, onboardedAt: now },
      });
      const org = await tx.organization.create({
        data: {
          name: data.unitName,
          city: data.city || null,
          state: data.state || null,
          status: "PENDING_VERIFICATION",
          slug: slugify(data.unitName),
          planId: freePlan.id,
        },
      });
      await tx.membership.create({ data: { userId: user.id, organizationId: org.id, role: "OWNER" } });
      await startCreditPeriod(tx, org.id, freePlan.creditsPerMonth, now);
      return { userId: user.id, organizationId: org.id };
    });

    // The account is saved. If the email cannot be sent (mail server down or not set up), do not fail
    // the sign-up: a retry would say "already exists". The next page offers "Send a new link".
    try {
      await sendVerificationEmail(result.userId);
    } catch (error) {
      console.error(`[signup] confirmation email for user ${result.userId} failed:`, error);
    }
    return { ok: true, ...result };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      // The user must know to log in, so the message says the account exists (rate limited at the action layer).
      const existing = await prisma.user.findUnique({ where: { email }, select: { id: true, emailVerified: true } });
      // A disabled user (business removed) gets the same generic reply (no password was given, so the
      // reply must not reveal the removal); the admins are told. Login says "disabled" after the password.
      if (existing && (await isDisabledUser(existing.id))) void notifyDisabledAttempt("signup", existing.id, email);
      if (existing && !existing.emailVerified) {
        return { ok: false, error: "This email is already registered but not confirmed yet. Use “Forgot password?” on the log in page to get back in: it also confirms your email." };
      }
      return { ok: false, error: "An account with this email already exists. Log in or reset your password." };
    }
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Email verification
// ---------------------------------------------------------------------------

function appUrl(path: string): string {
  return new URL(path, process.env.APP_URL ?? "http://localhost:3000").toString();
}

export async function sendVerificationEmail(userId: string): Promise<void> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user?.email || user.emailVerified) return;
  // They confirm the email by setting their own password ("Forgot password?"), never by a link alone.
  if (await hasOwnerChosenPassword(user)) return;
  const token = await createToken("verify-email", user.id);
  await sendEmail({
    to: user.email,
    subject: "Confirm your Koteme email",
    text: `Hello ${user.name},\n\nConfirm your email to activate your printing unit:\n${appUrl(`/verify-email?token=${token}`)}\n\nThis link works once and expires in 24 hours.`,
  });
}

/** "Resend the confirmation email": same reply whether or not the account exists (no enumeration). */
export async function resendVerification(emailInput: string): Promise<void> {
  const user = await prisma.user.findUnique({ where: { email: normaliseEmail(emailInput) }, select: { id: true, emailVerified: true } });
  if (user && !user.emailVerified) await sendVerificationEmail(user.id);
}

export async function verifyEmail(rawToken: string): Promise<boolean> {
  const userId = await consumeToken("verify-email", rawToken);
  if (!userId) return false;
  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: userId }, data: { emailVerified: new Date() } });
    // Activate the units this user owns that were waiting for verification.
    const owned = await tx.membership.findMany({ where: { userId, role: "OWNER" }, select: { organizationId: true } });
    await tx.organization.updateMany({
      where: { id: { in: owned.map((m) => m.organizationId) }, status: "PENDING_VERIFICATION" },
      data: { status: "ACTIVE" },
    });
  });
  return true;
}

// ---------------------------------------------------------------------------
// Password login (used by the Auth.js Credentials provider)
// ---------------------------------------------------------------------------

export type LoginResult =
  | { ok: true; user: { id: string; email: string; name: string; sessionVersion: number } }
  | { ok: false; reason: "invalid" | "unverified" | "disabled" };

/** Right password, but every business of this user was removed: no session, admins are told. */
async function blockIfDisabled(userId: string, email: string): Promise<boolean> {
  if (!(await isDisabledUser(userId))) return false;
  void notifyDisabledAttempt("login", userId, email);
  return true;
}

/**
 * Email + password check.
 * - Normal accounts must have a verified email, except staff added directly by their unit's owner.
 * - Imported legacy accounts (never verified in the old app) may log in with their old password,
 *   which is then rehashed with argon2id and the legacy wrapper cleared.
 */
export async function authenticateWithPassword(emailInput: string, password: string): Promise<LoginResult> {
  const email = normaliseEmail(emailInput);
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) {
    await burnPasswordCheck(password);
    return { ok: false, reason: "invalid" };
  }

  if (user.passwordHash && (await verifyPassword(user.passwordHash, password))) {
    if (!user.emailVerified && !(await mayUseUnconfirmed(user))) return { ok: false, reason: "unverified" };
    if (await blockIfDisabled(user.id, email)) return { ok: false, reason: "disabled" };
    return { ok: true, user: { id: user.id, email, name: user.name, sessionVersion: user.sessionVersion } };
  }

  if (!user.passwordHash && user.legacyPasswordWrapped && (await verifyLegacyPassword(user.legacyPasswordWrapped, password))) {
    // Before the rehash and the confirmation email: a disabled user triggers no writes or mail.
    if (await blockIfDisabled(user.id, email)) return { ok: false, reason: "disabled" };
    const passwordHash = await hashPassword(password);
    // Conditional update: if two logins race, only one rehash wins; both are valid logins.
    await prisma.user.updateMany({
      where: { id: user.id, legacyPasswordWrapped: user.legacyPasswordWrapped },
      data: { passwordHash, legacyPasswordWrapped: null },
    });
    if (!user.emailVerified) await sendVerificationEmail(user.id);
    return { ok: true, user: { id: user.id, email, name: user.name, sessionVersion: user.sessionVersion } };
  }

  if (!user.passwordHash && !user.legacyPasswordWrapped) await burnPasswordCheck(password);
  return { ok: false, reason: "invalid" };
}

// ---------------------------------------------------------------------------
// Password reset
// ---------------------------------------------------------------------------

/** Always behaves the same whether or not the email exists (no account enumeration). */
export async function requestPasswordReset(emailInput: string): Promise<void> {
  const email = normaliseEmail(emailInput);
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) return;
  const token = await createToken("reset-password", user.id);
  await sendEmail({
    to: email,
    subject: "Reset your Koteme password",
    text: `Hello ${user.name},\n\nReset your password here:\n${appUrl(`/reset-password?token=${token}`)}\n\nThis link works once and expires in 1 hour. If you did not ask for this, ignore this email.`,
  });
}

export async function resetPassword(rawToken: string, newPassword: string): Promise<{ ok: boolean; error?: string }> {
  if (newPassword.length < MIN_PASSWORD_LENGTH) {
    return { ok: false, error: `Use at least ${MIN_PASSWORD_LENGTH} characters` };
  }
  if (newPassword.length > MAX_PASSWORD_LENGTH) {
    return { ok: false, error: `Use at most ${MAX_PASSWORD_LENGTH} characters` };
  }
  const userId = await consumeToken("reset-password", rawToken);
  if (!userId) return { ok: false, error: "This link is invalid or has expired." };
  const passwordHash = await hashPassword(newPassword);
  await prisma.user.update({
    where: { id: userId },
    data: {
      passwordHash,
      legacyPasswordWrapped: null,
      // The reset link proves the inbox, so the email counts as verified.
      emailVerified: new Date(),
      // Ends every existing session (JWTs carry the old version).
      sessionVersion: { increment: 1 },
    },
  });
  await activateOwnedUnits(userId);
  return { ok: true };
}

async function activateOwnedUnits(userId: string) {
  const owned = await prisma.membership.findMany({ where: { userId, role: "OWNER" }, select: { organizationId: true } });
  await prisma.organization.updateMany({
    where: { id: { in: owned.map((m) => m.organizationId) }, status: "PENDING_VERIFICATION" },
    data: { status: "ACTIVE" },
  });
}

/** "Sign out everywhere": every JWT issued before this call stops working. */
export async function revokeAllSessions(userId: string): Promise<void> {
  await prisma.user.update({ where: { id: userId }, data: { sessionVersion: { increment: 1 } } });
}
