import { z } from "zod";
import type { TenantDb } from "@/lib/tenancy/tenant-db";

/** Bank details printed on the unit's quotation PDFs, so customers know where to pay. */

/** Letters the PDF fonts can print (src/modules/pdf/fonts.ts): Latin with accents, Devanagari, common punctuation. */
export const PRINTABLE = /^[\u0020-\u007e\u00a0-\u0130\u0132-\u0151\u0154-\u017f\u0900-\u097f\u200c\u200d\u2013\u2014\u2018\u2019\u201c\u201d]*$/;

const text = (label: string) =>
  z
    .string()
    .trim()
    .max(120, `${label}: use at most 120 characters`)
    .refine((v) => PRINTABLE.test(v), `${label}: use English or Hindi/Marathi letters. Other letters cannot be printed on the PDF.`)
    .transform((v) => v || null);

export const bankDetailsSchema = z
  .object({
    bankAccountName: text("Account holder name"),
    bankName: text("Bank name"),
    // People copy these with spaces or dashes; only the digits are kept.
    bankAccountNumber: z
      .string()
      .transform((v) => v.replace(/[\s-]/g, "") || null)
      .refine((v) => v === null || /^\d{9,18}$/.test(v), "Account number should be 9 to 18 digits"),
    bankIfsc: z
      .string()
      .transform((v) => v.replace(/\s/g, "").toUpperCase() || null)
      .refine((v) => v === null || /^[A-Z]{4}0[A-Z0-9]{6}$/.test(v), "IFSC should look like SBIN0001234 (the fifth character is a zero)"),
    bankBranch: text("Branch"),
    upiId: z
      .string()
      .trim()
      .transform((v) => v || null)
      .refine((v) => v === null || (v.length <= 100 && /^[a-z0-9._-]{2,}@[a-z][a-z0-9]+$/i.test(v)), "UPI ID should look like name@bank"),
  })
  .superRefine((v, ctx) => {
    // Half an account is no use to a customer. A UPI ID alone is fine.
    if (!v.bankAccountName && !v.bankName && !v.bankAccountNumber && !v.bankIfsc && !v.bankBranch) return;
    if (!v.bankAccountNumber) ctx.addIssue({ code: "custom", path: ["bankAccountNumber"], message: "Enter the account number" });
    else if (!v.bankIfsc) ctx.addIssue({ code: "custom", path: ["bankIfsc"], message: "Enter the IFSC of the account" });
  });
export type BankDetails = z.infer<typeof bankDetailsSchema>;

export class BankDetailsError extends Error {}

/**
 * Unit OWNER only (checked by the caller): staff with settings permission must not be able to redirect
 * customers' payments. Empty fields are cleared.
 */
export async function updateBankDetails(db: TenantDb, organizationId: string, input: unknown) {
  const r = bankDetailsSchema.safeParse(input);
  if (!r.success) throw new BankDetailsError(r.error.issues[0]?.message ?? "Invalid details");
  await db.organization.update({ where: { id: organizationId }, data: r.data });
}

/** The lines printed on the PDF; empty when nothing is saved. */
export function bankLines(b: Partial<BankDetails>): string[] {
  const rows: [string, string | null | undefined][] = [
    ["Account name", b.bankAccountName],
    ["Bank", [b.bankName, b.bankBranch].filter(Boolean).join(", ")],
    ["Account no.", b.bankAccountNumber],
    ["IFSC", b.bankIfsc],
    ["UPI ID", b.upiId],
  ];
  return rows.filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`);
}
