const FIELD_LABELS: Record<string, string> = {
  plotter: "Plotter / Shape cutting",
  product: "Product",
  itemSize: "Item size",
  pagesInItem: "Pages per item",
  quantity: "Quantity",
  paper: "Paper",
  paperQuality: "Paper quality",
  paperGsm: "Paper GSM",
  sheet: "Sheet size",
  printing: "Printing",
};

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const label = (k: string) => FIELD_LABELS[k] ?? k.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (c) => c.toUpperCase());

type Snapshot = {
  customerId: string | null;
  items: { title: string; customerText?: string; parts: { label: string; spec: Record<string, unknown> }[] }[];
  notes: string;
  gst: string;
  extraRows: { description: string; quantity: string; price: string; keptAmount?: number }[];
};

/** Lists what differs between the saved draft and the form, e.g. "Item 1 › Main: Quantity". */
export function diffDraft(saved: Snapshot, now: Snapshot): string[] {
  const out: string[] = [];
  if (saved.customerId !== now.customerId) out.push("Customer");
  const n = Math.max(saved.items.length, now.items.length);
  for (let i = 0; i < n; i++) {
    const a = saved.items[i];
    const b = now.items[i];
    const name = b?.title || a?.title || `Item ${i + 1}`;
    if (!a) { out.push(`${name}: added`); continue; }
    if (!b) { out.push(`${name}: removed`); continue; }
    if (a.title !== b.title) out.push(`${name}: Item name`);
    if ((a.customerText ?? "") !== (b.customerText ?? "")) out.push(`${name}: Description for customer`);
    const m = Math.max(a.parts.length, b.parts.length);
    for (let j = 0; j < m; j++) {
      const p = a.parts[j];
      const q = b.parts[j];
      const where = `${name} › ${q?.label || p?.label || `Part ${j + 1}`}`;
      if (!p) { out.push(`${where}: added`); continue; }
      if (!q) { out.push(`${where}: removed`); continue; }
      if (p.label !== q.label) out.push(`${where}: Part name`);
      const keys = new Set([...Object.keys(p.spec ?? {}), ...Object.keys(q.spec ?? {})]);
      const changed = [...keys].filter((k) => !same(p.spec?.[k], q.spec?.[k])).map(label);
      if (changed.length) out.push(`${where}: ${changed.join(", ")}`);
    }
  }
  if (saved.notes !== now.notes) out.push("Notes");
  if (saved.gst !== now.gst) out.push("GST %");
  if (!same(saved.extraRows, now.extraRows)) out.push("Extra rows");
  return out;
}
