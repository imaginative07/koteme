import { beforeEach, describe, expect, it, vi } from "vitest";
import { authConfig } from "@/lib/auth/auth";
import { LOCK_MS, LOGIN_LIMITS, MAX_WRONG_PASSWORDS, forgetLoginTries, loginState, resetLoginTries, startLogin, wrongPasswordEmails } from "@/lib/auth/login-limits";
import { HEAVY_LIMITS, allowHeavy } from "@/lib/heavy-limits";
import { MAX_BUCKETS, rateLimit, rateLimitSize, resetRateLimits } from "@/lib/rate-limit";
import { readCapped } from "@/lib/read-capped";

vi.mock("next-auth", () => ({
  default: () => ({ handlers: {}, auth: async () => null, signIn: async () => undefined, signOut: async () => undefined }),
  CredentialsSignin: class extends Error {},
}));
const checked = vi.hoisted(() => ({ emails: [] as string[], answer: "invalid" }));
vi.mock("@/modules/accounts/accounts", () => ({
  authenticateWithPassword: async (email: string) => {
    checked.emails.push(email);
    if (checked.answer === "down") throw new Error("database down");
    if (checked.answer === "ok") return { ok: true, user: { id: "u", email, name: "U", sessionVersion: 0 } };
    return { ok: false, reason: checked.answer };
  },
}));

type Authorize = (c: Record<string, unknown>, r?: Request) => Promise<unknown>;
const authorize: Authorize = (c, r) => {
  const p = (authConfig.providers as unknown as { id?: string; options?: { authorize?: Authorize }; authorize?: Authorize }[]).find((x) => x.id === "credentials");
  return (p?.options?.authorize ?? p?.authorize)!(c, r);
};
const from = (ip: string) => new Request("http://x", { headers: { "x-forwarded-for": `6.6.6.6, ${ip}` } });

beforeEach(() => {
  resetRateLimits();
  resetLoginTries();
  checked.emails = [];
  checked.answer = "invalid";
  vi.stubEnv("TRUSTED_PROXY_HOPS", "1");
  vi.stubEnv("CLIENT_IP_HEADER", "");
  return () => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  };
});

describe("login limits live in the provider, so posting straight to the Auth.js endpoint cannot skip them", () => {
  it("one visitor trying many accounts is stopped before the password check", async () => {
    for (let i = 0; i < LOGIN_LIMITS.perIp; i++) expect(await authorize({ email: `u${i}@a.in`, password: "x" }, from("1.1.1.1"))).toBeNull();
    await expect(authorize({ email: "next@a.in", password: "x" }, from("1.1.1.1"))).rejects.toThrow();
    expect(checked.emails).toHaveLength(LOGIN_LIMITS.perIp);
    expect(await authorize({ email: "next@a.in", password: "x" }, from("2.2.2.2"))).toBeNull(); // others are not affected
  });
  it("wrong passwords from one visitor do not lock the real owner out", async () => {
    for (let i = 0; i < MAX_WRONG_PASSWORDS; i++) await authorize({ email: "Owner@a.in", password: "x" }, from("1.1.1.1"));
    await expect(authorize({ email: "owner@a.in", password: "x" }, from("1.1.1.1"))).rejects.toThrow();
    expect(await authorize({ email: "owner@a.in", password: "x" }, from("2.2.2.2"))).toBeNull();
  });
  it("one account is still protected against guessing from many addresses", () => {
    let allowed = 0;
    for (let i = 0; i < 100; i++) if (startLogin("owner@a.in", `10.0.0.${i}`) === "ok") allowed++;
    expect(allowed).toBe(LOGIN_LIMITS.perEmail);
  });
  it("an oversized email or password is refused without a check or a stored key", async () => {
    expect(await authorize({ email: "a".repeat(1_000_000), password: "x" }, from("1.1.1.1"))).toBeNull();
    expect(await authorize({ email: "a@a.in", password: "x".repeat(1_000_000) }, from("1.1.1.1"))).toBeNull();
    expect(checked.emails).toEqual([]);
    expect(rateLimitSize() + wrongPasswordEmails()).toBe(0);
  });
});

describe("the wait after wrong passwords", () => {
  const login = (ip = "1.1.1.1") => authorize({ email: "Owner@a.in", password: "x" }, from(ip));
  const wrongTimes = async (n: number) => { for (let i = 0; i < n; i++) await login(); };
  const state = (ip = "1.1.1.1") => loginState("owner@a.in", ip);

  it("counts down, locks for 30 minutes from the fifth, then gives five new tries", async () => {
    vi.useFakeTimers({ now: 1_000_000_000_000, toFake: ["Date"] });
    await wrongTimes(3);
    expect(state()).toEqual({ minutesLeft: 0, triesLeft: 2 });
    vi.setSystemTime(Date.now() + 29 * 60_000);
    await wrongTimes(2);
    expect(state()).toEqual({ minutesLeft: 30, triesLeft: 0 });
    checked.answer = "ok"; // even the right password waits
    await expect(login()).rejects.toMatchObject({ code: "locked" });
    expect(checked.emails).toHaveLength(5);
    vi.setSystemTime(Date.now() + LOCK_MS - 1000);
    expect(state().minutesLeft).toBe(1);
    vi.setSystemTime(Date.now() + 1000);
    checked.answer = "invalid";
    await login();
    expect(state()).toEqual({ minutesLeft: 0, triesLeft: 4 });
  });
  it("guesses sent at the same moment cannot pass five", async () => {
    await Promise.allSettled(Array.from({ length: 20 }, () => login()));
    expect(checked.emails).toHaveLength(5);
  });
  it.each(["ok", "unverified", "disabled"])("a right password (%s) starts the count again and never counts as wrong", async (answer) => {
    await wrongTimes(4);
    checked.answer = answer;
    for (let i = 0; i < 8; i++) await login().catch(() => null);
    expect(state().triesLeft).toBeNull();
    expect(wrongPasswordEmails()).toBe(0);
  });
  it("a failing database does not use up tries, also on the last one", async () => {
    await wrongTimes(4);
    checked.answer = "down";
    for (let i = 0; i < 6; i++) await expect(login()).rejects.toThrow("database down");
    expect(state()).toEqual({ minutesLeft: 0, triesLeft: 1 });
  });
  it("a locked visitor does not use up the limit of others on the same network", async () => {
    await wrongTimes(5);
    for (let i = 0; i < 100; i++) await expect(login()).rejects.toMatchObject({ code: "locked" });
    expect(await authorize({ email: "staff@a.in", password: "x" }, from("1.1.1.1"))).toBeNull();
  });
  it("a new password unlocks every device, also past the limit per email", async () => {
    await wrongTimes(5);
    for (let i = 0; i < 60; i++) startLogin("owner@a.in", `10.0.0.${i}`);
    expect(startLogin("owner@a.in", "3.3.3.3")).toBe("rate_limited");
    forgetLoginTries("owner@a.in");
    checked.answer = "ok";
    expect(await login()).toMatchObject({ id: "u" });
    expect(await login("3.3.3.3")).toMatchObject({ id: "u" });
  });
  it("on the live site without a known visitor address nobody is locked, but the limit per email stays", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("TRUSTED_PROXY_HOPS", "");
    await wrongTimes(LOGIN_LIMITS.perEmail);
    expect(state()).toEqual({ minutesLeft: 0, triesLeft: null });
    await expect(login()).rejects.toMatchObject({ code: "rate_limited" });
  });
});

describe("rate limiter memory", () => {
  it("long keys still count correctly", () => {
    const k = "k".repeat(5000);
    expect([rateLimit(k, 1, 60_000), rateLimit(k, 1, 60_000), rateLimit(`${k}2`, 1, 60_000)]).toEqual([true, false, true]);
  });
  it("never holds more than the cap", () => {
    for (let i = 0; i < MAX_BUCKETS + 500; i++) rateLimit(`flood:${i}`, 1, 60_000);
    expect(rateLimitSize()).toBe(MAX_BUCKETS);
  });
});

describe("heavy work", () => {
  it("is limited per user and per kind", () => {
    for (let i = 0; i < HEAVY_LIMITS.pdf; i++) expect(allowHeavy("pdf", "u1")).toBe(true);
    expect(allowHeavy("pdf", "u1")).toBe(false);
    expect(allowHeavy("save", "u1")).toBe(true);
    expect(allowHeavy("pdf", "u2")).toBe(true);
  });
});

describe("readCapped", () => {
  const stream = (chunks: number) => {
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        if (sent++ >= chunks) c.close();
        else c.enqueue(new Uint8Array(1000).fill(97));
      },
    });
    return { request: new Request("http://x", { method: "POST", body, duplex: "half" } as RequestInit), sent: () => sent };
  };
  it("returns a small body unchanged, across chunk borders", async () => {
    expect(await readCapped(new Request("http://x", { method: "POST", body: "a=₹1" }), 100)).toBe("a=₹1");
    expect(await readCapped(new Request("http://x"), 100)).toBe("");
    expect(await readCapped(stream(3).request, 3000)).toHaveLength(3000);
  });
  it("stops reading a body without Content-Length once it is too big", async () => {
    const s = stream(10_000);
    expect(await readCapped(s.request, 5000)).toBeNull();
    expect(s.sent()).toBeLessThan(20);
  });
  it("refuses by Content-Length first", async () => {
    expect(await readCapped(new Request("http://x", { method: "POST", body: "a", headers: { "content-length": "999999" } }), 100)).toBeNull();
  });
});
