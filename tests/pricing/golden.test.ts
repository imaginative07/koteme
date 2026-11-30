import { describe, expect, it } from "vitest";
import { checkQuote, listsForLegacyUser, quotes, specFromLegacy } from "./legacy-harness";
import { computeItem } from "@/modules/pricing/compute";

/**
 * Golden tests: re-price real legacy quotations with the legacy price snapshot and compare every
 * cost line with what the old app stored.
 *
 * Only quotations from 2024-11 on are used: earlier ones were made by OLDER versions of the legacy
 * code (paper priced per sheet before the per-kg formula arrived ~3 Nov 2024; "same printing" did
 * not yet force 1 set), and prices have changed since. See docs/architecture/13-pricing-engine.md.
 */
const CURRENT_CODE_SINCE = "2024-11";

/**
 * Owner decision 2026-11-30: a unit's paper rate with the EXACT name wins over the old "name contains"
 * lookup. Legacy user 3 has "Chromo Art Paper" (₹85) listed before "Art paper" (₹90), so the old app
 * priced these Art paper quotations at ₹85; the new engine prices them at ₹90 (#278, quoted at ₹90
 * before the Chromo row existed, now matches). Each listed paper line must be exactly stored × 90 / 85.
 */
const ART_PAPER_EXACT_NAME = [279, 280, 282, 283, 287, 288, 289, 290, 291, 293, 294];
const RATE_CHANGE = 90 / 85;

const recent = quotes.filter((q) => q.createdOn >= CURRENT_CODE_SINCE);
const checks = recent.flatMap(checkQuote);

/** Formulas that matched on EVERY legacy quotation (2020–2026), so they are checked across all of them. */
const STABLE_FORMULAS = new Set(["creasing", "pouch", "punching", "pasting", "embossing"]);
const historyChecks = quotes.flatMap(checkQuote).filter((c) => STABLE_FORMULAS.has(c.component));

describe("stable formulas vs ALL legacy quotations", () => {
  it("covers every stable component", () => {
    for (const c of STABLE_FORMULAS) expect(historyChecks.filter((x) => x.component === c).length).toBeGreaterThanOrEqual(18);
  });
  it("all match", () => {
    const misses = historyChecks.filter((c) => !c.ok).map((c) => `${c.legacyId}:${c.component} expected ${c.expected} got ${c.actual} ${c.error ?? ""}`);
    expect(misses).toEqual([]);
  });
});

describe("pricing engine vs legacy quotations (since Nov 2024)", () => {
  it("covers a meaningful set", () => {
    expect(recent.length).toBeGreaterThanOrEqual(20);
    const n = (c: string) => checks.filter((x) => x.component === c).length;
    expect(n("paper")).toBeGreaterThanOrEqual(15);
    expect(n("offset")).toBeGreaterThanOrEqual(18);
    expect(n("lamination")).toBeGreaterThanOrEqual(7);
    expect(n("total-formula")).toBeGreaterThanOrEqual(21);
    // every component that appears in recent quotations keeps at least this many checks
    for (const [c, min] of Object.entries({ digital: 2, binding: 1, punching: 6, pasting: 3, coating: 1, "special-effect": 1, embossing: 1 })) {
      expect({ c, n: n(c) }).toEqual({ c, n: expect.any(Number) });
      expect(n(c)).toBeGreaterThanOrEqual(min);
    }
  });

  for (const c of checks) {
    const key = `${c.legacyId}:${c.component}`;
    const decided = c.component === "paper" && ART_PAPER_EXACT_NAME.includes(c.legacyId);
    it(`${key}${decided ? " (Art paper at ₹90, owner decision)" : ""}`, () => {
      expect(c.error).toBeUndefined();
      const expected = decided ? Number(c.expected) * RATE_CHANGE : Number(c.expected);
      expect({ key, actual: c.actual }).toEqual({ key, actual: expect.closeTo(expected, 6) });
    });
  }
});

/**
 * Independent end-to-end check: specs are rebuilt from legacy INPUTS only, so computeItem derives the
 * sheet counts, press sheets, areas and every price itself; result must equal the stored total.
 */
const KNOWN_TOTAL_DIFFS = new Set(ART_PAPER_EXACT_NAME);
const rebuilt = recent.map((q) => ({ q, r: specFromLegacy(q) }));
const runnable = rebuilt.filter((x): x is { q: (typeof recent)[number]; r: { spec: Record<string, unknown> } } => "spec" in x.r);

describe("computeItem from rebuilt specs vs stored legacy totals (since Nov 2024)", () => {
  it("rebuilds most recent quotations", () => {
    expect(runnable.length).toBeGreaterThanOrEqual(15);
  });
  for (const { q, r } of runnable) {
    it(`#${q.legacyId}${KNOWN_TOTAL_DIFFS.has(q.legacyId) ? " (Art paper at ₹90, owner decision)" : ""}`, () => {
      const result = computeItem(listsForLegacyUser(q.legacyUserId), r.spec);
      const L = (q.lines ?? {}) as Record<string, unknown>;
      expect(result.sheets.count).toBe(Number(String(L["No Of Required Sheets"] ?? L["Total Sheets Required"]).trim()));
      if (KNOWN_TOTAL_DIFFS.has(q.legacyId)) expect(result.totalRounded).toBeGreaterThan(q.storedTotal!); // paper went up 85 → 90
      else expect(result.totalRounded).toBe(q.storedTotal);
    });
  }
});
