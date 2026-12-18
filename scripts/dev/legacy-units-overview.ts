/** LOCAL DEV ONLY: per legacy unit, how many own price rows / quotations / jobs it has, and whether it is imported (ids + counts only). */
import mysql from "mysql2/promise";
import { PrismaClient } from "@prisma/client";
import { LEGACY_PRICE_TABLE_KEYS } from "../../src/modules/price-masters/registry";
process.loadEnvFile(".env.local");
async function main() {
  const c = await mysql.createConnection({ uri: process.env.LEGACY_DATABASE_URL! });
  const p = new PrismaClient();
  const owners = new Map<number, number>();
  for (const t of LEGACY_PRICE_TABLE_KEYS) {
    const [r] = await c.query(`SELECT userId, COUNT(*) n FROM \`${t}\` WHERE userId <> 1 GROUP BY userId`);
    for (const x of r as { userId: number; n: number }[]) owners.set(x.userId, (owners.get(x.userId) ?? 0) + Number(x.n));
  }
  const [users] = await c.query("SELECT id FROM users");
  const exists = new Set((users as { id: number }[]).map((u) => u.id));
  for (const [id, n] of [...owners].sort((a, b) => b[1] - a[1])) {
    const [q] = await c.query("SELECT COUNT(*) n FROM quotation_details WHERE user_id = ?", [id]);
    const [j] = await c.query("SELECT COUNT(*) n FROM customers WHERE added_by = ?", [id]);
    const imported = !!(await p.organization.findUnique({ where: { legacyUserId: id } }));
    console.log(`legacy user ${id}: price rows ${n}, quotations ${(q as { n: number }[])[0].n}, jobs ${(j as { n: number }[])[0].n}, ${exists.has(id) ? "active account" : "DELETED account (orphan)"}, imported: ${imported ? "yes" : "no"}`);
  }
  await c.end(); await p.$disconnect();
}
main();
