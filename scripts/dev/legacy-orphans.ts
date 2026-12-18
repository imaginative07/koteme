/** LOCAL DEV ONLY: legacy rows whose owner id is not in users (counts only). */
import mysql from "mysql2/promise";
import { LEGACY_PRICE_TABLE_KEYS } from "../../src/modules/price-masters/registry";
process.loadEnvFile(".env.local");
async function main() {
  const c = await mysql.createConnection({ uri: process.env.LEGACY_DATABASE_URL! });
  const q = async (sql: string) => (await c.query(sql))[0] as Record<string, number>[];
  const out: Record<string, string> = {};
  for (const t of LEGACY_PRICE_TABLE_KEYS) {
    const r = await q(`SELECT userId, COUNT(*) n FROM \`${t}\` WHERE userId <> 1 AND userId NOT IN (SELECT id FROM users) GROUP BY userId`);
    if (r.length) out[t] = r.map((x) => `u${x.userId}:${x.n}`).join(" ");
  }
  for (const [t, col] of [["quotation_details", "user_id"], ["customers", "added_by"], ["transaction_table", "user_id"], ["terms_conditions", "added_by"], ["staff", "added_by"]] as const) {
    const r = await q(`SELECT ${col} uid, COUNT(*) n FROM \`${t}\` WHERE ${col} NOT IN (SELECT id FROM users) GROUP BY ${col}`);
    if (r.length) out[t] = r.map((x) => `u${x.uid}:${x.n}`).join(" ");
  }
  console.log(out);
  await c.end();
}
main();
