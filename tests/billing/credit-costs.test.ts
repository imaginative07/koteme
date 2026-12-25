import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { creditsLeft, getCreditSettings } from "@/modules/billing/credits";
import { saveGlobal } from "@/modules/price-masters/service";
import { createDraft, finalise, previewFinalise, revise, type Actor } from "@/modules/quotations/service";
import { resetDb } from "../helpers";

// The shipped defaults: no platform settings rows at all. A new quotation costs 4, a revision costs 2
// (the first 2 within 30 days are free), and the Free plan gives 20 credits a month = 5 new quotations.
const SUPER = { userId: "s", platformRole: "SUPERADMIN" as const };
const spec = {
  product: "Brochures", quantity: 1000, pagesInItem: 12, itemSize: { kind: "standard", value: "1/16" },
  printing: { kind: "offset", sheetSize: "23X36", paper: { quality: "Art paper", gsm: 300 }, pressSize: "18X23", colors: 4, sides: "one", samePrinting: true },
};
const items = [{ title: "Brochure", parts: [{ label: "Main", spec }] }];
let owner: Actor, orgId: string, customerId: string;

const exp = async (id: string) => {
  const q = await prisma.quotation.findUniqueOrThrow({ where: { id } });
  return { revision: q.revision, version: q.version };
};
const fin = async (id: string) => finalise(owner, id, { ...(await exp(id)), confirmedCost: (await previewFinalise(owner, id)).cost });
const rev = async (id: string) => revise(owner, id, { ...(await exp(id)), confirmedCost: (await previewFinalise(owner, id)).cost }, { customerId, items });
const credits = async () => (await prisma.organization.findUniqueOrThrow({ where: { id: orgId } })).monthlyCredits;
const newQuote = async () => (await createDraft(owner, { customerId, items })).id;

describe("credit costs: new defaults", () => {
  beforeEach(async () => {
    await resetDb();
    await saveGlobal(SUPER, "sheet", { sheet_size: "23X36", sheet_width: "22.5", sheet_height: "35", sheet_area: "534192", paper_type: 1, status: 0 });
    await saveGlobal(SUPER, "gsm_prices", { paper_quality: "Art paper", paper_price_per_kg: "85.00" });
    await saveGlobal(SUPER, "offsetprices", { paper_size: "18X23", sheet_area: "414", price: "2300.00", no_of_impressions: 1000, no_of_color: 4, price_difference: "300.00", printing_type: "Regular", status: 1 });
    const free = await prisma.plan.findFirstOrThrow();
    const o = await prisma.organization.create({ data: { name: "A", planId: free.id, monthlyCredits: free.creditsPerMonth, currentPeriodStart: new Date() } });
    orgId = o.id;
    owner = { userId: "owner", organizationId: o.id, role: "OWNER" };
    customerId = (await prisma.customer.create({ data: { organizationId: o.id, companyName: "Cust" } })).id;
  });

  it("defaults are 4 per new quotation and 2 per revision", async () => {
    expect(await getCreditSettings()).toMatchObject({ createCost: 4, revisionCost: 2, freeRevisions: 2, revisionWindowDays: 30 });
  });

  it("the Free plan's 20 credits pay for exactly 5 new quotations, the 6th is refused", async () => {
    for (let i = 0; i < 5; i++) await fin(await newQuote());
    expect(await credits()).toBe(0);
    await expect(fin(await newQuote())).rejects.toThrow(/credit/i);
  });

  it("finalise shows the cost 4 up front", async () => {
    expect((await previewFinalise(owner, await newQuote())).cost).toBe(4);
  });

  it("revisions: the first 2 are free, the 3rd costs 2", async () => {
    const id = await newQuote();
    await fin(id);
    expect(await credits()).toBe(16);
    for (let i = 0; i < 2; i++) {
      await rev(id);
      expect(await credits()).toBe(16);
    }
    await rev(id);
    expect(await credits()).toBe(14);
  });

  it("the sidebar balance: stored credits inside the period, the plan allowance once the period has ended", () => {
    const now = new Date("2026-12-09T00:00:00Z");
    const day = 24 * 60 * 60 * 1000;
    const plan = { creditsPerMonth: 20 };
    expect(creditsLeft({ monthlyCredits: 2, bonusCredits: 3, currentPeriodStart: new Date(now.getTime() - 10 * day), plan }, now)).toBe(5);
    expect(creditsLeft({ monthlyCredits: 2, bonusCredits: 3, currentPeriodStart: new Date(now.getTime() - 31 * day), plan }, now)).toBe(23);
    expect(creditsLeft({ monthlyCredits: 2, bonusCredits: 0, currentPeriodStart: null, plan }, now)).toBe(20);
    expect(creditsLeft({ monthlyCredits: 2, bonusCredits: 0, currentPeriodStart: null, plan: null }, now)).toBe(2);
  });
});
