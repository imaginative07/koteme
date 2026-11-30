/**
 * Per-staff permissions (docs/architecture/16-inventory.md §2). The OWNER always has every
 * permission; a STAFF member has exactly the keys stored on their Membership.permissions.
 * This run covers inventory only — the older owner-only rules (cancel, delete, prices, staff,
 * settings, billing) are unchanged and still checked by role.
 */
export const PERMISSIONS = {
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

export const PERMISSION_PRESETS: Record<string, Permission[]> = {
  "Store keeper": ["inventory.view", "inventory.stock_in", "inventory.issue", "inventory.adjust", "inventory.items", "purchases.view", "purchases.edit"],
  Production: ["inventory.view", "inventory.issue"],
  Accounts: ["inventory.view", "inventory.stock_in", "inventory.costs", "purchases.view", "purchases.edit", "suppliers.edit"],
};

export type Member = { role: "OWNER" | "STAFF"; permissions?: unknown };

/** Stored value → known keys only (unknown or malformed entries are ignored, never trusted). */
export function permissionsOf(m: Member): Set<Permission> {
  if (m.role === "OWNER") return new Set(PERMISSION_KEYS);
  const raw = Array.isArray(m.permissions) ? m.permissions : [];
  return new Set(raw.filter((k): k is Permission => typeof k === "string" && k in PERMISSIONS));
}

export function can(m: Member, key: Permission): boolean {
  return permissionsOf(m).has(key);
}

/** Cleans a submitted list (owner's checklist) to known keys; view is implied by any other inventory key. */
export function normalisePermissions(input: unknown): Permission[] {
  const set = permissionsOf({ role: "STAFF", permissions: input });
  if (set.has("purchases.edit")) set.add("purchases.view");
  if (set.size && !set.has("inventory.view")) set.add("inventory.view");
  return PERMISSION_KEYS.filter((k) => set.has(k));
}
