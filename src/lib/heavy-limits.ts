import { rateLimit } from "./rate-limit";

/**
 * Limits on work that is expensive for the server, per signed-in user, so one account cannot slow the site
 * for everyone. Set well above normal use.
 */
const TEN_MINUTES = 10 * 60 * 1000;
export const HEAVY_LIMITS = { pdf: 60, preview: 300, save: 120 };
export const HEAVY_MESSAGE = "Too many requests. Please wait a few minutes and try again.";

export const allowHeavy = (kind: keyof typeof HEAVY_LIMITS, userId: string) => rateLimit(`heavy-${kind}:${userId}`, HEAVY_LIMITS[kind], TEN_MINUTES);
