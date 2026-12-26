import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { csvCell } from "@/modules/inventory/reports";
import { isDisabled } from "./org-state";

export { isDisabled };

/** Tabs on /admin/users, in order. "active" sits before "All" (owner request). */
export const USER_TABS = [["active", "Active users"], ["", "All"], ["admins", "Admins"], ["unverified", "Email not confirmed"], ["not-migrated", "Old app, not logged in yet"]] as const;

/**
 * An active user can log in now (owner decision): member of a live business (ACTIVE, not spam), with a
 * new-app password or a linked Google account, and a confirmed email (imported old-app accounts never
 * had one; they count once they have logged in here, which sets passwordHash). Staff added directly by
 * their owner may log in unconfirmed (src/lib/auth/email-gate.ts), so they count too.
 */
export const ACTIVE_MEMBER: Prisma.UserWhereInput = {
  memberships: { some: { organization: { status: "ACTIVE", spamAt: null } } },
  AND: [
    { OR: [{ passwordHash: { not: null } }, { accounts: { some: {} } }] },
    { OR: [{ emailVerified: { not: null } }, { legacySource: { not: null } }, { memberships: { some: { role: "STAFF" } } }] },
  ],
};

/** The same filter for the list page and the export, so the file always matches the screen. */
export function userListWhere(show: string | undefined, q: string): Prisma.UserWhereInput {
  const search: Prisma.UserWhereInput = q ? { OR: [{ name: { contains: q } }, { email: { contains: q } }, { phone: { contains: q } }] } : {};
  const tab: Prisma.UserWhereInput =
    show === "active" ? ACTIVE_MEMBER
    : show === "unverified" ? { emailVerified: null }
    : show === "not-migrated" ? { passwordHash: null, legacyPasswordWrapped: { not: null } }
    : show === "admins" ? { platformRole: { not: "NONE" } }
    : {};
  return { ...search, ...tab };
}

export const userListSelect = {
  id: true, name: true, email: true, phone: true, platformRole: true, emailVerified: true, passwordHash: true, legacyPasswordWrapped: true, legacySource: true, createdAt: true,
  memberships: { select: { role: true, organization: { select: { id: true, name: true, status: true, spamAt: true, isArchive: true } } } },
} satisfies Prisma.UserSelect;

const ROLE: Record<string, string> = { SUPERADMIN: "Superadmin", ADMIN: "Admin" };

type Row = Prisma.UserGetPayload<{ select: typeof userListSelect }>;

/** A phone made only of digits, spaces, +, (, ), - is written as ="…" so Excel keeps it as text
 * (no apostrophe, no 9.87E+09, no formula from a leading +). Anything else goes through csvCell. */
export function phoneCell(phone: string | null): string {
  if (!phone) return "";
  return /^[0-9 +()-]{1,30}$/.test(phone) ? `"=""${phone}"""` : csvCell(phone);
}

/** CSV for Excel: one row per user, units joined with "; ". UTF-8 BOM + CRLF (same as other exports). */
export function usersCsv(rows: Row[]): string {
  const day = (d: Date) => d.toISOString().slice(0, 10);
  const head = ["Name", "Email", "Phone", "Role", "Units", "Account", "Joined"].map(csvCell).join(",");
  const lines = rows.map((u) =>
    [
      csvCell(u.name),
      csvCell(u.email ?? ""),
      phoneCell(u.phone),
      csvCell(ROLE[u.platformRole] ?? (u.memberships.length ? "Unit member" : "No unit")),
      csvCell(u.memberships.map((m) => `${m.role === "OWNER" ? "Owner" : "Staff"} of ${m.organization.name}`).join("; ")),
      csvCell([isDisabled(u) ? "Disabled (business removed)" : "", u.emailVerified ? "" : "Email not confirmed", !u.passwordHash && u.legacyPasswordWrapped ? "Old-app login, not used yet" : ""].filter(Boolean).join("; ") || "OK"),
      csvCell(day(u.createdAt)),
    ].join(","),
  );
  return "\uFEFF" + [head, ...lines].join("\r\n") + "\r\n";
}

/** Every user matching the screen's filter (no paging), capped so one click cannot exhaust memory. */
export const EXPORT_MAX = 20_000;
export async function exportUsers(show: string | undefined, q: string): Promise<{ csv: string; count: number; truncated: boolean }> {
  const rows = await prisma.user.findMany({ where: userListWhere(show, q), orderBy: { createdAt: "desc" }, take: EXPORT_MAX + 1, select: userListSelect });
  const truncated = rows.length > EXPORT_MAX;
  const kept = truncated ? rows.slice(0, EXPORT_MAX) : rows;
  return { csv: usersCsv(kept), count: kept.length, truncated };
}
