/** LOCAL DEV ONLY: what one legacy owner owns (counts only). Usage: npx tsx scripts/dev/legacy-user-summary.ts <email> */
import { PrismaClient } from "@prisma/client";
process.loadEnvFile(".env.local");
async function main() {
  const email = (process.argv[2] ?? "").trim().toLowerCase();
  const p = new PrismaClient({ datasources: { db: { url: process.env.LEGACY_DATABASE_URL! } } });
  try {
    const cols = (await p.$queryRawUnsafe<{ Field: string; Type: string }[]>("SHOW COLUMNS FROM users")).map((c) =>
      /date|time/i.test(c.Type) ? `CAST(\`${c.Field}\` AS CHAR) AS \`${c.Field}\`` : `\`${c.Field}\``,
    );
    const u = await p.$queryRawUnsafe<Record<string, unknown>[]>(`SELECT ${cols.join(",")} FROM users WHERE LOWER(email) = ?`, email);
    if (!u.length) return console.log("no legacy user with that email");
    const id = Number(u[0].id);
    console.log("legacy user id", id, "columns:", Object.keys(u[0]).join(","));
    console.log("has: company_name", !!u[0].company_name, "address", !!u[0].address, "mobile", !!u[0].mobile, "alternate", !!u[0].alternate_number, "logo", !!u[0].company_logo, "trial", u[0].trial, "added_by", u[0].added_by);
    const tables = (await p.$queryRawUnsafe<Record<string, string>[]>("SHOW TABLES")).map((r) => Object.values(r)[0]);
    for (const t of tables) {
      const cols = (await p.$queryRawUnsafe<{ Field: string }[]>(`SHOW COLUMNS FROM \`${t}\``)).map((c) => c.Field);
      const col = ["userId", "user_id", "added_by", "userid", "vendor_id"].find((c) => cols.includes(c));
      if (!col || t === "users") continue;
      const r = await p.$queryRawUnsafe<{ n: bigint }[]>(`SELECT COUNT(*) n FROM \`${t}\` WHERE \`${col}\` = ?`, id);
      if (Number(r[0].n)) console.log(`${t}.${col}:`, Number(r[0].n));
    }
    const staff = await p.$queryRawUnsafe<{ n: bigint }[]>("SELECT COUNT(*) n FROM users WHERE added_by = ? AND id <> ?", id, id).catch(() => [{ n: -1n }]);
    console.log("staff users (added_by):", Number(staff[0].n));
  } finally {
    await p.$disconnect();
  }
}
main();
