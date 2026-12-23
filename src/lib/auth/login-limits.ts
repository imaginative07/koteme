import { isSharedIp } from "@/lib/client-ip";
import { rateLimit } from "@/lib/rate-limit";

const WINDOW_MS = 15 * 60 * 1000;
export const LOGIN_LIMITS = { perIp: 30, perSharedIp: 300, perEmailAndIp: 10, perEmail: 50 };

/** Longest values that can belong to an account (emails are VARCHAR(191)); anything longer is refused unchecked. */
export const MAX_LOGIN_EMAIL = 191;
export const MAX_LOGIN_PASSWORD = 1000;

/**
 * Called by the Credentials provider itself, so it covers the login form AND direct posts to
 * /api/auth/callback/credentials. `email` must already be normalised.
 * - Per visitor: slows someone trying many accounts (each try costs a password hash). When the visitor's
 *   address is unknown everyone shares one bucket, so that bucket is larger.
 * - Per email + visitor: ten wrong passwords block that visitor, not the real owner somewhere else.
 * - Per email overall: stops guessing one account from many addresses.
 * An attempt refused by an earlier limit does not count towards the later ones.
 */
export function loginAllowed(email: string, ip: string): boolean {
  return (
    rateLimit(`login-ip:${ip}`, isSharedIp(ip) ? LOGIN_LIMITS.perSharedIp : LOGIN_LIMITS.perIp, WINDOW_MS) &&
    rateLimit(`login:${ip}:${email}`, LOGIN_LIMITS.perEmailAndIp, WINDOW_MS) &&
    rateLimit(`login-email:${email}`, LOGIN_LIMITS.perEmail, WINDOW_MS)
  );
}
