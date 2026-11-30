import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { listsForOrg } from "@/modules/pricing/lists";
import { computeItem } from "@/modules/pricing/compute";
import { saveGlobal, saveUnitRow } from "@/modules/price-masters/service";
import { resetDb } from "../helpers";

const SUPER = { userId: "s", platformRole: "SUPERADMIN" as const };
let A: { userId: string; organizationId: string; role: "OWNER" };
let B: { userId: string; organizationId: string; role: "OWNER" };

beforeEach(async () => {
  await resetDb();
  A = { userId: "a", organizationId: (await prisma.organization.create({ data: { name: "A" } })).id, role: "OWNER" };
  B = { userId: "b", organizationId: (await prisma.organization.create({ data: { name: "B" } })).id, role: "OWNER" };
  await saveGlobal(SUPER, "sheet", { sheet_size: "23X36", sheet_width: "22.5", sheet_height: "35", sheet_area: "534192", paper_type: 1, status: 0 });
  await saveGlobal(SUPER, "gsm_prices", { paper_quality: "Art paper", paper_price_per_kg: "80.00" });
  await saveGlobal(SUPER, "offsetprices", { paper_size: "18X23", sheet_area: "414", price: "2300.00", no_of_impressions: 1000, no_of_color: 4, price_difference: "300.00", printing_type: "Regular", status: 1 });
});

const spec = {
  product: "Brochures", quantity: 1000, pagesInItem: 12, itemSize: { kind: "standard", value: "1/16" },
  printing: { kind: "offset", sheetSize: "23X36", paper: { quality: "Art paper", gsm: 300 }, pressSize: "18X23", colors: 4, sides: "one", samePrinting: true },
};

describe("listsForOrg feeds the engine with each unit's effective prices", () => {
  it("unit override changes only that unit's price", async () => {
    await saveUnitRow(A, "gsm_prices", { paper_quality: "Art paper", paper_price_per_kg: "85.00" });
    const a = computeItem(await listsForOrg(A.organizationId), spec);
    const b = computeItem(await listsForOrg(B.organizationId), spec);
    expect(a.lines.find((l) => l.key === "paper")!.amount).toBeCloseTo(5095.07722007722, 6); // 85 / kg
    expect(b.lines.find((l) => l.key === "paper")!.amount).toBeCloseTo(4795.36679536679, 6); // 80 / kg
    expect(a.lines.find((l) => l.key === "offset")!.amount).toBe(2300);
  });
  it("hides the overridden global row (no duplicate rows for the unit)", async () => {
    await saveUnitRow(A, "gsm_prices", { paper_quality: "Art paper", paper_price_per_kg: "85.00" });
    const lists = await listsForOrg(A.organizationId);
    expect(lists.gsm_prices.map((r) => [r.source, r.data.paper_price_per_kg])).toEqual([["unit", "85.00"]]);
  });
  it("never includes another unit's rows", async () => {
    await saveUnitRow(B, "gsm_prices", { paper_quality: "Secret paper", paper_price_per_kg: "1.00" });
    const lists = await listsForOrg(A.organizationId);
    expect(lists.gsm_prices.some((r) => r.data.paper_quality === "Secret paper")).toBe(false);
  });
});
