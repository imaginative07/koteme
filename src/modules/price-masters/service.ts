import { Prisma, type PriceItem } from "@prisma/client";
import { can } from "@/lib/auth/permissions";
import { prisma } from "@/lib/db/prisma";
import { getTable, isPriceTable, naturalKeyOf, oldFoilSize, parsePriceData, type PriceData, type PriceFieldErrors, type PriceTableKey } from "./registry";

/**
 * Price ownership rules (owner decision 2026-11-30, docs/architecture/05 + 12):
 * 1. Only SUPERADMIN writes global rows (organizationId NULL).
 * 2. Every unit sees all global rows by default.
 * 3. A unit's change creates a PRIVATE override (baseId = global row) only that unit sees.
 * 4. A unit may add private rows that have no global counterpart.
 * 5. "Reset to default" deletes the override; the global row applies again.
 * 6. A global change reaches every unit without an override; overrides are untouched.
 * Price rows are never reached through tenantDb; every query here filters on organizationId itself.
 */

export class PriceError extends Error {
  /** Set when the row's values are invalid: one message per field. */
  constructor(message: string, readonly fieldErrors?: PriceFieldErrors) {
    super(message);
    this.name = "PriceError";
  }
}

export type PlatformActor = { userId: string; platformRole: "NONE" | "ADMIN" | "SUPERADMIN" };
export type UnitActor = { userId: string; organizationId: string; role: "OWNER" | "STAFF"; permissions?: unknown };

export type EffectiveRow = {
  id: string;
  source: "global" | "override" | "private";
  data: PriceData;
  naturalKey: string;
  baseId: string | null;
  /** For overrides: the global row's current data, so the UI can show what the default is. */
  globalData: PriceData | null;
  /** For overrides: the global row changed after the unit customised it. */
  globalChangedSinceOverride: boolean;
};

function assertSuperadmin(actor: PlatformActor) {
  if (actor.platformRole !== "SUPERADMIN") throw new PriceError("Only the superadmin can change global prices.");
}

function assertOwner(actor: UnitActor) {
  if (!actor.organizationId) throw new PriceError("No printing unit selected.");
  if (!can(actor, "prices.edit")) throw new PriceError("You do not have permission to change prices.");
}

function table(key: string): PriceTableKey {
  if (!isPriceTable(key)) throw new PriceError("Unknown price list.");
  return key;
}

function asData(row: PriceItem): PriceData {
  return row.data as PriceData;
}

function uniqueViolation(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
    throw new PriceError("A row with these key values already exists in this list.");
  }
  throw error;
}

function validate(t: PriceTableKey, input: unknown): { data: PriceData; naturalKey: string } {
  const parsed = parsePriceData(t, input);
  if (!parsed.ok) throw new PriceError(parsed.error, parsed.fieldErrors);
  return { data: parsed.data, naturalKey: naturalKeyOf(t, parsed.data) };
}

/** Editing would drop the row's size and turn one sheet's price into the price for every sheet. */
function assertNotOldFoilRow(t: PriceTableKey, row: PriceItem) {
  if (oldFoilSize(t, asData(row))) throw new PriceError("This is an old price for one sheet size. Remove it and add a new row.");
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

/** The prices a unit actually uses: its own rows + every global row it has not overridden. */
export async function listEffective(organizationId: string, tableKey: string): Promise<EffectiveRow[]> {
  const t = table(tableKey);
  if (!organizationId) throw new PriceError("No printing unit selected.");
  const rows = await prisma.priceItem.findMany({
    where: { table: t, OR: [{ organizationId: null }, { organizationId }] },
    orderBy: [{ naturalKey: "asc" }],
  });
  const globals = rows.filter((r) => r.organizationId === null);
  const own = rows.filter((r) => r.organizationId === organizationId);
  const globalById = new Map(globals.map((g) => [g.id, g]));
  const hidden = new Set<string>();
  for (const r of own) {
    if (r.baseId) hidden.add(r.baseId);
    for (const g of globals) if (g.naturalKey === r.naturalKey) hidden.add(g.id);
  }
  const result: EffectiveRow[] = [];
  for (const g of globals) {
    if (hidden.has(g.id)) continue;
    result.push({ id: g.id, source: "global", data: asData(g), naturalKey: g.naturalKey, baseId: null, globalData: null, globalChangedSinceOverride: false });
  }
  for (const r of own) {
    const base = r.baseId ? globalById.get(r.baseId) : undefined;
    result.push({
      id: r.id,
      source: base ? "override" : "private",
      data: asData(r),
      naturalKey: r.naturalKey,
      baseId: base?.id ?? null,
      globalData: base ? asData(base) : null,
      globalChangedSinceOverride: base ? base.updatedAt > r.updatedAt : false,
    });
  }
  return result.sort((a, b) => a.naturalKey.localeCompare(b.naturalKey));
}

/** Global list (superadmin screens). */
export async function listGlobal(tableKey: string) {
  const t = table(tableKey);
  return prisma.priceItem.findMany({ where: { table: t, organizationId: null }, orderBy: { naturalKey: "asc" } });
}

/** Row counts per table for a unit (global visible + own) — for the overview page. */
export async function countByTable(organizationId: string | null) {
  const rows = await prisma.priceItem.groupBy({
    by: ["table", "organizationId"],
    where: organizationId ? { OR: [{ organizationId: null }, { organizationId }] } : { organizationId: null },
    _count: { _all: true },
  });
  const out: Record<string, { global: number; own: number }> = {};
  for (const r of rows) {
    out[r.table] ??= { global: 0, own: 0 };
    if (r.organizationId === null) out[r.table].global += r._count._all;
    else out[r.table].own += r._count._all;
  }
  return out;
}

/** Rows a unit sees per table (as in listEffective): an override shares its global row's key, so the two count once. */
export async function countEffectiveByTable(organizationId: string): Promise<Record<string, number>> {
  if (!organizationId) throw new PriceError("No printing unit selected.");
  const keys = await prisma.priceItem.groupBy({
    by: ["table", "naturalKey"],
    where: { OR: [{ organizationId: null }, { organizationId }] },
  });
  const out: Record<string, number> = {};
  for (const k of keys) out[k.table] = (out[k.table] ?? 0) + 1;
  return out;
}

// ---------------------------------------------------------------------------
// Superadmin: global rows
// ---------------------------------------------------------------------------

export async function saveGlobal(actor: PlatformActor, tableKey: string, input: unknown, id?: string) {
  assertSuperadmin(actor);
  const t = table(tableKey);
  const { data, naturalKey } = validate(t, input);
  try {
    if (id) {
      return await prisma.$transaction(async (tx) => {
        // Row lock: a unit inserting an override must take a lock on this parent row (FK check), so it
        // cannot slip in between the override count below and the key change.
        await tx.$queryRaw`SELECT id FROM PriceItem WHERE id = ${id} FOR UPDATE`;
        const existing = await tx.priceItem.findFirst({ where: { id, table: t, organizationId: null } });
        if (!existing) throw new PriceError("Global row not found.");
        assertNotOldFoilRow(t, existing);
        if (existing.naturalKey !== naturalKey && (await tx.priceItem.count({ where: { baseId: id } })) > 0) {
          // Units' overrides are tied to this row by key; changing it would leave them on a stale key.
          throw new PriceError("Units have customised this row, so its key fields cannot change. Add a new row instead.");
        }
        return tx.priceItem.update({ where: { id }, data: { data, naturalKey, updatedById: actor.userId } });
      });
    }
    return await prisma.priceItem.create({
      data: { table: t, organizationId: null, orgKey: "GLOBAL", naturalKey, data, updatedById: actor.userId },
    });
  } catch (error) {
    if (error instanceof PriceError) throw error;
    uniqueViolation(error);
  }
}

/** Deleting a global row keeps every unit's override of it, turned into that unit's private row. */
export async function deleteGlobal(actor: PlatformActor, id: string) {
  assertSuperadmin(actor);
  await prisma.$transaction(async (tx) => {
    const row = await tx.priceItem.findFirst({ where: { id, organizationId: null } });
    if (!row) throw new PriceError("Global row not found.");
    await tx.priceItem.updateMany({ where: { baseId: id }, data: { baseId: null } });
    await tx.priceItem.delete({ where: { id } });
  });
}

// ---------------------------------------------------------------------------
// Unit owner: overrides and private rows
// ---------------------------------------------------------------------------

/**
 * Saves a unit's own price row.
 * - With `id`: edits the unit's own row (never a global or another unit's row). An override's key
 *   fields cannot change (that would silently re-point it); add a new row instead.
 * - Without `id`: if a global row has the same key, this becomes the unit's override of it;
 *   otherwise it is a private addition. Saving the same key twice updates the existing row.
 */
export async function saveUnitRow(actor: UnitActor, tableKey: string, input: unknown, id?: string) {
  assertOwner(actor);
  const t = table(tableKey);
  const orgId = actor.organizationId;
  const { data, naturalKey } = validate(t, input);

  try {
    return await prisma.$transaction(async (tx) => {
      const global = await tx.priceItem.findFirst({ where: { table: t, organizationId: null, naturalKey } });

      if (id) {
        const existing = await tx.priceItem.findFirst({ where: { id, table: t, organizationId: orgId } });
        if (!existing) throw new PriceError("Row not found in your price list.");
        assertNotOldFoilRow(t, existing);
        if (existing.baseId && existing.naturalKey !== naturalKey) {
          throw new PriceError("The key fields of a customised default cannot change. Reset it, or add a new row.");
        }
        return tx.priceItem.update({
          where: { id: existing.id },
          data: { data, naturalKey, baseId: existing.baseId ?? global?.id ?? null, updatedById: actor.userId },
        });
      }

      return tx.priceItem.upsert({
        where: { orgKey_table_naturalKey: { orgKey: orgId, table: t, naturalKey } },
        create: { table: t, organizationId: orgId, orgKey: orgId, naturalKey, data, baseId: global?.id ?? null, updatedById: actor.userId },
        update: { data, baseId: global?.id ?? null, updatedById: actor.userId },
      });
    });
  } catch (error) {
    if (error instanceof PriceError) throw error;
    // On MySQL/MariaDB Prisma's upsert is read-then-write: two simultaneous first saves of one key
    // race and the loser gets P2002. The row now exists, so retry once as a plain update.
    if (!id && error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const { count } = await prisma.priceItem.updateMany({
        where: { orgKey: orgId, organizationId: orgId, table: t, naturalKey },
        data: { data, updatedById: actor.userId },
      });
      if (count === 1) return prisma.priceItem.findFirst({ where: { orgKey: orgId, table: t, naturalKey } });
    }
    uniqueViolation(error);
  }
}

/** "Reset to default" for an override, or delete a private addition. Only the unit's own rows. */
export async function deleteUnitRow(actor: UnitActor, id: string) {
  assertOwner(actor);
  const { count } = await prisma.priceItem.deleteMany({ where: { id, organizationId: actor.organizationId } });
  if (count !== 1) throw new PriceError("Row not found in your price list.");
}

/** Fields shown in the unit's edit form for a global row it wants to customise. */
export function customiseTemplate(tableKey: string, global: PriceData) {
  const def = getTable(table(tableKey));
  return { data: global, lockedFields: def.keyFields };
}
