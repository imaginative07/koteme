import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { hashPassword, md5Hex, verifyPassword, wrapLegacyMd5 } from "@/lib/auth/password";
import { createToken } from "@/lib/auth/tokens";
import { authenticateWithPassword, changePassword, hasPassword, resetPassword } from "@/modules/accounts/accounts";
import { resetDb } from "../helpers";

const mail = { sent: [] as { to: string; text: string }[], fail: false, stall: false };
vi.mock("@/lib/notify/email", () => ({
  sendEmail: async (e: { to: string; text: string }) => {
    if (mail.stall) await new Promise(() => {});
    if (mail.fail) throw new Error("mail server down");
    mail.sent.push(e);
  },
}));
const ctx = { userId: "" };
const signOut = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("@/lib/auth/auth", () => ({ signOut }));
vi.mock("@/lib/auth/session", () => ({ requireTenant: async () => ({ user: { id: ctx.userId } }), requireTenantWith: async () => ({}) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const OLD = "old password 1";
const NEW = "new password 2";
const EMAIL = "staff@printshop.in";
const makeUser = async (data: Record<string, unknown> = {}) =>
  prisma.user.create({ data: { email: EMAIL, name: "Ravi", emailVerified: new Date(), passwordHash: await hashPassword(OLD), ...data } });
const reload = (id: string) => prisma.user.findUniqueOrThrow({ where: { id } });

beforeEach(async () => {
  await resetDb();
  mail.sent.length = 0;
  mail.fail = false;
  mail.stall = false;
  signOut.mockClear();
});

describe("changePassword", () => {
  it("changes only this user's password, ends every session, cancels reset links and sends a notice", async () => {
    const user = await makeUser();
    const other = await makeUser({ email: "other@printshop.in" });
    const link = await createToken("reset-password", user.id);
    const otherLink = await createToken("reset-password", other.id);

    expect(await changePassword(user.id, OLD, NEW)).toEqual({ ok: true });

    expect((await reload(user.id)).sessionVersion).toBe(user.sessionVersion + 1);
    expect((await authenticateWithPassword(EMAIL, NEW)).ok).toBe(true);
    expect((await authenticateWithPassword(EMAIL, OLD)).ok).toBe(false);
    expect((await resetPassword(link, "attacker password")).ok).toBe(false);
    expect(mail.sent.map((e) => e.to)).toEqual([EMAIL]);
    expect(mail.sent[0].text).not.toContain(NEW);

    expect(await reload(other.id)).toEqual(other);
    expect((await resetPassword(otherLink, "their own choice")).ok).toBe(true);
  });

  it("refuses a wrong current password and a short, long or unchanged new one, and changes nothing", async () => {
    const user = await makeUser();
    expect(await changePassword(user.id, "wrong password", NEW)).toEqual({ ok: false, error: "Your current password is incorrect." });
    expect(await changePassword(user.id, "", NEW)).toEqual({ ok: false, error: "Your current password is incorrect." });
    expect(await changePassword(user.id, OLD, "short")).toEqual({ ok: false, error: "New password: use at least 10 characters." });
    expect((await changePassword(user.id, OLD, "x".repeat(201))).ok).toBe(false);
    expect(await changePassword(user.id, OLD, OLD)).toMatchObject({ ok: false, error: expect.stringContaining("different") });
    expect(await reload(user.id)).toEqual(user);
    expect(mail.sent).toEqual([]);
  });

  it("accepts the old app's password of an imported user who came in with Google", async () => {
    const user = await makeUser({ passwordHash: null, legacyPasswordWrapped: await wrapLegacyMd5(md5Hex("oldpass1")), legacySource: "users" });
    expect((await changePassword(user.id, "wrong", NEW)).ok).toBe(false);
    expect(await changePassword(user.id, "oldpass1", NEW)).toEqual({ ok: true });
    const after = await reload(user.id);
    expect(after.legacyPasswordWrapped).toBeNull();
    expect(await verifyPassword(after.passwordHash!, NEW)).toBe(true);
  });

  it("a Google-only user has no password to change", async () => {
    const user = await makeUser({ passwordHash: null });
    expect(await hasPassword(user.id)).toBe(false);
    expect(await changePassword(user.id, "", NEW)).toMatchObject({ ok: false, error: expect.stringContaining("Forgot password") });
    expect(await reload(user.id)).toEqual(user);
  });

  it("two changes at once: exactly one wins", async () => {
    const user = await makeUser();
    const results = await Promise.all([changePassword(user.id, OLD, NEW), changePassword(user.id, OLD, "third password 3")]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect((await reload(user.id)).sessionVersion).toBe(user.sessionVersion + 1);
  });

  it("a failed notice email does not undo or fail the change", async () => {
    const user = await makeUser();
    mail.fail = true;
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await changePassword(user.id, OLD, NEW)).toEqual({ ok: true });
    await vi.waitFor(() => expect(log).toHaveBeenCalledOnce());
    log.mockRestore();
    expect((await authenticateWithPassword(EMAIL, NEW)).ok).toBe(true);
  });

  it("a mail server that never answers does not hold up the change", async () => {
    const user = await makeUser();
    mail.stall = true;
    expect(await changePassword(user.id, OLD, NEW)).toEqual({ ok: true });
  });
});

describe("changePasswordAction", () => {
  const form = (current: string, password: string, confirm = password) => {
    const f = new FormData();
    for (const [k, v] of Object.entries({ current, password, confirm, userId: "someone-else" })) f.set(k, v);
    return f;
  };

  it("needs matching new passwords, then logs out", async () => {
    const { changePasswordAction } = await import("../../app/(app)/settings/actions");
    ctx.userId = (await makeUser()).id;
    expect(await changePasswordAction(undefined, form(OLD, NEW, "typo password 2"))).toEqual({ error: "The new passwords do not match." });
    expect(signOut).not.toHaveBeenCalled();
    await changePasswordAction(undefined, form(OLD, NEW));
    expect(signOut).toHaveBeenCalledWith({ redirectTo: "/login?reset=1" });
    expect((await authenticateWithPassword(EMAIL, NEW)).ok).toBe(true);
  });

  it("stops after 10 tries, even with the right password", async () => {
    const { changePasswordAction } = await import("../../app/(app)/settings/actions");
    ctx.userId = (await makeUser()).id;
    for (let i = 0; i < 10; i++) expect(await changePasswordAction(undefined, form(`guess number ${i}`, NEW))).toEqual({ error: "Your current password is incorrect." });
    expect(await changePasswordAction(undefined, form(OLD, NEW))).toEqual({ error: "Too many attempts. Try again in a few minutes." });
    expect(signOut).not.toHaveBeenCalled();
    expect((await authenticateWithPassword(EMAIL, OLD)).ok).toBe(true);
  });
});
