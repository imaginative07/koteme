/**
 * What the customer reads under an item on the quotation PDF: plain words, no press terms (owner 2026-12-30).
 * Sheet and press sizes, thermal, creasing, grinding and pasting codes are on the job card
 * (modules/jobs/production.ts) instead. Offset / digital and the foiling type are named (owner 2027-01-02).
 * Also fills the form's "Description for customer" box.
 */
type Finish = { type?: string; bothSides?: boolean; width?: number; height?: number; unit?: string; halfCut?: boolean; table?: string; rope?: string };
/** Saved specs are stored as they were sent, so any field may be missing. */
type SpecLike = {
  product?: string;
  pagesInItem?: number;
  itemSize?: { kind?: string; value?: string; width?: number; height?: number; unit?: string };
  printing?: { kind?: string; sides?: string; colors?: number; metpet?: boolean; item?: string; paper?: { quality?: string; gsm?: number } };
} & Partial<Record<"lamination" | "coating" | "specialEffect" | "goldFoil" | "binding" | "punching" | "plotter" | "embossing" | "pasting" | "pouch", Finish>>;

const same = (a?: string, b?: string) => (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase();
/** "Matt Lamination" → "matt lamination"; abbreviations such as UV and 3D stay. */
const lower = (s: string) => s.replace(/\p{Lu}\p{Ll}+/gu, (w) => w.toLowerCase());
const capital = (s: string) => s.replace(/^\p{Ll}/u, (c) => c.toUpperCase());
const onSides = (f: Finish) => (f.bothSides ? " on both sides" : " on one side");

/** `title`: the item name printed above, so the product is not said twice. */
export function customerLines(spec: unknown, title?: string): string[] {
  const s = (spec ?? {}) as SpecLike;
  const out: string[] = [];
  const pages = s.pagesInItem && s.pagesInItem > 1 ? `${s.pagesInItem.toLocaleString("en-IN")} pages` : "";
  out.push([same(s.product, title) ? "" : s.product, pages].filter(Boolean).join(", "));

  const z = s.itemSize;
  if (z?.kind === "standard" && z.value) out.push(`Size: ${z.value} sheet`);
  else if (z?.width && z.height) out.push(`Size: ${z.width} × ${z.height} ${z.unit ?? ""}`.trim());

  const p = s.printing;
  if (p?.paper?.quality) out.push(`Paper: ${p.paper.quality}${p.paper.gsm ? `, ${p.paper.gsm} GSM` : ""}`);
  // Digital items are priced by what is printed on; "Paper" and "Only Printing" say nothing to a customer.
  if (p?.kind === "digital" && p.item && !/^(paper|only printing)$/i.test(p.item)) out.push(`Material: ${p.item}`);
  if (p?.kind === "offset" || p?.kind === "digital") {
    // The form never asks the colours for metpet; the saved 4 is only its default.
    const colours = p.metpet ? "" : p.colors === 1 ? "Single colour" : p.colors === 4 ? "Full colour" : p.colors ? `${p.colors} colours` : "";
    const sides = p.sides === "both" ? "both sides" : "one side";
    out.push(`Printing: ${[p.kind === "offset" ? "Offset" : "Digital", lower(colours), sides].filter(Boolean).join(", ")}`);
  }

  const finish: string[] = [];
  if (s.lamination?.type) finish.push(lower(s.lamination.type) + onSides(s.lamination));
  if (s.coating?.type) finish.push(lower(s.coating.type) + onSides(s.coating));
  if (s.specialEffect?.type) finish.push(lower(s.specialEffect.type) + onSides(s.specialEffect));
  if (s.goldFoil) finish.push(`${(s.goldFoil.type ?? "Regular").toLowerCase()} foiling${s.goldFoil.width && s.goldFoil.height ? ` ${s.goldFoil.width} × ${s.goldFoil.height} ${s.goldFoil.unit ?? "inch"}` : ""}${onSides(s.goldFoil)}`);
  if (s.embossing) finish.push("embossing");
  if (s.plotter || (s.punching && !s.punching.halfCut)) finish.push("cut to shape");
  if (finish.length) out.push(`Finish: ${capital(finish.join(", "))}`);

  if (s.binding?.type) out.push(`Binding: ${s.binding.type}`);
  if (s.pasting?.table === "paper_bag_pasting" && s.pasting.rope) out.push(`Rope: ${s.pasting.rope}`);
  if (s.pouch?.type) out.push(`Pouch: ${s.pouch.type}`);
  return out.filter(Boolean);
}

/** The automatic description of a whole item; each part is named when there are several. */
export function itemText(parts: { label: string; spec: unknown }[], title?: string): string {
  return parts
    .flatMap((p) => {
      const lines = customerLines(p.spec, title);
      return parts.length > 1 && lines.length ? [`${p.label}:`, ...lines] : lines;
    })
    .join("\n");
}

export const CUSTOMER_TEXT_MAX = 1000;
/** The unit's own words for an item, one line per typed line. */
export const typedLines = (text?: string) => (text ?? "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
