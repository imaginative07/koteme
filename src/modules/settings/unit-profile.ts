import { z } from "zod";
import type { TenantDb } from "@/lib/tenancy/tenant-db";

const optional = (max: number) => z.string().trim().max(max).transform((v) => (v ? v : null));

const phoneField = z
  .string()
  .trim()
  .transform((v) => (v ? v : null))
  .refine((v) => v === null || /^[+0-9][0-9 ()-]{6,19}$/.test(v), "Enter a valid phone number")
  .optional()
  .transform((v) => v ?? null);

export const unitProfileSchema = z.object({
  name: z.string().trim().min(2, "Enter the printing unit name").max(120),
  address: optional(300),
  city: optional(60),
  state: optional(60),
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .transform((v) => (v ? v : null))
    .refine((v) => v === null || /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(v), "GSTIN should look like 27ABCDE1234F1Z5"),
  phone: phoneField,
  altPhone: phoneField,
  termsText: optional(5000),
  /** Checkbox: "on" / true when ticked; absent = off. Omitted entirely = leave unchanged. */
  whatsappOnStatus: z.union([z.boolean(), z.literal("on"), z.literal("off")]).optional().transform((v) => (v === undefined ? undefined : v === true || v === "on")),
});

export class ProfileError extends Error {}

/** Owner-only (checked by the caller). tenantDb restricts the update to the unit's own row and allow-listed fields. */
export async function updateUnitProfile(db: TenantDb, organizationId: string, input: unknown) {
  const r = unitProfileSchema.safeParse(input);
  if (!r.success) throw new ProfileError(r.error.issues[0]?.message ?? "Invalid details");
  await db.organization.update({ where: { id: organizationId }, data: r.data });
}
