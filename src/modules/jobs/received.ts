import type { TenantDb } from "@/lib/tenancy/tenant-db";
import { PAYMENT_METHOD_LABEL } from "./service";

/**
 * "Money received" for a chosen period on the dashboard. Days are India dates (YYYY-MM-DD) and both
 * ends are included. Only logged payments have a date, so old-app payments are not in any period.
 */

export type MoneyPeriod = "all" | "week" | "month" | "custom";
export type Step = "week" | "month";
export type MoneyFilter = { period: MoneyPeriod; from: string; to: string; step: Step; error?: string };

const DAY_MS = 24 * 60 * 60 * 1000;
export const istDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(d);
const startOf = (day: string) => new Date(`${day}T00:00:00+05:30`);

// Calendar arithmetic on plain dates, done in UTC so no time zone can shift the day.
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const monday = (day: string) => addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));
const firstOfMonth = (day: string) => `${day.slice(0, 8)}01`;
const lastOfMonth = (day: string) => addDays(firstOfMonth(addDays(firstOfMonth(day), 31)), -1);

/** A real calendar date (not 31 February) in a year people use. */
function isDay(v: string): boolean {
  if (!/^20\d\d-\d\d-\d\d$/.test(v)) return false;
  const t = Date.parse(`${v}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === v;
}

/** Reads the dashboard address (?money=custom&from=…&to=…&by=week). Anything unknown means "all time". */
export function moneyFilter(params: Record<string, string | string[] | undefined>, now = new Date()): MoneyFilter {
  const get = (k: string) => (typeof params[k] === "string" ? (params[k] as string) : "");
  const today = istDay(now);
  const by = get("by");
  const step: Step = by === "month" ? "month" : "week";
  const period = get("money");
  if (period === "week") return { period, from: monday(today), to: today, step };
  if (period === "month") return { period, from: firstOfMonth(today), to: today, step };
  if (period !== "custom") return { period: "all", from: "", to: "", step };

  // Just opened: start with this month, ready to change.
  if (params.from === undefined && params.to === undefined) return { period, from: firstOfMonth(today), to: today, step };
  const from = get("from");
  const to = get("to");
  if (!isDay(from) || !isDay(to)) return { period, from: isDay(from) ? from : "", to: isDay(to) ? to : "", step, error: "Choose both a From and a To date." };
  if (from > to) return { period, from, to, step, error: "The From date must be on or before the To date." };
  // Long periods read better by month unless weeks were asked for.
  const long = Date.parse(to) - Date.parse(from) > 92 * DAY_MS;
  return { period, from, to, step: long && by !== "week" ? "month" : step };
}

export type MoneyReport = {
  total: number;
  count: number;
  methods: { label: string; amount: number }[];
  /** Newest first; only weeks or months with a payment. Cut to the chosen dates at both ends. */
  rows: { from: string; to: string; amount: number; count: number }[];
};

export async function moneyReport(db: TenantDb, filter: Pick<MoneyFilter, "from" | "to" | "step">): Promise<MoneyReport> {
  const payments = await db.jobPayment.findMany({
    where: { receivedAt: { gte: startOf(filter.from), lt: startOf(addDays(filter.to, 1)) } },
    select: { amount: true, method: true, receivedAt: true },
  });
  // Whole paise, so many small amounts add up exactly.
  let total = 0;
  const byMethod = new Map<string, number>();
  const byStart = new Map<string, { paise: number; count: number }>();
  for (const p of payments) {
    const paise = Math.round(Number(p.amount) * 100);
    total += paise;
    const label = PAYMENT_METHOD_LABEL[p.method as keyof typeof PAYMENT_METHOD_LABEL] ?? "Not set";
    byMethod.set(label, (byMethod.get(label) ?? 0) + paise);
    const day = istDay(p.receivedAt);
    const start = filter.step === "month" ? firstOfMonth(day) : monday(day);
    const row = byStart.get(start) ?? { paise: 0, count: 0 };
    byStart.set(start, { paise: row.paise + paise, count: row.count + 1 });
  }
  const labels = [...Object.values(PAYMENT_METHOD_LABEL), "Not set"];
  return {
    total: total / 100,
    count: payments.length,
    methods: labels.filter((l) => byMethod.has(l)).map((label) => ({ label, amount: byMethod.get(label)! / 100 })),
    rows: [...byStart].sort(([a], [b]) => b.localeCompare(a)).map(([start, r]) => {
      const end = filter.step === "month" ? lastOfMonth(start) : addDays(start, 6);
      return { from: start < filter.from ? filter.from : start, to: end > filter.to ? filter.to : end, amount: r.paise / 100, count: r.count };
    }),
  };
}
