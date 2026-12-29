import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { setMxResolverForTests } from "@/lib/auth/email-domain";
import { md5Hex, wrapLegacyMd5 } from "@/lib/auth/password";
import { createToken } from "@/lib/auth/tokens";
import { authenticateWithPassword, resetPassword } from "@/modules/accounts/accounts";
import { completeOnboarding } from "@/modules/accounts/google";
import { releaseStaff, removeBusiness, restoreBusiness, verifyUser } from "@/modules/admin/businesses";
import { markSpam } from "@/modules/admin/service";
import { acceptInvite, addStaff, createInvite, type Owner } from "@/modules/staff/service";
import { resetDb } from "../helpers";

const sent: { to: string; text: string }[] = [];
vi.mock("@/lib/notify/email", () => ({ sendEmail: async (e: { to: string; text: string }) => void sent.push(e) }));

const session = vi.hoisted(() => ({ current: null as null | { user: { id: string }; sv: number } }));
vi.mock("@/lib/auth/auth", () => ({ auth: async () => session.current }));
vi.mock("react", async (original) => ({ ...(await original<typeof import("react")>()), cache: (f: unknown) => f }));
const { getCurrentUser } = await import("@/lib/auth/session");

const EMAIL = "ravi@printshop.in";
const OWNER_CHOSEN = "first password 1";
const OWN = "my own password 2";
const NEW_UNIT = { unitName: "Ravi Prints", phone: "9876543210", city: "", state: "" };
let sa: { userId: string; platformRole: string };
let owner: Owner;
let other: Owner;

async function unit(name: string, email: string): Promise<Owner> {
  const plan = await prisma.plan.upsert({ where: { code: "p2" }, update: {}, create: { code: "p2", name: "P2", priceInr: new Prisma.Decimal(0), periodDays: 30, creditsPerMonth: 20, maxStaff: 2 } });
  const org = await prisma.organization.create({ data: { name, planId: plan.id, status: "ACTIVE" } });
  const u = await prisma.user.create({ data: { email, name: "Owner", emailVerified: new Date() } });
  await prisma.membership.create({ data: { userId: u.id, organizationId: org.id, role: "OWNER" } });
  return { userId: u.id, organizationId: org.id, role: "OWNER" };
}
const ravi = () => prisma.user.findUniqueOrThrow({ where: { email: EMAIL }, include: { memberships: true } });
const login = (password: string) => authenticateWithPassword(EMAIL, password);
const lastInvite = () => sent.at(-1)!.text.match(/\/invite\/(\S+)/)![1];
const addRavi = () => addStaff(owner, { name: "Ravi", email: EMAIL, phone: "", password: OWNER_CHOSEN });
async function inviteRavi() {
  await createInvite(owner, EMAIL);
  await acceptInvite(lastInvite(), { newAccount: { name: "Ravi", password: OWN } });
}
const release = async () => releaseStaff(sa, owner.organizationId, (await ravi()).memberships[0].id);

beforeEach(async () => {
  await resetDb();
  sent.length = 0;
  setMxResolverForTests(async () => [{ exchange: "mx.printshop.in" }]);
  const admin = await prisma.user.create({ data: { name: "Super", email: "sa@koteme.in", platformRole: "SUPERADMIN", emailVerified: new Date() } });
  sa = { userId: admin.id, platformRole: "SUPERADMIN" };
  owner = await unit("Asha Offset", "owner@printshop.in");
  other = await unit("Bina Offset", "bina@printshop.in");
});

describe("superadmin releases a staff member", () => {
  it("frees an invited person of a removed unit: they log in and create their own unit", async () => {
    await inviteRavi();
    await removeBusiness(sa, owner.organizationId, "owner@printshop.in");
    expect(await login(OWN)).toEqual({ ok: false, reason: "disabled" });

    expect(await release()).toEqual({ name: "Ravi", needsPassword: false, free: true, otherUnits: 0 });
    expect(await login(OWN)).toMatchObject({ ok: true });
    const u = await ravi();
    expect(await completeOnboarding(u.id, NEW_UNIT)).toMatchObject({ ok: true });
    expect((await ravi()).memberships).toMatchObject([{ role: "OWNER" }]);
  });

  it("lets a person from a spam unit accept another unit's invite", async () => {
    await inviteRavi();
    await markSpam(sa, [owner.organizationId]);
    const u = await ravi();
    await createInvite(other, EMAIL);
    const accept = () => acceptInvite(lastInvite(), { session: { userId: u.id, email: EMAIL } });
    await expect(accept()).rejects.toThrow(/already belongs/);
    await release();
    await accept();
    expect((await ravi()).memberships).toMatchObject([{ organizationId: other.organizationId, role: "STAFF" }]);
  });

  it("never revives a password the owner chose; the person's own reset works", async () => {
    await addRavi();
    await removeBusiness(sa, owner.organizationId, "owner@printshop.in");
    expect(await release()).toEqual({ name: "Ravi", needsPassword: true, free: true, otherUnits: 0 });
    const u = await ravi();
    expect(await login(OWNER_CHOSEN)).toEqual({ ok: false, reason: "unverified" });
    await expect(verifyUser(sa, u.id)).rejects.toThrow(/added by their unit/);

    await resetPassword(await createToken("reset-password", u.id), OWN);
    expect((await login(OWNER_CHOSEN)).ok).toBe(false);
    expect((await login(OWN)).ok).toBe(true);
    expect(await completeOnboarding(u.id, NEW_UNIT)).toMatchObject({ ok: true });
  });

  it.each(["never logged in here", "logged in here"])("clears an imported staff member's password, which their old owner typed (%s)", async (state) => {
    const legacyPasswordWrapped = await wrapLegacyMd5(md5Hex("old secret 1"));
    const { id } = await prisma.user.create({ data: { email: EMAIL, name: "Ravi", legacySource: "staff", legacyPasswordWrapped, emailVerified: new Date(), onboardedAt: new Date() } });
    await prisma.membership.create({ data: { userId: id, organizationId: owner.organizationId, role: "STAFF" } });
    if (state === "logged in here") expect((await login("old secret 1")).ok).toBe(true);
    expect(await release()).toEqual({ name: "Ravi", needsPassword: true, free: true, otherUnits: 0 });
    expect(await login("old secret 1")).toEqual({ ok: false, reason: "invalid" });
    await resetPassword(await createToken("reset-password", id), OWN);
    expect((await login(OWN)).ok).toBe(true);
    expect(await completeOnboarding(id, NEW_UNIT)).toMatchObject({ ok: true });
  });

  it("ends their sessions at once, also in an active unit", async () => {
    await inviteRavi();
    const u = await ravi();
    session.current = { user: { id: u.id }, sv: u.sessionVersion };
    expect((await getCurrentUser())?.id).toBe(u.id);
    await release();
    expect(await getCurrentUser()).toBeNull();
  });

  it("restoring the unit does not bring them back, and the owner can log in again", async () => {
    await inviteRavi();
    await removeBusiness(sa, owner.organizationId, "owner@printshop.in");
    await release();
    await restoreBusiness(sa, owner.organizationId);
    expect((await ravi()).memberships).toEqual([]);
    expect(await prisma.membership.count({ where: { organizationId: owner.organizationId, role: "OWNER" } })).toBe(1);
  });
});

describe("refused releases change nothing", () => {
  it("only a superadmin; only staff; only of that unit; not the archive; not twice", async () => {
    await inviteRavi();
    const id = (await ravi()).memberships[0].id;
    const before = await ravi();
    await expect(releaseStaff({ ...sa, platformRole: "ADMIN" }, owner.organizationId, id)).rejects.toThrow("Superadmin only.");
    await expect(releaseStaff(sa, other.organizationId, id)).rejects.toThrow("Staff member not found.");
    const own = await prisma.membership.findFirstOrThrow({ where: { userId: owner.userId } });
    await expect(releaseStaff(sa, owner.organizationId, own.id)).rejects.toThrow("Staff member not found.");
    await prisma.organization.update({ where: { id: owner.organizationId }, data: { isArchive: true } });
    await expect(releaseStaff(sa, owner.organizationId, id)).rejects.toThrow("Staff member not found.");
    expect(await ravi()).toEqual(before);
    expect(await prisma.membership.count()).toBe(3);

    await prisma.organization.update({ where: { id: owner.organizationId }, data: { isArchive: false } });
    const both = await Promise.allSettled([releaseStaff(sa, owner.organizationId, id), releaseStaff(sa, owner.organizationId, id)]);
    expect(both.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((await ravi()).sessionVersion).toBe(before.sessionVersion + 1);
  });

  it("keeps onboardedAt for someone who still belongs to another unit, and for platform admins", async () => {
    await inviteRavi();
    const u = await ravi();
    const second = await prisma.membership.create({ data: { userId: u.id, organizationId: other.organizationId, role: "STAFF" } });
    expect(await releaseStaff(sa, owner.organizationId, u.memberships[0].id)).toMatchObject({ free: false, otherUnits: 1 });
    expect((await ravi()).onboardedAt).not.toBeNull();
    await prisma.user.update({ where: { id: u.id }, data: { platformRole: "ADMIN" } });
    expect(await releaseStaff(sa, other.organizationId, second.id)).toMatchObject({ free: false, otherUnits: 0 });
    expect((await ravi()).onboardedAt).not.toBeNull();
  });
});
