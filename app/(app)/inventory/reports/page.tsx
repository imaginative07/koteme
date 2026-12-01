import Link from "next/link";
import { consumptionByJob, istRange, movementsReport, purchasesBySupplier, stockAsOf } from "@/modules/inventory/reports";
import { InventoryError } from "@/modules/inventory/service";
import { MOVEMENT_LABEL, NoAccess, input, inventoryContext, qtyFmt, rs } from "../shared";

type SP = { report?: string; from?: string; to?: string; day?: string; type?: string };
const when = (d: Date) => d.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

export default async function ReportsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const ctx = await inventoryContext();
  if (!ctx.can("inventory.view")) return <NoAccess />;
  const canPurchases = ctx.can("purchases.view") || ctx.can("purchases.edit");
  const tabs: [string, string][] = [["stock", "Stock & value"], ["movements", "Movements"], ["jobs", "Used by jobs"], ...(canPurchases ? [["purchases", "Purchases by supplier"] as [string, string]] : [])];
  const report = tabs.some(([k]) => k === sp.report) ? sp.report! : "stock";
  let range;
  try {
    range = istRange({ from: sp.from, to: sp.to }).label;
  } catch (e) {
    if (!(e instanceof InventoryError)) throw e;
    range = istRange({}).label;
  }
  const qs = (extra: Record<string, string | undefined>) => new URLSearchParams(Object.entries({ report, ...extra }).filter(([, v]) => v) as [string, string][]).toString();
  const exportHref = `/inventory/reports/export?${qs(report === "stock" ? { day: sp.day } : { from: range.from, to: range.to, type: sp.type })}`;

  return (
    <main>
      <Link href="/inventory" className="text-sm underline">← Inventory</Link>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Inventory reports</h1>
        <a href={exportHref} className="rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm">Download CSV</a>
      </div>
      <nav className="mt-4 flex flex-wrap gap-2 text-sm">
        {tabs.map(([k, l]) => <Link key={k} href={`/inventory/reports?report=${k}`} className={`rounded-full border px-3 py-1 ${report === k ? "border-neutral-900 bg-neutral-900 text-white" : "border-neutral-300 bg-white"}`}>{l}</Link>)}
      </nav>
      <form className="mt-3 flex flex-wrap items-end gap-2 text-sm">
        <input type="hidden" name="report" value={report} />
        {report === "stock" ? (
          <label><span className="block text-xs text-neutral-500">Stock at the end of</span><input type="date" name="day" defaultValue={sp.day ?? ""} className={input} /></label>
        ) : (
          <>
            <label><span className="block text-xs text-neutral-500">From</span><input type="date" name="from" defaultValue={range.from} className={input} /></label>
            <label><span className="block text-xs text-neutral-500">To</span><input type="date" name="to" defaultValue={range.to} className={input} /></label>
            {report === "movements" && (
              <label><span className="block text-xs text-neutral-500">Type</span>
                <select name="type" defaultValue={sp.type ?? ""} className={input}><option value="">All</option>{Object.entries(MOVEMENT_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
              </label>
            )}
          </>
        )}
        <button className="rounded-md border border-neutral-300 bg-white px-3 py-2">Show</button>
      </form>
      <div className="mt-4">
        {report === "stock" && <StockReport actor={ctx.actor} day={sp.day} />}
        {report === "movements" && <MovementsReport actor={ctx.actor} from={range.from} to={range.to} type={sp.type} />}
        {report === "jobs" && <JobsReport actor={ctx.actor} from={range.from} to={range.to} />}
        {report === "purchases" && <PurchasesReport actor={ctx.actor} from={range.from} to={range.to} />}
      </div>
    </main>
  );
}

type A = Parameters<typeof stockAsOf>[0];
const Table = ({ head, children }: { head: string[]; children: React.ReactNode }) => (
  <div className="overflow-x-auto rounded-lg border border-neutral-200 bg-white">
    <table className="w-full text-sm">
      <thead className="bg-neutral-50 text-left text-xs uppercase tracking-wide text-neutral-500"><tr>{head.map((h, i) => <th key={i} className={`px-3 py-2 ${i > 0 && /qty|value|cost|total|paid|due|tax|bills|used/i.test(h) ? "text-right" : ""}`}>{h}</th>)}</tr></thead>
      <tbody className="divide-y divide-neutral-100">{children}</tbody>
    </table>
  </div>
);
const Empty = () => <p className="rounded-lg border border-dashed border-neutral-300 bg-white px-4 py-8 text-center text-sm text-neutral-500">Nothing in this period.</p>;

async function StockReport({ actor, day }: { actor: A; day?: string }) {
  const r = await stockAsOf(actor, day);
  if (!r.rows.length) return <Empty />;
  return (
    <>
      <p className="mb-2 text-sm text-neutral-600">Stock at the end of {r.day}{r.total !== null && <> · value <strong>{rs(r.total)}</strong> (at today&apos;s average cost)</>}</p>
      <Table head={["Item", "Category", "Qty", ...(r.total !== null ? ["Avg cost", "Value"] : [])]}>
        {r.rows.map((x, i) => (
          <tr key={i}><td className="px-3 py-1.5">{x.name}</td><td className="px-3 py-1.5 text-neutral-500">{x.category}</td><td className={`px-3 py-1.5 text-right tabular-nums ${x.qty.lt(0) ? "text-red-700" : ""}`}>{qtyFmt(x.qty)} {x.unit}</td>
            {r.total !== null && <><td className="px-3 py-1.5 text-right tabular-nums">{rs(x.avgCost)}</td><td className="px-3 py-1.5 text-right tabular-nums">{rs(x.value)}</td></>}</tr>
        ))}
      </Table>
    </>
  );
}

async function MovementsReport({ actor, from, to, type }: { actor: A; from: string; to: string; type?: string }) {
  const r = await movementsReport(actor, { from, to, type: type && type in MOVEMENT_LABEL ? type : undefined });
  if (!r.rows.length) return <Empty />;
  const cost = r.rows.some((x) => x.unitCost !== null);
  return (
    <Table head={["When", "Item", "Entry", "Qty", ...(cost ? ["Rate"] : []), "Store", "Job / note"]}>
      {r.rows.slice(0, 1000).map((x, i) => (
        <tr key={i}><td className="whitespace-nowrap px-3 py-1.5">{when(x.at)}</td><td className="px-3 py-1.5">{x.item}</td><td className="px-3 py-1.5">{MOVEMENT_LABEL[x.type] ?? x.type}{x.reason ? ` · ${x.reason}` : ""}</td>
          <td className={`px-3 py-1.5 text-right tabular-nums ${x.qty.lt(0) ? "text-red-700" : "text-green-700"}`}>{x.qty.gt(0) ? "+" : ""}{qtyFmt(x.qty)}</td>{cost && <td className="px-3 py-1.5 text-right tabular-nums">{rs(x.unitCost)}</td>}
          <td className="px-3 py-1.5">{x.store}</td><td className="px-3 py-1.5 text-neutral-600">{[x.job, x.note].filter(Boolean).join(" · ")}</td></tr>
      ))}
      {r.rows.length > 1000 && <tr><td colSpan={7} className="px-3 py-2 text-center text-xs text-neutral-500">Showing 1,000 of {r.rows.length}. Download the CSV for all.</td></tr>}
    </Table>
  );
}

async function JobsReport({ actor, from, to }: { actor: A; from: string; to: string }) {
  const r = await consumptionByJob(actor, { from, to });
  if (!r.rows.length) return <Empty />;
  const cost = r.rows.some((x) => x.cost !== null);
  return (
    <Table head={["Job", "Customer", "Used", ...(cost ? ["Material cost", "Job amount"] : [])]}>
      {r.rows.map((x) => (
        <tr key={x.jobId}><td className="px-3 py-1.5"><Link href={`/jobs/${x.jobId}#materials`} className="underline-offset-2 hover:underline">{x.title}</Link></td><td className="px-3 py-1.5 text-neutral-500">{x.customer}</td>
          <td className="px-3 py-1.5 text-right">{x.lines.map((l) => `${qtyFmt(l.qty)} ${l.unit} ${l.item}`).join("; ")}</td>
          {cost && <><td className="px-3 py-1.5 text-right tabular-nums">{rs(x.cost)}</td><td className="px-3 py-1.5 text-right tabular-nums">{x.amount === null ? "—" : rs(x.amount)}</td></>}</tr>
      ))}
    </Table>
  );
}

async function PurchasesReport({ actor, from, to }: { actor: A; from: string; to: string }) {
  const r = await purchasesBySupplier(actor, { from, to });
  if (!r.rows.length) return <Empty />;
  return (
    <Table head={["Supplier", "Bills", "Before GST", "GST", "Total", "Paid", "Due"]}>
      {r.rows.map((x, i) => (
        <tr key={i}><td className="px-3 py-1.5">{x.supplier}{x.outside && <span className="ml-1 text-xs text-neutral-500">(outside)</span>}</td><td className="px-3 py-1.5 text-right">{x.bills}</td>
          <td className="px-3 py-1.5 text-right tabular-nums">{rs(x.subtotal)}</td><td className="px-3 py-1.5 text-right tabular-nums">{rs(x.tax)}</td><td className="px-3 py-1.5 text-right tabular-nums">{rs(x.total)}</td>
          <td className="px-3 py-1.5 text-right tabular-nums">{rs(x.paid)}</td><td className="px-3 py-1.5 text-right tabular-nums">{rs(x.total.minus(x.paid))}</td></tr>
      ))}
    </Table>
  );
}
