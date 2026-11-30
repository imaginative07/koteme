import { Prisma, type StockMovementType } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { can, type Permission } from "@/lib/auth/permissions";
import { TX_OPTIONS, effectivePlan } from "@/modules/billing/credits";

/**
 * Inventory (docs/architecture/16-inventory.md), phases 1–2: items, categories, locations, and an
 * append-only stock ledger with a cached balance per item × location.
 *
 * Rules:
 * - Every write runs in ONE transaction: plan check → item row lock → movement insert → balance
 *   upsert (atomic INSERT … ON DUPLICATE KEY UPDATE) → average cost. The signed quantity is computed
 *   once (3 dp) and the same value goes to the movement and the balance, so they cannot drift.
 * - Raw SQL bypasses tenantDb, so every raw statement binds organizationId from the actor (session),
 *   never from input; composite FKs reject a foreign item / location.
 * - Movements are never edited or deleted. A mistake is undone with a REVERSAL movement; reversing a
 *   costed inflow recomputes the average cost by replaying the item's ledger.
 * - Negative stock is allowed (owner 2026-12-01); the dashboard warns about empty / low items.
 * - Average cost: weighted on costed inflows (opening, stock in, purchase). Stock that was negative
 *   counts as 0 in the weighting (issues made while negative are not re-costed later). Every outflow
 *   stores the average cost of that moment in unitCost (job costing, phase 4).
 * - Pro / Max only: writes check the plan IN EFFECT now (active subscription), not the cached planId.
 */

export class InventoryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InventoryError";
  }
}

export type InvActor = { userId: string; organizationId: string; role: "OWNER" | "STAFF"; permissions?: unknown };

export type Tx = Prisma.TransactionClient;
export const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
const ZERO = D(0);

export const DEFAULT_CATEGORIES = ["Paper", "Board", "Ink", "Plates", "Foil", "Lamination film", "Chemicals", "Glue", "Packing", "Consumables", "Spares", "Other"];
export const DEFAULT_LOCATION = "Main store";
export const STOCK_UNITS = ["sheet", "kg", "litre", "roll", "piece", "box", "packet", "ream", "metre", "set"];
export const ADJUST_REASONS = { wastage: "Wastage", damage: "Damage", count: "Count correction", found: "Found / extra", other: "Other" } as const;

/** Inflows whose given rate changes the weighted average cost. */
export const COSTED_INFLOWS = new Set<StockMovementType>(["OPENING", "STOCK_IN", "PURCHASE"]);

export function need(actor: InvActor, key: Permission) {
  if (!can(actor, key)) throw new InventoryError("You do not have permission for this. Ask the unit owner.");
}

export async function inventoryEnabled(organizationId: string, now = new Date(), tx: Tx = prisma): Promise<boolean> {
  const eff = await effectivePlan(tx, organizationId, now);
  if (!eff.planId) return false;
  const plan = await tx.plan.findUnique({ where: { id: eff.planId }, select: { inventory: true } });
  return !!plan?.inventory;
}

async function assertEnabled(tx: Tx, organizationId: string) {
  if (!(await inventoryEnabled(organizationId, new Date(), tx))) {
    throw new InventoryError("Inventory is available on the Pro and Max plans. Your stock stays here read-only; upgrade to make changes.");
  }
}

/** Creates the default location and categories once (unique names make this race-safe). */
async function ensureSetup(tx: Tx, organizationId: string) {
  // Runs once per unit: once a default store exists (even renamed) nothing is re-created, so deleted
  // categories stay deleted and a renamed main store never gets a twin.
  if (await tx.inventoryLocation.count({ where: { organizationId, isDefault: true } })) return;
  await tx.inventoryLocation.createMany({ data: [{ organizationId, name: DEFAULT_LOCATION, isDefault: true }], skipDuplicates: true });
  if ((await tx.inventoryCategory.count({ where: { organizationId } })) === 0) {
    await tx.inventoryCategory.createMany({ data: DEFAULT_CATEGORIES.map((name, i) => ({ organizationId, name, sortOrder: i })), skipDuplicates: true });
  }
}

export async function defaultLocationId(tx: Tx, organizationId: string) {
  const loc = await tx.inventoryLocation.findFirst({ where: { organizationId, isDefault: true }, select: { id: true } });
  if (!loc) throw new InventoryError("Default store missing");
  return loc.id;
}

/** Column limits: qty DECIMAL(14,3), costs DECIMAL(14,4). Kept well inside so totals cannot overflow. */
const MAX_QTY = D("1000000000"); // 1e9 stock units per entry and per balance
const MAX_COST = D("100000000"); // ₹1e8 per stock unit

export async function write<T>(actor: InvActor, fn: (tx: Tx) => Promise<T>, opts: { timeoutMs?: number } = {}): Promise<T> {
  try {
    return await prisma.$transaction(async (tx) => {
      await assertEnabled(tx, actor.organizationId);
      await ensureSetup(tx, actor.organizationId);
      return fn(tx);
    }, { ...TX_OPTIONS, ...(opts.timeoutMs ? { timeout: opts.timeoutMs } : {}) });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && (e.code === "P2020" || e.code === "P2033")) throw new InventoryError("The number is too large.");
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2028") throw new InventoryError("That took too long and nothing was saved. Try again, or split the work into smaller parts.");
    throw e;
  }
}

// ---------------------------------------------------------------- items, categories, locations

const decimalInput = (label: string, { min = 0, allowZero = true, fallback = "" } = {}) =>
  z
    .union([z.string(), z.number()])
    .optional()
    .transform((v) => String(v ?? "").trim() || fallback)
    .refine((v) => /^\d{1,10}(\.\d{1,4})?$/.test(v), `${label}: enter a number`)
    .transform((v) => D(v))
    .refine((v) => v.gte(min) && (allowZero || !v.isZero()), `${label} must be ${allowZero ? "at least" : "more than"} ${min}`);

const optionalText = (max: number) => z.string().trim().max(max).optional().transform((v) => v || null);

export const itemSchema = z.object({
  name: z.string().trim().min(2, "Enter the item name").max(120),
  categoryId: z.string().min(1, "Choose a category"),
  code: optionalText(40),
  stockUnit: z.string().trim().min(1, "Choose the stock unit").max(20),
  purchaseUnit: optionalText(20),
  purchaseFactor: decimalInput("Units per purchase unit", { min: 0.001, fallback: "1" }),
  reorderLevel: decimalInput("Reorder level", { fallback: "0" }),
  paperQuality: optionalText(120),
  paperGsm: z.union([z.string(), z.number()]).optional().transform((v) => (v === undefined || v === "" ? null : Number(v)))
    .refine((v) => v === null || (Number.isInteger(v) && v > 0 && v < 5000), "GSM must be a whole number"),
  sheetSize: optionalText(40),
  notes: optionalText(2000),
});

function parse<T extends z.ZodType>(schema: T, input: unknown): z.infer<T> {
  const r = schema.safeParse(input);
  if (!r.success) throw new InventoryError(r.error.issues[0]?.message ?? "Invalid input");
  return r.data;
}

const isUnique = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";

export async function saveItem(actor: InvActor, id: string | null, input: unknown) {
  need(actor, "inventory.items");
  const data = parse(itemSchema, input);
  const org = actor.organizationId;
  try {
    return await write(actor, async (tx) => {
      const cat = await tx.inventoryCategory.findFirst({ where: { organizationId: org, id: data.categoryId }, select: { id: true } });
      if (!cat) throw new InventoryError("Category not found");
      if (!id) return tx.inventoryItem.create({ data: { ...data, organizationId: org } });
      const { count } = await tx.inventoryItem.updateMany({ where: { organizationId: org, id }, data });
      if (count !== 1) throw new InventoryError("Item not found");
      return tx.inventoryItem.findFirstOrThrow({ where: { organizationId: org, id } });
    });
  } catch (e) {
    if (isUnique(e)) throw new InventoryError("An item with this name already exists.");
    throw e;
  }
}

export async function setItemArchived(actor: InvActor, id: string, archived: boolean) {
  need(actor, "inventory.items");
  await write(actor, async (tx) => {
    const { count } = await tx.inventoryItem.updateMany({ where: { organizationId: actor.organizationId, id }, data: { archivedAt: archived ? new Date() : null } });
    if (count !== 1) throw new InventoryError("Item not found");
  });
}

const nameSchema = z.object({ name: z.string().trim().min(2, "Enter a name").max(60) });

export async function saveCategory(actor: InvActor, id: string | null, input: unknown) {
  need(actor, "inventory.items");
  const { name } = parse(nameSchema, input);
  try {
    await write(actor, async (tx) => {
      if (!id) return void (await tx.inventoryCategory.create({ data: { organizationId: actor.organizationId, name, sortOrder: 100 } }));
      const { count } = await tx.inventoryCategory.updateMany({ where: { organizationId: actor.organizationId, id }, data: { name } });
      if (count !== 1) throw new InventoryError("Category not found");
    });
  } catch (e) {
    if (isUnique(e)) throw new InventoryError("A category with this name already exists.");
    throw e;
  }
}

export async function deleteCategory(actor: InvActor, id: string) {
  need(actor, "inventory.items");
  await write(actor, async (tx) => {
    if (await tx.inventoryItem.count({ where: { organizationId: actor.organizationId, categoryId: id } })) {
      throw new InventoryError("This category has items. Move them to another category first.");
    }
    const { count } = await tx.inventoryCategory.deleteMany({ where: { organizationId: actor.organizationId, id } });
    if (count !== 1) throw new InventoryError("Category not found");
  });
}

export async function saveLocation(actor: InvActor, id: string | null, input: unknown) {
  need(actor, "inventory.items");
  const { name } = parse(nameSchema, input);
  try {
    await write(actor, async (tx) => {
      if (!id) return void (await tx.inventoryLocation.create({ data: { organizationId: actor.organizationId, name } }));
      const { count } = await tx.inventoryLocation.updateMany({ where: { organizationId: actor.organizationId, id }, data: { name } });
      if (count !== 1) throw new InventoryError("Store not found");
    });
  } catch (e) {
    if (isUnique(e)) throw new InventoryError("A store with this name already exists.");
    throw e;
  }
}

/** Archives a store; only when nothing is left in it (stock must be moved first). */
export async function archiveLocation(actor: InvActor, id: string) {
  need(actor, "inventory.items");
  await write(actor, async (tx) => {
    const loc = await tx.inventoryLocation.findFirst({ where: { organizationId: actor.organizationId, id, archivedAt: null } });
    if (!loc) throw new InventoryError("Store not found");
    if (loc.isDefault) throw new InventoryError("The main store cannot be removed.");
    const held = await tx.stockBalance.count({ where: { organizationId: actor.organizationId, locationId: id, qty: { not: 0 } } });
    if (held) throw new InventoryError("This store still has stock. Transfer it to another store first.");
    await tx.inventoryLocation.update({ where: { id }, data: { archivedAt: new Date() } });
  });
}

/**
 * One store or several (owner only). Turning it off is refused while another store still holds
 * stock, so no quantity becomes invisible.
 */
export async function setMultiLocation(actor: InvActor, on: boolean) {
  if (!can(actor, "settings.edit")) throw new InventoryError("You do not have permission to change unit settings.");
  await write(actor, async (tx) => {
    if (!on) {
      const held = await tx.stockBalance.count({ where: { organizationId: actor.organizationId, qty: { not: 0 }, location: { isDefault: false } } });
      if (held) throw new InventoryError("Other stores still hold stock. Transfer it to the main store first.");
    }
    // Purpose-built write (Organization fields are not editable through tenantDb).
    await tx.organization.update({ where: { id: actor.organizationId }, data: { inventoryMultiLocation: on } });
  });
}

// ---------------------------------------------------------------- ledger

type Posting = {
  itemId: string;
  locationId: string;
  type: StockMovementType;
  qty: Prisma.Decimal; // signed, stock units, 3 dp
  unitCost?: Prisma.Decimal | null; // inflow rate per stock unit; outflows get the average
  reason?: string | null;
  note?: string | null;
  transferGroupId?: string | null;
  reversesId?: string | null;
  jobId?: string | null;
  purchaseLineId?: string | null;
};

export async function lockItem(tx: Tx, organizationId: string, itemId: string) {
  const rows = await tx.$queryRaw<{ id: string; avgCost: Prisma.Decimal | string }[]>`
    SELECT id, avgCost FROM InventoryItem WHERE id = ${itemId} AND organizationId = ${organizationId} FOR UPDATE`;
  if (rows.length !== 1) throw new InventoryError("Item not found");
  return { avgCost: D(rows[0].avgCost) };
}

async function totalQty(tx: Tx, organizationId: string, itemId: string) {
  const r = await tx.stockBalance.aggregate({ where: { organizationId, itemId }, _sum: { qty: true } });
  return r._sum.qty ? D(r._sum.qty) : ZERO;
}

/** Weighted average after a costed inflow; stock below zero is weighted as 0. */
export function nextAverage(oldQty: Prisma.Decimal, oldAvg: Prisma.Decimal, inQty: Prisma.Decimal, cost: Prisma.Decimal) {
  const base = Prisma.Decimal.max(oldQty, ZERO);
  const total = base.plus(inQty);
  if (total.lte(0)) return cost.toDecimalPlaces(4);
  return base.times(oldAvg).plus(inQty.times(cost)).dividedBy(total).toDecimalPlaces(4);
}

/** Posts movements for ONE item (already locked by the caller). Returns the created movements. */
export async function post(tx: Tx, actor: InvActor, rows: Posting[]) {
  const org = actor.organizationId;
  const out = [];
  for (const r of rows) {
    if (r.qty.isZero()) throw new InventoryError("Quantity cannot be zero");
    const loc = await tx.inventoryLocation.findFirst({ where: { organizationId: org, id: r.locationId, archivedAt: null }, select: { id: true } });
    if (!loc) throw new InventoryError("Store not found");
    const item = await tx.inventoryItem.findFirstOrThrow({ where: { organizationId: org, id: r.itemId }, select: { avgCost: true } });
    let unitCost: Prisma.Decimal | null;
    if (COSTED_INFLOWS.has(r.type) && r.qty.gt(0) && r.unitCost) {
      unitCost = r.unitCost.toDecimalPlaces(4);
      const avg = nextAverage(await totalQty(tx, org, r.itemId), D(item.avgCost), r.qty, unitCost);
      await tx.inventoryItem.update({ where: { id: r.itemId }, data: { avgCost: avg } });
    } else if (COSTED_INFLOWS.has(r.type) && r.qty.gt(0)) {
      unitCost = null; // received without a rate: does not change (or later replay into) the average
    } else {
      unitCost = r.unitCost !== undefined && r.unitCost !== null ? r.unitCost : D(item.avgCost);
    }
    if (r.qty.abs().gt(MAX_QTY) || (unitCost && unitCost.gt(MAX_COST))) throw new InventoryError("The number is too large.");
    const after = (await tx.stockBalance.findUnique({ where: { organizationId_itemId_locationId: { organizationId: org, itemId: r.itemId, locationId: r.locationId } }, select: { qty: true } }))?.qty;
    if (D(after ?? 0).plus(r.qty).abs().gt(MAX_QTY)) throw new InventoryError("This would make the stock too large to record.");
    const qty = r.qty.toFixed(3);
    const m = await tx.stockMovement.create({
      data: {
        organizationId: org, itemId: r.itemId, locationId: r.locationId, type: r.type, qty, unitCost,
        reason: r.reason ?? null, note: r.note ?? null, transferGroupId: r.transferGroupId ?? null,
        reversesId: r.reversesId ?? null, jobId: r.jobId ?? null, purchaseLineId: r.purchaseLineId ?? null, createdById: actor.userId,
      },
    });
    await tx.$executeRaw`
      INSERT INTO StockBalance (organizationId, itemId, locationId, qty) VALUES (${org}, ${r.itemId}, ${r.locationId}, ${qty})
      ON DUPLICATE KEY UPDATE qty = qty + VALUES(qty)`;
    out.push(m);
  }
  return out;
}

const KIND_PERMISSION: Record<string, Permission> = { OPENING: "inventory.stock_in", STOCK_IN: "inventory.stock_in", STOCK_OUT: "inventory.issue", ADJUST: "inventory.adjust" };

export const movementSchema = z
  .object({
    itemId: z.string().min(1),
    locationId: z.string().optional().transform((v) => v || null),
    kind: z.enum(["OPENING", "STOCK_IN", "STOCK_OUT", "ADJUST"]),
    direction: z.enum(["in", "out"]).optional(), // ADJUST only
    qty: decimalInput("Quantity", { min: 0.001, allowZero: false }),
    unit: z.enum(["stock", "purchase"]).default("stock"),
    rate: z.union([z.string(), z.number()]).optional().transform((v) => (v === undefined || String(v).trim() === "" ? null : String(v).trim()))
      .refine((v) => v === null || /^\d{1,9}(\.\d{1,4})?$/.test(v), "Rate must be a positive number")
      .transform((v) => (v === null ? null : D(v))),
    reason: z.string().optional().transform((v) => v || null),
    note: optionalText(500),
  })
  .refine((m) => m.kind !== "ADJUST" || !!m.direction, { message: "Choose add or remove", path: ["direction"] })
  .refine((m) => m.kind !== "ADJUST" || (!!m.reason && m.reason in ADJUST_REASONS), { message: "Choose a reason", path: ["reason"] });

/** Opening stock, stock in, stock out (not for a job) and adjustments. */
export async function recordMovement(actor: InvActor, input: unknown) {
  const m = parse(movementSchema, input);
  need(actor, KIND_PERMISSION[m.kind]);
  if (m.rate && !can(actor, "inventory.costs") && m.kind !== "STOCK_IN" && m.kind !== "OPENING") throw new InventoryError("Rate not allowed here");
  return write(actor, async (tx) => {
    const org = actor.organizationId;
    await lockItem(tx, org, m.itemId);
    const item = await tx.inventoryItem.findFirstOrThrow({ where: { organizationId: org, id: m.itemId } });
    if (item.archivedAt) throw new InventoryError("This item is archived. Restore it first.");
    const factor = m.unit === "purchase" ? D(item.purchaseFactor) : D(1);
    if (m.unit === "purchase" && !item.purchaseUnit) throw new InventoryError("This item has no purchase unit");
    const qty = m.qty.times(factor).toDecimalPlaces(3);
    if (qty.isZero()) throw new InventoryError("Quantity is too small");
    const out = m.kind === "STOCK_OUT" || (m.kind === "ADJUST" && m.direction === "out");
    const org2 = await tx.organization.findUniqueOrThrow({ where: { id: org }, select: { inventoryMultiLocation: true } });
    const locationId = org2.inventoryMultiLocation && m.locationId ? m.locationId : await defaultLocationId(tx, org);
    const unitCost = !out && m.rate && (m.kind === "OPENING" || m.kind === "STOCK_IN") ? m.rate.dividedBy(factor) : null;
    const [mv] = await post(tx, actor, [{
      itemId: m.itemId, locationId, type: m.kind, qty: out ? qty.negated() : qty, unitCost,
      reason: m.kind === "ADJUST" ? m.reason : null, note: m.note,
    }]);
    return mv;
  });
}

export const transferSchema = z.object({
  itemId: z.string().min(1),
  fromId: z.string().min(1),
  toId: z.string().min(1),
  qty: decimalInput("Quantity", { min: 0.001, allowZero: false }),
  note: optionalText(500),
}).refine((t) => t.fromId !== t.toId, { message: "Choose two different stores", path: ["toId"] });

export async function transferStock(actor: InvActor, input: unknown) {
  need(actor, "inventory.adjust");
  const t = parse(transferSchema, input);
  return write(actor, async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({ where: { id: actor.organizationId }, select: { inventoryMultiLocation: true } });
    if (!org.inventoryMultiLocation) throw new InventoryError("Turn on multiple stores to transfer stock.");
    await lockItem(tx, actor.organizationId, t.itemId);
    await assertActiveItem(tx, actor.organizationId, t.itemId);
    const qty = t.qty.toDecimalPlaces(3);
    const group = `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    return post(tx, actor, [
      { itemId: t.itemId, locationId: t.fromId, type: "TRANSFER_OUT", qty: qty.negated(), transferGroupId: group, note: t.note },
      { itemId: t.itemId, locationId: t.toId, type: "TRANSFER_IN", qty, transferGroupId: group, note: t.note },
    ]);
  });
}

async function assertActiveItem(tx: Tx, organizationId: string, itemId: string) {
  const it = await tx.inventoryItem.findFirst({ where: { organizationId, id: itemId }, select: { archivedAt: true } });
  if (!it) throw new InventoryError("Item not found");
  if (it.archivedAt) throw new InventoryError("This item is archived. Restore it first.");
}

/** Rebuilds the weighted average from the ledger (after a costed inflow is reversed). */
export async function replayAverage(tx: Tx, organizationId: string, itemId: string) {
  const moves = await tx.stockMovement.findMany({ where: { organizationId, itemId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
  const reversed = new Set(moves.filter((m) => m.reversesId).flatMap((m) => [m.id, m.reversesId!]));
  let qty = ZERO;
  let avg = ZERO;
  for (const m of moves) {
    if (reversed.has(m.id)) continue;
    const q = D(m.qty);
    if (COSTED_INFLOWS.has(m.type) && q.gt(0) && m.unitCost !== null) avg = nextAverage(qty, avg, q, D(m.unitCost));
    qty = qty.plus(q);
  }
  await tx.inventoryItem.update({ where: { id: itemId }, data: { avgCost: avg } });
}

/** Undoes one movement (both legs for a transfer). A movement can be reversed once; reversals cannot be reversed. */
export async function reverseMovement(actor: InvActor, movementId: string, note?: string) {
  need(actor, "inventory.adjust");
  return write(actor, async (tx) => {
    const org = actor.organizationId;
    const first = await tx.stockMovement.findFirst({ where: { organizationId: org, id: movementId } });
    if (!first) throw new InventoryError("Entry not found");
    if (first.type === "REVERSAL") throw new InventoryError("A reversal cannot be reversed. Record a new entry instead.");
    if (first.jobId || first.purchaseLineId) throw new InventoryError("This entry belongs to a job or purchase. Change it there.");
    await lockItem(tx, org, first.itemId);
    await assertActiveItem(tx, org, first.itemId);
    const legs = first.transferGroupId
      ? await tx.stockMovement.findMany({ where: { organizationId: org, transferGroupId: first.transferGroupId, type: { in: ["TRANSFER_OUT", "TRANSFER_IN"] } } })
      : [first];
    if (await tx.stockMovement.count({ where: { organizationId: org, reversesId: { in: legs.map((l) => l.id) } } })) throw new InventoryError("This entry was already reversed.");
    const o = await tx.organization.findUniqueOrThrow({ where: { id: org }, select: { inventoryMultiLocation: true } });
    if (!o.inventoryMultiLocation) {
      const other = await tx.inventoryLocation.count({ where: { organizationId: org, id: { in: legs.map((l) => l.locationId) }, isDefault: false } });
      if (other) throw new InventoryError("This entry is in another store. Turn on multiple stores to reverse it.");
    }
    try {
      await post(tx, actor, legs.map((l) => ({
        itemId: l.itemId, locationId: l.locationId, type: "REVERSAL" as const, qty: D(l.qty).negated(),
        unitCost: l.unitCost === null ? null : D(l.unitCost), reversesId: l.id, note: note?.slice(0, 500) || null,
      })));
    } catch (e) {
      if (isUnique(e)) throw new InventoryError("This entry was already reversed.");
      throw e;
    }
    if (legs.some((l) => COSTED_INFLOWS.has(l.type) && D(l.qty).gt(0))) await replayAverage(tx, org, first.itemId);
  });
}

// ---------------------------------------------------------------- reads

export type StockStatus = "empty" | "low" | "ok";
export const stockStatus = (qty: Prisma.Decimal, reorder: Prisma.Decimal): StockStatus => (qty.lte(0) ? "empty" : qty.lte(reorder) ? "low" : "ok");

export async function listItems(actor: InvActor, opts: { q?: string; categoryId?: string; status?: StockStatus; archived?: boolean } = {}) {
  need(actor, "inventory.view");
  const org = actor.organizationId;
  const items = await prisma.inventoryItem.findMany({
    where: {
      organizationId: org,
      archivedAt: opts.archived ? { not: null } : null,
      ...(opts.categoryId ? { categoryId: opts.categoryId } : {}),
      ...(opts.q ? { OR: [{ name: { contains: opts.q } }, { code: { contains: opts.q } }] } : {}),
    },
    include: { category: { select: { name: true } } },
    orderBy: { name: "asc" },
    take: 1000,
  });
  const sums = await prisma.stockBalance.groupBy({ by: ["itemId"], where: { organizationId: org, itemId: { in: items.map((i) => i.id) } }, _sum: { qty: true } });
  const qtyOf = new Map(sums.map((s) => [s.itemId, s._sum.qty ? D(s._sum.qty) : ZERO]));
  const showCost = can(actor, "inventory.costs");
  return items
    .map((i) => {
      const qty = qtyOf.get(i.id) ?? ZERO;
      return {
        id: i.id, name: i.name, code: i.code, category: i.category.name, stockUnit: i.stockUnit, archived: !!i.archivedAt,
        qty, reorderLevel: D(i.reorderLevel), status: stockStatus(qty, D(i.reorderLevel)),
        avgCost: showCost ? D(i.avgCost) : null, value: showCost ? Prisma.Decimal.max(qty, ZERO).times(i.avgCost).toDecimalPlaces(2) : null,
      };
    })
    .filter((i) => !opts.status || i.status === opts.status);
}

export async function getItem(actor: InvActor, id: string) {
  need(actor, "inventory.view");
  const org = actor.organizationId;
  const item = await prisma.inventoryItem.findFirst({ where: { organizationId: org, id }, include: { category: { select: { name: true } } } });
  if (!item) return null;
  const [balances, movements] = await Promise.all([
    prisma.stockBalance.findMany({ where: { organizationId: org, itemId: id }, include: { location: { select: { name: true, isDefault: true } } } }),
    prisma.stockMovement.findMany({ where: { organizationId: org, itemId: id }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 300, include: { location: { select: { name: true } }, purchaseLine: { select: { purchaseId: true } } } }),
  ]);
  // Names of the people who made the entries — only members of this unit.
  const ids = [...new Set(movements.map((m) => m.createdById))];
  const people = await prisma.membership.findMany({ where: { organizationId: org, userId: { in: ids } }, select: { userId: true, user: { select: { name: true } } } });
  const nameOf = new Map(people.map((p) => [p.userId, p.user.name]));
  const reversedIds = new Set(movements.filter((m) => m.reversesId).map((m) => m.reversesId!));
  const showCost = can(actor, "inventory.costs");
  const qty = balances.reduce((a, b) => a.plus(b.qty), ZERO);
  return {
    item: { ...item, avgCost: showCost ? D(item.avgCost) : null },
    qty,
    status: stockStatus(qty, D(item.reorderLevel)),
    balances: balances.map((b) => ({ locationId: b.locationId, location: b.location.name, qty: D(b.qty) })),
    movements: movements.map((m) => ({
      id: m.id, type: m.type, qty: D(m.qty), unitCost: showCost && m.unitCost !== null ? D(m.unitCost) : null, reason: m.reason, note: m.note,
      location: m.location.name, by: nameOf.get(m.createdById) ?? "Former member", at: m.createdAt,
      reversed: reversedIds.has(m.id), transfer: !!m.transferGroupId, linked: !!(m.jobId || m.purchaseLineId),
      purchaseId: m.purchaseLine?.purchaseId ?? null, jobId: m.jobId,
    })),
  };
}

export async function inventorySetup(actor: InvActor) {
  need(actor, "inventory.view");
  const org = actor.organizationId;
  const [categories, locations, o] = await Promise.all([
    prisma.inventoryCategory.findMany({ where: { organizationId: org }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }], include: { _count: { select: { items: true } } } }),
    prisma.inventoryLocation.findMany({ where: { organizationId: org, archivedAt: null }, orderBy: [{ isDefault: "desc" }, { name: "asc" }] }),
    prisma.organization.findUniqueOrThrow({ where: { id: org }, select: { inventoryMultiLocation: true } }),
  ]);
  return { categories: categories.map((c) => ({ id: c.id, name: c.name, items: c._count.items })), locations, multiLocation: o.inventoryMultiLocation };
}

/** First visit by someone allowed to write: create the default store and categories. */
export async function prepareInventory(actor: InvActor) {
  if (!can(actor, "inventory.items") && !can(actor, "inventory.stock_in")) return;
  if (!(await inventoryEnabled(actor.organizationId))) return;
  await prisma.$transaction((tx) => ensureSetup(tx, actor.organizationId), TX_OPTIONS);
}

/** Dashboard: items that are empty (≤ 0) or at / below their reorder level. */
export async function stockAlerts(actor: InvActor) {
  if (!can(actor, "inventory.view")) return null;
  const items = await listItems(actor);
  if (!items.length) return null;
  const empty = items.filter((i) => i.status === "empty");
  const low = items.filter((i) => i.status === "low");
  return { total: items.length, empty: empty.length, low: low.length, top: [...empty, ...low].slice(0, 5).map((i) => ({ id: i.id, name: i.name, qty: i.qty, unit: i.stockUnit, status: i.status })) };
}
