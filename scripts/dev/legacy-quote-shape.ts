/** LOCAL DEV ONLY: shape of one legacy unit's quotations (keys, counts — no values). */
import { execFileSync } from "node:child_process";
import mysql from "mysql2/promise";
process.loadEnvFile(".env.local");
async function main() {
  const c = await mysql.createConnection({ uri: process.env.LEGACY_DATABASE_URL!, dateStrings: true });
  const [rows] = await c.query("SELECT id, quotation_group, quotation_set, status, delete_status, main_quotation, inner1_quotation, main_estimation, inner1_estimation, main_estimation_price, inner1_estimation_price, inner2_estimation_price FROM quotation_details WHERE user_id = ? ORDER BY id", [Number(process.argv[2])]);
  const r = rows as Record<string, unknown>[];
  const ser = r.flatMap((x) => [x.main_quotation, x.main_estimation, x.inner1_quotation, x.inner1_estimation]);
  const un = JSON.parse(execFileSync("php", ["scripts/migrate-legacy/unserialize-stdin.php"], { input: JSON.stringify(ser) }).toString());
  const groups = new Map<string, number>();
  r.forEach((x) => groups.set(String(x.quotation_group), (groups.get(String(x.quotation_group)) ?? 0) + 1));
  console.log("rows", r.length, "groups", groups.size, "max sets/group", Math.max(...groups.values()));
  console.log("status values", [...new Set(r.map((x) => x.status))], "delete_status", [...new Set(r.map((x) => x.delete_status))]);
  console.log("with inner1", r.filter((x) => x.inner1_estimation).length, "inner2 price>0", r.filter((x) => Number(x.inner2_estimation_price) > 0).length);
  const keys = new Map<string, number>();
  for (let i = 1; i < un.length; i += 4) if (un[i]) for (const k of Object.keys(un[i])) keys.set(k, (keys.get(k) ?? 0) + 1);
  console.log("estimation keys", JSON.stringify([...keys]));
  const qk = new Map<string, number>();
  for (let i = 0; i < un.length; i += 4) if (un[i]) for (const k of Object.keys(un[i])) qk.set(k, (qk.get(k) ?? 0) + 1);
  console.log("quotation keys", JSON.stringify([...qk]));
  await c.end();
}
main();
