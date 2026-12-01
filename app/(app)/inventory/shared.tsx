import Link from "next/link";
import { Prisma } from "@prisma/client";
import { requireTenant } from "@/lib/auth/session";
import { can, type Permission } from "@/lib/auth/permissions";
import { inventoryEnabled, type InvActor } from "@/modules/inventory/service";

export const input = "mt-1 block w-full rounded-md border border-neutral-300 bg-white px-2 py-1.5 text-sm";
export const btn = "rounded-md bg-neutral-900 px-4 py-2 text-sm text-white";
export const qtyFmt = (q: Prisma.Decimal | number) => Number(q).toLocaleString("en-IN", { maximumFractionDigits: 3 });
export const rs = (v: Prisma.Decimal | number | null) => (v === null ? "—" : `₹${Number(v).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);

/** Current user as an inventory actor + whether the unit's plan in effect includes inventory. */
export async function inventoryContext() {
  const t = await requireTenant();
  const actor: InvActor = { userId: t.user.id, organizationId: t.organization.id, role: t.role, permissions: t.permissions };
  const enabled = await inventoryEnabled(t.organization.id);
  return { ...t, actor, enabled, can: (k: Permission) => can(actor, k) };
}

export function Notices({ sp }: { sp: { ok?: string; error?: string } }) {
  return (
    <>
      {sp.ok && <p role="status" className="mt-4 rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">{sp.ok}</p>}
      {sp.error && <p role="alert" className="mt-4 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{sp.error}</p>}
    </>
  );
}

export function NoAccess() {
  return (
    <main>
      <h1 className="text-2xl font-semibold">Inventory</h1>
      <p className="mt-4 text-neutral-600">You do not have access to inventory. Ask the unit owner to give you permission on the Staff page.</p>
    </main>
  );
}

export function UpgradeNote({ hasData }: { hasData: boolean }) {
  return (
    <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
      Inventory is part of the <strong>Pro</strong> and <strong>Max</strong> plans.{" "}
      {hasData ? "Your stock is shown read-only. " : ""}
      <Link href="/billing" className="font-medium underline">See plans</Link>
    </div>
  );
}

export const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  empty: { label: "Out of stock", cls: "bg-red-50 text-red-700" },
  low: { label: "Low", cls: "bg-amber-50 text-amber-800" },
  ok: { label: "In stock", cls: "bg-green-50 text-green-800" },
};

export const MOVEMENT_LABEL: Record<string, string> = {
  OPENING: "Opening stock", STOCK_IN: "Stock in", PURCHASE: "Purchase", PURCHASE_RETURN: "Purchase return", STOCK_OUT: "Stock out",
  JOB_ISSUE: "Issued to job", JOB_RETURN: "Returned from job", ADJUST: "Adjustment", TRANSFER_OUT: "Transfer out", TRANSFER_IN: "Transfer in", REVERSAL: "Reversal",
};
