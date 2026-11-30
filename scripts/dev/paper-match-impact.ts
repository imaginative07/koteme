/** LOCAL DEV ONLY: which regular-paper per-kg rates change if an exact name match wins over "contains". */
import { readFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
process.loadEnvFile(".env.local");
type Row = { unit: boolean; order: number; q: string; rate: string };
const lc = (s: string) => s.trim().toLowerCase();
function pick(rows: Row[], quality: string, exactFirst: boolean) {
  const q = lc(quality);
  const unit = rows.filter((r) => r.unit).sort((a, b) => a.order - b.order);
  const glob = rows.filter((r) => !r.unit).sort((a, b) => a.order - b.order);
  return (exactFirst ? unit.find((r) => lc(r.q) === q) : undefined) ?? unit.find((r) => lc(r.q).includes(q)) ?? glob.find((r) => lc(r.q) === q);
}
function report(label: string, rows: Row[]) {
  const names = [...new Set(rows.map((r) => r.q))];
  const changes = names.flatMap((n) => {
    const a = pick(rows, n, false), b = pick(rows, n, true);
    return a?.rate !== b?.rate || a?.q !== b?.q ? [`   "${n}": ₹${a?.rate}/kg (from "${a?.q}") → ₹${b?.rate}/kg (from "${b?.q}")`] : [];
  });
  console.log(`${label}: ${changes.length ? `${changes.length} paper(s) change\n${changes.join("\n")}` : "no change"}`);
}
async function main() {
  const p = new PrismaClient();
  for (const org of await p.organization.findMany({ where: { priceItems: { some: { table: "gsm_prices" } } }, select: { id: true, name: true, legacyUserId: true } })) {
    const rows = (await p.priceItem.findMany({ where: { table: "gsm_prices", OR: [{ organizationId: null }, { organizationId: org.id }] } })).map((r, i) => {
      const d = r.data as Record<string, string>;
      return { unit: !!r.organizationId, order: (r.legacyIds as number[] | null)?.[0] ?? i, q: d.paper_quality, rate: d.paper_price_per_kg };
    });
    report(`new DB · unit (legacy user ${org.legacyUserId ?? "-"})`, rows);
  }
  const snap = JSON.parse(readFileSync("tests/pricing/fixtures/legacy-prices.json", "utf8")).gsm_prices as { id: number; userId: number; data: Record<string, string> }[];
  for (const u of [...new Set(snap.map((r) => r.userId))].filter((u) => u !== 1)) {
    report(`old data · legacy user ${u} (not imported yet)`, snap.filter((r) => r.userId === 1 || r.userId === u).map((r) => ({ unit: r.userId !== 1, order: r.id, q: r.data.paper_quality, rate: r.data.paper_price_per_kg })));
  }
  await p.$disconnect();
}
main();
