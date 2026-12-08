import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db/prisma";

// The signed-in session the test pretends to have.
let session: { user: { id: string }; sv: number } | null = null;
vi.mock("@/lib/auth/auth", () => ({ auth: async () => session }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`REDIRECT ${to}`); } }));
// react's cache() would remember the first user for the whole test file.
vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), cache: <T,>(fn: T) => fn }));

import { getCurrentUser, requireUser } from "@/lib/auth/session";
import { resetDb } from "../helpers";

async function userWith(over: Record<string, unknown>) {
  const u = await prisma.user.create({ data: { email: `t${Math.random().toString(36).slice(2)}@printshop.in`, name: "T", ...over } });
  session = { user: { id: u.id }, sv: u.sessionVersion };
  return u;
}

describe("unconfirmed email sign-ups cannot use the app", () => {
  beforeEach(async () => {
    await resetDb();
    session = null;
  });

  it("an unconfirmed email sign-up with a session counts as signed out", async () => {
    await userWith({ emailVerified: null });
    expect(await getCurrentUser()).toBeNull();
    await expect(requireUser()).rejects.toThrow("REDIRECT /login");
  });

  it("a confirmed user is signed in", async () => {
    const u = await userWith({ emailVerified: new Date() });
    expect((await getCurrentUser())?.id).toBe(u.id);
  });

  it("accounts imported from the old app keep their old rules", async () => {
    const u = await userWith({ emailVerified: null, legacySource: "users" });
    expect((await getCurrentUser())?.id).toBe(u.id);
  });

  it("confirming the email unlocks the same session", async () => {
    const u = await userWith({ emailVerified: null });
    expect(await getCurrentUser()).toBeNull();
    await prisma.user.update({ where: { id: u.id }, data: { emailVerified: new Date() } });
    expect((await getCurrentUser())?.id).toBe(u.id);
  });
});
