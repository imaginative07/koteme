import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { setMxResolverForTests } from "@/lib/auth/email-domain";
import { BASELINE } from "@/lib/auth/permissions";
import { authenticateWithPassword, requestPasswordReset, resendVerification, resetPassword } from "@/modules/accounts/accounts";
import { resolveGoogleSignIn } from "@/modules/accounts/google";
import { verifyUser } from "@/modules/admin/businesses";
import { ACTIVE_MEMBER } from "@/modules/admin/users-list";
import { StaffInputError, addStaff, createInvite, removeStaff, type Owner } from "@/modules/staff/service";
import { resetDb } from "../helpers";

const sent: { to: string; text: string }[] = [];
let mail: () => Promise<void> = async () => {};
vi.mock("@/lib/notify/email", () => ({ sendEmail: (e: { to: string; text: string }) => (sent.push(e), mail()) }));

const session = vi.hoisted(() => ({ current: null as null | { user: { id: string }; sv: number } }));
vi.mock("@/lib/auth/auth", () => ({ auth: async () => session.current }));
vi.mock("react", async (original) => ({ ...(await original<typeof import("react")>()), cache: (f: unknown) => f }));
const { getCurrentUser } = await import("@/lib/auth/session");

const PASSWORD = "first password 1";
const ravi = { name: "Ravi", email: " Ravi@PrintShop.in ", phone: "9876543210", password: PASSWORD };
const EMAIL = "ravi@printshop.in";
const login = () => authenticateWithPassword(EMAIL, PASSWORD);
const fieldsOf = (p: Promise<unknown>) => p.then(() => null, (e) => (e instanceof StaffInputError ? e.fields : Promise.reject(e)));
const findRavi = () => prisma.user.findUniqueOrThrow({ where: { email: EMAIL }, include: { memberships: true } });

let owner: Owner;

beforeEach(async () => {
  await resetDb();
  sent.length = 0;
  mail = async () => {};
  setMxResolverForTests(async () => [{ exchange: "mx.printshop.in" }]);
  const plan = await prisma.plan.create({ data: { code: "p2", name: "P2", priceInr: new Prisma.Decimal(0), periodDays: 30, creditsPerMonth: 20, maxStaff: 2 } });
  const org = await prisma.organization.create({ data: { name: "Asha Offset", planId: plan.id, status: "ACTIVE" } });
  const u = await prisma.user.create({ data: { email: "owner@printshop.in", name: "Owner", emailVerified: new Date() } });
  await prisma.membership.create({ data: { userId: u.id, organizationId: org.id, role: "OWNER" } });
  owner = { userId: u.id, organizationId: org.id, role: "OWNER" };
});

afterEach(() => vi.unstubAllEnvs());

describe("adding staff directly", () => {
  it("creates a staff login that works at once, with the usual starting permissions", async () => {
    await addStaff(owner, ravi);
    const u = await findRavi();
    expect(u).toMatchObject({ name: "Ravi", phone: "9876543210", emailVerified: null, platformRole: "NONE" });
    expect(u.memberships).toMatchObject([{ organizationId: owner.organizationId, role: "STAFF", permissions: BASELINE }]);
    expect((await login()).ok).toBe(true);
    session.current = { user: { id: u.id }, sv: u.sessionVersion };
    expect((await getCurrentUser())?.id).toBe(u.id);
    expect(await prisma.user.count({ where: { ...ACTIVE_MEMBER, id: u.id } })).toBe(1);
  });

  it("tells the person by email without the password, and does not wait for the mail server", async () => {
    mail = () => new Promise(() => {});
    await addStaff(owner, ravi);
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe(EMAIL);
    expect(sent[0].text).toContain("/forgot-password");
    expect(sent[0].text).not.toContain(PASSWORD);
  });

  it("names every wrong field and saves nothing", async () => {
    const fields = await fieldsOf(addStaff(owner, { name: "R", email: "nope", phone: "12", password: "short" }));
    expect(Object.keys(fields!).sort()).toEqual(["email", "name", "password", "phone"]);
    expect(await fieldsOf(addStaff(owner, { ...ravi, email: "ravi@mailinator.com" }))).toHaveProperty("email");
    expect(await prisma.user.count()).toBe(1);
    await addStaff(owner, { ...ravi, phone: "" });
    expect((await findRavi()).phone).toBeNull();
  });

  it("never touches an existing account", async () => {
    await prisma.user.create({ data: { email: EMAIL, name: "Known", passwordHash: "keep-me", emailVerified: new Date() } });
    expect((await fieldsOf(addStaff(owner, ravi)))?.email).toMatch(/invite/);
    const u = await findRavi();
    expect(u).toMatchObject({ name: "Known", passwordHash: "keep-me" });
    expect(u.memberships).toHaveLength(0);
  });

  it("only the owner can add staff", async () => {
    await expect(addStaff({ ...owner, role: "STAFF" }, ravi)).rejects.toThrow(/owner/);
    expect(await prisma.user.count()).toBe(1);
  });

  it("respects the plan's seats, also when two are added at once, and replaces a pending invite", async () => {
    await createInvite(owner, EMAIL);
    await createInvite(owner, "other@printshop.in");
    await addStaff(owner, ravi); // both seats held by invites; Ravi's own invite makes room
    expect(await prisma.invite.count()).toBe(1);
    await prisma.invite.deleteMany();
    const r = await Promise.allSettled(["a", "b"].map((n) => addStaff(owner, { ...ravi, email: `${n}@printshop.in` })));
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    await expect(addStaff(owner, { ...ravi, email: "c@printshop.in" })).rejects.toThrow(/seats are in use/);
  });

  it("the same email added twice at once creates one account", async () => {
    const r = await Promise.allSettled([addStaff(owner, ravi), addStaff(owner, ravi)]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(await prisma.membership.count({ where: { role: "STAFF" } })).toBe(1);
  });
});

describe("the password the owner chose", () => {
  it("stops working once the person is removed", async () => {
    await addStaff(owner, ravi);
    const u = await findRavi();
    await removeStaff(owner, u.memberships[0].id);
    expect(await login()).toEqual({ ok: false, reason: "unverified" });
    session.current = { user: { id: u.id }, sv: u.sessionVersion + 1 };
    expect(await getCurrentUser()).toBeNull();
  });

  it("cannot be made permanent by confirming the email without a new password", async () => {
    await addStaff(owner, ravi);
    sent.length = 0;
    await resendVerification(EMAIL);
    expect(sent).toHaveLength(0);
    await expect(verifyUser({ userId: owner.userId, platformRole: "SUPERADMIN" }, (await findRavi()).id)).rejects.toThrow(/added by their unit/);
    expect((await findRavi()).emailVerified).toBeNull();
  });

  it("is replaced by a password reset, which also confirms the email", async () => {
    await addStaff(owner, ravi);
    await requestPasswordReset(EMAIL);
    const token = sent.at(-1)!.text.match(/token=([^\s]+)/)![1];
    expect((await resetPassword(decodeURIComponent(token), "their own password")).ok).toBe(true);
    expect((await login()).ok).toBe(false);
    expect((await authenticateWithPassword(EMAIL, "their own password")).ok).toBe(true);
    expect((await findRavi()).emailVerified).not.toBeNull();
  });

  it("is cleared when the real inbox holder signs in with Google", async () => {
    vi.stubEnv("AUTH_GOOGLE_ID", "id");
    vi.stubEnv("AUTH_GOOGLE_SECRET", "secret");
    await addStaff(owner, ravi);
    expect(await resolveGoogleSignIn({ sub: "g-1", email: EMAIL, emailVerified: true, name: "Ravi" })).toMatchObject({ ok: true });
    expect(await findRavi()).toMatchObject({ passwordHash: null });
    expect((await login()).ok).toBe(false);
  });

  it("an unconfirmed sign-up (unit owner) still cannot log in", async () => {
    await addStaff(owner, ravi);
    await prisma.membership.updateMany({ where: { userId: (await findRavi()).id }, data: { role: "OWNER" } });
    expect(await login()).toEqual({ ok: false, reason: "unverified" });
  });
});
