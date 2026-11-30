import { describe, expect, it } from "vitest";
import { computeItem } from "@/modules/pricing/compute";
import { specFromLegacy } from "@/modules/legacy/quote-spec";
import { listsForLegacyUser, quotes } from "../pricing/legacy-harness";

describe("legacy quotation → spec (import mode)", () => {
  const withBinding = quotes.filter((q) => q.lines && (q.lines as Record<string, unknown>).Binding);
  it("tests skip quotations without a stored binding size; the import fills 'small' and says so", () => {
    expect(withBinding.length).toBeGreaterThan(0);
    const q = withBinding[0];
    expect(specFromLegacy({ quotation: q.lines, estimation: q.spec })).toEqual({ skip: "binding size not stored in legacy data" });
    const r = specFromLegacy({ quotation: q.lines, estimation: q.spec }, { guess: true });
    expect("spec" in r && (r.spec.binding as { size: string }).size).toBe("small");
    expect("notes" in r && r.notes.join(" ")).toMatch(/Binding size/);
  });
  it("most converted legacy quotations re-price with the unit's lists", () => {
    let ok = 0;
    let all = 0;
    for (const q of quotes.slice(-40)) {
      const r = specFromLegacy({ quotation: q.lines, estimation: q.spec }, { guess: true });
      if (!("spec" in r)) continue;
      all++;
      try {
        computeItem(listsForLegacyUser(q.legacyUserId), r.spec);
        ok++;
      } catch {
        /* old paper names no longer priced */
      }
    }
    expect(ok / all).toBeGreaterThan(0.6);
  });
  it("strips HTML from legacy text fields", () => {
    const q = quotes.find((x) => x.spec && (x.spec as Record<string, unknown>)["Paper Quality"])!;
    const r = specFromLegacy({ quotation: q.lines, estimation: { ...(q.spec as object), "Paper Quality": "<div>Duplex Greyback</div>" } }, { guess: true });
    if ("spec" in r && (r.spec.printing as { paper?: { quality: string } }).paper) {
      expect((r.spec.printing as { paper: { quality: string } }).paper.quality).toBe("Duplex Greyback");
    }
  });
});
