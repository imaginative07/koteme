/** Normalise an email for storage and lookup: trim + lower-case. Gmail dots/plus are NOT stripped. */
export function normaliseEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * The database finds emails without looking at accents ("ówner@x.in" finds "owner@x.in"), and such an
 * address can belong to someone else. Check every row found by an email that a visitor typed.
 */
export const isSameEmail = (saved: string | null | undefined, typed: string) => normaliseEmail(saved ?? "") === normaliseEmail(typed);
