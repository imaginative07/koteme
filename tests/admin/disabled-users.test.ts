import { beforeEach, describe, expect, it, vi } from "vitest";

const mail = vi.hoisted(() => ({ sent: [] as { to: string; subject: string; text: string }[] }));
vi.mock("@/lib/notify/email", () => ({ sendEmail: vi.fn(async (e: { to: string; subject: string; text: string }) => void mail.sent.push(e)) }));

import { prisma } from "@/lib/db/prisma";
import { hashPassword, md5Hex, wrapLegacyMd5 } from "@/lib/auth/password";
import { resetRateLimits } from "@/lib/rate-limit";
import { authenticateWithPassword, signUp } from "@/modules/accounts/accounts";
import { resolveGoogleSignIn } from "@/modules/accounts/google";
import { isDisabledUser } from "@/modules/accounts/disabled";
import { removeBusiness, restoreBusiness } from "@/modules/admin/businesses";
import { DISABLED_MESSAGE, isDisabled } from "@/modules/admin/org-state";
import { exportUsers, phoneCell, userListWhere } from "@/modules/admin/users-list";
import { resetDb, validSignup } from "../helpers";

const PASSWORD = "correct horse battery";
let sa: { userId: string; platformRole: string };

/** A verified owner of an active unit; returns ids. */
async function owner(email = "owner@printshop.in", over: Record<string, unknown> = {}) {
  const user = await prisma.user.create({ data: { name: "Asha", email, phone: "+91 98765 43210", emailVerified: new Date(), passwordHash: await hashPassword(PASSWORD), ...over } });
  const plan = await prisma.plan.findFirstOrThrow({ where: { isDefault: true } });
  const org = await prisma.organization.create({ data: { name: `Unit of ${email}`, slug: `u-${user.id}`, status: "ACTIVE", planId: plan.id } });
  await prisma.membership.create({ data: { userId: user.id, organizationId: org.id, role: "OWNER" } });
  return { userId: user.id, orgId: org.id };
}
const remove = async (orgId: string) => {
  const org = await prisma.organization.findUniqueOrThrow({ where: { id: orgId }, include: { members: { include: { user: true } } } });
  await removeBusiness(sa, orgId, org.members.find((m) => m.role === "OWNER")!.user.email!);
};
const notices = () => mail.sent.filter((m) => m.subject.startsWith("Koteme: a disabled user"));
const settle = () => new Promise((r) => setTimeout(r, 50)); // notifications are fire-and-forget

beforeEach(async () => {
  await resetDb();
  resetRateLimits();
  mail.sent = [];
  sa = { userId: (await prisma.user.create({ data: { name: "Super", email: "sa@koteme.in", platformRole: "SUPERADMIN", emailVerified: new Date() } })).id, platformRole: "SUPERADMIN" };
  await prisma.user.create({ data: { name: "Super 2", email: "sa2@koteme.in", platformRole: "SUPERADMIN", emailVerified: new Date() } });
});

describe("who is disabled", () => {
  const org = (status: string, spamAt: Date | null = null, isArchive = false) => ({ organization: { status, spamAt, isArchive } });
  it("only non-admins whose every business was removed", () => {
    expect(isDisabled({ platformRole: "NONE", memberships: [org("SUSPENDED")] })).toBe(true);
    expect(isDisabled({ platformRole: "NONE", memberships: [org("SUSPENDED"), org("ACTIVE")] })).toBe(false);
    expect(isDisabled({ platformRole: "NONE", memberships: [org("SUSPENDED", new Date())] })).toBe(false); // spam keeps /suspended
    expect(isDisabled({ platformRole: "NONE", memberships: [org("SUSPENDED", null, true)] })).toBe(false); // legacy archive unit
    expect(isDisabled({ platformRole: "NONE", memberships: [] })).toBe(false);
    expect(isDisabled({ platformRole: "ADMIN", memberships: [org("SUSPENDED")] })).toBe(false);
  });
});

describe("login and sign-up of a removed business's user", () => {
  it("login: right password → disabled + every superadmin emailed once an hour; wrong password → invalid, no mail", async () => {
    const { userId, orgId } = await owner();
    await remove(orgId);
    expect(await isDisabledUser(userId)).toBe(true);

    expect(await authenticateWithPassword("owner@printshop.in", "wrong password!!")).toEqual({ ok: false, reason: "invalid" });
    await settle();
    expect(notices()).toHaveLength(0);

    expect(await authenticateWithPassword("OWNER@printshop.in", PASSWORD)).toEqual({ ok: false, reason: "disabled" });
    await settle();
    expect(notices().map((m) => m.to).sort()).toEqual(["sa2@koteme.in", "sa@koteme.in"]);
    expect(notices()[0].text).toContain("owner@printshop.in");
    expect(notices()[0].subject).toContain("tried to log in");

    await authenticateWithPassword("owner@printshop.in", PASSWORD);
    await settle();
    expect(notices()).toHaveLength(2); // rate limited: no second round within the hour

    await restoreBusiness(sa, orgId);
    expect(await authenticateWithPassword("owner@printshop.in", PASSWORD)).toMatchObject({ ok: true });
  });

  it("a disabled legacy user is refused before the password rehash (no writes, no confirmation mail)", async () => {
    const wrapped = await wrapLegacyMd5(md5Hex("old secret 1"));
    const { userId, orgId } = await owner("legacy@printshop.in", { passwordHash: null, legacyPasswordWrapped: wrapped, emailVerified: null, legacySource: "old" });
    await remove(orgId);
    expect(await authenticateWithPassword("legacy@printshop.in", "old secret 1")).toEqual({ ok: false, reason: "disabled" });
    const u = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(u.passwordHash).toBeNull();
    expect(u.legacyPasswordWrapped).toBe(wrapped);
  });

  it("sign-up with that email: generic 'already exists' (no password given, so nothing revealed); admins told", async () => {
    const { orgId } = await owner();
    await remove(orgId);
    const r = await signUp(validSignup({ email: "owner@printshop.in" }));
    expect(r).toEqual({ ok: false, error: "An account with this email already exists. Log in or reset your password." });
    await settle();
    expect(notices()).toHaveLength(2);
    expect(notices()[0].subject).toContain("tried to sign up again");
  });

  it("active users and spam units are unchanged", async () => {
    await owner("live@printshop.in");
    expect(await authenticateWithPassword("live@printshop.in", PASSWORD)).toMatchObject({ ok: true });
    const spam = await owner("spam@printshop.in");
    await prisma.organization.update({ where: { id: spam.orgId }, data: { status: "SUSPENDED", spamAt: new Date() } });
    expect(await authenticateWithPassword("spam@printshop.in", PASSWORD)).toMatchObject({ ok: true }); // then /suspended
    await settle();
    expect(notices()).toHaveLength(0);
  });

  it("Google: refused before linking (no session bump, no Account row), linked or not", async () => {
    process.env.AUTH_GOOGLE_ID = "id";
    process.env.AUTH_GOOGLE_SECRET = "secret";
    const { userId, orgId } = await owner();
    await remove(orgId);
    const before = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const g = { sub: "g-1", email: "owner@printshop.in", emailVerified: true, name: "Asha", image: null };
    expect(await resolveGoogleSignIn(g)).toEqual({ ok: false, code: "account_disabled" });
    const after = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(after.sessionVersion).toBe(before.sessionVersion);
    expect(await prisma.account.count()).toBe(0);

    await prisma.account.create({ data: { userId, type: "oidc", provider: "google", providerAccountId: "g-1" } });
    expect(await resolveGoogleSignIn(g)).toEqual({ ok: false, code: "account_disabled" });
    await settle();
    expect(notices()[0].subject).toContain("with Google");
  });

  it("the message is the owner's wording", () => {
    expect(DISABLED_MESSAGE).toBe("Your account is disabled. Contact admin at hello@koteme.com.");
  });
});

describe("users list: Active tab and Excel export", () => {
  it("Active users = can log in now in a live business; export follows the same filter", async () => {
    await owner("live@printshop.in");
    const gone = await owner("gone@printshop.in");
    await remove(gone.orgId);
    await owner("oldapp@printshop.in", { passwordHash: null, legacyPasswordWrapped: "x", emailVerified: null, legacySource: "users" }); // never logged in here
    await owner("migrated@printshop.in", { emailVerified: null, legacySource: "users" }); // old-app user who has logged in here
    await owner("unconfirmed@printshop.in", { emailVerified: null }); // new sign-up, email not confirmed
    const google = await owner("google@printshop.in", { passwordHash: null });
    await prisma.account.create({ data: { userId: google.userId, type: "oidc", provider: "google", providerAccountId: "g-9" } });
    const active = await prisma.user.findMany({ where: userListWhere("active", ""), select: { email: true } });
    expect(active.map((u) => u.email).sort()).toEqual(["google@printshop.in", "live@printshop.in", "migrated@printshop.in"]);

    const all = await exportUsers(undefined, "");
    expect(all.count).toBe(8); // 2 superadmins + 6 owners
    expect(all.csv.startsWith("﻿Name,Email,Phone,Role,Units,Account,Joined\r\n")).toBe(true);
    expect(all.csv).toContain('gone@printshop.in,"=""+91 98765 43210""",Unit member,Owner of Unit of gone@printshop.in,Disabled (business removed)');

    const onlyActive = await exportUsers("active", "live");
    expect(onlyActive.count).toBe(1);
  });

  it("phones stay text in Excel; anything odd falls back to the formula-safe cell", () => {
    expect(phoneCell("+91 98765 43210")).toBe('"=""+91 98765 43210"""');
    expect(phoneCell("9876543210")).toBe('"=""9876543210"""');
    expect(phoneCell(null)).toBe("");
    expect(phoneCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
  });
});
