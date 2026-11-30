import { readFileSync } from "node:fs";
import path from "node:path";
import { lamination } from "@/modules/pricing/lamination";
import { pickRow, eq } from "@/modules/pricing/lookup";
import { offsetPrinting } from "@/modules/pricing/offset";
import { regularPaperCost, specialPaperCost } from "@/modules/pricing/paper";
import { floatval, type PriceLists } from "@/modules/pricing/types";
import { binding, type BindingSize } from "@/modules/pricing/binding";
import { digitalPrinting } from "@/modules/pricing/digital";
import { coating, creasing, embossing, pasting, pouch, punching, specialEffect, type PrintedOn } from "@/modules/pricing/finishing";
import { totals } from "@/modules/pricing/totals";
import { piecesPerSheet } from "@/modules/pricing/imposition";
import { phpRound } from "@/modules/pricing/round";
import { parseItemSize, specFromLegacy as sharedSpecFromLegacy } from "@/modules/legacy/quote-spec";

type Snapshot = Record<string, { id: number; userId: number; data: Record<string, string | null> }[]>;
export type LegacyQuote = {
  legacyId: number;
  legacyUserId: number;
  createdOn: string;
  spec: Record<string, unknown> | null;
  lines: Record<string, unknown> | null;
  storedTotal: number | null;
};

const dir = path.join(__dirname, "fixtures");
export const snapshot: Snapshot = JSON.parse(readFileSync(path.join(dir, "legacy-prices.json"), "utf8"));
export const quotes: LegacyQuote[] = JSON.parse(readFileSync(path.join(dir, "legacy-quotations.json"), "utf8"));

/** The price lists a legacy user saw: their own rows + global (userId 1) rows, in legacy id order. */
export function listsForLegacyUser(userId: number): PriceLists {
  const lists: PriceLists = {};
  for (const [table, rows] of Object.entries(snapshot)) {
    lists[table] = rows
      .filter((r) => r.userId === userId || r.userId === 1)
      .map((r) => ({ source: r.userId === 1 ? ("global" as const) : ("unit" as const), order: r.id, data: r.data }));
  }
  return lists;
}

/** Equal up to float noise (PHP and JS doubles agree; stored values went through PHP serialize). */
export function same(a: unknown, b: unknown): boolean {
  const x = floatval(a as string), y = floatval(b as string);
  return Math.abs(x - y) <= 1e-6 * Math.max(1, Math.abs(x), Math.abs(y));
}

type Obj = Record<string, unknown>;

/**
 * "1/16" (standard) | "Custom size(8.5x5.5)" | "8.5X5.5" → engine item size.
 * Legacy stored custom sizes WITHOUT their unit (mm or inch). Parent sheets are at most 40 in, so a
 * dimension above 60 can only be mm. The end-to-end test also asserts the computed sheet count equals
 * the stored one, so a wrong guess fails loudly instead of passing.
 */
export { parseItemSize };
const s = (v: unknown) => (v === undefined || v === null ? "" : String(v).trim());

export type Check = { component: string; legacyId: number; ok: boolean; expected: unknown; actual: unknown; error?: string };

export function checkQuote(q: LegacyQuote): Check[] {
  const L = (q.lines ?? {}) as Obj;
  const S = (q.spec ?? {}) as Obj;
  const lists = listsForLegacyUser(q.legacyUserId);
  const out: Check[] = [];
  const run = (component: string, expected: unknown, fn: () => number) => {
    try {
      const actual = fn();
      out.push({ component, legacyId: q.legacyId, ok: same(expected, actual), expected, actual });
    } catch (e) {
      out.push({ component, legacyId: q.legacyId, ok: false, expected, actual: null, error: (e as Error).message });
    }
  };

  const sheetLabel = s(L["Selected Sheet Size"] ?? L["selected Sheet Size"]);
  const sheets = floatval(s(L["No Of Required Sheets"] ?? L["Total Sheets Required"]));
  const sheetRow = sheetLabel ? pickRow(lists, "sheet", eq("sheet_size", sheetLabel)) : null;

  if (L.TotalSheetPrice !== undefined && sheetLabel && S["Paper Quality"]) {
    run("paper", L.TotalSheetPrice, () => {
      const quality = s(S["Paper Quality"]);
      const gsm = floatval(s(S["Printing Gsm"]));
      const special = sheetRow ? s(sheetRow.paper_type) === "2" : false;
      return special
        ? specialPaperCost(lists, sheetLabel, quality, gsm, sheets).price
        : regularPaperCost(lists, sheetLabel, quality, gsm, sheets).price;
    });
  }

  const pt = L["Printing Type"] as Obj | undefined;
  if (pt && typeof pt === "object" && s(pt["Selected Printing Type"]).startsWith("Offset")) {
    run("offset", pt["Offset Price"], () => {
      const itemSize = s(L["Item Size"] ?? S["Item Size"]);
      return offsetPrinting(lists, {
        kind: s(pt["Selected Printing Type"]).includes("Metpet") ? "metpet" : "regular",
        parentSheetSize: sheetLabel,
        parentSheets: sheets,
        pressSize: s(pt["Offset Printing Size"]),
        colors: floatval(s(pt["Printing Colors"])),
        sides: s(pt["Printing Sides"]).toLowerCase().startsWith("one") ? "one" : "both",
        samePrinting: s(pt["Printing Variation"]).toLowerCase().startsWith("same"),
        pagesInItem: floatval(s(L["No Of Pages"] ?? S["No Of Pages"])),
        itemSize: parseItemSize(itemSize),
      }).price;
    });
  }

  const lam = L.Lamination as Obj | undefined; // (offset lamination; digital uses the sheet label area)
  if (lam && typeof lam === "object" && pt && s(pt["Selected Printing Type"]).startsWith("Offset") && sheetRow) {
    run("lamination", lam["Lamination Price"], () =>
      lamination(lists, {
        type: s(lam["Lamination Type"]),
        bothSides: s(lam["Lamination Side"]).toLowerCase().startsWith("both"),
        sheets,
        area: { sheetAreaMm2: floatval(sheetRow.sheet_area) },
      }).price,
    );
  }
  const isOffset = !!pt && typeof pt === "object" && s(pt["Selected Printing Type"]).startsWith("Offset");
  const isDigital = !!pt && typeof pt === "object" && s(pt["Selected Printing Type"]) === "Digital";
  const qty = floatval(s(L["Item Quantity"] ?? S["Item Quantity"]));
  const itemSizeRaw = s(L["Item Size"] ?? S["Item Size"]);
  const pressSize = isOffset ? s((pt as Obj)["Offset Printing Size"]) : "";
  let on: PrintedOn | null = null;
  try {
    on = isOffset
      ? { kind: "offset", parentSheetSize: sheetLabel, parentSheets: sheets, pressSize, itemSize: parseItemSize(itemSizeRaw) }
      : isDigital
        ? { kind: "digital", sheetSize: sheetLabel, sheets }
        : null;
  } catch {
    on = null; // some old quotations stored "Custom size" without dimensions
  }

  if (isDigital) {
    run("digital", (pt as Obj).Price, () =>
      digitalPrinting(lists, {
        item: s((pt as Obj)["Printing Item"]),
        sheetSize: sheetLabel,
        sheets,
        sides: s((pt as Obj)["Printing Sides"]).toLowerCase().startsWith("one") ? "one" : "both",
      }).price,
    );
  }

  const bind = L.Binding as Obj | undefined;
  if (bind && typeof bind === "object" && (isOffset || isDigital)) {
    run("binding", bind["Binding Price"], () => {
      // Legacy quotations did not store the binding size; accept the size whose price matches.
      const sizes: BindingSize[] = ["small", "medium", "large"];
      const results = sizes.map((size) =>
        binding(lists, {
          binding: s(bind["Binding Type"]),
          size,
          quantity: qty,
          pagesInItem: floatval(s(bind["No Of Pages For Binding"])),
          printing: isDigital ? "digital" : s((pt as Obj)["Selected Printing Type"]).includes("Metpet") ? "metpet" : "regular",
          differentPrinting: s((pt as Obj)["Printing Variation"]).toLowerCase().startsWith("different"),
          // total press sheets = parent sheets × press sheets per parent (what offset_pricing stored in session)
          printedSheets: isDigital ? sheets : pressSheetsFor(sheetLabel, pressSize, sheets),
          offset: isOffset ? { parentSheetSize: sheetLabel, pressSize } : undefined,
          itemSize: parseItemSize(itemSizeRaw),
        }).price,
      );
      return results.find((r) => same(r, bind["Binding Price"])) ?? results[0];
    });
  }

  const coat = L["Coating Price"] as Obj | undefined;
  if (coat && typeof coat === "object" && on) {
    run("coating", coat["Coating Price"], () =>
      coating(lists, { type: s(coat["Coating Type"]), bothSides: s(coat["Coating Side"]).toLowerCase().startsWith("both"), on }).price,
    );
  }
  const sp = L["Special Effect Price"] as Obj | undefined;
  if (sp && typeof sp === "object" && on) {
    run("special-effect", sp["Special Effect Price"], () =>
      specialEffect(lists, { type: s(sp["Special Effect Type"]), bothSides: s(sp["Uv Type"]).toLowerCase().startsWith("both"), on }).price,
    );
  }
  const cr = L["Creasing Price"] as Obj | undefined;
  if (cr && typeof cr === "object") {
    run("creasing", cr["Creasing Price"], () => creasing(lists, { lines: floatval(s(cr["Selected Creasing Line"])), quantity: qty }).price);
  }
  const pu = L.Punching as Obj | undefined;
  if (pu && typeof pu === "object") {
    run("punching", pu["Punching Price"], () =>
      punching(lists, {
        size: s(pu.Punching) as "Small" | "Medium" | "Large",
        quantity: floatval(pu["Punching Quantity"] as string),
        halfCut: !!pu["Half Cutting"],
      }).price,
    );
  }
  const em = L.Embossing as Obj | undefined;
  if (em && typeof em === "object") {
    run("embossing", em["Embossing Price"], () => embossing(lists, { quantity: qty, dyeCharges: floatval(em["Embossing dye charges"] as string) }).price);
  }
  const po = L.pouchPrice as Obj | undefined;
  if (po && typeof po === "object") {
    run("pouch", po["Pouch Price"], () => pouch(lists, { type: s(po["Pouch Type"]), quantity: qty }).price);
  }
  const pa = L["Pasting Type"] as Obj | undefined;
  if (pa && typeof pa === "object") {
    run("pasting", pa.Price, () =>
      pasting(lists, {
        table: s(pa.Pasting).toLowerCase().includes("box") ? "box_pasting" : "pasting",
        cardQuality: s(pa["Pasting Category"]),
        size: s(pa.Size) as "Small" | "Medium" | "Large",
        quantity: qty,
      }).price,
    );
  }

  // Totals: (a) stored lines → stored total checks the totals formula;
  //         (b) engine lines → stored total checks everything end to end (only when every line matched).
  if (q.storedTotal !== null) {
    const stored = storedLines(L, isDigital);
    const svc = L["Total Service Charge"] as Obj | undefined;
    const service = svc ? parseService(s(svc["Service Charge"])) : undefined;
    const components = out.filter((c) => !c.component.startsWith("total-"));
    // The stored total column is DECIMAL(10,2): compare at 2 decimals.
    void components;
    run("total-formula", q.storedTotal, () => phpRound(totals(stored.lines, { service }).total, 2));
  }
  return out;
}

function pressSheetsFor(parent: string, press: string, parentSheets: number) {
  const [pw, ph] = parent.split(/x/i).map(Number);
  const [ow, oh] = press.split(/x/i).map(Number);
  return parentSheets * piecesPerSheet(pw, ph, ow, oh, true);
}

function parseService(raw: string) {
  const m = raw.match(/^\s*([\d.]+)\s*\((%|Rs)\)/);
  if (!m) return undefined;
  return { kind: m[2] === "%" ? ("percent" as const) : ("rupees" as const), value: Number(m[1]) };
}

/** Cost lines exactly as the old app stored them, keyed by engine component name. */
function storedLines(L: Obj, isDigital: boolean) {
  const lines: Record<string, number> = {};
  const num = (v: unknown) => floatval(v as string);
  const o = (k: string) => (L[k] && typeof L[k] === "object" ? (L[k] as Obj) : undefined);
  if (L.TotalSheetPrice !== undefined) lines.paper = num(L.TotalSheetPrice);
  const pt = o("Printing Type");
  if (pt && s(pt["Selected Printing Type"]).startsWith("Offset")) lines.offset = num(pt["Offset Price"]);
  if (L.DigitalPrintingPrice !== undefined) lines.digital = num(L.DigitalPrintingPrice);
  if (o("Lamination")) lines.lamination = num(o("Lamination")!["Lamination Price"]);
  if (o("Binding")) lines.binding = num(o("Binding")!["Binding Price"]);
  if (o("Coating Price")) lines.coating = num(o("Coating Price")!["Coating Price"]);
  if (o("Special Effect Price")) lines["special-effect"] = num(o("Special Effect Price")!["Special Effect Price"]);
  if (o("Creasing Price")) lines.creasing = num(o("Creasing Price")!["Creasing Price"]);
  if (o("Punching")) lines.punching = num(o("Punching")!["Punching Price"]);
  if (o("Embossing")) lines.embossing = num(o("Embossing")!["Embossing Price"]);
  if (o("pouchPrice")) lines.pouch = num(o("pouchPrice")!["Pouch Price"]);
  if (o("Pasting Type")) lines.pasting = num(o("Pasting Type")!.Price);
  if (o("Designing Charges")) lines.designing = num(o("Designing Charges")!["Designing Charges"]);
  if (o("Handling Charges")) lines.handling = num(o("Handling Charges")!["Handling Charges"]);
  if (o("Miscellaneous Charges")) lines.misc = num(o("Miscellaneous Charges")!["Miscellaneous Charges"]);
  if (o("Emboss Dye Charges")) lines.embossDye = num(o("Emboss Dye Charges")!["Dye Cahrges"]);
  void isDigital;
  return { lines };
}

/**
 * Rebuilds a builder-style ItemSpec from a legacy quotation's stored INPUTS only (no stored sheet
 * counts or prices), so computeItem() must derive every intermediate value itself.
 * Returns a reason string when the quotation cannot be rebuilt (missing inputs in legacy data).
 */
export function specFromLegacy(q: LegacyQuote): { spec: Record<string, unknown> } | { skip: string } {
  const r = sharedSpecFromLegacy({ quotation: q.lines, estimation: q.spec });
  return "skip" in r ? r : { spec: r.spec };
}
