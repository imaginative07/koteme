/** India's 28 states and 8 union territories (official names), for the State dropdown. */
export const INDIA_STATES = [
  "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chhattisgarh", "Goa", "Gujarat", "Haryana", "Himachal Pradesh",
  "Jharkhand", "Karnataka", "Kerala", "Madhya Pradesh", "Maharashtra", "Manipur", "Meghalaya", "Mizoram", "Nagaland", "Odisha",
  "Punjab", "Rajasthan", "Sikkim", "Tamil Nadu", "Telangana", "Tripura", "Uttar Pradesh", "Uttarakhand", "West Bengal",
  "Andaman and Nicobar Islands", "Chandigarh", "Dadra and Nagar Haveli and Daman and Diu", "Delhi", "Jammu and Kashmir", "Ladakh", "Lakshadweep", "Puducherry",
] as const;

/**
 * Options for a State dropdown. A value saved earlier as free text (e.g. "hyd") that is not in the list stays
 * selectable, so editing a profile never silently erases it.
 */
export function stateOptions(current?: string | null): string[] {
  const list: string[] = [...INDIA_STATES];
  const value = current?.trim();
  return value && !list.some((s) => s.toLowerCase() === value.toLowerCase()) ? [value, ...list] : list;
}

/** Match a saved value to the list's spelling ("telangana" → "Telangana"); unknown values come back as they are. */
export function canonicalState(current?: string | null): string {
  const value = current?.trim() ?? "";
  return INDIA_STATES.find((s) => s.toLowerCase() === value.toLowerCase()) ?? value;
}
