import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { tenantDb } from "@/lib/tenancy/tenant-db";
import { moneyFilter, moneyReport } from "@/modules/jobs/received";
import { resetDb } from "../helpers";

// Wednesday 9 December 2026, 01:30 in India (still the 8th in UTC).
const NOW = new Date("2026-12-08T20:00:00Z");
const custom = (from?: string, to?: string, by?: string) => moneyFilter({ money: "custom", from, to, by }, NOW);

describe("choosing a period", () => {
  it("this week starts on Monday and this month on the 1st, in India time", () => {
    expect(moneyFilter({ money: "week" }, NOW)).toMatchObject({ from: "2026-12-07", to: "2026-12-09" });
    expect(moneyFilter({ money: "month" }, NOW)).toMatchObject({ from: "2026-12-01", to: "2026-12-09" });
    expect(moneyFilter({ money: "week" }, new Date("2026-12-13T10:00:00Z"))).toMatchObject({ from: "2026-12-07", to: "2026-12-13" }); // Sunday
  });
  it("no or unknown choice is all time", () => {
    expect(moneyFilter({}, NOW).period).toBe("all");
    expect(moneyFilter({ money: ["week", "month"] }, NOW).period).toBe("all");
  });
  it("custom dates start with this month and refuse wrong ranges", () => {
    expect(custom()).toMatchObject({ from: "2026-12-01", to: "2026-12-09" });
    expect(custom()).not.toHaveProperty("error");
    expect(custom("2026-12-05", "2026-12-05")).not.toHaveProperty("error");
    expect(custom("2026-12-05", "2026-12-01").error).toMatch(/on or before/);
    for (const bad of ["", "2026-02-31", "2026-13-01", "x", "0001-01-01"]) expect(custom(bad, "2026-12-01").error).toMatch(/both/);
    expect(custom("2026-12-01").error).toMatch(/both/);
  });
  it("long periods list months unless weeks are asked for", () => {
    expect(custom("2026-01-01", "2026-12-01").step).toBe("month");
    expect(custom("2026-01-01", "2026-12-01", "week").step).toBe("week");
    expect(custom("2026-11-01", "2026-12-01").step).toBe("week");
  });
});

describe("money received report", () => {
  let aId: string, bId: string;
  const pay = async (org: string, at: string, amount: string, method: string | null = null) => {
    const job = await prisma.job.findFirstOrThrow({ where: { organizationId: org } });
    await prisma.jobPayment.create({ data: { organizationId: org, jobId: job.id, amount, method, receivedAt: new Date(at) } });
  };
  beforeEach(async () => {
    await resetDb();
    [aId, bId] = await Promise.all(["A", "B"].map(async (name) => {
      const org = await prisma.organization.create({ data: { name } });
      const c = await prisma.customer.create({ data: { organizationId: org.id, companyName: "C", mobile: "9876543210" } });
      await prisma.job.create({ data: { organizationId: org.id, customerId: c.id, title: "Cards", quantity: 1 } });
      return org.id;
    }));
  });

  it("includes both end days in full and nothing outside them or from another unit", async () => {
    await pay(aId, "2026-12-01T23:59:59.999+05:30", "1000"); // the evening before
    await pay(aId, "2026-12-02T00:00:00+05:30", "10.10", "cash");
    await pay(aId, "2026-12-03T23:59:59.999+05:30", "20.20", "upi");
    await pay(aId, "2026-12-04T00:00:00+05:30", "1000"); // the next day
    await pay(bId, "2026-12-02T12:00:00+05:30", "5000", "cash");
    expect(await moneyReport(tenantDb(aId), { from: "2026-12-02", to: "2026-12-03", step: "week" })).toMatchObject({
      total: 30.3, count: 2, methods: [{ label: "Cash", amount: 10.1 }, { label: "UPI", amount: 20.2 }],
    });
  });

  it("lists weeks and months newest first, cut to the chosen dates, and subtracts corrections", async () => {
    await pay(aId, "2026-11-30T12:00:00+05:30", "100", "cash"); // Monday
    await pay(aId, "2026-12-06T23:00:00+05:30", "50"); // Sunday, same week
    await pay(aId, "2026-12-07T00:30:00+05:30", "70", "cash"); // next Monday
    await pay(aId, "2026-12-08T12:00:00+05:30", "-20");
    const dates = { from: "2026-11-30", to: "2026-12-09" };
    const weeks = await moneyReport(tenantDb(aId), { ...dates, step: "week" });
    expect(weeks.rows).toEqual([
      { from: "2026-12-07", to: "2026-12-09", amount: 50, count: 2 },
      { from: "2026-11-30", to: "2026-12-06", amount: 150, count: 2 },
    ]);
    expect(weeks).toMatchObject({ total: 200, methods: [{ label: "Cash", amount: 170 }, { label: "Not set", amount: 30 }] });
    expect((await moneyReport(tenantDb(aId), { ...dates, step: "month" })).rows).toEqual([
      { from: "2026-12-01", to: "2026-12-09", amount: 100, count: 3 },
      { from: "2026-11-30", to: "2026-11-30", amount: 100, count: 1 },
    ]);
  });

  it("an empty period is zero", async () => {
    expect(await moneyReport(tenantDb(aId), { from: "2026-12-01", to: "2026-12-09", step: "week" })).toEqual({ total: 0, count: 0, methods: [], rows: [] });
  });
});
