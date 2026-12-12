import { prisma } from "@/lib/db/prisma";
import { sendEmail } from "@/lib/notify/email";
import { rateLimit } from "@/lib/rate-limit";
import { DISABLED_MESSAGE, isDisabled } from "@/modules/admin/org-state";

// A "disabled" user: every business they belong to was removed by the superadmin (see org-state.ts).
// They cannot log in (password or Google) and every superadmin is told when they try.
// Note: requireTenant uses the first membership, so a legacy multi-unit user with one removed and one
// active unit is not disabled here but still lands on /suspended. New accounts have one unit only.

const memberSelect = { platformRole: true, memberships: { select: { organization: { select: { name: true, status: true, spamAt: true, isArchive: true } } } } } as const;

export async function isDisabledUser(userId: string): Promise<boolean> {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: memberSelect });
  return !!u && isDisabled(u);
}

export type DisabledAttempt = "signup" | "login" | "google";
const LABEL: Record<DisabledAttempt, string> = { signup: "tried to sign up again", login: "tried to log in", google: "tried to log in with Google" };

/**
 * Emails every superadmin that a disabled user tried to get back in. At most one mail per hour per
 * email + kind, and at most 20 per hour overall (sign-up needs no password, so it must not become a
 * way to flood the admins). Never throws: a mail failure must not change what the user sees.
 */
export async function notifyDisabledAttempt(kind: DisabledAttempt, userId: string, email: string): Promise<void> {
  try {
    if (!rateLimit(`disabled-notify:${kind}:${email}`, 1, 60 * 60 * 1000)) return;
    if (!rateLimit("disabled-notify:all", 20, 60 * 60 * 1000)) return;
    const [user, admins] = await Promise.all([
      prisma.user.findUnique({ where: { id: userId }, select: { name: true, ...memberSelect } }),
      prisma.user.findMany({ where: { platformRole: "SUPERADMIN", email: { not: null } }, select: { email: true } }),
    ]);
    const units = user?.memberships.map((m) => m.organization.name).join(", ") || "none";
    const when = new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });
    console.info(`[disabled-attempt] kind=${kind} user=${userId}`);
    for (const admin of admins) {
      if (!admin.email) continue;
      await sendEmail({
        to: admin.email,
        subject: `Koteme: a disabled user ${LABEL[kind]}`,
        text: `A user whose business was removed ${LABEL[kind]}.\n\nName: ${user?.name ?? "-"}\nEmail: ${email}\nBusiness: ${units}\nWhen: ${when} (IST)\n\nThey were shown: "${kind === "signup" ? "An account with this email already exists." : DISABLED_MESSAGE}"\nTo let them back in, restore the business in Admin > Units > Removed.`,
      });
    }
  } catch (error) {
    console.error(`[disabled-attempt] notification failed for user ${userId}:`, error);
  }
}
