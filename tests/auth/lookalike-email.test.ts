import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { hashPassword } from "@/lib/auth/password";
import { authenticateWithPassword, requestPasswordReset, resendVerification, signUp } from "@/modules/accounts/accounts";
import { resolveGoogleSignIn } from "@/modules/accounts/google";
import { resetDb, validSignup } from "../helpers";

const sent: { to: string }[] = [];
vi.mock("@/lib/notify/email", () => ({ sendEmail: async (e: { to: string }) => void sent.push(e) }));

const PASSWORD = "correct horse battery";
beforeEach(async () => {
  await resetDb();
  sent.length = 0;
  vi.stubEnv("AUTH_GOOGLE_ID", "id");
  vi.stubEnv("AUTH_GOOGLE_SECRET", "secret");
  await prisma.user.create({ data: { email: "owner@printshop.in", name: "Asha", emailVerified: new Date(), passwordHash: await hashPassword(PASSWORD) } });
});

// The database compares text without accents, so "ówner@…" finds the row of "owner@…".
describe("an email that only looks like the saved one is a different email", () => {
  it("cannot log in, so it cannot be used to get around the limits of the real one", async () => {
    expect(await authenticateWithPassword("ówner@printshop.in", PASSWORD)).toEqual({ ok: false, reason: "invalid" });
    expect((await authenticateWithPassword(" OWNER@printshop.in ", PASSWORD)).ok).toBe(true);
  });
  it("never gets the real account's reset link", async () => {
    await requestPasswordReset("owner@prìntshop.in");
    expect(sent).toEqual([]);
    await requestPasswordReset("Owner@printshop.in");
    expect(sent.map((e) => e.to)).toEqual(["owner@printshop.in"]);
  });
  it("cannot make Koteme send the real account more confirmation emails", async () => {
    await resetDb();
    expect((await signUp(validSignup())).ok).toBe(true); // owner@printshop.in, not confirmed yet
    sent.length = 0;
    await resendVerification("ówner@printshop.in");
    expect(sent).toEqual([]);
    await resendVerification("Owner@printshop.in");
    expect(sent).toHaveLength(1);
  });
  it("cannot be linked to the real account through Google", async () => {
    const r = await resolveGoogleSignIn({ sub: "g-1", email: "owner@prìntshop.in", emailVerified: true, name: "X", image: null } as never);
    expect(r).toEqual({ ok: false, code: "google_domain" });
    expect(await prisma.account.count()).toBe(0);
  });
});
