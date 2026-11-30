/**
 * Phase 6: imports every legacy owner with import-unit.ts + import-quotations.ts (idempotent).
 *   npx tsx scripts/migrate-legacy/import-all.ts            # plan: who would be imported / skipped
 *   npx tsx scripts/migrate-legacy/import-all.ts --apply
 * Skips (and reports): accounts without a usable email, duplicate emails (all but the most recently
 * active — superadmin merges later), and already-imported units are re-run safely (no duplicates).
 * Prints ids and counts only.
 */
import { execFileSync } from "node:child_process";
import mysql from "mysql2/promise";
process.loadEnvFile(".env.local");
const apply = process.argv.includes("--apply");

async function main() {
  const c = await mysql.createConnection({ uri: process.env.LEGACY_DATABASE_URL!, dateStrings: true });
  const [rows] = await c.query("SELECT id, LOWER(TRIM(email)) AS email, CAST(added_on AS CHAR) AS added_on FROM users ORDER BY id");
  const users = rows as { id: number; email: string | null; added_on: string | null }[];
  const [qa] = await c.query("SELECT user_id, MAX(created_on) last FROM quotation_details GROUP BY user_id");
  const lastQuote = new Map((qa as { user_id: number; last: string }[]).map((r) => [r.user_id, String(r.last)]));
  await c.end();
  const byEmail = new Map<string, typeof users>();
  for (const u of users) if (u.email && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(u.email)) byEmail.set(u.email, [...(byEmail.get(u.email) ?? []), u]);
  const plan: { id: number; email: string }[] = [];
  const skipped: string[] = [];
  for (const u of users) {
    if (u.id === 1) { skipped.push("user 1: owner of the default price lists (imported separately), not a unit"); continue; }
    if (!u.email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(u.email)) { skipped.push(`user ${u.id}: no valid email`); continue; }
    const same = byEmail.get(u.email)!;
    if (same.length > 1) {
      const keep = [...same].sort((a, b) => (lastQuote.get(b.id) ?? b.added_on ?? "").localeCompare(lastQuote.get(a.id) ?? a.added_on ?? ""))[0];
      if (keep.id !== u.id) { skipped.push(`user ${u.id}: same email as user ${keep.id} (kept the more recently active one; merge later)`); continue; }
    }
    plan.push({ id: u.id, email: u.email });
  }
  console.log(`legacy owners: ${users.length} · to import: ${plan.length} · skipped: ${skipped.length}`);
  for (const s of skipped) console.log(" -", s);
  if (!apply) return;
  let ok = 0;
  const failed: string[] = [];
  for (const u of plan) {
    try {
      execFileSync("npx", ["tsx", "scripts/migrate-legacy/import-unit.ts", "--email", u.email, "--apply"], { stdio: "pipe" });
      execFileSync("npx", ["tsx", "scripts/migrate-legacy/import-quotations.ts", "--email", u.email, "--apply"], { stdio: "pipe" });
      ok++;
    } catch (e) {
      failed.push(`user ${u.id}: ${String((e as { stderr?: Buffer }).stderr ?? e).split("\n").find((l) => /Error|error/.test(l)) ?? "failed"}`);
    }
  }
  console.log(`imported ${ok}/${plan.length}`);
  for (const f of failed) console.log(" ! ", f);
}
main();
