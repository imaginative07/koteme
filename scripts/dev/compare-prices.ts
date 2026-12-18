/** LOCAL DEV ONLY: legacy vs new row counts for every price/catalogue table (global + one unit). Counts only. */
import mysql from "mysql2/promise";
import { PrismaClient } from "@prisma/client";
import { LEGACY_PRICE_TABLE_KEYS, getTable, naturalKeyOf, parsePriceData } from "../../src/modules/price-masters/registry";
process.loadEnvFile(".env.local");
async function main() {
  const unitLegacyId = Number(process.argv[2] ?? 0);
  const legacy = await mysql.createConnection({ uri: process.env.LEGACY_DATABASE_URL!, dateStrings: true, decimalNumbers: false });
  const p = new PrismaClient();
  const org = unitLegacyId ? await p.organization.findUnique({ where: { legacyUserId: unitLegacyId } }) : null;
  const [tables] = await legacy.query("SHOW TABLES");
  const legacyTables = (tables as Record<string, string>[]).map((r) => Object.values(r)[0]);
  const rows: string[] = [];
  let missingValues = 0;
  for (const t of LEGACY_PRICE_TABLE_KEYS) {
    const def = getTable(t);
    const [g] = await legacy.query(`SELECT * FROM \`${t}\` WHERE userId = 1`);
    const legacyGlobal = g as Record<string, unknown>[];
    const keys = new Set(legacyGlobal.map((r) => { const i: Record<string, unknown> = {}; for (const f of def.fields) i[f.key] = typeof r[f.key] === "string" ? (r[f.key] as string).trim() : r[f.key]; const x = parsePriceData(t, i); return x.ok ? naturalKeyOf(t, x.data) : `bad:${r.id}`; }));
    const newGlobal = await p.priceItem.findMany({ where: { table: t, organizationId: null }, select: { naturalKey: true, data: true } });
    const newKeys = new Set(newGlobal.map((r) => r.naturalKey));
    const missing = [...keys].filter((k) => !newKeys.has(k));
    // values: compare each legacy global row's data with the imported row (first legacy row per key)
    const byKey = new Map(newGlobal.map((r) => [r.naturalKey, r.data as Record<string, unknown>]));
    let diff = 0;
    for (const r of legacyGlobal) {
      const i: Record<string, unknown> = {}; for (const f of def.fields) i[f.key] = typeof r[f.key] === "string" ? (r[f.key] as string).trim() : r[f.key];
      const x = parsePriceData(t, i); if (!x.ok) continue;
      const n = byKey.get(naturalKeyOf(t, x.data)); if (!n) continue;
      if (JSON.stringify(n) !== JSON.stringify(x.data)) diff++;
    }
    missingValues += diff;
    let unitLine = "";
    if (unitLegacyId) {
      const [u] = await legacy.query(`SELECT COUNT(*) n FROM \`${t}\` WHERE userId = ?`, [unitLegacyId]);
      const nu = org ? await p.priceItem.count({ where: { table: t, organizationId: org.id } }) : 0;
      unitLine = ` | unit legacy ${Number((u as { n: number }[])[0].n)} → new ${nu}`;
    }
    rows.push(`${t.padEnd(22)} global legacy ${String(legacyGlobal.length).padStart(3)} → new ${String(newGlobal.length).padStart(3)}${missing.length ? ` MISSING ${missing.length}` : ""}${diff ? ` VALUE-DIFFS ${diff}` : ""}${unitLine}`);
  }
  console.log(rows.join("\n"));
  const notInRegistry = legacyTables.filter((t) => !LEGACY_PRICE_TABLE_KEYS.includes(t as never));
  console.log("\nlegacy tables NOT treated as price lists:", notInRegistry.join(", "));
  const [owners] = await legacy.query("SELECT COUNT(DISTINCT userId) n FROM paper_gsm WHERE userId <> 1");
  console.log("units with own price rows in legacy (paper_gsm):", Number((owners as { n: number }[])[0].n), "| units imported:", await p.organization.count({ where: { legacyUserId: { not: null } } }));
  await legacy.end(); await p.$disconnect();
}
main();
