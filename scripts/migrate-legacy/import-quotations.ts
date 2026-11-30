/**
 * Imports ONE legacy unit's quotations (run import-unit.ts first). Owner rule Q4: old quotations are
 * viewable and editable — each keeps its old number, date, description and prices exactly as stored;
 * its inputs are converted to the builder spec so "Edit" re-prices with current prices (the old total
 * stays visible beside the new one).
 *
 *   npx tsx scripts/migrate-legacy/import-quotations.ts --email owner@example.com            # dry run
 *   npx tsx scripts/migrate-legacy/import-quotations.ts --email owner@example.com --apply
 *
 * PHP unserializes the stored session arrays in memory (no intermediate files with customer data).
 * Idempotent by Quotation.legacyId. Prints counts only.
 */
import { execFileSync } from "node:child_process";
import mysql from "mysql2/promise";
import { Prisma, PrismaClient } from "@prisma/client";
import { specFromLegacy } from "../../src/modules/legacy/quote-spec";
import { plainText } from "../../src/lib/text";
import { computeItem } from "../../src/modules/pricing/compute";
import { listsForOrg } from "../../src/modules/pricing/lists";
import { roundUpRupee, totalsOf, type PricedItem, type QuotationDoc } from "../../src/modules/quotations/service";

process.loadEnvFile(".env.local");
const apply = process.argv.includes("--apply");
const argOf = (k: string) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1]?.trim() : undefined);
const emailArg = argOf("--email")?.toLowerCase() ?? "";
const orphanId = argOf("--orphan-id") ? Number(argOf("--orphan-id")) : null; // deleted legacy account → archive unit
if ((!emailArg || emailArg.startsWith("--")) && !orphanId) throw new Error("Usage: import-quotations.ts (--email <owner email> | --orphan-id <id>) [--apply]");
const prisma = new PrismaClient();

type Row = Record<string, unknown>;
const s = (v: unknown) => (v === null || v === undefined ? "" : String(v).trim());
const PARTS = [
  ["main", "Main"],
  ["inner1", "Inner 1"],
  ["inner2", "Inner 2"],
] as const;

function unserialize(values: unknown[]): unknown[] {
  return JSON.parse(execFileSync("php", ["scripts/migrate-legacy/unserialize-stdin.php"], { input: JSON.stringify(values), maxBuffer: 64 * 1024 * 1024 }).toString());
}

/** The old printed description: every "Name : value" of the estimation except the price. */
function description(estimation: unknown): string[] {
  if (!estimation || typeof estimation !== "object") return [];
  return Object.entries(estimation as Row)
    .filter(([k, v]) => k !== "price" && v !== null && v !== "" && typeof v !== "object")
    .map(([k, v]) => `${k}: ${plainText(s(v))}`);
}

async function main() {
  const legacy = await mysql.createConnection({ uri: process.env.LEGACY_DATABASE_URL!, dateStrings: true, decimalNumbers: false });
  const [users] = orphanId ? [[{ id: orphanId }]] : await legacy.query("SELECT id FROM users WHERE LOWER(email) = ?", [emailArg]);
  const legacyUserId = Number((users as Row[])[0]?.id);
  if (!legacyUserId) throw new Error("No legacy user with that email");
  const org = orphanId ? await prisma.organization.findFirst({ where: { isArchive: true } }) : await prisma.organization.findUnique({ where: { legacyUserId } });
  if (!org && apply) throw new Error("Import the unit first (import-unit.ts)");

  const [rowsRaw] = await legacy.query("SELECT * FROM quotation_details WHERE user_id = ? ORDER BY id", [legacyUserId]);
  const rows = rowsRaw as Row[];
  const flat = unserialize(rows.flatMap((r) => PARTS.flatMap(([p]) => [r[`${p}_quotation`], r[`${p}_estimation`]])));

  const lists = org ? await listsForOrg(org.id) : null;
  const repriceErrors = new Map<string, number>();
  const report = { quotations: rows.length, parts: 0, repricesNow: 0, convertedForEditing: 0, needsRecreating: 0, withNotes: 0, created: 0, skippedExisting: 0, newCustomers: 0 };
  const existing = new Set(org ? (await prisma.quotation.findMany({ where: { organizationId: org.id, legacyId: { not: null } }, select: { legacyId: true } })).map((q) => q.legacyId) : []);
  const customers = new Map<string, string>();
  if (org) for (const c of await prisma.customer.findMany({ where: { organizationId: org.id }, select: { id: true, companyName: true } })) customers.set(c.companyName.trim().toLowerCase(), c.id);

  for (const [i, r] of rows.entries()) {
    const parts: PricedItem["parts"] = [];
    let legacyTotal = 0;
    PARTS.forEach(([p, label], j) => {
      const quotation = flat[i * 6 + j * 2];
      const estimation = flat[i * 6 + j * 2 + 1];
      if (!quotation && !estimation) return;
      const stored = Number(s(r[`${p}_estimation_price`]) || s((estimation as Row | null)?.price) || 0);
      if (!stored && p !== "main") return;
      report.parts++;
      const mapped = specFromLegacy({ quotation, estimation }, { guess: true });
      const ok = "spec" in mapped;
      if (ok) report.convertedForEditing++;
      else report.needsRecreating++;
      if (ok && mapped.notes.length) report.withNotes++;
      if (ok && lists) {
        try {
          computeItem(lists, mapped.spec);
          report.repricesNow++;
        } catch (e) {
          const m = (e as Error).message;
          repriceErrors.set(m, (repriceErrors.get(m) ?? 0) + 1);
          mapped.notes.push(`Cannot be re-priced with today's price lists (${m}). Choose a current option when you edit.`);
        }
      }
      const q = (quotation ?? {}) as Row;
      legacyTotal += stored;
      parts.push({
        label,
        spec: ok ? mapped.spec : {},
        error: null,
        price: roundUpRupee(stored),
        legacyDescription: description(estimation),
        legacyNotes: ok ? mapped.notes : [`This item could not be converted for editing (${mapped.skip}). Recreate it if you edit this quotation.`],
        result: {
          sheets: { size: s(q["Selected Sheet Size"] ?? q["selected Sheet Size"]), count: Number(s(q["No Of Required Sheets"] ?? q["Total Sheets Required"])) || 0 },
          lines: [{ key: "legacy", label: "Price in the old app", amount: stored }],
          subtotal: stored,
          serviceCharge: 0,
          total: stored,
          totalRounded: Math.round(stored * 100) / 100,
        },
      } as PricedItem["parts"][number]);
    });
    if (!parts.length) continue;
    const firstSpec = parts[0].spec as { product?: string };
    const item: PricedItem = { title: firstSpec.product || s((flat[i * 6 + 1] as Row | null)?.["Selected Item"]) || "Item", parts, total: parts.reduce((a, p) => a + (p.price ?? 0), 0) };
    const doc: QuotationDoc = { version: 1, items: [item], legacyTotal: Math.round(legacyTotal * 100) / 100 };
    const t = totalsOf(item.total ?? 0);

    if (!apply || !org) continue;
    if (existing.has(Number(r.id))) {
      report.skippedExisting++;
      continue;
    }
    const name = s(r.company_name) || "Customer from the old app";
    let customerId = customers.get(name.toLowerCase());
    if (!customerId) {
      const c = await prisma.customer.create({ data: { organizationId: org.id, companyName: name, address: s(r.company_address) || null, legacyId: null } });
      customerId = c.id;
      customers.set(name.toLowerCase(), customerId);
      report.newCustomers++;
    }
    const createdAt = r.created_on && !s(r.created_on).startsWith("0000") ? new Date(s(r.created_on).replace(" ", "T") + "+05:30") /* legacy times are IST */ : new Date();
    const number = s(r.quotation_group) || `L-${r.id}`;
    await prisma.quotation.create({
      data: {
        organizationId: org.id,
        customerId,
        number: (await prisma.quotation.findFirst({ where: { organizationId: org.id, number } })) ? `${number}-${r.id}` : number,
        status: "FINALISED",
        revision: 1,
        finalisedAt: createdAt,
        createdAt,
        legacyId: Number(r.id),
        subtotal: new Prisma.Decimal(t.subtotal.toFixed(2)),
        taxAmount: new Prisma.Decimal(0),
        total: new Prisma.Decimal(t.total.toFixed(2)),
        itemsJson: doc as unknown as Prisma.InputJsonValue,
      },
    });
    report.created++;
  }
  console.log(apply ? "DONE" : "DRY RUN", report);
  for (const [m, n] of repriceErrors) console.log(` - ${n} part(s) cannot be re-priced today: ${m}`);
  await legacy.end();
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
