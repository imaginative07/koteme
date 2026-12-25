import { itemSpecSchema } from "./spec";

/**
 * Which form fields stop a part from being priced. Shared by the builder (red outlines + list) and the
 * server (error text), so both name the same fields. `key` matches the builder's `field` props.
 */
/** `label` is ready to show ("Quantity" or "Quantity (must be at least 1)"); `reason` is set when the value is filled in but refused. */
export type MissingField = { key: string; label: string; reason?: string };

const LABELS: Record<string, string> = {
  product: "Product",
  itemSize: "Item size",
  "itemSize.width": "Item width",
  "itemSize.height": "Item height",
  quantity: "Quantity",
  pagesInItem: "Pages per item",
  "paper.quality": "Paper quality",
  "paper.gsm": "Paper GSM",
  sheet: "Sheet size",
  "sheet.width": "Sheet width",
  "sheet.height": "Sheet height",
  "printing.kind": "Printing type",
  "printing.pressSize": "Printing (press) size",
  "printing.colors": "Printing colours",
  "printing.sides": "Sides",
  "printing.sheetSize": "Digital sheet",
  "printing.item": "Print on",
  "lamination.type": "Lamination type",
  coating: "Coating",
  "coating.type": "Coating type",
  specialEffect: "UV print",
  goldFoil: "Foiling",
  binding: "Binding",
  "specialEffect.type": "UV print type",
  "binding.type": "Binding type",
  "binding.size": "Binding size",
  "pouch.type": "Pouch type",
  "pasting.table": "Pasting type",
  "pasting.cardQuality": "Pasting card quality",
  "pasting.size": "Pasting size",
  "punching.size": "Punching size",
  "punching.quantity": "Punching quantity",
  "punching.dieCharges": "Punching die charges",
  "embossing.dyeCharges": "Embossing dye charges",
  creasingLines: "Creasing lines",
  "plotter.size": "Plotter / shape cutting size",
  "plotter.material": "Plotter / shape cutting material",
  "extras.designing": "Designing ₹",
  "extras.handling": "Handling ₹",
  "extras.miscellaneous": "Miscellaneous ₹",
  serviceCharge: "Service charge",
};

/** Maps a schema path to the form field the user sees. */
function keyOf(path: PropertyKey[], printingKind: unknown): string {
  const p = path.map(String);
  const [a, b, c, d] = p;
  if (a === "itemSize") return b === "width" || b === "height" ? `itemSize.${b}` : "itemSize";
  if (a === "serviceCharge") return "serviceCharge";
  if (a !== "printing") return b && Number.isNaN(Number(b)) ? `${a}.${b}` : (a ?? "item");
  if (!b) return "printing.kind";
  const digital = printingKind === "digital";
  // Offset (and None) keeps the parent sheet on printing; digital keeps the paper's sheet on printing.paper.
  if (!digital && b === "sheetSize") return "sheet";
  if (!digital && b === "customSheet") return c === "width" || c === "height" ? `sheet.${c}` : "sheet";
  if (b === "paper") {
    if (c === "quality" || c === "gsm") return `paper.${c}`;
    if (digital && c === "sheetSize") return "sheet";
    if (digital && c === "customSheet") return d === "width" || d === "height" ? `sheet.${d}` : "sheet";
    return "paper.quality";
  }
  return `printing.${b}`;
}

const human = (k: string) => k.replace(/\./g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (x) => x.toUpperCase());

const valueAt = (root: unknown, path: PropertyKey[]) =>
  path.reduce<unknown>((v, k) => (v && typeof v === "object" ? (v as Record<PropertyKey, unknown>)[k] : undefined), root);

/** Why a filled-in value is refused, in words a print-shop user reads. */
function why(issue: { code: string; message: string } & Record<string, unknown>): string {
  if (issue.code === "too_big") return `must be at most ${Number(issue.maximum).toLocaleString("en-IN")}`;
  if (issue.code === "too_small") return issue.inclusive === false ? `must be more than ${issue.minimum}` : `must be at least ${issue.minimum}`;
  if (issue.code === "invalid_type" && issue.expected === "int") return "must be a whole number";
  return issue.message;
}

/** Blank: nothing entered (0 counts, as the form shows an empty box for 0 width/height). */
const isBlank = (v: unknown) => v === undefined || v === null || v === "" || v === 0 || (typeof v === "number" && Number.isNaN(v));

export function missingFields(spec: unknown): MissingField[] {
  const parsed = itemSpecSchema.safeParse(spec);
  if (parsed.success) return [];
  const kind = (spec as { printing?: { kind?: unknown } } | null)?.printing?.kind;
  const seen = new Map<string, MissingField>();
  for (const issue of parsed.error.issues) {
    const key = keyOf(issue.path, kind);
    const label = LABELS[key] ?? human(key);
    // A blank field is just named; a filled-in but refused value says why ("Quantity (must be at most 1,00,00,000)").
    const blank = issue.code !== "invalid_format" && issue.code !== "custom" && isBlank(valueAt(spec, issue.path));
    if (seen.has(key)) continue;
    const reason = blank ? undefined : issue.code === "custom" ? issue.message : why(issue as never);
    // The colours rule means "not chosen yet", so it is only named; other rules say why.
    seen.set(key, reason && key !== "printing.colors" ? { key, label: `${label} (${reason})`, reason } : { key, label });
  }
  return [...seen.values()];
}
