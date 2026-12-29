import { isSharedIp } from "@/lib/client-ip";
import { MAX_BUCKETS, clearRateLimit, rateLimit } from "@/lib/rate-limit";

const WINDOW_MS = 15 * 60 * 1000;
/** Every try counts, right or wrong: they protect the server and stop guessing across accounts or addresses. */
export const LOGIN_LIMITS = { perIp: 30, perSharedIp: 300, perEmail: 50 };

/** Wrong passwords for one email from one visitor, then a wait. A finished password reset ends the wait. */
export const MAX_WRONG_PASSWORDS = 5;
export const LOCK_MS = 30 * 60 * 1000;

/** Longest values that can belong to an account (emails are VARCHAR(191)); anything longer is refused unchecked. */
export const MAX_LOGIN_EMAIL = 191;
export const MAX_LOGIN_PASSWORD = 1000;

type Wrong = { count: number; resetAt: number };
/** email → visitor → wrong passwords. In memory like the rate limiter (see there for globalThis and one instance). */
const shared = globalThis as { __kotemeWrongPasswords?: Map<string, Map<string, Wrong>> };
const wrong = (shared.__kotemeWrongPasswords ??= new Map());

/**
 * On the live site, visitors without a known address all look the same, so a lock would let any stranger
 * keep the owner out. Then only the limits above apply. In development everyone is "local" and is locked.
 */
const canLock = (ip: string) => !(process.env.NODE_ENV === "production" && isSharedIp(ip));

function current(email: string, ip: string): Wrong | undefined {
  const w = wrong.get(email)?.get(ip);
  return w && w.resetAt > Date.now() ? w : undefined;
}

/** For the message on the log in page. The same for an email without an account. */
export function loginState(email: string, ip: string): { minutesLeft: number; triesLeft: number | null } {
  const w = canLock(ip) ? current(email, ip) : undefined;
  if (!w) return { minutesLeft: 0, triesLeft: null };
  const locked = w.count >= MAX_WRONG_PASSWORDS;
  return { minutesLeft: locked ? Math.ceil((w.resetAt - Date.now()) / 60_000) : 0, triesLeft: Math.max(0, MAX_WRONG_PASSWORDS - w.count) };
}

/**
 * Called by the Credentials provider itself, so it covers the login form AND direct posts to
 * /api/auth/callback/credentials. `email` must already be normalised.
 * "ok" has already counted one wrong password, so guesses sent at the same moment cannot pass the limit:
 * call `passwordWasRight` or `passwordNotChecked` to take it back.
 * A locked visitor is refused first, without using up the limits they share with others.
 */
export function startLogin(email: string, ip: string): "ok" | "locked" | "rate_limited" {
  if (loginState(email, ip).minutesLeft > 0) return "locked";
  const allowed =
    rateLimit(`login-ip:${ip}`, isSharedIp(ip) ? LOGIN_LIMITS.perSharedIp : LOGIN_LIMITS.perIp, WINDOW_MS) &&
    rateLimit(`login-email:${email}`, LOGIN_LIMITS.perEmail, WINDOW_MS);
  if (!allowed) return "rate_limited";
  if (!canLock(ip)) return "ok";

  const count = (current(email, ip)?.count ?? 0) + 1;
  // The wait starts at the last wrong password; until then the first one starts the clock.
  const resetAt = count === 1 || count >= MAX_WRONG_PASSWORDS ? Date.now() + LOCK_MS : current(email, ip)!.resetAt;
  let visitors = wrong.get(email);
  if (!visitors) {
    if (wrong.size >= MAX_BUCKETS) wrong.delete(wrong.keys().next().value!);
    wrong.set(email, (visitors = new Map()));
  }
  // Expired visitors go here; the limit per email keeps the rest few.
  for (const [k, w] of visitors) if (w.resetAt <= Date.now()) visitors.delete(k);
  visitors.set(ip, { count, resetAt });
  return "ok";
}

export function passwordWasRight(email: string, ip: string): void {
  const visitors = wrong.get(email);
  visitors?.delete(ip);
  if (visitors?.size === 0) wrong.delete(email);
}

/** The check itself failed (for example the database was down): that is not the visitor's mistake. */
export function passwordNotChecked(email: string, ip: string): void {
  const w = current(email, ip);
  if (!w) return;
  if (w.count <= 1) passwordWasRight(email, ip);
  else w.count -= 1;
}

/** After a new password: every device may try again at once. `email` must already be normalised. */
export function forgetLoginTries(email: string): void {
  wrong.delete(email);
  clearRateLimit(`login-email:${email}`);
}

/** For tests. */
export const wrongPasswordEmails = () => wrong.size;
export const resetLoginTries = () => wrong.clear();
