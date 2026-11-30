/** LOCAL DEV ONLY: print legacy PRICE rows (no personal data). Usage: legacy-rows.ts <table> <where> */
import mysql from "mysql2/promise";
process.loadEnvFile(".env.local");
async function main() {
  const [t, where] = process.argv.slice(2);
  if (!/^[a-z_]+$/.test(t)) throw new Error("table");
  const c = await mysql.createConnection({ uri: process.env.LEGACY_DATABASE_URL!, dateStrings: true });
  const [rows] = await c.query(`SELECT * FROM \`${t}\` WHERE ${where}`);
  for (const r of rows as object[]) console.log(JSON.stringify(r));
  await c.end();
}
main();
