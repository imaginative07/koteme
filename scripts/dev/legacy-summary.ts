/** LOCAL DEV ONLY: is the legacy MySQL dump loaded? Prints counts only (no personal data). */
import { PrismaClient } from "@prisma/client";
process.loadEnvFile(".env.local");
async function main() {
  const url = process.env.LEGACY_DATABASE_URL;
  if (!url) return console.log("LEGACY_DATABASE_URL not set");
  const p = new PrismaClient({ datasources: { db: { url } } });
  try {
    for (const t of ["users", "customer", "quotation_set", "transaction_table"]) {
      try {
        const r = await p.$queryRawUnsafe<{ n: bigint }[]>(`SELECT COUNT(*) AS n FROM \`${t}\``);
        console.log(t, Number(r[0].n));
      } catch (e) {
        console.log(t, "n/a:", (e as Error).message.split("\n").pop());
      }
    }
  } finally {
    await p.$disconnect();
  }
}
main();
