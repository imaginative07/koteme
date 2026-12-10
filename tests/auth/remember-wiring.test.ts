import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { authConfig } from "@/lib/auth/auth";
import { encodeSession } from "@/lib/auth/session-length";
import { setMxResolverForTests } from "@/lib/auth/email-domain";
import { signUp } from "@/modules/accounts/accounts";
import { resetDb, validSignup } from "../helpers";

// next-auth's entry cannot load under vitest (needs next/server); we only need the config object, so stub the NextAuth() call.
vi.mock("next-auth", () => ({
  default: () => ({ handlers: {}, auth: async () => null, signIn: async () => undefined, signOut: async () => undefined }),
  CredentialsSignin: class extends Error {},
}));

// The REAL auth config: if its wiring of "remember me" is removed or broken, these fail.
type Authorize = (credentials: Record<string, unknown>) => Promise<{ id?: string; remember?: boolean } | null>;
const credentialsProvider = () => {
  const p = (authConfig.providers as unknown as { id?: string; options?: { authorize?: Authorize }; authorize?: Authorize }[]).find((x) => x.id === "credentials");
  return (p?.options?.authorize ?? p?.authorize) as Authorize;
};
const jwtCallback = authConfig.callbacks!.jwt as (a: { token: Record<string, unknown>; user?: Record<string, unknown> }) => Record<string, unknown>;

describe("auth.ts wiring for remember me", () => {
  beforeEach(async () => {
    await resetDb();
    setMxResolverForTests(async (d) => [{ exchange: `mx.${d}` }]);
  });

  it("uses the session-length encode, with a 30-day cookie", () => {
    expect(authConfig.jwt?.encode).toBe(encodeSession);
    expect(authConfig.session?.maxAge).toBe(30 * 24 * 60 * 60);
  });

  it("authorize() returns remember = true only for '1'", async () => {
    await signUp(validSignup());
    await prisma.user.updateMany({ data: { emailVerified: new Date() } });
    const authorize = credentialsProvider();
    const base = { email: "owner@printshop.in", password: "correct horse battery" };
    expect((await authorize({ ...base, remember: "1" }))?.remember).toBe(true);
    expect((await authorize({ ...base, remember: "" }))?.remember).toBe(false);
    expect((await authorize({ ...base }))?.remember).toBe(false);
  });

  it("the jwt callback copies the flag onto the token; a missing flag means remembered", () => {
    expect(jwtCallback({ token: {}, user: { id: "u1", remember: false } }).remember).toBe(false);
    expect(jwtCallback({ token: {}, user: { id: "u1", remember: true } }).remember).toBe(true);
    expect(jwtCallback({ token: {}, user: { id: "u1" } }).remember).toBe(true);
    // a refresh (no user) leaves the flag alone
    expect(jwtCallback({ token: { remember: false } }).remember).toBe(false);
  });
});
