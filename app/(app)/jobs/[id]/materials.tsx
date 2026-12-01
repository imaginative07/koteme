import Link from "next/link";
import { prisma } from "@/lib/db/prisma";
import { can } from "@/lib/auth/permissions";
import { jobMaterials } from "@/modules/inventory/job-materials";
import type { InvActor } from "@/modules/inventory/service";
import { issueToJobAction, rerunAutoIssueAction, returnFromJobAction } from "../materials-actions";

const q = (v: unknown) => Number(v).toLocaleString("en-IN", { maximumFractionDigits: 3 });
const rs = (v: unknown) => `₹${Number(v).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const input = "rounded-md border border-neutral-300 bg-white px-2 py-1.5 text-sm";

/** Job page section: paper and other stock used by this job (Pro/Max inventory). Hidden without inventory.view. */
export async function JobMaterials({ actor, jobId, hasQuotation, amount, sp }: { actor: InvActor; jobId: string; hasQuotation: boolean; amount: number | null; sp: { ok?: string; error?: string } }) {
  const data = await jobMaterials(actor, jobId);
  if (!data) return null;
  if (!data.enabled && data.materials.length === 0 && data.items.length === 0) return null;
  const canIssue = data.enabled && can(actor, "inventory.issue");
  const items = canIssue
    ? await prisma.inventoryItem.findMany({ where: { organizationId: actor.organizationId, archivedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true, stockUnit: true } })
    : [];
  const unmatched = data.materials.filter((m) => !m.itemId);
  const margin = data.totalCost !== null && amount !== null ? amount - Number(data.totalCost) : null;

  return (
    <section id="materials" className="rounded-lg border border-neutral-200 bg-white p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-medium">Materials</h2>
        {data.totalCost !== null && (
          <p className="text-sm text-neutral-600">
            Material cost <strong className="tabular-nums text-neutral-900">{rs(data.totalCost)}</strong>
            {margin !== null && <> · left after materials <strong className={`tabular-nums ${margin < 0 ? "text-red-700" : "text-green-700"}`}>{rs(margin)}</strong></>}
          </p>
        )}
      </div>
      {sp.ok && <p role="status" className="mt-3 rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">{sp.ok}</p>}
      {sp.error && <p role="alert" className="mt-3 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{sp.error}</p>}

      {data.items.length === 0 && unmatched.length === 0 ? (
        <p className="mt-2 text-sm text-neutral-500">
          Nothing issued to this job yet.
          {hasQuotation && !data.hasAuto && canIssue && " Paper is taken from stock automatically when a job is created from a quotation."}
        </p>
      ) : (
        <ul className="mt-3 divide-y divide-neutral-100 text-sm">
          {data.items.map((r) => (
            <li key={r.itemId} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span><Link href={`/inventory/${r.itemId}`} className="font-medium underline-offset-2 hover:underline">{r.name}</Link> · <span className="tabular-nums">{q(r.issued)} {r.unit}</span> used{r.cost !== null && <span className="text-neutral-500"> · {rs(r.cost)}</span>}</span>
              {canIssue && r.issued.gt(0) && (
                <form action={returnFromJobAction} className="flex items-center gap-1">
                  <input type="hidden" name="jobId" value={jobId} /><input type="hidden" name="itemId" value={r.itemId} />
                  <input name="qty" required inputMode="decimal" placeholder="Qty" aria-label={`Return quantity of ${r.name}`} className={`${input} w-20`} />
                  <button className="rounded-md border border-neutral-300 px-2 py-1.5 text-xs">Return unused</button>
                </form>
              )}
            </li>
          ))}
        </ul>
      )}

      {unmatched.length > 0 && (
        <div className="mt-3 rounded-md bg-amber-50 p-3 text-sm text-amber-900">
          <p className="font-medium">Not in your stock list</p>
          <p className="text-xs">Pick the stock item for this paper (counted in sheets). Tip: fill in an item&apos;s paper quality, GSM and sheet size so future jobs match it automatically.</p>
          <ul className="mt-2 space-y-2">
            {unmatched.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center gap-2">
                <span>{m.description} → <strong className="tabular-nums">{q(m.requiredQty)} {m.unit}</strong></span>
                {canIssue && items.length > 0 && (
                  <form action={issueToJobAction} className="flex flex-wrap items-center gap-1">
                    <input type="hidden" name="jobId" value={jobId} /><input type="hidden" name="materialId" value={m.id} />
                    <select name="itemId" required className={input} aria-label="Item to issue">{items.filter((i) => /^sheets?$/i.test(i.stockUnit.trim())).map((i) => <option key={i.id} value={i.id}>{i.name} ({i.stockUnit})</option>)}</select>
                    <input name="qty" required inputMode="decimal" defaultValue={Number(m.requiredQty)} aria-label="Quantity" className={`${input} w-24`} />
                    <button className="rounded-md bg-neutral-900 px-3 py-1.5 text-xs text-white">Issue</button>
                  </form>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {canIssue && (
        <div className="mt-4 flex flex-wrap items-end gap-3 border-t border-neutral-100 pt-3">
          {items.length > 0 && (
            <form action={issueToJobAction} className="flex flex-wrap items-end gap-1">
              <input type="hidden" name="jobId" value={jobId} />
              <label className="text-sm"><span className="block text-xs text-neutral-500">Issue other stock (ink, plates, foil…)</span>
                <select name="itemId" required className={input}>{items.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.stockUnit})</option>)}</select>
              </label>
              <input name="qty" required inputMode="decimal" placeholder="Qty" aria-label="Quantity to issue" className={`${input} w-24`} />
              <button className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm">Issue</button>
            </form>
          )}
          {hasQuotation && !data.hasAuto && (
            <form action={rerunAutoIssueAction}><input type="hidden" name="jobId" value={jobId} /><button className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm">Work out paper from the quotation</button></form>
          )}
        </div>
      )}
    </section>
  );
}
