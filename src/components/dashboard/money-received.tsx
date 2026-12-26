import Form from "next/form";
import Link from "next/link";
import type { MoneyFilter, MoneyPeriod, MoneyReport, Step } from "@/modules/jobs/received";

const PERIODS: [MoneyPeriod, string][] = [["all", "All time"], ["week", "This week"], ["month", "This month"], ["custom", "Custom dates"]];
const money = (n: number) => `${n < 0 ? "-" : ""}₹${Math.abs(n).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const payments = (n: number) => `${n} payment${n === 1 ? "" : "s"}`;
const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const range = (from: string, to: string) => (from === to ? day(from) : `${day(from)} – ${day(to)}`);

function href(f: MoneyFilter, over: { period?: MoneyPeriod; step?: Step }) {
  const period = over.period ?? f.period;
  if (period === "all") return "/dashboard";
  const q = new URLSearchParams({ money: period });
  if (period === "custom" && f.period === "custom" && f.from && f.to) {
    q.set("from", f.from);
    q.set("to", f.to);
  }
  if (over.step) q.set("by", over.step);
  return `/dashboard?${q}`;
}

/** Dashboard card: money received for all time (children) or for a chosen week, month or dates. */
export function MoneyReceived({ filter: f, report, today, children }: { filter: MoneyFilter; report: MoneyReport | null; today: string; children: React.ReactNode }) {
  const chip = (on: boolean) => `rounded-full border px-3 py-1 text-xs ${on ? "border-neutral-900 bg-neutral-900 text-white" : "border-neutral-300 bg-white hover:bg-neutral-50"}`;
  const input = "mt-1 block rounded-md border border-neutral-300 bg-white px-2 py-1.5 text-sm";
  return (
    <div className="rounded-xl border border-neutral-200 bg-white p-5">
      <p className="text-sm text-neutral-500">Money received</p>
      <nav aria-label="Money received period" className="mt-2 flex flex-wrap gap-2">
        {PERIODS.map(([p, label]) => (
          <Link key={p} href={href(f, { period: p })} scroll={false} aria-current={f.period === p ? "true" : undefined} className={chip(f.period === p)}>{label}</Link>
        ))}
      </nav>
      {f.period === "custom" && (
        // The key gives the date boxes fresh values when the address changes.
        <Form key={`${f.from}|${f.to}`} action="/dashboard" scroll={false} className="mt-3 flex flex-wrap items-end gap-3">
          <input type="hidden" name="money" value="custom" />
          <label className="text-xs font-medium">From<input type="date" name="from" required max={today} defaultValue={f.from} className={input} /></label>
          <label className="text-xs font-medium">To<input type="date" name="to" required max={today} defaultValue={f.to} className={input} /></label>
          <button className="rounded-md bg-neutral-900 px-4 py-2 text-sm text-white">Show</button>
        </Form>
      )}
      {f.error && <p role="alert" className="mt-3 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{f.error}</p>}
      {f.period === "all" ? children : report && (
        <>
          <p className="mt-3 text-3xl font-semibold tabular-nums text-green-700">{money(report.total)}</p>
          <p className="mt-1 text-sm text-neutral-500">{range(f.from, f.to)} · {payments(report.count)}</p>
          {report.methods.length > 0 && (
            <ul aria-label="By payment method" className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm">
              {report.methods.map((m) => <li key={m.label}><span className="text-neutral-500">{m.label}</span> <span className="tabular-nums">{money(m.amount)}</span></li>)}
            </ul>
          )}
          {f.period !== "week" && report.rows.length > 0 && (
            <div className="mt-4 border-t border-neutral-100 pt-3">
              <div className="flex gap-3 text-xs">
                {(["week", "month"] as const).map((s) => (
                  <Link key={s} href={href(f, { step: s })} scroll={false} aria-current={f.step === s ? "true" : undefined} className={f.step === s ? "font-medium" : "text-neutral-500 underline"}>{s === "week" ? "Week wise" : "Month wise"}</Link>
                ))}
              </div>
              <ul className="mt-2 max-h-64 space-y-1 overflow-y-auto text-sm">
                {report.rows.map((r) => (
                  <li key={r.from} className="flex justify-between gap-3">
                    <span>{range(r.from, r.to)} <span className="text-xs text-neutral-500">· {payments(r.count)}</span></span>
                    <span className="shrink-0 tabular-nums">{money(r.amount)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="mt-3 text-xs text-neutral-500">Payments from the old app have no dates, so they count in All time only.</p>
        </>
      )}
    </div>
  );
}
