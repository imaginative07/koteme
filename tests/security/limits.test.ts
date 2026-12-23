import { beforeEach, describe, expect, it, vi } from "vitest";
import { authConfig } from "@/lib/auth/auth";
import { LOGIN_LIMITS, loginAllowed } from "@/lib/auth/login-limits";
import { HEAVY_LIMITS, allowHeavy } from "@/lib/heavy-limits";
import { MAX_BUCKETS, rateLimit, rateLimitSize, resetRateLimits } from "@/lib/rate-limit";
import { readCapped } from "@/lib/read-capped";

vi.mock("next-auth", () => ({
  default: () => ({ handlers: {}, auth: async () => null, signIn: async () => undefined, signOut: async () => undefined }),
  CredentialsSignin: class extends Error {},
}));
const checked = vi.hoisted(() => ({ emails: [] as string[] }));
vi.mock("@/modules/accounts/accounts", () => ({
  authenticateWithPassword: async (email: string) => {
    checked.emails.push(email);
    return { ok: false, reason: "invalid" };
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
  checked.emails = [];
  vi.stubEnv("TRUSTED_PROXY_HOPS", "1");
  vi.stubEnv("CLIENT_IP_HEADER", "");
  return () => vi.unstubAllEnvs();
});

describe("login limits live in the provider, so posting straight to the Auth.js endpoint cannot skip them", () => {
  it("one visitor trying many accounts is stopped before the password check", async () => {
    for (let i = 0; i < LOGIN_LIMITS.perIp; i++) expect(await authorize({ email: `u${i}@a.in`, password: "x" }, from("1.1.1.1"))).toBeNull();
    await expect(authorize({ email: "next@a.in", password: "x" }, from("1.1.1.1"))).rejects.toThrow();
    expect(checked.emails).toHaveLength(LOGIN_LIMITS.perIp);
    expect(await authorize({ email: "next@a.in", password: "x" }, from("2.2.2.2"))).toBeNull(); // others are not affected
  });
  it("wrong passwords from one visitor do not lock the real owner out", async () => {
    for (let i = 0; i < LOGIN_LIMITS.perEmailAndIp; i++) await authorize({ email: "Owner@a.in", password: "x" }, from("1.1.1.1"));
    await expect(authorize({ email: "owner@a.in", password: "x" }, from("1.1.1.1"))).rejects.toThrow();
    expect(await authorize({ email: "owner@a.in", password: "x" }, from("2.2.2.2"))).toBeNull();
  });
  it("one account is still protected against guessing from many addresses", () => {
    let allowed = 0;
    for (let i = 0; i < 100; i++) if (loginAllowed("owner@a.in", `10.0.0.${i}`)) allowed++;
    expect(allowed).toBe(LOGIN_LIMITS.perEmail);
  });
  it("an oversized email or password is refused without a check or a stored key", async () => {
    expect(await authorize({ email: "a".repeat(1_000_000), password: "x" }, from("1.1.1.1"))).toBeNull();
    expect(await authorize({ email: "a@a.in", password: "x".repeat(1_000_000) }, from("1.1.1.1"))).toBeNull();
    expect(checked.emails).toEqual([]);
    expect(rateLimitSize()).toBe(0);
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
