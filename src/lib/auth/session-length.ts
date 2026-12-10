import { encode, type JWT, type JWTEncodeParams } from "next-auth/jwt";

/** "Remember me" ticked (and Google sign-in): 30 days. Unticked: 7 days, counted from login. */
export const LONG_SESSION_SECONDS = 30 * 24 * 60 * 60;
export const SHORT_SESSION_SECONDS = 7 * 24 * 60 * 60;

/** The checkbox posts "on" when ticked and nothing when unticked; the login action sends "1" or "". */
export function rememberValue(form: FormData): "1" | "" {
  return form.get("remember") ? "1" : "";
}

/** In authorize(): only the exact value "1" means remember; anything else (missing, forged) is a short session. */
export function isRemembered(value: unknown): boolean {
  return value === "1";
}

/** In the jwt callback: an explicit boolean from the sign-in; a missing one (any non-password path) counts as remembered. */
export function rememberFlag(user: { remember?: boolean } | null | undefined): boolean {
  return user?.remember ?? true;
}

/**
 * Only an explicit `remember === false` gets the short session. A token without the flag (a login made before
 * this feature) keeps the long one, so nobody is logged out by surprise.
 */
export function maxAgeFor(token?: JWT | null): number {
  return token?.remember === false ? SHORT_SESSION_SECONDS : LONG_SESSION_SECONDS;
}

/**
 * Auth.js `jwt.encode`: the token's expiry follows the flag. The cookie always lasts 30 days (Auth.js sets it from
 * session.maxAge), but the server rejects an expired token, so an unticked login ends 7 days after it was made.
 * This app never re-signs the token (no middleware or client session call), so the limit is fixed, not "idle".
 */
export function encodeSession(params: JWTEncodeParams<JWT>) {
  return encode({ ...params, maxAge: maxAgeFor(params.token) });
}
