/**
 * Imports the superadmin's global price list (legacy rows with userId = 1) into PriceItem.
 *   npx tsx scripts/migrate-legacy/import-global-prices.ts           # dry run: counts + problems
 *   npx tsx scripts/migrate-legacy/import-global-prices.ts --apply   # write
 * Reads LEGACY_DATABASE_URL (read-only user) and DATABASE_URL from .env.local.
 * Never overwrites an existing global row (create-only), so re-running is safe and never
 * undoes superadmin edits. Nothing in the legacy DB is changed or deleted.
 * Unit overrides (userId <> 1) are imported in Phase 6 with the units themselves.
 */
import mysql from "mysql2/promise";
import { PrismaClient } from "@prisma/client";
import { LEGACY_PRICE_TABLE_KEYS, getTable, naturalKeyOf, parsePriceData, type PriceData, type PriceTableKey } from "../../src/modules/price-masters/registry";

process.loadEnvFile(".env.local");
const apply = process.argv.includes("--apply");
const prisma = new PrismaClient();

type Planned = { table: PriceTableKey; naturalKey: string; data: PriceData; legacyIds: number[] };

function legacyId(row: Record<string, unknown>): number {
  return Number(row.id ?? row.creasing_id);
}

function sameData(a: PriceData, b: PriceData) {
  return JSON.stringify(a) === JSON.stringify(b);
}

async function main() {
  const legacy = await mysql.createConnection({ uri: process.env.LEGACY_DATABASE_URL!, decimalNumbers: false, dateStrings: true });
  const planned: Planned[] = [];
  const problems: string[] = [];

  for (const t of LEGACY_PRICE_TABLE_KEYS) {
    const def = getTable(t);
    const [rows] = await legacy.query(`SELECT * FROM \`${t}\` WHERE userId = 1 ORDER BY 1`);
    const byKey = new Map<string, Planned>();
    for (const row of rows as Record<string, unknown>[]) {
      const input: Record<string, unknown> = {};
      for (const f of def.fields) {
        const v = row[f.key];
        input[f.key] = v === null || v === undefined ? null : typeof v === "string" ? v.trim() : v;
      }
      const parsed = parsePriceData(t, input);
      if (!parsed.ok) {
        problems.push(`${t} #${legacyId(row)}: skipped — ${parsed.error}`);
        continue;
      }
      const naturalKey = naturalKeyOf(t, parsed.data);
      const existing = byKey.get(naturalKey);
      if (existing) {
        existing.legacyIds.push(legacyId(row));
        if (!sameData(existing.data, parsed.data)) {
          problems.push(`${t} #${legacyId(row)}: same key as #${existing.legacyIds[0]} with different values — kept #${existing.legacyIds[0]}`);
        }
        continue;
      }
      const p = { table: t, naturalKey, data: parsed.data, legacyIds: [legacyId(row)] };
      byKey.set(naturalKey, p);
      planned.push(p);
    }
  }
  await legacy.end();

  let created = 0;
  let skippedExisting = 0;
  for (const p of planned) {
    const exists = await prisma.priceItem.findUnique({
      where: { orgKey_table_naturalKey: { orgKey: "GLOBAL", table: p.table, naturalKey: p.naturalKey } },
      select: { id: true },
    });
    if (exists) {
      skippedExisting++;
      continue;
    }
    if (apply) {
      await prisma.priceItem.create({
        data: { table: p.table, organizationId: null, orgKey: "GLOBAL", naturalKey: p.naturalKey, data: p.data, legacyIds: p.legacyIds },
      });
    }
    created++;
  }

  const merged = planned.reduce((n, p) => n + p.legacyIds.length - 1, 0);
  const perTable = Object.fromEntries(LEGACY_PRICE_TABLE_KEYS.map((t) => [t, planned.filter((p) => p.table === t).length]));
  console.info(JSON.stringify({ mode: apply ? "APPLY" : "DRY RUN", rowsPlanned: planned.length, mergedDuplicates: merged, [apply ? "created" : "wouldCreate"]: created, alreadyPresent: skippedExisting, perTable }, null, 2));
  if (problems.length) console.info("Problems:\n" + problems.map((p) => "  - " + p).join("\n"));
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
