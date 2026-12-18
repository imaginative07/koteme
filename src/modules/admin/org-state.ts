// Business (organization) states set by the superadmin. No imports: login code and admin code both use it.

/** "Removed" by the superadmin (restorable): SUSPENDED with no spam mark. The legacy archive unit is
 * also SUSPENDED with no spamAt, so it is excluded explicitly. */
export const REMOVED = { status: "SUSPENDED" as const, spamAt: null, isArchive: false };
export const isRemoved = (o: { status: string; spamAt: Date | null; isArchive: boolean }) => o.status === "SUSPENDED" && o.spamAt === null && !o.isArchive;

type Member = { platformRole: string; memberships: { organization: { status: string; spamAt: Date | null; isArchive: boolean } }[] };

/** A disabled user: not an admin, has at least one business, and every one of them was removed. */
export function isDisabled(u: Member): boolean {
  return u.platformRole === "NONE" && u.memberships.length > 0 && u.memberships.every((m) => isRemoved(m.organization));
}

/** What a disabled user sees on sign-up and log in (owner wording). */
export const DISABLED_MESSAGE = "Your account is disabled. Contact admin at hello@koteme.com.";
