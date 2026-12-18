/**
 * Imports ONE legacy printing unit (owner + everything it owns) into the new database.
 * First slice of the Phase 6 import (docs/architecture/09-legacy-data-import.md); idempotent, so it
 * can be re-run and later be driven for every unit.
 *
 *   npx tsx scripts/migrate-legacy/import-unit.ts --email owner@example.com            # dry run
 *   npx tsx scripts/migrate-legacy/import-unit.ts --email owner@example.com --apply    # write
 *
 * Reads LEGACY_DATABASE_URL (read-only) and DATABASE_URL from .env.local. Never changes the legacy DB.
 * Imports: owner user (old password works: argon2id(md5) wrap) + unit + OWNER membership, contact
 * numbers, address, T&C, logo, Free plan + this month's credits, staff, unit price overrides,
 * customers + jobs, legacy payments (history). Quotations: separate step (import-quotations).
 * Prints counts only (no personal data).
 */
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import mysql from "mysql2/promise";
import { Prisma, PrismaClient, type WorkStatus } from "@prisma/client";
import { wrapLegacyMd5 } from "../../src/lib/auth/password";
import { LEGACY_PRICE_TABLE_KEYS, getTable, naturalKeyOf, parsePriceData } from "../../src/modules/price-masters/registry";
import { LogoError, setLogo } from "../../src/modules/settings/logo";

process.loadEnvFile(".env.local");
const apply = process.argv.includes("--apply");
const argOf = (k: string) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1]?.trim() : undefined);
const emailArg = argOf("--email")?.toLowerCase() ?? "";
/** Archive mode: data of a DELETED legacy account (owner rule "don't delete anything") goes into the
 *  one "Archived legacy data" unit (no members, superadmin only). */
const orphanId = argOf("--orphan-id") ? Number(argOf("--orphan-id")) : null;
if ((!emailArg || emailArg.startsWith("--")) && !orphanId) throw new Error("Usage: import-unit.ts (--email <owner email> | --orphan-id <deleted legacy user id>) [--apply]");
export const ARCHIVE_NAME = "Archived legacy data";

const prisma = new PrismaClient();
type Row = Record<string, unknown>;
const s = (v: unknown) => (v === null || v === undefined ? "" : String(v).trim());
const orNull = (v: unknown) => s(v) || null;
const md5Re = /^[a-f0-9]{32}$/i;
/** Legacy zero dates ("0000-00-00") and blanks → null. */
const date = (v: unknown) => {
  const t = s(v);
  if (!t || t.startsWith("0000")) return null;
  // Date-only values stay UTC midnight (@db.Date); timestamps were written in India time (IST).
  const d = new Date(t.length === 10 ? `${t}T00:00:00Z` : t.replace(" ", "T") + "+05:30");
  return Number.isNaN(d.getTime()) ? null : d;
};
const dec = (v: unknown) => (s(v) === "" ? null : new Prisma.Decimal(s(v)));
const WORK: Record<string, WorkStatus> = { "0": "PENDING", "1": "ONGOING", "2": "COMPLETED", "3": "DELIVERED" };

async function main() {
  const legacy = await mysql.createConnection({ uri: process.env.LEGACY_DATABASE_URL!, dateStrings: true, decimalNumbers: false });
  const report: Record<string, number | string> = {};
  const problems: string[] = [];

  const [users] = orphanId
    ? await legacy.query("SELECT id FROM users WHERE id = ?", [orphanId])
    : await legacy.query("SELECT * FROM users WHERE LOWER(email) = ?", [emailArg]);
  if (orphanId && (users as Row[]).length) throw new Error("That legacy user still exists; import it with --email");
  const u = orphanId ? ({ id: orphanId } as Row) : (users as Row[])[0];
  if (!u) throw new Error("No legacy user with that email");
  const legacyId = Number(u.id);
  // Legacy user 1 owned the DEFAULT price lists (imported by import-global-prices.ts); it is not a unit.
  if (legacyId === 1) throw new Error("Legacy user 1 is the owner of the default price lists, not a printing unit");
  report.legacyUserId = legacyId;

  // City / state: legacy stores a city id (statelist) or text.
  let city = orNull(u.city);
  let state: string | null = null;
  if (city && /^\d+$/.test(city)) {
    const [c] = await legacy.query("SELECT city_name, state FROM statelist WHERE city_id = ?", [Number(city)]);
    city = orNull((c as Row[])[0]?.city_name);
    state = orNull((c as Row[])[0]?.state);
  }
  const [terms] = await legacy.query("SELECT terms_conditions FROM terms_conditions WHERE added_by = ? ORDER BY id DESC LIMIT 1", [legacyId]);
  const termsText = orNull((terms as Row[])[0]?.terms_conditions)?.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ") ?? null;

  const [staff] = await legacy.query("SELECT * FROM staff WHERE added_by = ? ORDER BY id", [legacyId]);
  const [jobs] = await legacy.query("SELECT * FROM customers WHERE added_by = ? ORDER BY id", [legacyId]);
  const [payments] = await legacy.query("SELECT * FROM transaction_table WHERE user_id = ? ORDER BY id", [legacyId]);
  report.staff = (staff as Row[]).length;
  report.jobs = (jobs as Row[]).length;
  report.payments = (payments as Row[]).length;

  // Price overrides per registry table.
  const overrides: { table: string; naturalKey: string; data: Prisma.InputJsonValue; legacyIds: number[] }[] = [];
  for (const t of LEGACY_PRICE_TABLE_KEYS) {
    const def = getTable(t);
    const [rows] = await legacy.query(`SELECT * FROM \`${t}\` WHERE userId = ? ORDER BY 1`, [legacyId]);
    for (const row of rows as Row[]) {
      const input: Row = {};
      for (const f of def.fields) input[f.key] = row[f.key] === null || row[f.key] === undefined ? null : typeof row[f.key] === "string" ? (row[f.key] as string).trim() : row[f.key];
      // Legacy offset rows without printing_type: the old engine never read that column to pick a row
      // (docs/architecture/13-pricing-engine.md) and the offsetprices table is the regular one.
      if (t === "offsetprices" && !input.printing_type) input.printing_type = "Offset Regular";
      const parsed = parsePriceData(t, input);
      const id = Number(row.id ?? row.creasing_id);
      if (!parsed.ok) {
        problems.push(`${t} #${id}: skipped — ${parsed.error}`);
        continue;
      }
      const naturalKey = naturalKeyOf(t, parsed.data);
      const dup = overrides.find((o) => o.table === t && o.naturalKey === naturalKey);
      if (dup) dup.legacyIds.push(id);
      else overrides.push({ table: t, naturalKey, data: parsed.data as Prisma.InputJsonValue, legacyIds: [id] });
    }
  }
  report.priceOverrides = overrides.length;

  const logoPath = s(u.company_logo) ? path.join("old", s(u.company_logo)) : "";
  report.logo = logoPath && existsSync(logoPath) ? "found" : s(u.company_logo) ? "missing file" : "none";

  console.log(apply ? "APPLY" : "DRY RUN", report);
  if (!apply) {
    for (const p of problems) console.log(" -", p);
    await legacy.end();
    return;
  }

  // Never attach a legacy unit to someone else's new account.
  const clash = orphanId ? null : await prisma.user.findUnique({ where: { email: emailArg } });
  if (clash && clash.legacyUserId !== legacyId) throw new Error("This email already belongs to a different account in the new app; resolve before importing");
    const free = await prisma.plan.findFirstOrThrow({ where: { isDefault: true } });
  const pro = await prisma.plan.findFirst({ where: { code: "pro" } });
  const max = await prisma.plan.findFirst({ where: { code: "max" } });
  const now = new Date();

  // 1. Owner + unit (idempotent by Organization.legacyUserId / User.email).
  const md5 = s(u.password);
  const ownerWrapped = md5Re.test(md5) ? await wrapLegacyMd5(md5.toLowerCase()) : null;
  if (!ownerWrapped) problems.push("owner password is not an md5 hash: owner must use 'Forgot password'");
  // Price lists are imported ONCE per unit: a re-run must not undo later fixes or the owner's edits.
  const alreadyImported = !orphanId && !!(await prisma.organization.findUnique({ where: { legacyUserId: legacyId } }));
  const org = orphanId
    ? (await prisma.organization.findFirst({ where: { isArchive: true } })) ??
      (await prisma.organization.create({ data: { name: ARCHIVE_NAME, isArchive: true, status: "SUSPENDED", planId: free.id } }))
    : await prisma.$transaction(async (tx) => {
    let o = await tx.organization.findUnique({ where: { legacyUserId: legacyId } });
    const profile = {
      name: s(u.company_name) || `${s(u.name) || "My"}'s printing unit`,
      address: orNull(u.address),
      city,
      state,
      phone: orNull(u.mobile),
      altPhone: orNull(u.alternate_number),
      termsText,
    };
    if (!o) {
      o = await tx.organization.create({ data: { ...profile, status: "ACTIVE", planId: free.id, legacyUserId: legacyId, createdAt: date(u.added_on) ?? now } });
      await tx.creditLedger.create({ data: { organizationId: o.id, delta: free.creditsPerMonth, monthlyDelta: free.creditsPerMonth, reason: "PLAN_GRANT", bucket: "MONTHLY", periodStart: now, note: "Monthly plan allowance (imported unit)" } });
      await tx.organization.update({ where: { id: o.id }, data: { monthlyCredits: free.creditsPerMonth, currentPeriodStart: now } });
    }
    let owner = await tx.user.findUnique({ where: { email: emailArg } });
    if (!owner) {
      owner = await tx.user.create({
        data: { email: emailArg, name: s(u.name) || "Owner", phone: orNull(u.mobile), legacyPasswordWrapped: ownerWrapped, emailVerified: now, onboardedAt: now, legacyUserId: legacyId, legacySource: "users", createdAt: date(u.added_on) ?? now },
      });
    }
    await tx.membership.upsert({ where: { userId_organizationId: { userId: owner.id, organizationId: o.id } }, update: {}, create: { userId: owner.id, organizationId: o.id, role: "OWNER" } });
    return o;
  }, { timeout: 60_000 });

  // 2. Logo (validated like an upload).
  if (report.logo === "found" && !orphanId) {
    try {
      await setLogo(org.id, new Uint8Array(readFileSync(logoPath)));
      report.logo = "imported";
    } catch (e) {
      report.logo = "skipped";
      problems.push(`logo: ${e instanceof LogoError ? e.message : (e as Error).message}`);
    }
  }

  // 3. Staff: active (status 1) → STAFF member; removed ones kept as users without a membership.
  let staffMembers = 0;
  for (const st of orphanId ? [] : (staff as Row[])) {
    const email = s(st.email).toLowerCase();
    if (!email) {
      problems.push(`staff #${st.id}: no email, skipped`);
      continue;
    }
    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing && existing.legacySource !== "staff") {
      problems.push(`staff #${st.id}: email already used by another account, skipped`);
      continue;
    }
    const pw = s(st.password);
    const user =
      existing ??
      (await prisma.user.create({
        data: { email, name: s(st.name) || "Staff", phone: orNull(st.mobile), legacyPasswordWrapped: md5Re.test(pw) ? await wrapLegacyMd5(pw.toLowerCase()) : null, emailVerified: now, onboardedAt: now, legacyUserId: Number(st.id), legacySource: "staff" },
      }));
    if (s(st.staff_status) === "1") {
      await prisma.membership.upsert({ where: { userId_organizationId: { userId: user.id, organizationId: org.id } }, update: {}, create: { userId: user.id, organizationId: org.id, role: "STAFF" } });
      staffMembers++;
    }
  }
  report.staffMembers = staffMembers;

  // 4. Price overrides → private rows linked to the global row with the same natural key.
  let prices = 0;
  for (const o of alreadyImported ? [] : overrides) {
    // Archive (shared by several deleted accounts): skip rows whose legacy ids were imported before.
    if (orphanId && (await prisma.priceItem.findFirst({ where: { organizationId: org.id, table: o.table, legacyIds: { array_contains: [o.legacyIds[0]] } } }))) continue;
    const base = await prisma.priceItem.findUnique({ where: { orgKey_table_naturalKey: { orgKey: "GLOBAL", table: o.table, naturalKey: o.naturalKey } } });
    await prisma.priceItem.upsert({
      where: { orgKey_table_naturalKey: { orgKey: org.id, table: o.table, naturalKey: o.naturalKey } },
      update: {},
      create: { table: o.table, organizationId: org.id, orgKey: org.id, naturalKey: o.naturalKey, data: o.data, baseId: base?.id ?? null, legacyIds: o.legacyIds },
    });
    prices++;
  }
  report.priceRows = alreadyImported ? "skipped (unit already imported; price lists are imported once)" : prices;

  // 5. Customers (deduped by mobile + company name) and one Job per legacy row.
  const customerIds = new Map<string, string>();
  for (const c of await prisma.customer.findMany({ where: { organizationId: org.id }, select: { id: true, mobile: true, companyName: true } })) {
    customerIds.set(`${s(c.mobile)}|${s(c.companyName).toLowerCase()}`, c.id);
  }
  const doneJobs = new Set((await prisma.job.findMany({ where: { organizationId: org.id, legacyId: { not: null } }, select: { legacyId: true } })).map((j) => j.legacyId));
  let newCustomers = 0;
  let newJobs = 0;
  for (const j of jobs as Row[]) {
    if (doneJobs.has(Number(j.id))) continue;
    const companyName = s(j.company_name) || s(j.contact_person) || "Unknown customer";
    const key = `${s(j.mobile)}|${companyName.toLowerCase()}`;
    let customerId = customerIds.get(key);
    const active = Number(j.delete_status) === 1;
    if (!customerId) {
      const c = await prisma.customer.create({
        data: {
          organizationId: org.id, companyName, contactPerson: orNull(j.contact_person), mobile: orNull(j.mobile), whatsapp: orNull(j.whatsapp_number),
          email: orNull(j.email), address: orNull(j.address), legacyId: Number(j.id), createdAt: date(j.created_on) ?? now,
        },
      });
      customerId = c.id;
      customerIds.set(key, customerId);
      newCustomers++;
    }
    await prisma.job.create({
      data: {
        organizationId: org.id, customerId, title: s(j.job) || "Job", description: orNull(j.description), quantity: j.quantity === null ? null : Number(j.quantity),
        amount: dec(j.amount), paid: dec(j.paid), balance: dec(j.balance), orderDate: date(j.date), deliveryDate: date(j.delivery_date),
        workStatus: WORK[s(j.work_status)] ?? "PENDING", deletedAt: active ? null : date(j.modified_on) ?? now, legacyId: Number(j.id), createdAt: date(j.created_on) ?? now,
      },
    });
    newJobs++;
  }
  // A customer is deleted only if every job of it was deleted in the old app.
  await prisma.$executeRaw`UPDATE Customer c SET c.deletedAt = NOW() WHERE c.organizationId = ${org.id} AND c.deletedAt IS NULL
    AND NOT EXISTS (SELECT 1 FROM Job j WHERE j.customerId = c.id AND j.deletedAt IS NULL)`;
  report.newCustomers = newCustomers;
  report.newJobs = newJobs;

  // 6. Legacy PayU payments as history (all long expired; amount stored as paid, GST not split in legacy).
  let subs = 0;
  for (const p of payments as Row[]) {
    if (await prisma.subscription.findFirst({ where: { organizationId: org.id, legacyId: Number(p.id) } })) continue;
    const amount = new Prisma.Decimal(s(p.amount) || "0");
    const plan = amount.greaterThanOrEqualTo(14900) && max ? max : pro ?? free;
    const startsAt = date(p.subscribed_on) ?? now;
    const days = Number(p.days) || 365;
    await prisma.subscription.create({
      data: {
        organizationId: org.id, planId: plan.id, startsAt, endsAt: new Date(startsAt.getTime() + days * 86400000), baseAmount: amount, discountAmount: 0, gstAmount: 0, totalAmount: amount,
        provider: "payu", providerTxnId: s(p.transaction_id) ? `payu:${s(p.transaction_id)}:${p.id}` : null, status: "SUCCESS", paidAt: startsAt, legacyId: Number(p.id), periodDays: days, createdAt: startsAt,
      },
    });
    subs++;
  }
  report.newPayments = subs;

  console.log("DONE", report);
  for (const p of problems) console.log(" -", p);
  await legacy.end();
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
