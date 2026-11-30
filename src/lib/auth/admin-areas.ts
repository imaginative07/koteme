/** Admin areas (no framework imports, so services and tests can use it). */
export type AdminArea = "units" | "billing";
export const ADMIN_AREAS: Record<AdminArea, string> = { units: "Units & users", billing: "Billing & income" };

/** Areas a platform user may VIEW. SUPERADMIN: all. ADMIN: those the superadmin gave them. */
export function adminAreas(user: { platformRole: string; adminAccess?: unknown }): AdminArea[] {
  if (user.platformRole === "SUPERADMIN") return ["units", "billing"];
  if (user.platformRole !== "ADMIN" || !Array.isArray(user.adminAccess)) return [];
  return user.adminAccess.filter((a): a is AdminArea => a === "units" || a === "billing");
}
