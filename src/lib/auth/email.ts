/** Normalise an email for storage and lookup: trim + lower-case. Gmail dots/plus are NOT stripped. */
export function normaliseEmail(email: string): string {
  return email.trim().toLowerCase();
}
