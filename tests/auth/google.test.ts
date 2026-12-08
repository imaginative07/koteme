import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { authenticateWithPassword, signUp } from "@/modules/accounts/accounts";
import { addAdmin } from "@/modules/admin/service";
import { completeOnboarding, resolveGoogleSignIn } from "@/modules/accounts/google";
import { resetDb, validSignup } from "../helpers";

const sent: { to: string; text: string }[] = [];
vi.mock("@/lib/notify/email", () => ({ sendEmail: async (e: { to: string; text: string }) => void sent.push(e) }));

const g = (over: Record<string, unknown> = {}) => ({ sub: "google-sub-1", email: "new@printshop.in", emailVerified: true, name: "New Owner", image: null, ...over });

beforeEach(async () => {
  await resetDb();
  sent.length = 0;
  process.env.AUTH_GOOGLE_ID = "id";
  process.env.AUTH_GOOGLE_SECRET = "secret";
});

describe("Google sign-up and login", () => {
  it("creates a verified user without a password or unit, then logs the same person in again", async () => {
    const first = await resolveGoogleSignIn(g());
    expect(first).toMatchObject({ ok: true, isNew: true });
    if (!first.ok) return;
    const user = await prisma.user.findUniqueOrThrow({ where: { id: first.user.id }, include: { accounts: true, memberships: true } });
    expect(user.emailVerified).not.toBeNull();
    expect(user.passwordHash).toBeNull();
    expect(user.onboardedAt).toBeNull();
    expect(user.memberships).toHaveLength(0);
    expect(user.accounts).toMatchObject([{ provider: "google", providerAccountId: "google-sub-1" }]);
    const second = await resolveGoogleSignIn(g());
    expect(second).toMatchObject({ ok: true, isNew: false, user: { id: first.user.id } });
    expect(await prisma.user.count()).toBe(1);
  });

  it("rejects an email Google has not verified, and a missing email", async () => {
    expect(await resolveGoogleSignIn(g({ emailVerified: false }))).toEqual({ ok: false, code: "google_unverified" });
    expect(await resolveGoogleSignIn(g({ emailVerified: undefined }))).toEqual({ ok: false, code: "google_unverified" });
    expect(await resolveGoogleSignIn(g({ email: null }))).toEqual({ ok: false, code: "google_unverified" });
    expect(await prisma.user.count()).toBe(0);
  });

  it("is off when the superadmin toggle is off or credentials are missing", async () => {
    await prisma.platformSetting.create({ data: { key: "auth.google", value: false } });
    expect(await resolveGoogleSignIn(g())).toEqual({ ok: false, code: "google_disabled" });
    await prisma.platformSetting.delete({ where: { key: "auth.google" } });
    delete process.env.AUTH_GOOGLE_ID;
    expect(await resolveGoogleSignIn(g())).toEqual({ ok: false, code: "google_disabled" });
  });

  it("follows the sign-up rules: closed sign-up and blocked domains stop new people only", async () => {
    await prisma.platformSetting.create({ data: { key: "signup.open", value: false } });
    expect(await resolveGoogleSignIn(g())).toEqual({ ok: false, code: "google_closed" });
    await prisma.platformSetting.update({ where: { key: "signup.open" }, data: { value: true } });
    expect(await resolveGoogleSignIn(g({ email: "x@nomail.example" }))).toEqual({ ok: false, code: "google_domain" });
  });

  it("links Google to a verified email account, ends other sessions and sends a notice", async () => {
    const r = await signUp(validSignup({ email: "new@printshop.in" }));
    if (!r.ok) throw new Error("setup");
    await prisma.user.update({ where: { id: r.userId }, data: { emailVerified: new Date() } });
    const before = await prisma.user.findUniqueOrThrow({ where: { id: r.userId } });
    const res = await resolveGoogleSignIn(g());
    expect(res).toMatchObject({ ok: true, isNew: false, user: { id: r.userId, sessionVersion: before.sessionVersion + 1 } });
    const after = await prisma.user.findUniqueOrThrow({ where: { id: r.userId } });
    expect(after.passwordHash).toBe(before.passwordHash); // verified accounts keep their password
    expect(sent.some((m) => m.to === "new@printshop.in" && /Google sign-in was just added/.test(m.text))).toBe(true);
  });

  it("pre-registration attack: unverified password account is taken over, password cleared, sessions ended", async () => {
    const r = await signUp(validSignup({ email: "new@printshop.in", password: "attacker password 123" }));
    if (!r.ok) throw new Error("setup");
    const before = await prisma.user.findUniqueOrThrow({ where: { id: r.userId } });
    expect(before.emailVerified).toBeNull();
    const res = await resolveGoogleSignIn(g());
    expect(res).toMatchObject({ ok: true, user: { id: r.userId, sessionVersion: before.sessionVersion + 1 } });
    const after = await prisma.user.findUniqueOrThrow({ where: { id: r.userId } });
    expect(after.passwordHash).toBeNull();
    expect(after.emailVerified).not.toBeNull();
    expect((await prisma.organization.findFirstOrThrow()).status).toBe("ACTIVE");
    expect(await authenticateWithPassword("new@printshop.in", "attacker password 123")).toMatchObject({ ok: false });
  });

  it("never links platform admins or accounts waiting for a merge", async () => {
    await prisma.user.create({ data: { email: "new@printshop.in", name: "Admin", platformRole: "SUPERADMIN", emailVerified: new Date(), passwordHash: await hashPassword("a long password here") } });
    expect(await resolveGoogleSignIn(g())).toEqual({ ok: false, code: "google_admin" });
    await prisma.user.deleteMany();
    await prisma.user.create({ data: { email: "new@printshop.in", name: "Dup", needsMerge: true } });
    expect(await resolveGoogleSignIn(g())).toEqual({ ok: false, code: "google_merge" });
    expect(await prisma.account.count()).toBe(0);
  });

  it("a Google link on an account that became an admin cannot sign in; promoting deletes the link", async () => {
    const first = await resolveGoogleSignIn(g());
    if (!first.ok) throw new Error("setup");
    await prisma.user.update({ where: { id: first.user.id }, data: { platformRole: "ADMIN" } });
    expect(await resolveGoogleSignIn(g())).toEqual({ ok: false, code: "google_admin" });
    await prisma.user.update({ where: { id: first.user.id }, data: { platformRole: "NONE" } });
    const admin = { userId: "sa", platformRole: "SUPERADMIN" as const };
    await addAdmin(admin, { name: "Ops", email: "new@printshop.in", areas: ["units"] }, (p) => `http://x${p}`);
    expect(await prisma.account.count()).toBe(0);
    expect(await resolveGoogleSignIn(g())).toEqual({ ok: false, code: "google_admin" });
  });

  it("two simultaneous first sign-ins create one user and one link", async () => {
    const results = await Promise.all([resolveGoogleSignIn(g()), resolveGoogleSignIn(g()), resolveGoogleSignIn(g())]);
    expect(results.every((x) => x.ok)).toBe(true);
    expect(await prisma.user.count()).toBe(1);
    expect(await prisma.account.count()).toBe(1);
  });
});

describe("onboarding", () => {
  const unit = { unitName: "Asha Offset Printers", phone: "+91 98765 43210", city: "Pune", state: "Maharashtra" };

  it("creates one Free unit with credits and an OWNER membership, active because Google verified the email", async () => {
    const res = await resolveGoogleSignIn(g());
    if (!res.ok) throw new Error("setup");
    const done = await completeOnboarding(res.user.id, unit);
    expect(done.ok).toBe(true);
    const org = await prisma.organization.findFirstOrThrow({ include: { plan: true } });
    expect(org).toMatchObject({ name: "Asha Offset Printers", status: "ACTIVE", monthlyCredits: 20 });
    expect(org.plan?.code).toBe("free");
    expect(await prisma.membership.findMany({ where: { userId: res.user.id } })).toMatchObject([{ role: "OWNER" }]);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: res.user.id } });
    expect(user.onboardedAt).not.toBeNull();
    expect(user.phone).toBe("+91 98765 43210");
  });

  it("two tabs submitting at once create exactly one unit", async () => {
    const res = await resolveGoogleSignIn(g());
    if (!res.ok) throw new Error("setup");
    const out = await Promise.all([completeOnboarding(res.user.id, unit), completeOnboarding(res.user.id, unit), completeOnboarding(res.user.id, unit)]);
    expect(out.filter((x) => x.ok)).toHaveLength(1);
    expect(out.filter((x) => !x.ok && "alreadyDone" in x)).toHaveLength(2);
    expect(await prisma.organization.count()).toBe(1);
    expect(await prisma.creditLedger.count()).toBe(1);
  });

  it("validates input and refuses platform admins", async () => {
    const res = await resolveGoogleSignIn(g());
    if (!res.ok) throw new Error("setup");
    expect(await completeOnboarding(res.user.id, { ...unit, phone: "abc" })).toMatchObject({ ok: false, error: "Enter a valid phone number" });
    await prisma.user.update({ where: { id: res.user.id }, data: { platformRole: "ADMIN" } });
    expect(await completeOnboarding(res.user.id, unit)).toMatchObject({ ok: false });
    expect(await prisma.organization.count()).toBe(0);
  });

  it("a password sign-up user (already has a unit) cannot create a second one", async () => {
    const r = await signUp(validSignup());
    if (!r.ok) throw new Error("setup");
    expect(await completeOnboarding(r.userId, unit)).toMatchObject({ ok: false, alreadyDone: true });
    expect(await prisma.organization.count()).toBe(1);
    expect(await verifyPassword((await prisma.user.findUniqueOrThrow({ where: { id: r.userId } })).passwordHash!, "correct horse battery")).toBe(true);
  });
});
