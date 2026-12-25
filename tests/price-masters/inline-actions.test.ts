import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { listEffective, saveGlobal, type PlatformActor } from "@/modules/price-masters/service";
import { resetDb } from "../helpers";

const ctx = { orgId: "" };
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/auth/session", () => ({
  requireTenant: async () => ({ user: { id: "u1" }, organization: { id: ctx.orgId }, role: "OWNER", permissions: [] }),
  requireSuperadmin: async () => ({ id: "super", platformRole: "SUPERADMIN" }),
}));

const SUPER: PlatformActor = { userId: "super", platformRole: "SUPERADMIN" };
const paper = (price: string) => ({ paper_quality: "Maplitho", gsm_thickness: 70, gsm_price: price, sheet_size: "18X23", sheet_id: 2, no_of_sheets: 0 });
const form = (table: string, values: Record<string, string | number>, id?: string) => {
  const f = new FormData();
  f.set("table", table);
  if (id) f.set("id", id);
  for (const [k, v] of Object.entries(values)) f.set(`f.${k}`, String(v));
  return f;
};

beforeEach(async () => {
  await resetDb();
  ctx.orgId = (await prisma.organization.create({ data: { name: "A" } })).id;
});

describe("inline price actions (unit)", () => {
  it("changing a standard row saves the unit's own price; Back to standard removes it", async () => {
    const { saveUnitPriceInlineAction, removeUnitPriceInlineAction } = await import("../../app/(app)/price-masters/actions");
    await saveGlobal(SUPER, "paper_gsm", paper("2.00"));
    const standard = (await listEffective(ctx.orgId, "paper_gsm"))[0];
    expect(standard.source).toBe("global");

    // The page sends no id for a standard row.
    expect(await saveUnitPriceInlineAction(form("paper_gsm", { ...paper("3.50") }))).toEqual({ ok: true });
    const mine = (await listEffective(ctx.orgId, "paper_gsm"))[0];
    expect(mine).toMatchObject({ source: "override", data: expect.objectContaining({ gsm_price: "3.50" }) });
    expect(mine.globalData).toMatchObject({ gsm_price: "2.00" });

    // Second change goes through the unit's own row id.
    expect(await saveUnitPriceInlineAction(form("paper_gsm", { ...paper("4.25") }, mine.id))).toEqual({ ok: true });
    expect((await listEffective(ctx.orgId, "paper_gsm"))[0].data.gsm_price).toBe("4.25");

    expect(await removeUnitPriceInlineAction(form("paper_gsm", {}, mine.id))).toEqual({ ok: true });
    expect((await listEffective(ctx.orgId, "paper_gsm"))[0]).toMatchObject({ source: "global", data: expect.objectContaining({ gsm_price: "2.00" }) });
  });

  it("returns the error instead of throwing, and does not change anything", async () => {
    const { saveUnitPriceInlineAction } = await import("../../app/(app)/price-masters/actions");
    await saveGlobal(SUPER, "paper_gsm", paper("2.00"));
    expect(await saveUnitPriceInlineAction(form("paper_gsm", { ...paper("-5") }))).toMatchObject({ ok: false, error: expect.any(String) });
    expect(await saveUnitPriceInlineAction(form("nope", {}))).toEqual({ ok: false, error: "Unknown price list." });
    expect((await listEffective(ctx.orgId, "paper_gsm"))[0].source).toBe("global");
  });
});

describe("inline price actions (superadmin)", () => {
  it("edits and deletes a global row in place", async () => {
    const { saveGlobalPriceInlineAction, deleteGlobalPriceInlineAction } = await import("../../app/(admin)/admin/global-prices/actions");
    await saveGlobal(SUPER, "paper_gsm", paper("2.00"));
    const row = await prisma.priceItem.findFirstOrThrow({ where: { table: "paper_gsm", organizationId: null } });
    expect(await saveGlobalPriceInlineAction(form("paper_gsm", paper("2.75"), row.id))).toEqual({ ok: true });
    expect((await prisma.priceItem.findUniqueOrThrow({ where: { id: row.id } })).data).toMatchObject({ gsm_price: "2.75" });
    expect(await deleteGlobalPriceInlineAction(form("paper_gsm", {}, row.id))).toEqual({ ok: true });
    expect(await prisma.priceItem.count({ where: { table: "paper_gsm" } })).toBe(0);
  });
});

describe("add / edit page actions", () => {
  // Digital size and a price left blank, one price not a number, the rest filled in.
  const digital = {
    digital_size: "", use_main_sheet: 0, size: "18X23", sheet_width: "12", sheet_height: "18", printing_item: "Art paper", sheet_qty: "100",
    min_qty_oneside: "abc", min_qty_bothside: "", bulk_qty_oneside: "4", bulk_qty_bothside: "6",
  };
  const fieldErrors = {
    digital_size: "Digital size is required",
    min_qty_oneside: "Min qty oneside must be a number with at most 2 decimals",
    min_qty_bothside: "Min qty bothside is required",
  };

  it("returns a message for every wrong field and saves nothing (unit and superadmin)", async () => {
    const { saveUnitPriceAction } = await import("../../app/(app)/price-masters/actions");
    const { saveGlobalPriceAction } = await import("../../app/(admin)/admin/global-prices/actions");
    expect(await saveUnitPriceAction(undefined, form("digital_printing", digital))).toEqual({ error: "Digital size is required", fieldErrors });
    expect(await saveGlobalPriceAction(undefined, form("digital_printing", digital))).toEqual({ error: "Digital size is required", fieldErrors });
    expect(await prisma.priceItem.count()).toBe(0);
  });

  it("an error that belongs to no single field has no field messages", async () => {
    const { saveGlobalPriceAction } = await import("../../app/(admin)/admin/global-prices/actions");
    await saveGlobal(SUPER, "paper_gsm", paper("2.00"));
    const state = await saveGlobalPriceAction(undefined, form("paper_gsm", paper("3.00")));
    expect(state).toEqual({ error: "A row with these key values already exists in this list.", fieldErrors: undefined });
  });
});
