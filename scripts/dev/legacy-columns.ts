/** LOCAL DEV ONLY: column names + types of legacy tables (no row data). Usage: legacy-columns.ts t1 t2 ... */
import mysql from "mysql2/promise";
process.loadEnvFile(".env.local");
async function main() {
  const c = await mysql.createConnection({ uri: process.env.LEGACY_DATABASE_URL! });
  for (const t of process.argv.slice(2)) {
    const [rows] = await c.query(`SHOW COLUMNS FROM \`${t}\``);
    console.log(t + ": " + (rows as { Field: string; Type: string }[]).map((r) => `${r.Field}:${r.Type}`).join(", "));
  }
  await c.end();
}
main();
