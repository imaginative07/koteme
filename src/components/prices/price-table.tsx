import Link from "next/link";
import { displayValue, type PriceFieldDef } from "@/modules/price-masters/registry";

export type PriceTableRow = {
  id: string;
  data: Record<string, string | number | null>;
  badge?: { label: string; tone: "neutral" | "blue" | "green" };
  note?: string;
  editHref?: string;
  editLabel?: string;
  removeHref?: string;
  removeLabel?: string;
};

const TONES = {
  neutral: "bg-neutral-100 text-neutral-700",
  blue: "bg-blue-50 text-blue-800",
  green: "bg-green-50 text-green-800",
};

export function PriceTable({ fields: all, rows }: { fields: readonly PriceFieldDef[]; rows: PriceTableRow[] }) {
  const fields = all.filter((f) => !f.hidden);
  if (rows.length === 0) return <p className="text-neutral-600">No rows yet.</p>;
  return (
    <div className="overflow-x-auto rounded-lg border border-neutral-200 bg-white">
      <table className="min-w-full text-sm">
        <thead className="bg-neutral-50 text-left">
          <tr>
            <th className="px-3 py-2 font-medium">Source</th>
            {fields.map((f) => (
              <th key={f.key} className="whitespace-nowrap px-3 py-2 font-medium" title={f.hint}>{f.label}</th>
            ))}
            <th className="px-3 py-2" />
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-t border-neutral-100 align-top">
              <td className="px-3 py-2">
                {r.badge && <span className={`rounded px-2 py-0.5 text-xs ${TONES[r.badge.tone]}`}>{r.badge.label}</span>}
                {r.note && <div className="mt-1 max-w-48 text-xs text-amber-700">{r.note}</div>}
              </td>
              {fields.map((f) => (
                <td key={f.key} className="whitespace-nowrap px-3 py-2">{displayValue(f, r.data[f.key])}</td>
              ))}
              <td className="whitespace-nowrap px-3 py-2 text-right">
                {r.editHref && <Link href={r.editHref} className="underline">{r.editLabel ?? "Edit"}</Link>}
                {r.removeHref && <Link href={r.removeHref} className="ml-3 text-red-700 underline">{r.removeLabel ?? "Delete"}</Link>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
