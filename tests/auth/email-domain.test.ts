import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { checkSignupEmailDomain, setMxResolverForTests } from "@/lib/auth/email-domain";
import { resendVerification, signUp } from "@/modules/accounts/accounts";
import { setBlockedDomains } from "@/modules/admin/service";
import { resetDb } from "../helpers";

const mx = async (domain: string) => {
  if (domain.startsWith("nomail.")) throw Object.assign(new Error("x"), { code: "ENODATA" });
  if (domain.startsWith("dnsdown.")) throw Object.assign(new Error("x"), { code: "ETIMEOUT" });
  if (domain.startsWith("nullmx.")) return [{ exchange: "" }];
  return [{ exchange: `mx.${domain}` }];
};
const signup = (email: string) => signUp({ name: "Ravi Kumar", email, phone: "+91 98765 43210", password: "correct horse battery", unitName: "Ravi Prints" });

describe("sign-up email domains", () => {
  beforeEach(async () => {
    await resetDb();
    setMxResolverForTests(mx);
  });
  it("refuses test, reserved and throwaway domains, and domains without a mail server", async () => {
    for (const e of ["a@example.com", "a@shop.test", "a@x.local", "a@testform.xyz", "a@mailinator.com", "a@sub.yopmail.com", "a@nomail.in", "a@nullmx.in"]) {
      expect({ e, r: (await checkSignupEmailDomain(e)).ok }).toEqual({ e, r: false });
    }
  });
  it("accepts real domains; a DNS outage does not block sign-up", async () => {
    expect((await checkSignupEmailDomain("ravi@gmail.com")).ok).toBe(true);
    expect((await checkSignupEmailDomain("ravi@ravi-prints.co.in")).ok).toBe(true);
    expect((await checkSignupEmailDomain("ravi@dnsdown.in")).ok).toBe(true);
  });
  it("sign-up uses it, plus the superadmin's blocked list (with subdomains)", async () => {
    expect(await signup("bot@testform.xyz")).toMatchObject({ ok: false, error: /real email/ });
    const sa = { userId: (await prisma.user.create({ data: { name: "S", email: "s@koteme.in", platformRole: "SUPERADMIN" } })).id, platformRole: "SUPERADMIN" };
    await setBlockedDomains(sa, "spammy.in\n@junk.co");
    expect(await signup("a@mail.spammy.in")).toMatchObject({ ok: false });
    expect(await signup("a@junk.co")).toMatchObject({ ok: false });
    await expect(setBlockedDomains(sa, "not a domain")).rejects.toThrow(/not a domain/);
    expect(await signup("ravi@raviprints.in")).toMatchObject({ ok: true });
  });
  it("a new account must confirm its email; a new link can be requested", async () => {
    const r = await signup("ravi@raviprints.in");
    expect(r.ok).toBe(true);
    const before = (await prisma.verificationToken.findFirstOrThrow()).token;
    await resendVerification("RAVI@raviprints.in");
    await resendVerification("nobody@raviprints.in"); // no error, no hint that it does not exist
    const after = await prisma.verificationToken.findMany();
    expect(after).toHaveLength(1); // the new link replaces the old one
    expect(after[0].token).not.toBe(before);
  });
});
