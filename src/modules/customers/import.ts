import { z } from "zod";
import type { TenantDb } from "@/lib/tenancy/tenant-db";
import { CustomerError, customerSchema } from "./service";
import { MAX_IMPORT_ROWS, type ImportRow } from "./import-sheet";

/**
 * Bulk customer import, server side. Only ever adds customers; an existing one is never changed. The
 * same check runs for the review screen and again for the import itself, so nothing the browser says
 * about a row is trusted.
 */

const text = z.string().max(400);
const rowsSchema = z
  .array(z.object({ row: z.number().int().min(1).max(2_000_000), companyName: text, contactPerson: text, mobile: text, whatsapp: text, email: text, address: text }))
  .min(1, "There are no customers to import.")
  .max(MAX_IMPORT_ROWS, `At most ${MAX_IMPORT_ROWS} customers at a time. Split the file and import it in parts.`);

export type RowCheck = { row: number; status: "ready" | "duplicate" | "problem"; reason: string };

/** What people type when they have nothing to enter. */
const EMPTY = /^(-+|\.+|n\.?\/?a\.?|nil|none|null|0+)$/i;
const blank = (v: string) => (EMPTY.test(v.trim()) ? "" : v.trim());
/** Some programs save a mobile as 9876543210.0: without this the 0 would become an extra digit. */
const phoneText = (v: string) => blank(v).replace(/^(\d+)\.0+$/, "$1");

function phoneProblem(label: string, v: string): string | null {
  if (!v) return null;
  if (/^\d(\.\d+)?e\+?\d+$/i.test(v)) return `${label}: Excel shortened this number (${v}). Format the column as Text or Number and enter it again.`;
  // Never join them: 022-2345678/79 would become one wrong number.
  if (/\d.*[/\\,;&|\n].*\d/s.test(v)) return `${label}: more than one number. Keep one.`;
  if (/\p{L}/u.test(v)) return `${label}: enter only the number.`;
  return null;
}

function checkRow(r: ImportRow) {
  const raw = { companyName: r.companyName.trim(), contactPerson: blank(r.contactPerson), mobile: phoneText(r.mobile), whatsapp: phoneText(r.whatsapp), email: blank(r.email), address: blank(r.address) };
  if (!raw.companyName) return { problem: "No company / customer name." };
  if (/\uFFFD|\?{3,}/.test(Object.values(raw).join("\n"))) return { problem: "Some letters were lost when the file was saved. Save it as Excel (.xlsx) instead of CSV." };
  const phone = phoneProblem("Mobile", raw.mobile) ?? phoneProblem("WhatsApp", raw.whatsapp);
  if (phone) return { problem: phone };
  const p = customerSchema.safeParse(raw);
  if (p.success) return { data: p.data };
  const issue = p.error.issues[0];
  const label = { companyName: "Name", contactPerson: "Contact person", mobile: "Mobile", whatsapp: "WhatsApp", email: "Email", address: "Address" }[String(issue?.path[0])] ?? "Row";
  return { problem: `${label}: ${issue?.code === "too_big" ? "too long" : (issue?.message ?? "not valid")}.` };
}

const nameKey = (v: string) => v.toLowerCase().replace(/\s+/g, " ").trim();
/** +91 98765 43210, 098765 43210 and 9876543210 are the same mobile. */
const mobileKey = (v: string | null) => (v ?? "").replace(/\D/g, "").slice(-10);

async function check(db: TenantDb, input: unknown) {
  const parsed = rowsSchema.safeParse(input);
  if (!parsed.success) throw new CustomerError(parsed.error.issues.find((i) => i.path.length === 0)?.message ?? "The rows could not be read. Upload the file again.");
  const existing = await db.customer.findMany({ where: { deletedAt: null }, select: { companyName: true, mobile: true } });
  const names = new Map(existing.map((c) => [nameKey(c.companyName), "a customer already in Koteme"]));
  const mobiles = new Map(existing.filter((c) => mobileKey(c.mobile)).map((c) => [mobileKey(c.mobile), `${c.companyName}, already in Koteme`]));
  return parsed.data.map((r) => {
    const c = checkRow(r);
    if (!c.data) return { row: r.row, status: "problem" as const, reason: c.problem, data: null };
    const name = nameKey(c.data.companyName);
    const mobile = mobileKey(c.data.mobile);
    const sameName = names.get(name);
    const sameMobile = mobile ? mobiles.get(mobile) : undefined;
    if (!sameName) names.set(name, `row ${r.row}`);
    if (mobile && !sameMobile) mobiles.set(mobile, `row ${r.row} (${c.data.companyName})`);
    const reason = sameName ? `Same name as ${sameName}.` : sameMobile ? `Same mobile as ${sameMobile}.` : "";
    return { row: r.row, status: reason ? ("duplicate" as const) : ("ready" as const), reason, data: c.data };
  });
}

export async function checkCustomerImport(db: TenantDb, rows: unknown): Promise<RowCheck[]> {
  return (await check(db, rows)).map(({ row, status, reason }) => ({ row, status, reason }));
}

/** `addAnyway`: row numbers of possible duplicates the person ticked. Returns what was added and what was left out. */
export async function importCustomers(db: TenantDb, rows: unknown, addAnyway: unknown): Promise<{ added: number; leftOut: RowCheck[] }> {
  const ticked = new Set(z.array(z.number().int()).max(MAX_IMPORT_ROWS).catch([]).parse(addAnyway));
  const checked = await check(db, rows);
  const add = checked.filter((c) => c.status === "ready" || (c.status === "duplicate" && ticked.has(c.row)));
  // One createMany: all of them are saved, or none.
  if (add.length) await db.customer.createMany({ data: add.map((c) => c.data) as never });
  return { added: add.length, leftOut: checked.filter((c) => !add.includes(c)).map(({ row, status, reason }) => ({ row, status, reason })) };
}
