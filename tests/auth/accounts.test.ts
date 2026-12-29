import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { md5Hex, verifyPassword, wrapLegacyMd5 } from "@/lib/auth/password";
import { loginState, startLogin } from "@/lib/auth/login-limits";
import { createToken, consumeToken } from "@/lib/auth/tokens";
import {
  authenticateWithPassword,
  resetPassword,
  revokeAllSessions,
  signUp,
  verifyEmail,
} from "@/modules/accounts/accounts";
import { resetDb, validSignup } from "../helpers";

// Capture emails instead of printing them.
const sent: { to: string; text: string }[] = [];
vi.mock("@/lib/notify/email", () => ({ sendEmail: async (e: { to: string; text: string }) => void sent.push(e) }));

const tokenFrom = (text: string) => new URL(text.match(/https?:\/\/\S+/)![0]).searchParams.get("token")!;

beforeEach(async () => {
  await resetDb();
  sent.length = 0;
});

describe("sign-up", () => {
  it("creates owner + printing unit + OWNER membership on the Free plan with its credits", async () => {
    const r = await signUp(validSignup({ email: "  Owner@Printshop.IN " }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const user = await prisma.user.findUniqueOrThrow({ where: { id: r.userId } });
    expect(user.email).toBe("owner@printshop.in");
    expect(user.passwordHash).toMatch(/^\$argon2id\$/);
    expect(user.emailVerified).toBeNull();
    const org = await prisma.organization.findUniqueOrThrow({ where: { id: r.organizationId }, include: { plan: true } });
    expect(org.name).toBe("Asha Offset Printers");
    expect(org.status).toBe("PENDING_VERIFICATION");
    expect(org.plan?.code).toBe("free");
    expect(org.monthlyCredits).toBe(20);
    const m = await prisma.membership.findMany({ where: { userId: r.userId } });
    expect(m).toEqual([expect.objectContaining({ organizationId: org.id, role: "OWNER" })]);
    const ledger = await prisma.creditLedger.findMany({ where: { organizationId: org.id } });
    expect(ledger).toEqual([expect.objectContaining({ delta: 20, reason: "PLAN_GRANT", bucket: "MONTHLY" })]);
    expect(sent).toHaveLength(1);
  });

  it("rejects a duplicate email (case-insensitive) and leaves no half-created unit", async () => {
    await signUp(validSignup());
    await prisma.user.updateMany({ data: { emailVerified: new Date() } }); // confirmed account: "already exists"
    const again = await signUp(validSignup({ email: "OWNER@printshop.in", unitName: "Other" }));
    expect(again).toEqual({ ok: false, error: expect.stringContaining("already exists") });
    expect(await prisma.organization.count()).toBe(1);
  });

  it("two simultaneous sign-ups with one email create exactly one account and one unit", async () => {
    const results = await Promise.all([signUp(validSignup()), signUp(validSignup({ unitName: "Twin" }))]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await prisma.user.count()).toBe(1);
    expect(await prisma.organization.count()).toBe(1);
  });

  it("validates input", async () => {
    expect((await signUp(validSignup({ password: "short" }))).ok).toBe(false);
    expect((await signUp(validSignup({ unitName: "" }))).ok).toBe(false);
    expect((await signUp(validSignup({ email: "nope" }))).ok).toBe(false);
  });

  it("respects the superadmin switch signup.open = false", async () => {
    await prisma.platformSetting.create({ data: { key: "signup.open", value: false } });
    expect((await signUp(validSignup())).ok).toBe(false);
  });
});

describe("email verification and login", () => {
  it("refuses login until the email is confirmed, then activates the unit", async () => {
    const r = await signUp(validSignup());
    expect(await authenticateWithPassword("owner@printshop.in", "correct horse battery")).toEqual({ ok: false, reason: "unverified" });
    expect(await verifyEmail(tokenFrom(sent[0].text))).toBe(true);
    expect(await verifyEmail(tokenFrom(sent[0].text))).toBe(false); // single use
    const login = await authenticateWithPassword("OWNER@printshop.in", "correct horse battery");
    expect(login.ok).toBe(true);
    if (r.ok) expect((await prisma.organization.findUniqueOrThrow({ where: { id: r.organizationId } })).status).toBe("ACTIVE");
  });

  it("rejects a wrong password and an unknown email the same way", async () => {
    await signUp(validSignup());
    await verifyEmail(tokenFrom(sent[0].text));
    expect(await authenticateWithPassword("owner@printshop.in", "wrong password!")).toEqual({ ok: false, reason: "invalid" });
    expect(await authenticateWithPassword("nobody@printshop.in", "whatever123")).toEqual({ ok: false, reason: "invalid" });
  });
});

describe("legacy (imported) accounts", () => {
  it("logs in with the old password, rehashes it and clears the md5 wrapper; md5 never stored", async () => {
    const wrapped = await wrapLegacyMd5(md5Hex("oldpass1"));
    expect(wrapped).not.toMatch(/^[0-9a-f]{32}$/);
    const user = await prisma.user.create({
      data: { email: "legacy@printshop.in", name: "Old Shop", legacyPasswordWrapped: wrapped, legacySource: "users", legacyUserId: 15 },
    });
    const login = await authenticateWithPassword("legacy@printshop.in", "oldpass1");
    expect(login.ok).toBe(true); // allowed although the email was never verified
    const after = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(after.legacyPasswordWrapped).toBeNull();
    expect(await verifyPassword(after.passwordHash!, "oldpass1")).toBe(true);
    expect(sent.some((e) => e.to === "legacy@printshop.in")).toBe(true); // asked to verify
    expect(await authenticateWithPassword("legacy@printshop.in", "wrong")).toEqual({ ok: false, reason: "invalid" });
    // second login (now on the new argon2id hash) still works without a verified email
    expect((await authenticateWithPassword("legacy@printshop.in", "oldpass1")).ok).toBe(true);
  });

  it("a NON-legacy account with a password hash but no verified email is still refused", async () => {
    await signUp(validSignup());
    expect(await authenticateWithPassword("owner@printshop.in", "correct horse battery")).toEqual({ ok: false, reason: "unverified" });
  });
});

describe("password reset and session revocation", () => {
  it("resets with a single-use token, verifies the email and bumps sessionVersion", async () => {
    await signUp(validSignup());
    const user = await prisma.user.findFirstOrThrow();
    const token = await createToken("reset-password", user.id);
    // Too long (not checkable at login): refused, and the link still works.
    expect((await resetPassword(token, "x".repeat(201))).ok).toBe(false);
    for (let i = 0; i < 5; i++) startLogin("owner@printshop.in", "1.1.1.1");
    expect(loginState("owner@printshop.in", "1.1.1.1").minutesLeft).toBe(30);
    expect((await resetPassword(token, "brand new password")).ok).toBe(true);
    expect((await resetPassword(token, "another password1")).ok).toBe(false);
    const after = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(after.sessionVersion).toBe(user.sessionVersion + 1);
    expect(after.emailVerified).not.toBeNull();
    expect(startLogin("owner@printshop.in", "1.1.1.1")).toBe("ok"); // the reset ended the wait
    expect((await authenticateWithPassword("owner@printshop.in", "brand new password")).ok).toBe(true);
  });

  it("an expired token is rejected", async () => {
    await signUp(validSignup());
    const user = await prisma.user.findFirstOrThrow();
    const token = await createToken("reset-password", user.id);
    await prisma.verificationToken.updateMany({ data: { expires: new Date(Date.now() - 1000) } });
    expect(await consumeToken("reset-password", token)).toBeNull();
  });

  it("a verify-email token cannot be used to reset a password", async () => {
    await signUp(validSignup());
    expect((await resetPassword(tokenFrom(sent[0].text), "brand new password")).ok).toBe(false);
  });

  it("revokeAllSessions increments sessionVersion", async () => {
    await signUp(validSignup());
    const user = await prisma.user.findFirstOrThrow();
    await revokeAllSessions(user.id);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).sessionVersion).toBe(user.sessionVersion + 1);
  });
});
