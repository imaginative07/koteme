import { describe, expect, it } from "vitest";
import { BASELINE, PERMISSION_GROUPS, PERMISSION_KEYS, PERMISSION_PRESETS, can, normalisePermissions, permissionsOf } from "@/lib/auth/permissions";

describe("per-staff permissions", () => {
  it("owner has everything; missing value = baseline (old staff access); empty list = nothing", () => {
    expect(permissionsOf({ role: "OWNER" }).size).toBe(PERMISSION_KEYS.length);
    expect([...permissionsOf({ role: "STAFF" })].sort()).toEqual([...BASELINE].sort());
    expect([...permissionsOf({ role: "STAFF", permissions: null })].sort()).toEqual([...BASELINE].sort());
    expect(permissionsOf({ role: "STAFF", permissions: [] }).size).toBe(0);
    expect(permissionsOf({ role: "STAFF", permissions: "quotations.view" }).size).toBe(0); // malformed → nothing
    // baseline = what staff could do before: no cancel, delete, export, prices, settings, inventory
    for (const k of ["quotations.cancel", "customers.delete", "customers.export", "jobs.delete", "prices.edit", "settings.edit", "inventory.view"] as const) {
      expect(can({ role: "STAFF" }, k)).toBe(false);
    }
  });
  it("implied view keys; payments ⇒ money ⇒ jobs view; unknown keys dropped", () => {
    expect(normalisePermissions(["quotations.finalise", "jobs.payments", "bogus", "purchases.edit"])).toEqual([
      "quotations.view", "quotations.finalise", "jobs.view", "jobs.money", "jobs.payments", "inventory.view", "purchases.view", "purchases.edit",
    ]);
    expect(can({ role: "STAFF", permissions: ["customers.delete"] }, "customers.view")).toBe(true);
    expect(normalisePermissions([])).toEqual([]);
    expect(normalisePermissions("x")).toEqual([]);
  });
  it("every key is in a checklist group; presets only use known keys; no billing/staff keys exist", () => {
    expect(PERMISSION_GROUPS.flatMap((g) => g.keys).sort()).toEqual([...PERMISSION_KEYS].sort());
    for (const ks of Object.values(PERMISSION_PRESETS)) for (const k of ks) expect(PERMISSION_KEYS).toContain(k);
    expect(PERMISSION_KEYS.some((k) => /billing|staff/.test(k))).toBe(false);
  });
});
