import { floatval } from "@/modules/pricing/types";
import { plainText } from "@/lib/text";

/**
 * Legacy quotation (Estimate.php session arrays, PHP-unserialized) → builder ItemSpec.
 * `quotation` = the stored INPUTS + computed lines (quotation_details.*_quotation);
 * `estimation` = the printed "Name : value" description (quotation_details.*_estimation).
 * Shared by the golden pricing tests and the legacy import (docs/architecture/09, 13).
 */
type Obj = Record<string, unknown>;
/** Trimmed text; strips HTML some legacy rows carry (e.g. "<div>Duplex Greyback</div>"). */
const s = (v: unknown) => (v === undefined || v === null ? "" : plainText(String(v)));

/**
 * "1/16" (standard) | "Custom size(8.5x5.5)" | "8.5X5.5" → engine item size.
 * Legacy stored custom sizes WITHOUT their unit (mm or inch). Parent sheets are at most 40 in, so a
 * dimension above 60 can only be mm.
 */
export function parseItemSize(raw: string) {
  if (raw.includes("/")) return { standard: raw };
  const m = raw.match(/([\d.]+)\s*x\s*([\d.]+)/i);
  if (!m) throw new Error(`Unreadable item size "${raw}"`);
  const w = Number(m[1]), h = Number(m[2]);
  return { width: w, height: h, unit: Math.max(w, h) > 60 ? ("mm" as const) : ("inch" as const) };
}

/**
 * Rebuilds an ItemSpec from the stored INPUTS only. Without `guess`, returns a skip reason when an
 * input is missing (tests); with `guess` (import), fills a safe default and explains it in `notes`.
 */
export function specFromLegacy(
  input: { quotation: unknown; estimation: unknown },
  opts: { guess?: boolean } = {},
): { spec: Record<string, unknown>; notes: string[] } | { skip: string } {
  const L = (input.quotation ?? {}) as Obj;
  const S = (input.estimation ?? {}) as Obj;
  const notes: string[] = [];
  const o = (k: string) => (L[k] && typeof L[k] === "object" ? (L[k] as Obj) : undefined);
  const pt = o("Printing Type");
  if (!pt) return { skip: "no printing" };
  if (o("Binding") && !opts.guess) return { skip: "binding size not stored in legacy data" };
  const sizeRaw = s(L["Item Size"] ?? S["Item Size"]);
  let itemSize: Record<string, unknown>;
  try {
    const it = parseItemSize(sizeRaw);
    itemSize = "standard" in it ? { kind: "standard", value: it.standard } : { kind: "custom", width: it.width, height: it.height, unit: it.unit };
  } catch {
    return { skip: `item size "${sizeRaw}"` };
  }
  const sheetLabel = s(L["Selected Sheet Size"] ?? L["selected Sheet Size"]);
  const sides = s(pt["Printing Sides"]).toLowerCase().startsWith("one") ? "one" : "both";
  let printing: Record<string, unknown>;
  if (s(pt["Selected Printing Type"]).startsWith("Offset")) {
    printing = {
      kind: "offset",
      sheetSize: sheetLabel,
      paper: L.TotalSheetPrice !== undefined ? { quality: s(S["Paper Quality"]), gsm: floatval(s(S["Printing Gsm"])) } : undefined,
      pressSize: s(pt["Offset Printing Size"]),
      metpet: s(pt["Selected Printing Type"]).includes("Metpet"),
      colors: floatval(s(pt["Printing Colors"])) || undefined,
      sides,
      samePrinting: s(pt["Printing Variation"]).toLowerCase().startsWith("same"),
    };
  } else {
    if (L.TotalSheetPrice !== undefined && !opts.guess) return { skip: "digital job with paper: paper sheet size not stored" };
    if (L.TotalSheetPrice !== undefined) notes.push("Paper for this digital job was not converted (the old app did not store its sheet size).");
    printing = { kind: "digital", sheetSize: sheetLabel, item: s(pt["Printing Item"]), sides };
  }
  const spec: Record<string, unknown> = {
    product: s(L["Selected Item"] ?? S["Selected Item"]),
    quantity: floatval(s(L["Item Quantity"] ?? S["Item Quantity"])),
    pagesInItem: floatval(s(L["No Of Pages"] ?? S["No Of Pages"])) || 1,
    itemSize,
    printing,
    extras: {},
  };
  if (o("Binding")) {
    spec.binding = { type: s(S["Binding Type"] ?? o("Binding")!["Binding Type"]), size: "small" };
    notes.push("Binding size was not stored by the old app: set to small, check it.");
  }
  const lam = o("Lamination");
  if (lam) spec.lamination = { type: s(lam["Lamination Type"]), bothSides: s(lam["Lamination Side"]).toLowerCase().startsWith("both") };
  const coat = o("Coating Price");
  if (coat) spec.coating = { type: s(coat["Coating Type"]), bothSides: s(coat["Coating Side"]).toLowerCase().startsWith("both") };
  const sp = o("Special Effect Price");
  if (sp) spec.specialEffect = { type: s(sp["Special Effect Type"]), bothSides: s(sp["Uv Type"]).toLowerCase().startsWith("both") };
  const cr = o("Creasing Price");
  if (cr) spec.creasingLines = floatval(s(cr["Selected Creasing Line"]));
  const pu = o("Punching");
  if (pu) spec.punching = { size: s(pu.Punching), halfCut: !!pu["Half Cutting"], quantity: floatval(pu["Punching Quantity"] as string) };
  const em = o("Embossing");
  if (em) spec.embossing = { dyeCharges: floatval(em["Embossing dye charges"] as string) };
  const po = o("pouchPrice");
  if (po) spec.pouch = { type: s(po["Pouch Type"]) };
  const pa = o("Pasting Type");
  if (pa) spec.pasting = { table: s(pa.Pasting).toLowerCase().includes("box") ? "box_pasting" : "pasting", cardQuality: s(pa["Pasting Category"]), size: s(pa.Size) };
  const extras: Record<string, number> = {};
  if (o("Designing Charges")) extras.designing = floatval(o("Designing Charges")!["Designing Charges"] as string);
  if (o("Handling Charges")) extras.handling = floatval(o("Handling Charges")!["Handling Charges"] as string);
  if (o("Miscellaneous Charges")) extras.miscellaneous = floatval(o("Miscellaneous Charges")!["Miscellaneous Charges"] as string);
  spec.extras = extras;
  const svc = o("Total Service Charge");
  if (svc) {
    const m = s(svc["Service Charge"]).match(/^\s*([\d.]+)\s*\((%|Rs)\)/);
    if (m) spec.serviceCharge = { kind: m[2] === "%" ? "percent" : "rupees", value: Number(m[1]) };
  }
  return { spec, notes };
}
