import type { QuotationDoc, PricedPart } from "@/modules/quotations/service";
import type { ItemSpec } from "@/modules/pricing/spec";
import { paperNeeds } from "@/modules/inventory/job-materials";

/**
 * What the press and finishing team has to make, read from the quotation. Never a price: staff without access to
 * money or quotations see this, so amounts (also die charges inside a price line's label) must not be added.
 */
export type ProductionRow = { label: string; value: string };
export type ProductionPart = { title: string; quantity: number | null; rows: ProductionRow[] };
export type Production = { parts: ProductionPart[]; extras: string[] };

/** Saved specs are stored as they were sent, so any field may be missing. */
type Loose<T> = T extends readonly unknown[] ? T : T extends object ? { [K in keyof T]?: Loose<T[K]> } : T;
type Printing = { kind?: string; sheetSize?: string; pressSize?: string; item?: string; metpet?: boolean; colors?: number; sides?: string; samePrinting?: boolean; paper?: { quality?: string; gsm?: number } };

const n = (v: number) => v.toLocaleString("en-IN");
const sides = (both?: boolean) => (both ? "both sides" : "one side");
const list = (...v: (string | false | 0 | null | undefined)[]) => v.filter(Boolean).join(", ");
const sheets = (size: string | undefined, count: number | undefined) => list(size, count ? `${n(count)} sheets (wastage not added)` : null);

const punchingRow = (p: { size?: string; halfCut?: boolean; quantity?: number }): [string, string] =>
  [p.halfCut ? "Half cutting" : "Punching", list(p.size, p.quantity && `${n(p.quantity)} pcs`)];

function rowsOf(part: PricedPart): ProductionRow[] {
  const out: ProductionRow[] = [];
  const add = (label: string, value: string | false | 0 | null | undefined) => void (value && out.push({ label, value }));
  const need = paperNeeds({ version: 1, items: [{ title: "", total: null, parts: [part] }] })[0];

  // Imported from the old app: its own words are the record, the converted fields are only a best guess.
  if (part.legacyDescription?.length) {
    for (const line of part.legacyDescription) {
      const at = line.indexOf(":");
      if (at > 0) add(line.slice(0, at).trim(), line.slice(at + 1).trim());
      else add("Details", line.trim());
    }
    add("Sheet", part.result?.sheets && sheets(part.result.sheets.size, part.result.sheets.count));
    // The old description never mentioned punching; only the price did.
    const punching = (part.spec as Loose<ItemSpec> | null)?.punching;
    if (punching) add(...punchingRow(punching));
    return out;
  }

  const s = (part.spec ?? {}) as Loose<ItemSpec>;
  const p = (s.printing ?? {}) as Printing;
  const lines = part.result?.lines ?? [];
  const main = part.result?.sheets;
  const size = s.itemSize as { kind?: string; value?: string; width?: number; height?: number; unit?: string } | undefined;

  add("Product", s.product);
  add("Size", size?.kind === "standard" ? size.value && `${size.value} of the sheet` : size?.width && size.height && `${size.width} × ${size.height} ${size.unit ?? ""}`.trim());
  add("Pages", s.pagesInItem && s.pagesInItem > 1 && n(s.pagesInItem));
  add("Paper", p.paper?.quality ? list(p.paper.quality, p.paper.gsm && `${p.paper.gsm} GSM`) : "Not in the quotation");
  if (p.kind === "digital") {
    add("Paper sheet", need && sheets(need.sheetSize, need.sheets));
    add("Printing", list("Digital", p.item));
    add("Printing sheet", sheets(main?.size ?? p.sheetSize, main?.count));
  } else {
    add("Paper sheet", sheets(main?.size ?? p.sheetSize, main?.count));
    if (p.kind === "offset") {
      add("Printing", list(p.metpet ? "Metpet offset" : "Offset", !p.metpet && p.colors && `${p.colors} ${p.colors === 1 ? "colour" : "colours"}`));
      add("Press size", p.pressSize);
    } else add("Printing", "No printing");
  }
  if (p.kind !== "none") add("Sides", p.sides === "both" ? "Both sides (back to back)" : "One side");
  if (p.kind === "offset") {
    const d = lines.find((l) => l.key === "offset")?.detail as { sets?: number; eachSetImpressions?: number } | undefined;
    add("Sets", list(p.samePrinting === false ? "Different printing" : "Same printing", d?.sets && `${n(d.sets)} ${d.sets === 1 ? "set" : "sets"}`, d?.eachSetImpressions && `${n(d.eachSetImpressions)} impressions per set`));
  }

  if (s.lamination) add("Lamination", list(s.lamination.type, s.lamination.kind, sides(s.lamination.bothSides)));
  if (s.coating) add("Coating", list(s.coating.type, sides(s.coating.bothSides)));
  if (s.specialEffect) add("UV print", list(s.specialEffect.type, sides(s.specialEffect.bothSides)));
  if (s.goldFoil) {
    const f = s.goldFoil;
    add("Foiling", list(f.type ?? "Regular", sides(f.bothSides), f.width && f.height && `${f.width} × ${f.height} ${f.unit ?? "inch"}`, f.quantity && `${n(f.quantity)} pcs`));
  }
  if (s.binding) add("Binding", list(s.binding.type, s.binding.size));
  if (s.creasingLines) add("Creasing / half cutting", `${s.creasingLines} ${s.creasingLines === 1 ? "line" : "lines"}`);
  if (s.punching) add(...punchingRow(s.punching));
  if (s.plotter) add("Plotter / shape cutting", list(s.plotter.material, s.plotter.size));
  if (s.embossing) add("Embossing", "Yes");
  if (s.pasting) {
    const t = s.pasting.table;
    add("Pasting", list(t === "box_pasting" ? "Box" : t === "paper_bag_pasting" ? "Paper bag" : "Envelope", s.pasting.cardQuality, s.pasting.size));
    if (t === "paper_bag_pasting") add("Rope", s.pasting.rope);
  }
  if (s.pouch) add("Pouch", s.pouch.type);
  if (s.grinding) add("Grinding", "Yes");
  if (s.extras?.designing) add("Designing", "Included");
  return out;
}

export function productionOf(doc: QuotationDoc | null | undefined): Production {
  return {
    parts: (doc?.items ?? []).flatMap((item) =>
      item.parts.map((part) => ({
        title: item.parts.length > 1 ? `${item.title} — ${part.label}` : item.title,
        quantity: Number((part.spec as { quantity?: number } | null)?.quantity) || null,
        rows: rowsOf(part),
      })),
    ),
    extras: (doc?.extraRows ?? []).map((r) => (r.quantity ? `${r.description} × ${n(r.quantity)}` : r.description)),
  };
}
