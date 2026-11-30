import { prisma } from "@/lib/db/prisma";
import type { PriceLists } from "./types";

/**
 * A unit's effective price lists for the engine, from PriceItem:
 * - the unit's own rows (overrides + private additions) as source "unit",
 * - global rows the unit has NOT overridden (same rule as listEffective) as source "global".
 * Order = first legacy id (keeps legacy "first row" lookups identical), else creation time.
 */
export async function listsForOrg(organizationId: string): Promise<PriceLists> {
  if (!organizationId) throw new Error("listsForOrg needs an organization id");
  const rows = await prisma.priceItem.findMany({
    where: { OR: [{ organizationId: null }, { organizationId }] },
    select: { id: true, table: true, organizationId: true, naturalKey: true, baseId: true, data: true, legacyIds: true, createdAt: true },
  });
  const own = rows.filter((r) => r.organizationId === organizationId);
  const hidden = new Set<string>();
  for (const r of own) {
    if (r.baseId) hidden.add(r.baseId);
    for (const g of rows) if (g.organizationId === null && g.table === r.table && g.naturalKey === r.naturalKey) hidden.add(g.id);
  }
  const order = (r: (typeof rows)[number]) => {
    const ids = r.legacyIds as number[] | null;
    return ids && ids.length ? Math.min(...ids) : 1_000_000_000 + r.createdAt.getTime() / 1000;
  };
  const lists: PriceLists = {};
  for (const r of rows) {
    if (r.organizationId === null && hidden.has(r.id)) continue;
    (lists[r.table] ??= []).push({
      source: r.organizationId === null ? "global" : "unit",
      order: order(r),
      data: r.data as Record<string, string | number | null>,
    });
  }
  for (const t of Object.keys(lists)) lists[t].sort((a, b) => a.order - b.order);
  return lists;
}
