import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { can } from "@/lib/auth/permissions";
import { D, inventoryEnabled, stockStatus, type InvActor } from "./service";

/**
 * Dashboard inventory panel (read-only). Every figure follows the same permissions as its page:
 * stock / attention / sheets used → inventory.view; ₹ values → inventory.costs;
 * supplier dues and draft bills → purchases.view (or .edit). null = show nothing.
 * Units without inventory on their plan get { enabled: false } so the owner can see a small upgrade card.
 */
export async function inventoryDashboard(actor: InvActor, now = new Date()) {
  const enabled = await inventoryEnabled(actor.organizationId, now);
  if (!enabled) return actor.role === "OWNER" ? { enabled: false as const } : null;
  if (!can(actor, "inventory.view")) return null;
  const org = actor.organizationId;
  const showCost = can(actor, "inventory.costs");
  const showPurchases = can(actor, "purchases.view") || can(actor, "purchases.edit");
  const ymd = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(now);
  const monthStart = new Date(`${ymd.slice(0, 8)}01T00:00:00+05:30`);

  const [items, sums, jobMoves, owed, draftBills, openCounts] = await Promise.all([
    prisma.inventoryItem.findMany({ where: { organizationId: org, archivedAt: null }, select: { id: true, name: true, stockUnit: true, reorderLevel: true, avgCost: true } }),
    prisma.stockBalance.groupBy({ by: ["itemId"], where: { organizationId: org }, _sum: { qty: true } }),
    // Everything booked against jobs this month (issues, returns, reversals of them).
    prisma.stockMovement.findMany({ where: { organizationId: org, jobId: { not: null }, createdAt: { gte: monthStart } }, select: { qty: true, unitCost: true, item: { select: { stockUnit: true } } } }),
    showPurchases ? prisma.purchase.findMany({ where: { organizationId: org, status: "POSTED" }, select: { total: true, paid: true } }) : Promise.resolve([]),
    showPurchases ? prisma.purchase.count({ where: { organizationId: org, status: "DRAFT" } }) : Promise.resolve(0),
    prisma.stockCount.findMany({ where: { organizationId: org, status: "DRAFT" }, orderBy: { createdAt: "asc" }, take: 1, select: { id: true, createdAt: true } }),
  ]);
  if (!items.length) return { enabled: true as const, empty: true as const };

  const q = new Map(sums.map((s) => [s.itemId, D(s._sum.qty ?? 0)]));
  let value = D(0);
  const flagged: { id: string; name: string; qty: Prisma.Decimal; unit: string; reorder: Prisma.Decimal; status: "empty" | "low" }[] = [];
  for (const i of items) {
    const qty = q.get(i.id) ?? D(0);
    value = value.plus(Prisma.Decimal.max(qty, 0).times(i.avgCost));
    const status = stockStatus(qty, D(i.reorderLevel));
    if (status !== "ok") flagged.push({ id: i.id, name: i.name, qty, unit: i.stockUnit, reorder: D(i.reorderLevel), status });
  }
  flagged.sort((a, b) => (a.status === b.status ? a.qty.comparedTo(b.qty) : a.status === "empty" ? -1 : 1));

  let sheets = D(0);
  let usedCost = D(0);
  for (const m of jobMoves) {
    if (/^sheets?$/i.test(m.item.stockUnit.trim())) sheets = sheets.minus(m.qty);
    usedCost = usedCost.minus(D(m.qty).times(m.unitCost ?? 0));
  }
  const dueBills = owed.filter((b) => D(b.total).gt(b.paid));

  return {
    enabled: true as const,
    empty: false as const,
    items: items.length,
    out: flagged.filter((f) => f.status === "empty").length,
    low: flagged.filter((f) => f.status === "low").length,
    attention: flagged.slice(0, 3),
    value: showCost ? value.toDecimalPlaces(2) : null,
    owed: showPurchases ? dueBills.reduce((a, b) => a.plus(D(b.total).minus(b.paid)), D(0)) : null,
    owedBills: dueBills.length,
    sheetsUsed: sheets,
    usedCost: showCost ? usedCost.toDecimalPlaces(2) : null,
    draftBills,
    openCount: openCounts[0] ?? null,
  };
}
