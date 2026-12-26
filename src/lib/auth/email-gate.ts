import { prisma } from "@/lib/db/prisma";

/**
 * May this account be used although its email was never confirmed?
 * - Accounts imported from the old app: yes, they had access there.
 * - Staff added directly by a unit owner (no invite link): yes, but only while they are staff. The
 *   owner vouches for them. The email stays unconfirmed on purpose: whoever really owns the inbox
 *   replaces the owner-chosen password through Google or a reset, and removing the person from the
 *   unit makes that password useless.
 * - Email sign-ups (always OWNER of their unit): no, they must confirm first.
 */
export async function mayUseUnconfirmed(user: { id: string; legacySource: string | null }): Promise<boolean> {
  if (user.legacySource !== null) return true;
  return (await prisma.membership.count({ where: { userId: user.id, role: "STAFF" } })) > 0;
}

/**
 * True for staff added directly whose owner-chosen password was never replaced, also after they left
 * the unit (sign-ups and invites set onboardedAt, addStaff does not; a unit owner is never one). Confirming such an email any other way than a reset or Google
 * would keep a password the owner knows alive after the person leaves the unit.
 */
export async function hasOwnerChosenPassword(user: { id: string; passwordHash: string | null; emailVerified: Date | null; legacySource: string | null; onboardedAt: Date | null }): Promise<boolean> {
  if (!user.passwordHash || user.emailVerified || user.legacySource !== null || user.onboardedAt !== null) return false;
  return (await prisma.membership.count({ where: { userId: user.id, role: "OWNER" } })) === 0;
}
