import { z } from "zod";
import type { TenantDb } from "@/lib/tenancy/tenant-db";

export class CustomerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CustomerError";
  }
}

const phone = z
  .string()
  .trim()
  .transform((v) => v.replace(/[^\d+]/g, ""))
  .refine((v) => v === "" || /^\+?\d{8,15}$/.test(v), "Enter a valid phone number");
const opt = (max: number) => z.string().trim().max(max).optional().transform((v) => (v ? v : null));

export const customerSchema = z.object({
  companyName: z.string().trim().min(2, "Enter the customer's company or name").max(120),
  contactPerson: opt(80),
  mobile: phone.optional().transform((v) => (v ? v : null)),
  // Any country's tax number, so only its characters are checked.
  taxNumber: z.string().trim().toUpperCase().max(30, "Use at most 30 characters for the GST / TAX number").regex(/^([A-Z0-9][A-Z0-9 ./-]*)?$/, "Enter a valid GST / TAX number (letters and numbers)").optional().transform((v) => (v ? v : null)),
  email: z.string().trim().max(191).optional().transform((v) => (v ? v : null)).refine((v) => v === null || z.email().safeParse(v).success, "Enter a valid email"),
  address: opt(300),
});
export type CustomerInput = z.input<typeof customerSchema>;

function parse(input: unknown) {
  const r = customerSchema.safeParse(input);
  if (!r.success) throw new CustomerError(r.error.issues[0]?.message ?? "Invalid customer");
  return r.data;
}

function customerWhere(search?: string) {
  const q = search?.trim();
  return {
    deletedAt: null,
    ...(q ? { OR: [{ companyName: { contains: q } }, { contactPerson: { contains: q } }, { mobile: { contains: q } }, { email: { contains: q } }] } : {}),
  };
}

/** All matching customers unless a page is given (the CSV export needs every row). */
export async function listCustomers(db: TenantDb, search?: string, page?: { skip: number; take: number }) {
  return db.customer.findMany({ where: customerWhere(search), orderBy: { companyName: "asc" }, ...(page ?? {}) });
}
export function countCustomers(db: TenantDb, search?: string) {
  return db.customer.count({ where: customerWhere(search) });
}

export async function createCustomer(db: TenantDb, input: unknown) {
  return db.customer.create({ data: parse(input) as never });
}

export async function updateCustomer(db: TenantDb, id: string, input: unknown) {
  const { count } = await db.customer.updateMany({ where: { id, deletedAt: null }, data: parse(input) });
  if (count !== 1) throw new CustomerError("Customer not found");
}

/** Soft delete: quotations and jobs keep pointing at the customer. Owner only (checked by caller). */
export async function deleteCustomer(db: TenantDb, id: string) {
  const { count } = await db.customer.updateMany({ where: { id, deletedAt: null }, data: { deletedAt: new Date() } });
  if (count !== 1) throw new CustomerError("Customer not found");
}

/** CSV with formula-injection protection (cells starting with = + - @ are prefixed with '). */
export function customersCsv(rows: { companyName: string; contactPerson: string | null; mobile: string | null; taxNumber: string | null; email: string | null; address: string | null; createdAt: Date }[]) {
  const cell = (v: string | null) => {
    let s = v ?? "";
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = ["Company", "Contact person", "Mobile", "GST / TAX no", "Email", "Address", "Added on"];
  const lines = rows.map((r) => [r.companyName, r.contactPerson, r.mobile, r.taxNumber, r.email, r.address, r.createdAt.toISOString().slice(0, 10)].map(cell).join(","));
  return "﻿" + [head.join(","), ...lines].join("\r\n") + "\r\n";
}
