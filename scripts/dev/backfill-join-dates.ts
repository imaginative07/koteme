/** LOCAL DEV ONLY (one-off): imported units/owners got today's date; set it to when they joined the old app (users.added_on, IST). */
import mysql from "mysql2/promise";
import { PrismaClient } from "@prisma/client";
process.loadEnvFile(".env.local");
async function main() {
  const c = await mysql.createConnection({ uri: process.env.LEGACY_DATABASE_URL!, dateStrings: true });
  const p = new PrismaClient();
  const [rows] = await c.query("SELECT id, CAST(added_on AS CHAR) added_on FROM users");
  let n = 0;
  for (const r of rows as { id: number; added_on: string | null }[]) {
    if (!r.added_on || r.added_on.startsWith("0000")) continue;
    const at = new Date(r.added_on.replace(" ", "T") + "+05:30");
    if (Number.isNaN(at.getTime())) continue;
    n += (await p.organization.updateMany({ where: { legacyUserId: r.id }, data: { createdAt: at } })).count;
    await p.user.updateMany({ where: { legacyUserId: r.id, legacySource: "users" }, data: { createdAt: at } });
  }
  console.log("units dated:", n);
  await c.end(); await p.$disconnect();
}
main();
