import { promises as dns } from "node:dns";

/**
 * Sign-up email domains must be real mailboxes (owner rule 2026-11-30): no reserved/test domains,
 * no throwaway-mail services, nothing the superadmin blocked, and the domain must have a mail server
 * (DNS MX record). Existing accounts are not affected.
 */

/** Reserved for examples / testing by the RFCs — never real mailboxes. */
const RESERVED_SUFFIXES = [".test", ".example", ".invalid", ".localhost", ".local", ".internal", ".lan", ".home", ".corp"];
const RESERVED_DOMAINS = ["example.com", "example.net", "example.org", "localhost"];

/** Common throwaway / temporary email services, plus fake domains seen in this app's old sign-ups. */
export const DISPOSABLE_DOMAINS = [
  "testform.xyz",
  "mailinator.com", "mailinator.net", "mailinator.org", "maildrop.cc", "mailnesia.com", "mailcatch.com", "mailpoof.com",
  "guerrillamail.com", "guerrillamail.net", "guerrillamail.org", "guerrillamail.biz", "guerrillamailblock.com", "sharklasers.com", "grr.la", "pokemail.net", "spam4.me",
  "10minutemail.com", "10minutemail.net", "20minutemail.com", "tempmail.com", "temp-mail.org", "temp-mail.io", "tempmail.net", "tempmailo.com", "tempmail.plus", "tempr.email", "tempinbox.com",
  "yopmail.com", "yopmail.net", "yopmail.fr", "cool.fr.nf", "jetable.org", "nospam.ze.tc",
  "trashmail.com", "trashmail.net", "trashmail.de", "trash-mail.com", "wegwerfmail.de", "einrot.com",
  "getnada.com", "nada.email", "dispostable.com", "discard.email", "throwawaymail.com", "fakeinbox.com", "fakemail.net", "emailondeck.com",
  "mohmal.com", "moakt.com", "mintemail.com", "mytemp.email", "burnermail.io", "spamgourmet.com", "mailsac.com", "inboxkitten.com",
  "emailfake.com", "fakemailgenerator.com", "armyspy.com", "cuvox.de", "dayrep.com", "einrot.com", "fleckens.hu", "gustr.com", "jourrapide.com", "rhyta.com", "superrito.com", "teleworm.us",
  "tmpmail.org", "tmpmail.net", "tmail.ws", "anonbox.net", "spambox.us", "spamfree24.org", "0-mail.com", "33mail.com", "mvrht.com", "linshiyouxiang.net", "byom.de",
];

export type DomainCheck = { ok: true } | { ok: false; error: string };
export type MxResolver = (domain: string) => Promise<{ exchange: string }[]>;

let resolveMx: MxResolver = (d) => dns.resolveMx(d);
/** Tests replace the DNS lookup (no network in tests). */
export function setMxResolverForTests(r: MxResolver) {
  resolveMx = r;
}

const withTimeout = <T,>(p: Promise<T>, ms: number) =>
  Promise.race([p, new Promise<never>((_, reject) => setTimeout(() => reject(Object.assign(new Error("timeout"), { code: "ETIMEOUT" })), ms))]);

export function domainOf(email: string) {
  return email.trim().toLowerCase().split("@").pop() ?? "";
}

/**
 * Is this a real, allowed email domain for a new account? `extraBlocked` = superadmin's list
 * (a listed domain also blocks its subdomains).
 */
export async function checkSignupEmailDomain(email: string, extraBlocked: string[] = []): Promise<DomainCheck> {
  const domain = domainOf(email);
  const refuse = { ok: false as const, error: "Please use a real email address you can receive mail at (temporary or test email addresses are not accepted)." };
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain)) return { ok: false, error: "Enter a valid email" };
  const blocked = [...DISPOSABLE_DOMAINS, ...RESERVED_DOMAINS, ...extraBlocked.map((d) => d.trim().toLowerCase()).filter(Boolean)];
  // The domain exists in no mail system: almost always a typo, so say that instead of "temporary".
  const noMail = { ok: false as const, error: `We could not find a mail server for ${domain}. Check the spelling of your email address.` };
  if (RESERVED_SUFFIXES.some((s) => domain.endsWith(s)) || blocked.some((b) => domain === b || domain.endsWith(`.${b}`))) return refuse;
  try {
    const mx = await withTimeout(resolveMx(domain), 4000);
    // A null MX ("." — RFC 7505) means the domain explicitly accepts no mail.
    if (!mx.length || mx.every((m) => m.exchange === "" || m.exchange === ".")) return noMail;
    return { ok: true };
  } catch (e) {
    const code = (e as { code?: string }).code;
    // The domain does not exist or has no mail server → refuse. A DNS outage/timeout must not
    // block real people from signing up, so other errors let the sign-up through (email
    // confirmation still proves the address).
    if (code === "ENOTFOUND" || code === "ENODATA" || code === "ENONAME" || code === "NXDOMAIN") return noMail;
    return { ok: true };
  }
}
