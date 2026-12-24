/**
 * Per-staff permissions (owner decision 2026-12-01: the owner controls every module per staff member).
 * - OWNER always has every key. Billing and staff management are OWNER-only and have no key at all.
 * - STAFF has the keys stored on Membership.permissions (a JSON array). A missing value (null) means
 *   BASELINE = what staff could do before permissions existed, so nothing breaks for existing staff.
 *   An empty array means "no access".
 * - Keys imply their module's view key (and money implies jobs view), applied when reading and saving.
 * Checked in server actions, route handlers, pages AND in services that used to check the role.
 */
export const PERMISSIONS = {
  "quotations.view": "See quotations",
  "quotations.edit": "Create and edit quotations (editing a finalised one also needs Finalise)",
  "quotations.finalise": "Finalise quotations (uses the unit's credits)",
  "quotations.cancel": "Cancel finalised quotations",
  "quotations.send": "Send quotations (email, WhatsApp, share links)",
  "customers.view": "See customers",
  "customers.edit": "Add and edit customers",
  "customers.delete": "Remove customers",
  "customers.export": "Export customers (CSV)",
  "jobs.view": "See jobs",
  "jobs.edit": "Create and edit jobs, change their status",
  "jobs.money": "See job amounts, payments and balances",
  "jobs.payments": "Record payments received",
  "jobs.delete": "Remove jobs",
  "prices.edit": "Change price lists",
  "settings.edit": "Change unit details and logo",
  "inventory.view": "See stock and history",
  "inventory.stock_in": "Add stock (stock in, opening stock)",
  "inventory.issue": "Take stock out (use, issue to jobs)",
  "inventory.adjust": "Adjust stock (wastage, damage, count corrections, transfers, reversals)",
  "inventory.items": "Create and edit items, categories and locations",
  "inventory.costs": "See rates, average cost and stock value",
  "purchases.view": "See purchase bills and what is owed to suppliers",
  "purchases.edit": "Enter, post and cancel purchase bills; record supplier payments",
  "suppliers.edit": "Add and edit suppliers",
} as const;

export type Permission = keyof typeof PERMISSIONS;
export const PERMISSION_KEYS = Object.keys(PERMISSIONS) as Permission[];

/** Checklist groups for the Staff page. */
export const PERMISSION_GROUPS: { title: string; keys: Permission[] }[] = [
  { title: "Quotations", keys: ["quotations.view", "quotations.edit", "quotations.finalise", "quotations.send", "quotations.cancel"] },
  { title: "Customers", keys: ["customers.view", "customers.edit", "customers.delete", "customers.export"] },
  { title: "Jobs", keys: ["jobs.view", "jobs.edit", "jobs.money", "jobs.payments", "jobs.delete"] },
  { title: "Inventory", keys: ["inventory.view", "inventory.stock_in", "inventory.issue", "inventory.adjust", "inventory.items", "inventory.costs"] },
  { title: "Purchases", keys: ["purchases.view", "purchases.edit", "suppliers.edit"] },
  { title: "Setup", keys: ["prices.edit", "settings.edit"] },
];

/** What every staff member could do before per-staff permissions (kept for existing and new staff). */
export const BASELINE: Permission[] = [
  "quotations.view", "quotations.edit", "quotations.finalise", "quotations.send",
  "customers.view", "customers.edit",
  "jobs.view", "jobs.edit", "jobs.money", "jobs.payments",
];

const INVENTORY_KEYS = PERMISSION_KEYS.filter((k) => k.startsWith("inventory.") || k.startsWith("purchases.") || k.startsWith("suppliers."));
const ALL_EXCEPT_OWNER = PERMISSION_KEYS;

export const PERMISSION_PRESETS: Record<string, Permission[]> = {
  "Full access (not billing or staff)": ALL_EXCEPT_OWNER,
  Sales: ["quotations.view", "quotations.edit", "quotations.finalise", "quotations.send", "customers.view", "customers.edit", "jobs.view", "jobs.edit"],
  Production: ["jobs.view", "jobs.edit", "inventory.view", "inventory.issue"],
  Accounts: ["quotations.view", "customers.view", "jobs.view", "jobs.money", "jobs.payments", "inventory.view", "inventory.costs", "purchases.view", "purchases.edit", "suppliers.edit"],
  "Store keeper": ["inventory.view", "inventory.stock_in", "inventory.issue", "inventory.adjust", "inventory.items", "purchases.view", "purchases.edit"],
  "Same as before": BASELINE,
};

export type Member = { role: "OWNER" | "STAFF"; permissions?: unknown };

/** Adds the keys implied by others (module view keys; money ⇒ jobs view; payments ⇒ money). */
function withImplied(set: Set<Permission>): Set<Permission> {
  const has = (prefix: string) => [...set].some((k) => k.startsWith(prefix));
  if (has("quotations.")) set.add("quotations.view");
  if (has("customers.")) set.add("customers.view");
  if (set.has("jobs.payments")) set.add("jobs.money");
  if (has("jobs.")) set.add("jobs.view");
  if (set.has("purchases.edit")) set.add("purchases.view");
  if ([...set].some((k) => INVENTORY_KEYS.includes(k))) set.add("inventory.view");
  return set;
}

/** Stored value → known keys only (unknown or malformed entries are ignored, never trusted). */
export function permissionsOf(m: Member): Set<Permission> {
  if (m.role === "OWNER") return new Set(PERMISSION_KEYS);
  if (m.permissions === null || m.permissions === undefined) return new Set(BASELINE);
  const raw = Array.isArray(m.permissions) ? m.permissions : [];
  return withImplied(new Set(raw.filter((k): k is Permission => typeof k === "string" && k in PERMISSIONS)));
}

export function can(m: Member, key: Permission): boolean {
  return permissionsOf(m).has(key);
}

/** Cleans a submitted list (owner's checklist) to known keys plus implied keys. Empty = no access. */
export function normalisePermissions(input: unknown): Permission[] {
  const set = withImplied(new Set((Array.isArray(input) ? input : []).filter((k): k is Permission => typeof k === "string" && k in PERMISSIONS)));
  return PERMISSION_KEYS.filter((k) => set.has(k));
}
