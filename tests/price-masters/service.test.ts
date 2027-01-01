import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { isVisiblePriceTable, LEGACY_PRICE_TABLE_KEYS, naturalKeyOf, parsePriceData, PRICE_TABLE_KEYS, VISIBLE_PRICE_TABLE_KEYS } from "@/modules/price-masters/registry";
import {
  countEffectiveByTable,
  deleteGlobal,
  deleteUnitRow,
  listEffective,
  PriceError,
  saveGlobal,
  saveUnitRow,
  type PlatformActor,
  type UnitActor,
} from "@/modules/price-masters/service";
import { builderOptions } from "@/modules/quotations/options";
import { resetDb } from "../helpers";

const SUPER: PlatformActor = { userId: "super", platformRole: "SUPERADMIN" };
const paper = (price: string, quality = "Maplitho", gsm = 70) => ({
  paper_quality: quality,
  gsm_thickness: gsm,
  gsm_price: price,
  sheet_size: "18X23",
  sheet_id: 2,
  no_of_sheets: 0,
});

let A: UnitActor;
let B: UnitActor;

beforeEach(async () => {
  await resetDb();
  const a = await prisma.organization.create({ data: { name: "A" } });
  const b = await prisma.organization.create({ data: { name: "B" } });
  A = { userId: "ua", organizationId: a.id, role: "OWNER" };
  B = { userId: "ub", organizationId: b.id, role: "OWNER" };
});

describe("registry", () => {
  it("has all 24 legacy tables plus thermal lamination, foiling, plotter cutting and the 2 paper bag lists; scripts read only the legacy ones", () => {
    expect(LEGACY_PRICE_TABLE_KEYS).toHaveLength(24);
    expect(PRICE_TABLE_KEYS).toHaveLength(29);
    expect(PRICE_TABLE_KEYS.filter((t) => !LEGACY_PRICE_TABLE_KEYS.includes(t))).toEqual(["thermal_lamination_prices", "foiling_prices", "plotter_cutting", "paper_bag_pasting", "paper_bag_rope"]);
  });

  it("hides paper bag rope from the price screens and new quotations, and nothing else", () => {
    expect(PRICE_TABLE_KEYS.filter((t) => !VISIBLE_PRICE_TABLE_KEYS.includes(t))).toEqual(["paper_bag_rope"]);
    expect([isVisiblePriceTable("paper_bag_rope"), isVisiblePriceTable("paper_bag_pasting"), isVisiblePriceTable("nope")]).toEqual([false, true, false]);
    const row = (data: Record<string, string>) => [{ source: "global" as const, order: 1, data }];
    const o = builderOptions({ paper_bag_rope: row({ rope_type: "Cotton" }), paper_bag_pasting: row({ card_quality: "Kraft" }) });
    expect(o.bagRopes).toEqual([]);
    expect(o.pasting).toEqual([{ table: "paper_bag_pasting", quality: "Kraft" }]);
  });

  it("validates foiling rows: only Regular or Digital", () => {
    const row = (foil_type: string) => ({ foil_type, min_price: "2500", price_per_inch: "0.72" });
    expect(parsePriceData("foiling_prices", row("Digital"))).toEqual({ ok: true, data: row("Digital") });
    expect(parsePriceData("foiling_prices", row("Gold"))).toMatchObject({ ok: false, error: "Foiling type must be Regular or Digital" });
    expect(parsePriceData("foiling_prices", row("")).ok).toBe(false);
  });

  it("validates paper bag rope rows", () => {
    expect(parsePriceData("paper_bag_rope", { rope_type: "Cotton", price_per_bag: "1.50", min_price: "300" })).toEqual({ ok: true, data: { rope_type: "Cotton", price_per_bag: "1.50", min_price: "300" } });
    expect(parsePriceData("paper_bag_rope", { rope_type: "Cotton", price_per_bag: "-1", min_price: "300" }).ok).toBe(false);
    expect(parsePriceData("paper_bag_rope", { rope_type: "", price_per_bag: "1", min_price: "300" }).ok).toBe(false);
  });

  it("validates fields, keeps money as exact strings, rejects unknown fields", () => {
    const ok = parsePriceData("paper_gsm", paper("2.55"));
    expect(ok).toEqual({ ok: true, data: expect.objectContaining({ gsm_price: "2.55", gsm_thickness: 70 }) });
    expect(parsePriceData("paper_gsm", paper("-1")).ok).toBe(false);
    expect(parsePriceData("paper_gsm", paper("1.234")).ok).toBe(false);
    expect(parsePriceData("paper_gsm", { ...paper("1"), hack: 1 }).ok).toBe(false);
    expect(parsePriceData("paper_gsm", { ...paper("1"), paper_quality: "" }).ok).toBe(false); // key field required
  });

  it("natural key ignores case and spacing", () => {
    const a = parsePriceData("paper_gsm", paper("1", " maplitho ")) as { ok: true; data: Record<string, string | number | null> };
    const b = parsePriceData("paper_gsm", paper("9", "MAPLITHO")) as { ok: true; data: Record<string, string | number | null> };
    expect(naturalKeyOf("paper_gsm", a.data)).toBe(naturalKeyOf("paper_gsm", b.data));
  });
});

describe("ownership rules", () => {
  it("foiling: superadmin sets the global price, a unit's edit stays private", async () => {
    const row = (min_price: string) => ({ foil_type: "Digital", min_price, price_per_inch: "0.72" });
    await expect(saveGlobal({ userId: "x", platformRole: "ADMIN" }, "foiling_prices", row("2500"))).rejects.toBeInstanceOf(PriceError);
    await saveGlobal(SUPER, "foiling_prices", row("2500"));
    await saveUnitRow(A, "foiling_prices", row("2800"));
    const price = async (u: UnitActor) => (await listEffective(u.organizationId, "foiling_prices")).map((r) => [r.source, r.data.min_price]);
    expect(await price(A)).toEqual([["override", "2800"]]);
    expect(await price(B)).toEqual([["global", "2500"]]);
  });

  it("foiling: an old per-size row cannot be edited into a price for every sheet", async () => {
    const data = { foil_type: "Regular", size: "18X23", min_price: "1800", price_per_inch: "0.72" };
    const old = await prisma.priceItem.create({ data: { table: "foiling_prices", organizationId: null, orgKey: "GLOBAL", naturalKey: "regular|18x23", data } });
    const next = { foil_type: "Regular", min_price: "1", price_per_inch: "1" };
    await expect(saveGlobal(SUPER, "foiling_prices", next, old.id)).rejects.toThrow("old price");
    const own = await prisma.priceItem.create({ data: { table: "foiling_prices", organizationId: A.organizationId, orgKey: A.organizationId, naturalKey: "regular|18x23", baseId: old.id, data } });
    await expect(saveUnitRow(A, "foiling_prices", next, own.id)).rejects.toThrow("old price");
    expect((await prisma.priceItem.findUniqueOrThrow({ where: { id: old.id } })).data).toEqual(data);
  });

  it("plotter cutting: validated, superadmin sets the global price, a unit's edit and sizes stay private", async () => {
    const row = (small_price: string, size = "13X19", material = "Sticker") => ({ size, material, sheet_width: "12.5", sheet_height: "18.5", sheet_qty: 100, small_price, bulk_price: "8" });
    expect(parsePriceData("plotter_cutting", row("10")).ok).toBe(true);
    expect(parsePriceData("plotter_cutting", row("10", "13X19", "Foam"))).toMatchObject({ ok: false, error: "Material must be Card or Sticker" });
    await expect(saveGlobal({ userId: "x", platformRole: "ADMIN" }, "plotter_cutting", row("10"))).rejects.toBeInstanceOf(PriceError);
    await saveGlobal(SUPER, "plotter_cutting", row("10"));
    await saveUnitRow(A, "plotter_cutting", row("12"));
    await saveUnitRow(A, "plotter_cutting", row("15", "12X18", "Card"));
    const seen = async (u: UnitActor) => (await listEffective(u.organizationId, "plotter_cutting")).map((r) => [r.source, r.data.size, r.data.small_price]);
    expect(await seen(A)).toEqual([["private", "12X18", "15"], ["override", "13X19", "12"]]);
    expect(await seen(B)).toEqual([["global", "13X19", "10"]]);
  });

  it("counts the rows a unit sees: an override counts once, other units' rows never", async () => {
    await saveGlobal(SUPER, "paper_gsm", paper("2"));
    await saveGlobal(SUPER, "paper_gsm", paper("3", "Art paper"));
    await saveUnitRow(A, "paper_gsm", paper("5")); // override
    await saveUnitRow(A, "paper_gsm", paper("6", "Kraft")); // private
    for (const [unit, n] of [[A, 3], [B, 2]] as const) {
      expect((await countEffectiveByTable(unit.organizationId)).paper_gsm).toBe(n);
      expect(await listEffective(unit.organizationId, "paper_gsm")).toHaveLength(n);
    }
  });

  it("thermal lamination: superadmin sets the global price, a unit's edit stays private", async () => {
    const row = (price: string) => ({ lamination_type: "Matt Lamination", min_price: "500", price_per_inch: price });
    await expect(saveGlobal({ userId: "x", platformRole: "ADMIN" }, "thermal_lamination_prices", row("0.90"))).rejects.toBeInstanceOf(PriceError);
    await saveGlobal(SUPER, "thermal_lamination_prices", row("0.90"));
    await saveUnitRow(A, "thermal_lamination_prices", row("1.20"));
    const price = async (org: string) => (await listEffective(org, "thermal_lamination_prices")).map((r) => [r.source, r.data.price_per_inch]);
    expect(await price(A.organizationId)).toEqual([["override", "1.20"]]);
    expect(await price(B.organizationId)).toEqual([["global", "0.90"]]);
  });

  it("1. only the superadmin writes global rows", async () => {
    await expect(saveGlobal({ userId: "x", platformRole: "ADMIN" }, "paper_gsm", paper("2"))).rejects.toBeInstanceOf(PriceError);
    await expect(saveGlobal({ userId: "x", platformRole: "NONE" }, "paper_gsm", paper("2"))).rejects.toBeInstanceOf(PriceError);
    await saveGlobal(SUPER, "paper_gsm", paper("2"));
    await expect(saveGlobal(SUPER, "paper_gsm", paper("3"))).rejects.toThrow(/already exists/); // no duplicate global rows
  });

  it("2-3. units see globals by default; an override is private to that unit", async () => {
    const g = await saveGlobal(SUPER, "paper_gsm", paper("2.00"));
    const o = await saveUnitRow(A, "paper_gsm", paper("2.50"));
    expect(o!.baseId).toBe(g!.id);

    const effA = await listEffective(A.organizationId, "paper_gsm");
    expect(effA).toEqual([expect.objectContaining({ source: "override", data: expect.objectContaining({ gsm_price: "2.50" }) })]);
    const effB = await listEffective(B.organizationId, "paper_gsm");
    expect(effB).toEqual([expect.objectContaining({ source: "global", data: expect.objectContaining({ gsm_price: "2.00" }) })]);
  });

  it("4. private additions are visible only to their unit", async () => {
    await saveUnitRow(A, "paper_gsm", paper("5.00", "My Special"));
    expect((await listEffective(A.organizationId, "paper_gsm")).map((r) => r.source)).toEqual(["private"]);
    expect(await listEffective(B.organizationId, "paper_gsm")).toEqual([]);
  });

  it("5. reset to default removes the override and the global row applies again", async () => {
    await saveGlobal(SUPER, "paper_gsm", paper("2.00"));
    const o = await saveUnitRow(A, "paper_gsm", paper("2.50"));
    await deleteUnitRow(A, o!.id);
    expect(await listEffective(A.organizationId, "paper_gsm")).toEqual([
      expect.objectContaining({ source: "global", data: expect.objectContaining({ gsm_price: "2.00" }) }),
    ]);
  });

  it("6. a global change reaches units without an override; overrides keep their price and are flagged", async () => {
    const g = await saveGlobal(SUPER, "paper_gsm", paper("2.00"));
    await saveUnitRow(A, "paper_gsm", paper("2.50"));
    await new Promise((r) => setTimeout(r, 5));
    await saveGlobal(SUPER, "paper_gsm", paper("3.00"), g!.id);
    const [a] = await listEffective(A.organizationId, "paper_gsm");
    expect(a).toEqual(expect.objectContaining({ source: "override", globalChangedSinceOverride: true, data: expect.objectContaining({ gsm_price: "2.50" }) }));
    expect(a.globalData).toEqual(expect.objectContaining({ gsm_price: "3.00" }));
    const [b] = await listEffective(B.organizationId, "paper_gsm");
    expect(b.data).toEqual(expect.objectContaining({ gsm_price: "3.00" }));
  });

  it("a unit cannot edit or delete a global row or another unit's row", async () => {
    const g = await saveGlobal(SUPER, "paper_gsm", paper("2.00"));
    const bRow = await saveUnitRow(B, "paper_gsm", paper("9.00", "B only"));
    await expect(saveUnitRow(A, "paper_gsm", paper("1.00"), g!.id)).rejects.toBeInstanceOf(PriceError);
    await expect(saveUnitRow(A, "paper_gsm", paper("1.00", "B only"), bRow!.id)).rejects.toBeInstanceOf(PriceError);
    await expect(deleteUnitRow(A, g!.id)).rejects.toBeInstanceOf(PriceError);
    await expect(deleteUnitRow(A, bRow!.id)).rejects.toBeInstanceOf(PriceError);
    expect(await prisma.priceItem.count()).toBe(2);
    expect((await prisma.priceItem.findUniqueOrThrow({ where: { id: g!.id } })).data).toEqual(expect.objectContaining({ gsm_price: "2.00" }));
  });

  it("staff cannot change prices", async () => {
    await expect(saveUnitRow({ ...A, role: "STAFF" }, "paper_gsm", paper("1"))).rejects.toThrow(/permission/);
  });

  it("staff granted prices.edit can change prices", async () => {
    await expect(saveUnitRow({ ...A, role: "STAFF", permissions: ["prices.edit"] }, "paper_gsm", paper("1"))).resolves.toBeTruthy();
  });

  it("an override's key fields cannot be changed", async () => {
    await saveGlobal(SUPER, "paper_gsm", paper("2.00"));
    const o = await saveUnitRow(A, "paper_gsm", paper("2.50"));
    await expect(saveUnitRow(A, "paper_gsm", paper("2.50", "Other"), o!.id)).rejects.toThrow(/key fields/);
  });

  it("saving the same key twice updates the unit's row instead of duplicating", async () => {
    await saveUnitRow(A, "paper_gsm", paper("2.50"));
    await saveUnitRow(A, "paper_gsm", paper("2.75"));
    const rows = await listEffective(A.organizationId, "paper_gsm");
    expect(rows).toHaveLength(1);
    expect(rows[0].data.gsm_price).toBe("2.75");
  });

  it("deleting a global row keeps units' overrides as their private rows", async () => {
    const g = await saveGlobal(SUPER, "paper_gsm", paper("2.00"));
    await saveUnitRow(A, "paper_gsm", paper("2.50"));
    await deleteGlobal(SUPER, g!.id);
    expect(await listEffective(A.organizationId, "paper_gsm")).toEqual([
      expect.objectContaining({ source: "private", data: expect.objectContaining({ gsm_price: "2.50" }) }),
    ]);
    expect(await listEffective(B.organizationId, "paper_gsm")).toEqual([]);
  });

  it("single-row tables: one global row, one override per unit", async () => {
    const g = await saveGlobal(SUPER, "embossing", { min_qty: 1000, min_price: "500.00", price: "0.50" });
    await expect(saveGlobal(SUPER, "embossing", { min_qty: 1, min_price: "1", price: "1" })).rejects.toThrow(/already exists/);
    const o = await saveUnitRow(A, "embossing", { min_qty: 500, min_price: "400", price: "0.40" });
    expect(o!.baseId).toBe(g!.id);
  });

  it("a superadmin cannot change the key of a global row that units have customised", async () => {
    const g = await saveGlobal(SUPER, "paper_gsm", paper("2.00"));
    await saveGlobal(SUPER, "paper_gsm", paper("2.10", "Maplitho", 72), g!.id); // no overrides yet: allowed
    await saveUnitRow(A, "paper_gsm", paper("2.50", "Maplitho", 72));
    await expect(saveGlobal(SUPER, "paper_gsm", paper("2.10", "Maplitho", 80), g!.id)).rejects.toThrow(/key fields/);
    await saveGlobal(SUPER, "paper_gsm", paper("2.20", "Maplitho", 72), g!.id); // value change still fine
  });

  it("required price fields cannot be blank in any row", async () => {
    await saveGlobal(SUPER, "paper_gsm", paper("2.00"));
    await expect(saveUnitRow(A, "paper_gsm", { ...paper("1"), gsm_price: "" })).rejects.toThrow(/required/i);
    await expect(saveGlobal(SUPER, "paper_gsm", { ...paper("1", "X"), gsm_price: null })).rejects.toThrow(/required/i);
    expect((await listEffective(A.organizationId, "paper_gsm"))[0].source).toBe("global");
  });

  it("keys differing only by accent or case are separate rows (binary collation)", async () => {
    await saveUnitRow(A, "gsm_prices", { paper_quality: "matt", paper_price_per_kg: "50" });
    await saveUnitRow(A, "gsm_prices", { paper_quality: "mätt", paper_price_per_kg: "60" });
    const rows = await listEffective(A.organizationId, "gsm_prices");
    expect(rows.map((r) => [r.data.paper_quality, r.data.paper_price_per_kg])).toEqual([["matt", "50"], ["mätt", "60"]]);
  });

  it("two simultaneous first saves of the same key both succeed and leave one row", async () => {
    const results = await Promise.allSettled([
      saveUnitRow(A, "gsm_prices", { paper_quality: "Kraft", paper_price_per_kg: "50" }),
      saveUnitRow(A, "gsm_prices", { paper_quality: "Kraft", paper_price_per_kg: "55" }),
    ]);
    expect(results.every((r) => r.status === "fulfilled")).toBe(true);
    expect(await prisma.priceItem.count({ where: { organizationId: A.organizationId } })).toBe(1);
  });

  it("the database refuses a global row with a base and a mismatched org_key", async () => {
    const g = await saveGlobal(SUPER, "paper_gsm", paper("2.00"));
    await expect(
      prisma.priceItem.create({ data: { table: "paper_gsm", orgKey: "GLOBAL", naturalKey: "x", data: {}, baseId: g!.id } }),
    ).rejects.toThrow();
    await expect(
      prisma.priceItem.create({ data: { table: "paper_gsm", orgKey: "GLOBAL", organizationId: A.organizationId, naturalKey: "y", data: {} } }),
    ).rejects.toThrow();
  });
});
