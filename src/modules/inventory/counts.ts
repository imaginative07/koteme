import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { D, InventoryError, defaultLocationId, lockItem, need, post, write, type InvActor } from "./service";

/**
 * Physical stock counts (docs/architecture/16-inventory.md, phase 5).
 * A DRAFT count holds counted quantities for one store (saved as you go). POSTING compares each counted
 * line with the store's balance at that moment (items locked in id order) and writes an ADJUST
 * (reason "count") for the difference, storing the system quantity used. Posting happens once
 * (conditional status update). Needs inventory.adjust.
 */

export async function startCount(actor: InvActor, input: { locationId?: string; note?: string }) {
  need(actor, "inventory.adjust");
  return write(actor, async (tx) => {
    const org = actor.organizationId;
    const o = await tx.organization.findUniqueOrThrow({ where: { id: org }, select: { inventoryMultiLocation: true } });
    const locationId = o.inventoryMultiLocation && input.locationId ? input.locationId : await defaultLocationId(tx, org);
    const loc = await tx.inventoryLocation.findFirst({ where: { organizationId: org, id: locationId, archivedAt: null } });
    if (!loc) throw new InventoryError("Store not found");
    if (await tx.stockCount.count({ where: { organizationId: org, locationId, status: "DRAFT" } })) throw new InventoryError("A count for this store is already open. Finish or cancel it first.");
    return tx.stockCount.create({ data: { organizationId: org, locationId, note: input.note?.trim().slice(0, 300) || null, createdById: actor.userId } });
  });
}

const linesSchema = z.array(z.object({
  itemId: z.string().min(1),
  counted: z.string().trim().refine((v) => v === "" || /^\d{1,9}(\.\d{1,3})?$/.test(v), "Counted quantities must be numbers"),
})).max(5000);

/** Saves counted quantities (blank removes the line). Draft only. */
export async function saveCountLines(actor: InvActor, countId: string, input: unknown) {
  need(actor, "inventory.adjust");
  const p = linesSchema.safeParse(input);
  if (!p.success) throw new InventoryError(p.error.issues[0]?.message ?? "Invalid counts");
  return write(actor, async (tx) => {
    const org = actor.organizationId;
    await tx.$queryRaw`SELECT id FROM StockCount WHERE id = ${countId} AND organizationId = ${org} FOR UPDATE`;
    const count = await tx.stockCount.findFirst({ where: { organizationId: org, id: countId } });
    if (!count) throw new InventoryError("Count not found");
    if (count.status !== "DRAFT") throw new InventoryError("This count is already posted or cancelled.");
    const ids = p.data.map((l) => l.itemId);
    const found = await tx.inventoryItem.findMany({ where: { organizationId: org, id: { in: ids } }, select: { id: true, archivedAt: true, name: true } });
    const valid = new Set(found.map((i) => i.id));
    const archived = new Map(found.filter((i) => i.archivedAt).map((i) => [i.id, i.name]));
    for (const l of p.data) {
      if (!valid.has(l.itemId)) throw new InventoryError("Item not found");
      if (archived.has(l.itemId) && l.counted !== "") throw new InventoryError(`${archived.get(l.itemId)} is archived and cannot be counted.`);
      if (l.counted === "") await tx.stockCountLine.deleteMany({ where: { organizationId: org, countId, itemId: l.itemId } });
      else {
        await tx.stockCountLine.upsert({
          where: { organizationId_countId_itemId: { organizationId: org, countId, itemId: l.itemId } },
          create: { organizationId: org, countId, itemId: l.itemId, countedQty: D(l.counted) },
          update: { countedQty: D(l.counted) },
        });
      }
    }
  });
}

export async function postCount(actor: InvActor, countId: string) {
  need(actor, "inventory.adjust");
  return write(actor, async (tx) => {
    const org = actor.organizationId;
    await tx.$queryRaw`SELECT id FROM StockCount WHERE id = ${countId} AND organizationId = ${org} FOR UPDATE`;
    const count = await tx.stockCount.findFirst({ where: { organizationId: org, id: countId }, include: { lines: true } });
    if (!count) throw new InventoryError("Count not found");
    if (count.status !== "DRAFT") throw new InventoryError("This count is already posted or cancelled.");
    if (!count.lines.length) throw new InventoryError("Enter at least one counted quantity.");
    // Items archived since they were counted are skipped (no stock is put back on a hidden item).
    const live = new Set((await tx.inventoryItem.findMany({ where: { organizationId: org, id: { in: count.lines.map((l) => l.itemId) }, archivedAt: null }, select: { id: true } })).map((i) => i.id));
    const lines = count.lines.filter((l) => live.has(l.itemId)).sort((a, b) => (a.itemId < b.itemId ? -1 : 1));
    if (!lines.length) throw new InventoryError("Every counted item has since been archived. Cancel this count.");
    for (const l of lines) await lockItem(tx, org, l.itemId);
    let adjusted = 0;
    for (const l of lines) {
      const bal = await tx.stockBalance.findUnique({ where: { organizationId_itemId_locationId: { organizationId: org, itemId: l.itemId, locationId: count.locationId } } });
      const system = D(bal?.qty ?? 0);
      const diff = D(l.countedQty).minus(system);
      await tx.stockCountLine.update({ where: { id: l.id }, data: { systemQty: system } });
      if (diff.isZero()) continue;
      await post(tx, actor, [{ itemId: l.itemId, locationId: count.locationId, type: "ADJUST", qty: diff, reason: "count", note: `Stock count ${count.createdAt.toISOString().slice(0, 10)}` }]);
      adjusted++;
    }
    const { count: n } = await tx.stockCount.updateMany({ where: { organizationId: org, id: countId, status: "DRAFT" }, data: { status: "POSTED", postedAt: new Date() } });
    if (n !== 1) throw new InventoryError("This count changed meanwhile. Reload and try again.");
    return { adjusted, counted: lines.length };
  });
}

export async function cancelCount(actor: InvActor, countId: string) {
  need(actor, "inventory.adjust");
  return write(actor, async (tx) => {
    const { count } = await tx.stockCount.updateMany({ where: { organizationId: actor.organizationId, id: countId, status: "DRAFT" }, data: { status: "CANCELLED" } });
    if (count !== 1) throw new InventoryError("Only an open count can be cancelled.");
  });
}

export async function listCounts(actor: InvActor) {
  need(actor, "inventory.view");
  return prisma.stockCount.findMany({
    where: { organizationId: actor.organizationId },
    orderBy: { createdAt: "desc" },
    take: 100,
    include: { location: { select: { name: true } }, _count: { select: { lines: true } } },
  });
}

/** Count sheet: every active item with the store's current quantity and what was counted so far. */
export async function getCount(actor: InvActor, countId: string) {
  need(actor, "inventory.view");
  const org = actor.organizationId;
  const count = await prisma.stockCount.findFirst({ where: { organizationId: org, id: countId }, include: { location: { select: { name: true } }, lines: true } });
  if (!count) return null;
  const [items, balances] = await Promise.all([
    prisma.inventoryItem.findMany({ where: { organizationId: org, OR: [{ archivedAt: null }, { id: { in: count.lines.map((l) => l.itemId) } }] }, orderBy: { name: "asc" }, include: { category: { select: { name: true } } } }),
    prisma.stockBalance.findMany({ where: { organizationId: org, locationId: count.locationId } }),
  ]);
  const bal = new Map(balances.map((b) => [b.itemId, D(b.qty)]));
  const line = new Map(count.lines.map((l) => [l.itemId, l]));
  return {
    count,
    rows: items.map((i) => {
      const l = line.get(i.id);
      const current = bal.get(i.id) ?? D(0);
      const system = l?.systemQty !== null && l?.systemQty !== undefined ? D(l.systemQty) : current;
      return { itemId: i.id, name: i.name, category: i.category.name, unit: i.stockUnit, system, counted: l ? D(l.countedQty) : null, diff: l ? D(l.countedQty).minus(system) : null };
    }),
  };
}
