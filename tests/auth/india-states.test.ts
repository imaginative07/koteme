import { describe, expect, it } from "vitest";
import { INDIA_STATES, canonicalState, stateOptions } from "@/lib/geo/india-states";

describe("India state list", () => {
  it("has 28 states and 8 union territories, no duplicates", () => {
    expect(INDIA_STATES).toHaveLength(36);
    expect(new Set(INDIA_STATES).size).toBe(36);
  });
  it("keeps an old free-text value selectable so editing never erases it", () => {
    expect(stateOptions("hyd")[0]).toBe("hyd");
    expect(stateOptions("hyd")).toHaveLength(37);
  });
  it("does not duplicate a value already in the list, whatever its case", () => {
    expect(stateOptions("telangana")).toHaveLength(36);
    expect(canonicalState("telangana")).toBe("Telangana");
  });
  it("empty or missing values add nothing", () => {
    expect(stateOptions(null)).toHaveLength(36);
    expect(stateOptions("  ")).toHaveLength(36);
    expect(canonicalState(undefined)).toBe("");
  });
});
