import { requireTenant } from "@/lib/auth/session";
import { InventoryError, type InvActor } from "@/modules/inventory/service";
import { consumptionByJob, movementsReport, purchasesBySupplier, stockAsOf, toCsv } from "@/modules/inventory/reports";

/** CSV of one inventory report; same permissions as the page (services check them). */
export async function GET(req: Request) {
  const { user, organization, role, permissions } = await requireTenant();
  const actor: InvActor = { userId: user.id, organizationId: organization.id, role, permissions };
  const p = new URL(req.url).searchParams;
  const range = { from: p.get("from") ?? undefined, to: p.get("to") ?? undefined };
  const num = (v: unknown) => (v === null || v === undefined ? "" : String(v));
  let name: string;
  let csv: string;
  try {
    switch (p.get("report")) {
      case "movements": {
        const r = await movementsReport(actor, { ...range, type: p.get("type") ?? undefined });
        name = `movements-${r.range.from}-to-${r.range.to}`;
        csv = toCsv(["Date (IST)", "Item", "Type", "Reason", "Qty", "Unit", "Rate", "Store", "Job", "Note"],
          r.rows.map((x) => [x.at.toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }), x.item, x.type, x.reason, num(x.qty), x.unit, num(x.unitCost), x.store, x.job, x.note]));
        break;
      }
      case "jobs": {
        const r = await consumptionByJob(actor, range);
        name = `used-by-jobs-${r.range.from}-to-${r.range.to}`;
        // One row per item (its own cost, so the column sums to the job's material cost); job amount on the first row only.
        csv = toCsv(["Job", "Customer", "Item", "Qty", "Unit", "Material cost", "Job amount"],
          r.rows.flatMap((j) => j.lines.map((l, i) => [j.title, j.customer, l.item, num(l.qty), l.unit, num(l.cost), i === 0 ? num(j.amount) : ""])));
        break;
      }
      case "purchases": {
        const r = await purchasesBySupplier(actor, range);
        name = `purchases-${r.range.from}-to-${r.range.to}`;
        csv = toCsv(["Supplier", "Outside", "Bills", "Before GST", "GST", "Total", "Paid", "Due"],
          r.rows.map((x) => [x.supplier, x.outside ? "yes" : "", x.bills, num(x.subtotal), num(x.tax), num(x.total), num(x.paid), num(x.total.minus(x.paid))]));
        break;
      }
      default: {
        const r = await stockAsOf(actor, p.get("day") ?? undefined);
        name = `stock-${r.day}`;
        csv = toCsv(["Item", "Code", "Category", "Qty", "Unit", "Reorder level", "Avg cost", "Value"],
          r.rows.map((x) => [x.name, x.code, x.category, num(x.qty), x.unit, num(x.reorderLevel), num(x.avgCost), num(x.value)]));
      }
    }
  } catch (e) {
    if (e instanceof InventoryError) return new Response(e.message, { status: e.message.includes("permission") ? 403 : 400 });
    throw e;
  }
  return new Response(csv, {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}.csv"`, "Cache-Control": "no-store" },
  });
}
