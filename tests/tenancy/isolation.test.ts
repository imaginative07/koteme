import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { tenantDb, TenantViolationError } from "@/lib/tenancy/tenant-db";
import { resetDb } from "../helpers";

let orgA: string;
let orgB: string;
let customerB: string;

beforeEach(async () => {
  await resetDb();
  orgA = (await prisma.organization.create({ data: { name: "Unit A" } })).id;
  orgB = (await prisma.organization.create({ data: { name: "Unit B" } })).id;
  await prisma.customer.create({ data: { organizationId: orgA, companyName: "A Customer" } });
  customerB = (await prisma.customer.create({ data: { organizationId: orgB, companyName: "B Customer" } })).id;
});

describe("tenantDb", () => {
  it("reads only the current unit's rows", async () => {
    const a = tenantDb(orgA);
    const rows = await a.customer.findMany();
    expect(rows.map((r) => r.companyName)).toEqual(["A Customer"]);
    expect(await a.customer.count()).toBe(1);
  });

  it("cannot read another unit's row by id, even with an explicit organizationId", async () => {
    const a = tenantDb(orgA);
    expect(await a.customer.findUnique({ where: { id: customerB } })).toBeNull();
    expect(await a.customer.findFirst({ where: { id: customerB, organizationId: orgB } })).toBeNull();
  });

  it("cannot update or delete another unit's rows", async () => {
    const a = tenantDb(orgA);
    await expect(a.customer.update({ where: { id: customerB }, data: { companyName: "hacked" } })).rejects.toThrow();
    expect((await a.customer.updateMany({ where: { id: customerB }, data: { companyName: "hacked" } })).count).toBe(0);
    await expect(a.customer.delete({ where: { id: customerB } })).rejects.toThrow();
    expect((await a.customer.deleteMany({})).count).toBe(1); // only A's own row
    const b = await prisma.customer.findUnique({ where: { id: customerB } });
    expect(b?.companyName).toBe("B Customer");
  });

  it("forces organizationId on create and rejects a foreign one", async () => {
    const a = tenantDb(orgA);
    const created = await a.customer.create({ data: { companyName: "New" } as never });
    expect(created.organizationId).toBe(orgA);
    await expect(a.customer.create({ data: { companyName: "x", organizationId: orgB } })).rejects.toBeInstanceOf(TenantViolationError);
    await expect(
      a.customer.createMany({ data: [{ companyName: "ok" } as never, { companyName: "bad", organizationId: orgB }] }),
    ).rejects.toBeInstanceOf(TenantViolationError);
    await expect(
      a.customer.create({ data: { companyName: "x", organization: { connect: { id: orgB } } } as never }),
    ).rejects.toBeInstanceOf(TenantViolationError);
  });

  it("cannot move a row to another unit", async () => {
    const a = tenantDb(orgA);
    const own = await a.customer.findFirstOrThrow();
    await expect(a.customer.update({ where: { id: own.id }, data: { organizationId: orgB } })).rejects.toBeInstanceOf(TenantViolationError);
  });

  it("the database refuses a job in unit A that points at unit B's customer (composite FK)", async () => {
    const a = tenantDb(orgA);
    await expect(a.job.create({ data: { customerId: customerB, title: "Cards" } as never })).rejects.toThrow();
    // and even the unscoped client cannot create the cross-unit link
    await expect(prisma.job.create({ data: { organizationId: orgA, customerId: customerB, title: "Cards" } })).rejects.toThrow();
  });

  it("a relation write cannot move a job to another unit's customer", async () => {
    const a = tenantDb(orgA);
    const own = await a.customer.findFirstOrThrow();
    const job = await a.job.create({ data: { customerId: own.id, title: "Cards" } as never });
    await expect(
      a.job.update({ where: { id: job.id }, data: { customer: { connect: { id: customerB } } } as never }),
    ).rejects.toBeInstanceOf(TenantViolationError);
    await expect(
      a.job.create({ data: { title: "x", customer: { connect: { id: customerB } } } as never }),
    ).rejects.toBeInstanceOf(TenantViolationError);
    expect((await prisma.job.findUniqueOrThrow({ where: { id: job.id } })).organizationId).toBe(orgA);
  });

  it("Organization is limited to the unit's own row and scalar updates", async () => {
    const a = tenantDb(orgA);
    expect((await a.organization.findMany()).map((o) => o.id)).toEqual([orgA]);
    expect(await a.organization.findUnique({ where: { id: orgB } })).toBeNull();
    await expect(a.organization.update({ where: { id: orgB }, data: { name: "x" } })).rejects.toThrow();
    await expect(
      a.organization.update({ where: { id: orgA }, data: { customers: { create: { companyName: "x" } } } as never }),
    ).rejects.toBeInstanceOf(TenantViolationError);
    await expect(a.organization.create({ data: { name: "new" } })).rejects.toBeInstanceOf(TenantViolationError);
    expect((await a.organization.update({ where: { id: orgA }, data: { name: "Renamed" } })).name).toBe("Renamed");
  });

  it("nested reads cannot fan out to other units through Plan or User", async () => {
    const free = await prisma.plan.findFirstOrThrow();
    await prisma.organization.updateMany({ data: { planId: free.id } });
    const a = tenantDb(orgA);
    await expect(
      a.plan.findMany({ include: { organizations: { include: { customers: true } } } }),
    ).rejects.toBeInstanceOf(TenantViolationError);
    await expect(
      a.organization.findFirst({ include: { plan: { include: { organizations: true } } } }),
    ).rejects.toBeInstanceOf(TenantViolationError);
    await expect(
      a.membership.findMany({ include: { user: { include: { memberships: true } } } }),
    ).rejects.toBeInstanceOf(TenantViolationError);
    await expect(a.plan.findMany({ select: { _count: { select: { organizations: true } } } })).rejects.toBeInstanceOf(TenantViolationError);
    // allowed: own org with its plan (scalars) and its own customers
    const own = await a.organization.findFirstOrThrow({ include: { plan: true, customers: true } });
    expect(own.customers.map((c) => c.companyName)).toEqual(["A Customer"]);
  });

  it("a unit cannot change its own plan, credits or status", async () => {
    const a = tenantDb(orgA);
    for (const data of [{ monthlyCredits: 999 }, { bonusCredits: 5 }, { status: "ACTIVE" as const }, { planId: "x" }]) {
      await expect(a.organization.update({ where: { id: orgA }, data })).rejects.toBeInstanceOf(TenantViolationError);
    }
  });

  it("plans are read-only and other models are blocked", async () => {
    const a = tenantDb(orgA);
    expect(await a.plan.count()).toBe(1);
    await expect(a.plan.updateMany({ data: { creditsPerMonth: 9999 } })).rejects.toBeInstanceOf(TenantViolationError);
    await expect(a.user.findMany()).rejects.toBeInstanceOf(TenantViolationError);
    await expect(a.priceItem.findMany()).rejects.toBeInstanceOf(TenantViolationError);
  });
});
