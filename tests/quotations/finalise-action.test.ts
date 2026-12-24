import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { saveGlobal } from "@/modules/price-masters/service";
import { previewFinalise, previewNewFinalise } from "@/modules/quotations/service";
import { quotedTotal } from "@/modules/quotations/part-quotes";
import { resetDb } from "../helpers";

const session = vi.hoisted(() => ({ organizationId: "", role: "OWNER", permissions: null as unknown }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/auth/session", () => ({
  requireTenant: async () => ({ user: { id: "u1" }, organization: { id: session.organizationId }, role: session.role, permissions: session.permissions }),
}));
import { finaliseAction, reviseAction, saveQuotationAction } from "../../app/(app)/quotations/actions";

const SUPER = { userId: "s", platformRole: "SUPERADMIN" as const };
const items = (quality = "Art paper") => [{ title: "Brochure", parts: [{ label: "Main", spec: {
  product: "Brochures", quantity: 1000, pagesInItem: 12, itemSize: { kind: "standard", value: "1/16" },
  printing: { kind: "offset", sheetSize: "23X36", paper: { quality, gsm: 300 }, pressSize: "18X23", colors: 4, sides: "one", samePrinting: true },
} }] }];
let customerId: string, orgId: string, otherId: string;
const credits = async () => (await prisma.organization.findUniqueOrThrow({ where: { id: orgId } })).monthlyCredits;
const status = async (id: string) => (await prisma.quotation.findUniqueOrThrow({ where: { id } })).status;
const save = async (quality?: string) => {
  const r = await saveQuotationAction(null, { revision: 1, version: 1 }, { customerId, items: items(quality), gstPercent: 18 });
  if (!r.ok) throw new Error(r.error);
  return r.data!;
};

beforeEach(async () => {
  await resetDb();
  await saveGlobal(SUPER, "sheet", { sheet_size: "23X36", sheet_width: "22.5", sheet_height: "35", sheet_area: "534192", paper_type: 1, status: 0 });
  await saveGlobal(SUPER, "gsm_prices", { paper_quality: "Art paper", paper_price_per_kg: "85.00" });
  await saveGlobal(SUPER, "offsetprices", { paper_size: "18X23", sheet_area: "414", price: "2300.00", no_of_impressions: 1000, no_of_color: 4, price_difference: "300.00", printing_type: "Regular", status: 1 });
  const free = await prisma.plan.findFirstOrThrow();
  const org = (name: string) => prisma.organization.create({ data: { name, planId: free.id, monthlyCredits: 20, currentPeriodStart: new Date() } });
  orgId = (await org("A")).id;
  otherId = (await org("B")).id;
  customerId = (await prisma.customer.create({ data: { organizationId: orgId, companyName: "Cust" } })).id;
  Object.assign(session, { organizationId: orgId, role: "OWNER", permissions: null });
});

describe("Finalise from the form: one click saves, then finalises at the cost shown", () => {
  it("costs what the new-quotation form showed, once", async () => {
    const shown = await previewNewFinalise({ organizationId: orgId });
    expect([shown.cost, shown.balance]).toEqual([4, 20]);
    const d = await save();
    expect(d).toMatchObject({ total: 8727.28, unpriced: [] }); // (5096 + 2300) + 18%
    const saved = await previewFinalise({ userId: "u1", organizationId: orgId, role: "OWNER" }, d.id);
    expect([saved.cost, saved.balance]).toEqual([shown.cost, shown.balance]);
    expect(await credits()).toBe(20);
    expect(await status(d.id)).toBe("DRAFT");
    const confirm = { id: d.id, revision: d.revision, version: d.version, confirmedCost: shown.cost };
    expect(await finaliseAction(confirm)).toEqual({ ok: true });
    expect(await status(d.id)).toBe("FINALISED");
    expect(await credits()).toBe(20 - shown.cost);
    expect((await finaliseAction(confirm)).ok).toBe(false);
    expect(await credits()).toBe(20 - shown.cost);
  });
  it("stays a draft when credits run out", async () => {
    const d = await save();
    await prisma.organization.update({ where: { id: orgId }, data: { monthlyCredits: 3 } });
    const r = await finaliseAction({ id: d.id, revision: d.revision, version: d.version, confirmedCost: 4 });
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/Not enough credits/) });
    expect([await status(d.id), await credits()]).toEqual(["DRAFT", 3]);
  });
  it("refuses a cost that was not shown, or a draft saved again since", async () => {
    const d = await save();
    const base = { id: d.id, revision: d.revision, version: d.version };
    expect((await finaliseAction({ ...base, confirmedCost: 0 })).ok).toBe(false);
    expect((await finaliseAction(base as never)).ok).toBe(false);
    const again = await saveQuotationAction(d.id, base, { customerId, items: items() });
    expect(again.ok && again.data!.version).toBe(d.version + 1);
    expect((await finaliseAction({ ...base, confirmedCost: 99 })).ok).toBe(false);
    expect([await status(d.id), await credits()]).toEqual(["DRAFT", 20]);
  });
  it("refuses staff without the permission, and another unit", async () => {
    const d = await save();
    const confirm = { id: d.id, revision: d.revision, version: d.version, confirmedCost: 99 };
    Object.assign(session, { role: "STAFF", permissions: ["quotations.view", "quotations.edit"] });
    expect((await finaliseAction(confirm)).ok).toBe(false);
    Object.assign(session, { organizationId: otherId, role: "OWNER", permissions: null });
    expect((await finaliseAction(confirm)).ok).toBe(false);
    expect([await status(d.id), await credits()]).toEqual(["DRAFT", 20]);
  });
  it("an edit replaces the finalised quotation in one call, only at the cost shown", async () => {
    const d = await save();
    await finaliseAction({ id: d.id, revision: d.revision, version: d.version, confirmedCost: 4 });
    const seen = { id: d.id, revision: 1, version: d.version + 1 };
    const input = { customerId, items: items() }; // GST removed
    expect((await reviseAction(seen as never, input)).ok).toBe(false); // no confirmed cost
    expect(await reviseAction({ ...seen, confirmedCost: 0 }, input)).toEqual({ ok: true });
    const q = await prisma.quotation.findUniqueOrThrow({ where: { id: d.id } });
    expect([q.status, q.revision, Number(q.total), await credits()]).toEqual(["FINALISED", 2, 7396, 16]);
    expect((await reviseAction({ ...seen, confirmedCost: 9 }, input)).ok).toBe(false); // the same click twice
  });
  it("names the parts the server could not price", async () => {
    expect((await save("Nope")).unpriced[0]).toMatch(/^Brochure › Main: No price/);
  });
  it("the form's total rounds each part up like the saved quotation", () => {
    const spec = {};
    expect(quotedTotal({ "0.0": { spec, quote: { total: 5095.08 } as never } }, [{ parts: [{ spec }] }])).toBe(5096);
  });
});
