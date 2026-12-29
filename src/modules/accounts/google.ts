import { Prisma } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { isSameEmail, normaliseEmail } from "@/lib/auth/email";
import { checkSignupEmailDomain } from "@/lib/auth/email-domain";
import { sendEmail } from "@/lib/notify/email";
import { startCreditPeriod } from "./accounts";
import { isDisabledUser, notifyDisabledAttempt } from "./disabled";

// Google sign-in / sign-up — docs/architecture/11-authentication.md

export type GoogleProfile = { sub: string; email?: string | null; emailVerified?: boolean | null; name?: string | null; image?: string | null };

/** `code` goes into /login?error=<code> (see LOGIN_ERRORS in the login page). */
export type GoogleResult =
  | { ok: true; user: { id: string; email: string; name: string; sessionVersion: number }; isNew: boolean }
  | { ok: false; code: "google_unverified" | "google_disabled" | "google_closed" | "google_domain" | "google_admin" | "google_merge" | "account_disabled" };

/** The "Continue with Google" button shows only when the server has credentials AND the superadmin toggle is not off. */
export async function isGoogleEnabled(): Promise<boolean> {
  if (!process.env.AUTH_GOOGLE_ID || !process.env.AUTH_GOOGLE_SECRET) return false;
  const setting = await prisma.platformSetting.findUnique({ where: { key: "auth.google" } });
  return !(setting && setting.value === false);
}

async function activateOwnedUnits(userId: string) {
  const owned = await prisma.membership.findMany({ where: { userId, role: "OWNER" }, select: { organizationId: true } });
  await prisma.organization.updateMany({
    where: { id: { in: owned.map((m) => m.organizationId) }, status: "PENDING_VERIFICATION" },
    data: { status: "ACTIVE" },
  });
}

/**
 * Decides who a verified Google identity is. Never trusts anything but the ID-token claims Auth.js
 * already verified (issuer, audience, state, PKCE).
 */
/** Every business of this user was removed: no sign-in, the admins are told. */
async function disabled(userId: string, email: string): Promise<boolean> {
  if (!(await isDisabledUser(userId))) return false;
  void notifyDisabledAttempt("google", userId, email);
  return true;
}

export async function resolveGoogleSignIn(profile: GoogleProfile): Promise<GoogleResult> {
  if (!profile.sub || !profile.email || profile.emailVerified !== true) return { ok: false, code: "google_unverified" };
  if (!(await isGoogleEnabled())) return { ok: false, code: "google_disabled" };
  const email = normaliseEmail(profile.email);

  // 1. Already linked: log in.
  const linked = await prisma.account.findUnique({
    where: { provider_providerAccountId: { provider: "google", providerAccountId: profile.sub } },
    include: { user: true },
  });
  if (linked) {
    // Admins sign in with email + password only (there is no profile page to link Google deliberately yet).
    if (linked.user.platformRole !== "NONE") return { ok: false, code: "google_admin" };
    if (await disabled(linked.user.id, email)) return { ok: false, code: "account_disabled" };
    return linked.user.needsMerge ? { ok: false, code: "google_merge" } : sessionFor(linked.user, false);
  }

  // 2. Known email, no Google link yet.
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    if (!isSameEmail(existing.email, email)) return { ok: false, code: "google_domain" };
    if (existing.platformRole !== "NONE") return { ok: false, code: "google_admin" };
    // Before linkExisting, which writes (session bump, password clear, unit activation).
    if (await disabled(existing.id, email)) return { ok: false, code: "account_disabled" };
    if (existing.needsMerge) return { ok: false, code: "google_merge" };
    return linkExisting(existing, profile);
  }

  // 3. New person: same rules as email sign-up (open, real domain), minus the password.
  const open = await prisma.platformSetting.findUnique({ where: { key: "signup.open" } });
  if (open && open.value === false) return { ok: false, code: "google_closed" };
  const blocked = await prisma.platformSetting.findUnique({ where: { key: "signup.blockedDomains" } });
  const domain = await checkSignupEmailDomain(email, Array.isArray(blocked?.value) ? (blocked.value as string[]) : []);
  if (!domain.ok) return { ok: false, code: "google_domain" };

  try {
    const user = await prisma.user.create({
      data: {
        email,
        name: displayName(profile, email),
        image: profile.image ?? null,
        emailVerified: new Date(),
        accounts: { create: { type: "oidc", provider: "google", providerAccountId: profile.sub } },
      },
    });
    return sessionFor(user, true);
  } catch (error) {
    // Two first sign-ins racing (double click, two tabs): the loser re-reads the winner's rows.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return resolveGoogleSignIn(profile);
    throw error;
  }
}

function displayName(profile: GoogleProfile, email: string) {
  return (profile.name?.trim() || email.split("@")[0] || "Koteme user").slice(0, 100);
}

function sessionFor(user: { id: string; email: string | null; name: string; sessionVersion: number }, isNew: boolean): GoogleResult {
  return { ok: true, isNew, user: { id: user.id, email: user.email ?? "", name: user.name, sessionVersion: user.sessionVersion } };
}

/**
 * Email matches a normal user with no Google link. Google just proved the inbox is theirs:
 * - email already verified in Koteme: link, end every other session, tell them by email.
 * - not verified (unconfirmed sign-up or a legacy import): take over the row. Clear the password so
 *   a pre-registration attacker's password stops working, and end their sessions.
 */
async function linkExisting(user: { id: string; email: string | null; name: string; emailVerified: Date | null; image: string | null }, profile: GoogleProfile): Promise<GoogleResult> {
  const wasVerified = user.emailVerified !== null;
  try {
    const updated = await prisma.user.update({
      where: { id: user.id },
      data: {
        sessionVersion: { increment: 1 },
        image: user.image ?? profile.image ?? null,
        ...(wasVerified ? {} : { emailVerified: new Date(), passwordHash: null, legacyPasswordWrapped: null }),
        accounts: { create: { type: "oidc", provider: "google", providerAccountId: profile.sub } },
      },
    });
    if (!wasVerified) await activateOwnedUnits(user.id);
    else if (user.email) {
      await sendEmail({
        to: user.email,
        subject: "Google sign-in was added to your Koteme account",
        text: `Hello ${user.name},\n\nGoogle sign-in was just added to your Koteme account. You were signed out of your other devices.\nIf this was not you, reset your password right away.`,
      });
    }
    return sessionFor(updated, false);
  } catch (error) {
    // The same Google account got linked a moment ago (parallel request): sign in through that link.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const linked = await prisma.account.findUnique({
        where: { provider_providerAccountId: { provider: "google", providerAccountId: profile.sub } },
        include: { user: true },
      });
      if (linked && linked.userId === user.id) return sessionFor(linked.user, false);
    }
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Onboarding: a person without a unit (Google sign-up) creates their printing unit
// ---------------------------------------------------------------------------

export const onboardingSchema = z.object({
  unitName: z.string().trim().min(2, "Enter your business name").max(120),
  phone: z.string().trim().regex(/^\+?[0-9 ]{8,16}$/, "Enter a valid phone number"),
  city: z.string().trim().max(60).optional().or(z.literal("")),
  state: z.string().trim().max(60).optional().or(z.literal("")),
});

export type OnboardingResult = { ok: true; organizationId: string } | { ok: false; error: string } | { ok: false; alreadyDone: true };

/** Exactly one unit per person: the user row is locked, so a second tab waits, sees `onboardedAt` and stops. */
export async function completeOnboarding(userId: string, input: unknown): Promise<OnboardingResult> {
  const parsed = onboardingSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid input" };
  const data = parsed.data;
  const freePlan = await prisma.plan.findFirst({ where: { isDefault: true, active: true } });
  if (!freePlan) throw new Error("No default plan configured: run the seed");

  return prisma.$transaction(async (tx): Promise<OnboardingResult> => {
    await tx.$queryRaw`SELECT id FROM User WHERE id = ${userId} FOR UPDATE`;
    const user = await tx.user.findUnique({ where: { id: userId }, select: { onboardedAt: true, platformRole: true, emailVerified: true } });
    if (!user || user.platformRole !== "NONE") return { ok: false, error: "This account cannot create a printing unit." };
    const hasUnit = await tx.membership.findFirst({ where: { userId } });
    if (user.onboardedAt || hasUnit) return { ok: false, alreadyDone: true };

    const now = new Date();
    const org = await tx.organization.create({
      data: {
        name: data.unitName,
        city: data.city || null,
        state: data.state || null,
        status: user.emailVerified ? "ACTIVE" : "PENDING_VERIFICATION",
        slug: `${data.unitName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "unit"}-${randomBytes(3).toString("hex")}`,
        planId: freePlan.id,
      },
    });
    await tx.membership.create({ data: { userId, organizationId: org.id, role: "OWNER" } });
    await startCreditPeriod(tx, org.id, freePlan.creditsPerMonth, now);
    await tx.user.update({ where: { id: userId }, data: { phone: data.phone, onboardedAt: now } });
    return { ok: true, organizationId: org.id };
  });
}
