import { Prisma, type StockMovementType } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { can } from "@/lib/auth/permissions";
import { D, InventoryError, need, type InvActor } from "./service";

/**
 * Inventory reports + CSV (phase 5). Dates are India business days: [from 00:00 IST, to 24:00 IST).
 * Values need inventory.costs; purchases need purchases.view. Every query is scoped to the actor's unit.
 */

const DAY = /^\d{4}-\d{2}-\d{2}$/;
export type Range = { from: string; to: string };

export function istRange(r: Partial<Range>, today = new Date()): { from: Date; to: Date; label: Range } {
  const ymd = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(d);
  const to = r.to && DAY.test(r.to) ? r.to : ymd(today);
  const from = r.from && DAY.test(r.from) ? r.from : `${to.slice(0, 8)}01`;
  if (from > to) throw new InventoryError("“From” must be on or before “To”.");
  const end = new Date(`${to}T00:00:00+05:30`);
  end.setUTCDate(end.getUTCDate() + 1);
  return { from: new Date(`${from}T00:00:00+05:30`), to: end, label: { from, to } };
}

/** Quantity of every item at the end of a day (sum of movements up to then); value at today's average cost. */
export async function stockAsOf(actor: InvActor, day?: string) {
  need(actor, "inventory.view");
  const org = actor.organizationId;
  const { to, label } = istRange({ from: day, to: day });
  const [items, sums] = await Promise.all([
    prisma.inventoryItem.findMany({ where: { organizationId: org }, orderBy: { name: "asc" }, include: { category: { select: { name: true } } } }),
    prisma.stockMovement.groupBy({ by: ["itemId"], where: { organizationId: org, createdAt: { lt: to } }, _sum: { qty: true } }),
  ]);
  const q = new Map(sums.map((s) => [s.itemId, D(s._sum.qty ?? 0)]));
  const showCost = can(actor, "inventory.costs");
  const rows = items
    .filter((i) => !i.archivedAt || !(q.get(i.id) ?? D(0)).isZero())
    .map((i) => {
      const qty = q.get(i.id) ?? D(0);
      return { name: i.name, code: i.code, category: i.category.name, unit: i.stockUnit, qty, reorderLevel: D(i.reorderLevel), avgCost: showCost ? D(i.avgCost) : null, value: showCost ? Prisma.Decimal.max(qty, 0).times(i.avgCost).toDecimalPlaces(2) : null };
    });
  return { day: label.to, rows, total: showCost ? rows.reduce((a, r) => a.plus(r.value ?? 0), D(0)) : null };
}

export async function movementsReport(actor: InvActor, r: Partial<Range> & { type?: string }) {
  need(actor, "inventory.view");
  const org = actor.organizationId;
  const { from, to, label } = istRange(r);
  const rows = await prisma.stockMovement.findMany({
    where: { organizationId: org, createdAt: { gte: from, lt: to }, ...(r.type ? { type: r.type as StockMovementType } : {}) },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: 20000,
    include: { item: { select: { name: true, stockUnit: true } }, location: { select: { name: true } }, job: { select: { title: true } } },
  });
  const showCost = can(actor, "inventory.costs");
  return {
    range: label,
    rows: rows.map((m) => ({ at: m.createdAt, item: m.item.name, unit: m.item.stockUnit, type: m.type, reason: m.reason, qty: D(m.qty), unitCost: showCost && m.unitCost !== null ? D(m.unitCost) : null, store: m.location.name, job: m.job ? (can(actor, "jobs.view") ? m.job.title : "a job") : null, note: m.note })),
  };
}

/** Net material issued to each job in the range (issues − returns ± reversals of those), with cost. */
export async function consumptionByJob(actor: InvActor, r: Partial<Range>) {
  need(actor, "inventory.view");
  const org = actor.organizationId;
  const { from, to, label } = istRange(r);
  const moves = await prisma.stockMovement.findMany({
    where: { organizationId: org, jobId: { not: null }, createdAt: { gte: from, lt: to } },
    include: { job: { select: { id: true, title: true, amount: true, customer: { select: { companyName: true } } } }, item: { select: { name: true, stockUnit: true } } },
  });
  const showCost = can(actor, "inventory.costs");
  const showAmount = can(actor, "jobs.money");
  const showJob = can(actor, "jobs.view");
  const jobs = new Map<string, { jobId: string; title: string; customer: string; amount: number | null; cost: Prisma.Decimal; lines: Map<string, { item: string; unit: string; qty: Prisma.Decimal; cost: Prisma.Decimal }> }>();
  for (const m of moves) {
    const j = jobs.get(m.jobId!) ?? { jobId: m.jobId!, title: m.job!.title, customer: m.job!.customer.companyName, amount: m.job!.amount === null ? null : Number(m.job!.amount), cost: D(0), lines: new Map() };
    j.cost = j.cost.minus(D(m.qty).times(m.unitCost ?? 0));
    const l = j.lines.get(m.itemId) ?? { item: m.item.name, unit: m.item.stockUnit, qty: D(0), cost: D(0) };
    l.qty = l.qty.minus(m.qty);
    l.cost = l.cost.minus(D(m.qty).times(m.unitCost ?? 0));
    j.lines.set(m.itemId, l);
    jobs.set(m.jobId!, j);
  }
  return {
    range: label,
    // Job amount is the customer's price (jobs.money); job / customer names need jobs.view.
    rows: [...jobs.values()]
      .map((j, i) => ({ ...j, title: showJob ? j.title : `Job ${i + 1}`, customer: showJob ? j.customer : "—", amount: showAmount ? j.amount : null, cost: showCost ? j.cost.toDecimalPlaces(2) : null, lines: [...j.lines.values()].map((l) => ({ ...l, cost: showCost ? l.cost.toDecimalPlaces(2) : null })) }))
      .sort((a, b) => a.title.localeCompare(b.title)),
  };
}

export async function purchasesBySupplier(actor: InvActor, r: Partial<Range>) {
  if (!can(actor, "purchases.view") && !can(actor, "purchases.edit")) need(actor, "purchases.view");
  const org = actor.organizationId;
  const { label } = istRange(r);
  const bills = await prisma.purchase.findMany({
    where: { organizationId: org, status: "POSTED", billDate: { gte: new Date(`${label.from}T00:00:00Z`), lte: new Date(`${label.to}T00:00:00Z`) } },
    select: { supplierId: true, supplierName: true, subtotal: true, tax: true, total: true, paid: true },
  });
  const by = new Map<string, { supplier: string; outside: boolean; bills: number; subtotal: Prisma.Decimal; tax: Prisma.Decimal; total: Prisma.Decimal; paid: Prisma.Decimal }>();
  for (const b of bills) {
    const key = b.supplierId ?? `outside:${b.supplierName.toLowerCase()}`;
    const x = by.get(key) ?? { supplier: b.supplierName, outside: !b.supplierId, bills: 0, subtotal: D(0), tax: D(0), total: D(0), paid: D(0) };
    x.bills++;
    x.subtotal = x.subtotal.plus(b.subtotal);
    x.tax = x.tax.plus(b.tax);
    x.total = x.total.plus(b.total);
    x.paid = x.paid.plus(b.paid);
    by.set(key, x);
  }
  return { range: label, rows: [...by.values()].sort((a, b) => b.total.comparedTo(a.total)) };
}

// ---------------------------------------------------------------- CSV

/** CSV cell with formula-injection protection (same rule as the customers export). */
export function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? "" : v instanceof Date ? v.toISOString() : String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export function toCsv(head: string[], rows: unknown[][]): string {
  return "﻿" + [head.map(csvCell).join(","), ...rows.map((r) => r.map(csvCell).join(","))].join("\r\n") + "\r\n";
}
