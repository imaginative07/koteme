import { describe, expect, it } from "vitest";
import { decode } from "next-auth/jwt";
import {
  LONG_SESSION_SECONDS, SHORT_SESSION_SECONDS, encodeSession, isRemembered, maxAgeFor, rememberFlag, rememberValue,
} from "@/lib/auth/session-length";

const secret = "test-secret-test-secret-test-secret-123";
const salt = "authjs.session-token";

async function lifetime(token: Record<string, unknown>) {
  const jwt = await encodeSession({ token, secret, salt, maxAge: LONG_SESSION_SECONDS });
  const payload = (await decode({ token: jwt, secret, salt })) as { iat: number; exp: number };
  return payload.exp - payload.iat;
}

const form = (entries: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(entries)) f.set(k, v);
  return f;
};

describe("remember me: from the form to the session length", () => {
  it("a ticked checkbox (posts 'on') becomes '1'; unticked or missing becomes ''", () => {
    expect(rememberValue(form({ remember: "on" }))).toBe("1");
    expect(rememberValue(form({}))).toBe("");
  });
  it("authorize(): only the exact value '1' means remember", () => {
    expect(isRemembered("1")).toBe(true);
    for (const v of ["", undefined, null, "on", "true", 1, "0"]) expect(isRemembered(v)).toBe(false);
  });
  it("jwt callback: false stays false; a missing flag (Google, other paths) counts as remembered", () => {
    expect(rememberFlag({ remember: false })).toBe(false);
    expect(rememberFlag({ remember: true })).toBe(true);
    expect(rememberFlag({})).toBe(true);
    expect(rememberFlag(undefined)).toBe(true);
  });
  it("full path: unticked form -> 7 days, ticked form -> 30 days", async () => {
    const days = async (f: FormData) => lifetime({ uid: "u1", remember: rememberFlag({ remember: isRemembered(rememberValue(f)) }) });
    expect(await days(form({}))).toBe(SHORT_SESSION_SECONDS);
    expect(await days(form({ remember: "on" }))).toBe(LONG_SESSION_SECONDS);
  });
});

describe("remember me: token lifetime", () => {
  it("remember = false lasts 7 days, true lasts 30 days", async () => {
    expect(await lifetime({ uid: "u1", remember: false })).toBe(SHORT_SESSION_SECONDS);
    expect(await lifetime({ uid: "u1", remember: true })).toBe(LONG_SESSION_SECONDS);
  });
  it("a token without the flag (login from before this feature) keeps 30 days", async () => {
    expect(await lifetime({ uid: "u1" })).toBe(LONG_SESSION_SECONDS);
    expect(maxAgeFor(null)).toBe(LONG_SESSION_SECONDS);
  });
  it("the flag survives re-encoding a decoded token", async () => {
    const first = await encodeSession({ token: { uid: "u1", remember: false }, secret, salt, maxAge: LONG_SESSION_SECONDS });
    const decoded = await decode({ token: first, secret, salt });
    expect(decoded?.remember).toBe(false);
    const again = await encodeSession({ token: decoded!, secret, salt, maxAge: LONG_SESSION_SECONDS });
    const payload = (await decode({ token: again, secret, salt })) as { iat: number; exp: number };
    expect(payload.exp - payload.iat).toBe(SHORT_SESSION_SECONDS);
  });
});
