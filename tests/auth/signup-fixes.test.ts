import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { checkSignupEmailDomain, setMxResolverForTests } from "@/lib/auth/email-domain";
import { signUp } from "@/modules/accounts/accounts";
import { resetDb } from "../helpers";

// The mail server is down: every send fails.
vi.mock("@/lib/notify/email", () => ({ sendEmail: vi.fn().mockRejectedValue(new Error("SMTP_URL is not configured")) }));

const signup = (email: string) => signUp({ name: "Ravi Kumar", email, phone: "+91 98765 43210", password: "correct horse battery", unitName: "Ravi Prints" });

describe("sign-up fixes", () => {
  beforeEach(async () => {
    await resetDb();
    setMxResolverForTests(async (d) => {
      if (d.startsWith("gone.")) throw Object.assign(new Error("x"), { code: "ENOTFOUND" });
      return [{ exchange: `mx.${d}` }];
    });
  });

  it("a failed confirmation email does not fail sign-up (no 'already exists' on retry)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const first = await signup("ravi@ravi-prints.in");
    expect(first.ok).toBe(true);
    expect(await prisma.user.count({ where: { email: "ravi@ravi-prints.in" } })).toBe(1);
  });

  it("signing up again with an unconfirmed email points to Forgot password, not 'already exists'", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await signup("ravi@ravi-prints.in");
    const again = await signup("ravi@ravi-prints.in");
    expect(again).toEqual({ ok: false, error: expect.stringContaining("not confirmed yet") });
  });

  it("signing up again with a confirmed email still says it exists", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await signup("ravi@ravi-prints.in");
    await prisma.user.update({ where: { email: "ravi@ravi-prints.in" }, data: { emailVerified: new Date() } });
    expect(await signup("ravi@ravi-prints.in")).toEqual({ ok: false, error: expect.stringContaining("already exists") });
  });

  it("a domain that does not exist gets a spelling hint; throwaway domains keep the old wording", async () => {
    expect(await checkSignupEmailDomain("a@gone.net")).toEqual({ ok: false, error: expect.stringContaining("Check the spelling") });
    expect(await checkSignupEmailDomain("a@mailinator.com")).toEqual({ ok: false, error: expect.stringContaining("real email address") });
  });
});
