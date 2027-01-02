"use client";

import { createContext, useContext, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { BuilderOptions } from "@/modules/quotations/options";
import {
  BUSINESS_CARD_SIZE, allQualityChoices, customSheetCount, digitalChoices, gsmChoicesAnySheet, isBusinessCard, isReady, keepPlotterChoice, paperEstimate, plotterChoices, sheetChoices, unpricedQualities,
  sheetChoicesForPaper, type ItemBasics, type SheetChoice,
} from "@/modules/quotations/choices";
import { customSheetInches, customSheetLabel } from "@/modules/pricing/imposition";
import { SearchSelect } from "@/components/ui/search-select";
import type { ItemQuote } from "@/modules/pricing/compute";
import { CustomerPicker } from "./customer-picker";
import { partKey, quotedTotal, quoteOf, type PartQuotes } from "@/modules/quotations/part-quotes";
import { CUSTOMER_TEXT_MAX, customerLines, itemText } from "@/modules/quotations/customer-lines";
import { diffDraft } from "./draft-state";
import { editRow, rowAmount, rowsAmount, toFormRow, toSavedRows, type ExtraRowForm } from "@/modules/quotations/extra-rows";
import { totalsOf } from "@/modules/quotations/totals";
import { missingFields } from "@/modules/pricing/missing";
import { finaliseAction, previewPartAction, quickAddCustomerAction, reviseAction, saveQuotationAction } from "../../../app/(app)/quotations/actions";

type Spec = Record<string, unknown> & {
  product?: string;
  quantity?: number;
  pagesInItem?: number;
  itemSize?: { kind: "standard"; value: string } | { kind: "custom"; width: number; height: number; unit: "mm" | "inch" };
  printing?: Record<string, unknown>;
};
type Part = { label: string; spec: Spec };
type Item = { title: string; customerText?: string; parts: Part[] };
type Customer = { id: string; companyName: string };
type ExtraRowInput = { description: string; quantity?: number; amount: number };

const box = "mt-1.5 block w-full rounded-md border border-neutral-300 bg-white px-3 text-base outline-none focus:border-neutral-900 focus:ring-2 focus:ring-neutral-900/20";
const input = `${box} h-11`;
const select = `${input} select-arrow`;
const btn = "min-h-11 whitespace-nowrap rounded-md border border-neutral-400 bg-white px-4 text-base font-medium hover:bg-neutral-50";
const CHECK_NOTE = "Koteme can make mistakes. Please double-check important details before sending.";
const checkbox = "h-5 w-5 shrink-0 accent-neutral-900";
const card = "rounded-lg border border-neutral-200 bg-white p-4 sm:p-5";
const group = "rounded-md border border-neutral-200 px-3 pb-5 pt-3 sm:px-5";
const legend = "-ml-2 px-2 text-lg font-semibold";
/** Four fields a row only where each stays wide enough for its text. */
const fields = "grid gap-x-4 gap-y-5 sm:grid-cols-2 xl:grid-cols-4";
const money = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const num = (v: string) => (v === "" ? undefined : Number(v));

/** Field key (see missingFields) → reason ("" = blank) to outline in red; null until the user tries to price, save or finalise. */
const MissingCtx = createContext<Map<string, string> | null>(null);

function L({ label, children, field, required }: { label: string; children: React.ReactNode; field?: string; required?: boolean }) {
  const missing = useContext(MissingCtx);
  const bad = !!field && !!missing?.has(field);
  const text = field ? missing?.get(field) : undefined;
  return (
    <label className="block text-[15px]" data-missing={bad || undefined}>
      <span className="font-medium">{label}</span>
      {required && <span className="text-red-600" aria-hidden="true"> *</span>}
      <span className={bad ? "block rounded-md ring-2 ring-red-500" : "contents"} aria-invalid={bad || undefined}>{children}</span>
      {bad && <span role="alert" className="mt-1 block text-sm text-red-700">{text ? `${label} ${text}` : `${label} is required`}</span>}
    </label>
  );
}

type CustomSheet = { width: number; height: number; unit: "inch" | "cm" };
type Paper = { sheetSize?: string; customSheet?: CustomSheet; quality?: string; gsm?: number };

const BC_STANDARD = "bc-standard";
const CUSTOM_SHEET = "__custom";
const PRINT_COLOURS = [1, 2, 3, 4, 5, 6, 7, 8];
const isBcStandard = (s: Spec["itemSize"]) =>
  s?.kind === "custom" && s.unit === "inch" && s.width === BUSINESS_CARD_SIZE.width && s.height === BUSINESS_CARD_SIZE.height;
const lc = (v?: string) => String(v ?? "").trim().toLowerCase();

function productOf(o: BuilderOptions, name?: string) {
  return o.products.find((p) => p.name.toLowerCase() === String(name ?? "").toLowerCase());
}

/** Sheet + paper as the form shows them, whatever the printing kind (offset: parent sheet; digital: optional paper sheet). */
function paperView(spec: Spec): Paper {
  const pr = (spec.printing ?? {}) as Record<string, unknown>;
  const paper = (pr.paper ?? {}) as Paper;
  return pr.kind === "digital"
    ? { sheetSize: paper.sheetSize, customSheet: paper.customSheet, quality: paper.quality, gsm: paper.gsm }
    : { sheetSize: pr.sheetSize as string | undefined, customSheet: pr.customSheet as CustomSheet | undefined, quality: paper.quality, gsm: paper.gsm };
}

/** Whether the chosen quality is a special paper: by name; when a name is both regular and special, from the chosen sheet. */
function isSpecialPaper(o: BuilderOptions, sheets: SheetChoice[], view: Paper): boolean {
  if (!view.quality || view.customSheet) return false;
  const regular = o.regularPapers.some((q) => lc(q) === lc(view.quality));
  const special = o.specialPapers.some((p) => lc(p.quality) === lc(view.quality));
  if (regular !== special) return special;
  const sheet = sheets.find((c) => c.size === view.sheetSize);
  if (sheet) return sheet.special;
  return !o.regularPapers.some((q) => lc(q) === lc(view.quality));
}

/** Writes sheet + paper back into the printing object for its kind. */
function withPaper(pr: Record<string, unknown>, p: Paper): Record<string, unknown> {
  if (pr.kind === "digital") {
    return { ...pr, paper: p.quality && p.sheetSize ? { sheetSize: p.sheetSize, customSheet: p.customSheet, quality: p.quality, gsm: p.gsm } : undefined };
  }
  return { ...pr, sheetSize: p.sheetSize ?? pr.sheetSize ?? "", customSheet: p.customSheet, paper: p.quality ? { quality: p.quality, gsm: p.gsm } : undefined };
}

/**
 * Keeps dependent fields valid after any change. Order (owner 2026-12-01): paper quality → GSM → sheet
 * size; each choice narrows the next. Pages only for products with pages (and "same / different
 * printing" only then); special-paper GSM and sheet must be priced; press size / digital item must
 * exist; binding needs more than one page.
 */
function normalize(spec: Spec, o: BuilderOptions): Spec {
  const s: Spec = { ...spec };
  const prod = productOf(o, s.product);
  if (prod && !prod.hasPages) s.pagesInItem = 1;
  if ((s.pagesInItem ?? 1) <= 1 && s.binding) s.binding = undefined;
  const basics = { product: s.product, quantity: s.quantity, pagesInItem: s.pagesInItem, itemSize: s.itemSize as ItemBasics["itemSize"] };
  let pr = { ...((s.printing ?? {}) as Record<string, unknown>) };

  // Paper quality → GSM → sheet
  const view = paperView(s);
  const fitting = sheetChoices(o, basics);
  let special = isSpecialPaper(o, fitting, view);
  let { quality, gsm, customSheet } = view;
  if (quality) {
    const qs = allQualityChoices(o);
    const same = qs.find((q) => lc(q.quality) === lc(quality) && q.special === special) ?? qs.find((q) => lc(q.quality) === lc(quality)) ?? qs[0];
    quality = same?.quality;
    special = !!same?.special;
  }
  if (quality) {
    const gsms = gsmChoicesAnySheet(o, quality, special);
    // Special paper must use a priced GSM. Regular paper may be left empty while the user types
    // "Other GSM" (refilling it here made the field impossible to clear); new parts start with one.
    if (special && gsms.length && !gsms.includes(Number(gsm))) gsm = gsms[0];
  }
  if (special) customSheet = undefined;
  if (pr.kind === "digital" && !quality) customSheet = undefined;
  let sheetSize = view.sheetSize;
  if (customSheet) sheetSize = customSheetLabel(customSheet);
  else {
    const sheets = sheetChoicesForPaper(o, basics, quality ? { quality, gsm, special } : undefined);
    if (sheets.length && !sheets.some((c) => c.size === sheetSize)) sheetSize = pr.kind === "digital" && !quality ? undefined : preferredSheet(sheets).size;
  }
  pr = withPaper(pr, { sheetSize, customSheet, quality, gsm });

  if (pr.kind === "digital") {
    const dig = digitalChoices(o, basics);
    if (dig.length && !dig.some((d) => d.size === pr.sheetSize)) pr.sheetSize = dig[0].size;
    const items = dig.find((d) => d.size === pr.sheetSize)?.items ?? [];
    if (items.length && !items.includes(String(pr.item))) pr.item = items[0];
  } else if (pr.kind !== "none") {
    const presses = pr.metpet ? o.metpetSizes : o.pressSizes.map((p) => p.size);
    if (presses.length && !presses.includes(String(pr.pressSize))) pr.pressSize = presses[0];
    if (!pr.metpet && !PRINT_COLOURS.includes(Number(pr.colors))) pr.colors = 4;
    // "Same / different printing" is only asked when the pages field is shown.
    if (prod?.hasPages === false) pr.samePrinting = true;
  }
  s.printing = pr;

  if (s.plotter) s.plotter = keepPlotterChoice(plotterChoices(o, basics), s.plotter as { size?: string; material?: string });
  return s;
}

/** Default parent sheet: 23X36 (most used in the old app) if the item fits it, else the first regular sheet. */
function preferredSheet(sheets: SheetChoice[]): SheetChoice {
  return sheets.find((c) => c.size.toUpperCase() === "23X36") ?? sheets.find((c) => !c.special && !c.sticker) ?? sheets[0];
}

function emptySpec(o: BuilderOptions): Spec {
  const product = o.products.find((p) => !p.upcoming)?.name ?? "";
  const quality = o.regularPapers[0] ?? "";
  const gsm = quality ? gsmChoicesAnySheet(o, quality, false)[0] : undefined;
  return normalize(
    {
      product,
      quantity: 1000,
      pagesInItem: 1,
      itemSize: isBusinessCard(product) ? { kind: "custom", ...BUSINESS_CARD_SIZE, unit: "inch" } : { kind: "standard", value: o.standardSizes[0] ?? "1/16" },
      printing: { kind: "offset", sheetSize: "", paper: { quality, gsm }, pressSize: "", colors: 4, sides: "one", samePrinting: true, metpet: false },
      extras: {},
    },
    o,
  );
}

/** One part's spec form, in the legacy order; each choice narrows the next dropdowns. */
function PartForm({ spec, onChange, o, missing }: { spec: Spec; onChange: (s: Spec) => void; o: BuilderOptions; missing: Map<string, string> | null }) {
  const set = (patch: Partial<Spec>) => onChange(normalize({ ...spec, ...patch }, o));
  const pr = (spec.printing ?? {}) as Record<string, unknown>;
  const setP = (patch: Record<string, unknown>) => set({ printing: { ...pr, ...patch } });
  const size = spec.itemSize!;
  const toggle = (key: string, value: unknown) => set({ [key]: spec[key] ? undefined : value });
  const opt = (key: string) => spec[key] as Record<string, unknown> | undefined;
  const lamType = String(opt("lamination")?.type ?? "");
  const lamThermal = opt("lamination")?.kind === "Thermal";
  const hasType = (list: string[], type: string) => list.some((t) => lc(t) === lc(type));
  const thermalTypes = [...o.lamination, ...o.thermalLamination.filter((t) => !hasType(o.lamination, t))];
  const foilType = String(opt("goldFoil")?.type ?? "Regular");
  const foilSize = String((pr.kind === "digital" || pr.kind === "none" ? pr.sheetSize : pr.pressSize) ?? "");
  // A foiling price with no size covers every sheet.
  const foilHasNoPrice = !!opt("goldFoil") && !o.foiling.some((x) => lc(x.type) === lc(foilType) && (!x.size || lc(x.size) === lc(foilSize)));
  const prod = productOf(o, spec.product);
  const bc = isBusinessCard(spec.product);
  const basics: ItemBasics = { product: spec.product, quantity: spec.quantity, pagesInItem: spec.pagesInItem, itemSize: size as ItemBasics["itemSize"] };
  const ready = isReady(basics);
  const view = paperView(spec);
  const fitting = sheetChoices(o, basics);
  const special = isSpecialPaper(o, fitting, view);
  const qualities = allQualityChoices(o);
  const unpriced = unpricedQualities(o);
  const gsms = view.quality ? gsmChoicesAnySheet(o, view.quality, special) : [];
  const sheets = sheetChoicesForPaper(o, basics, view.quality ? { quality: view.quality, gsm: view.gsm, special } : undefined);
  const custom = view.customSheet;
  const customCount = custom ? customSheetCount(basics, custom) : null;
  const sheet = custom
    ? customCount !== null ? { size: customSheetLabel(custom), special: false, sticker: false, sheets: customCount } : undefined
    : sheets.find((c) => c.size === view.sheetSize);
  const [otherGsm, setOtherGsm] = useState(false);
  // Regular paper is priced per kg, so any GSM works: type it when the list has none or "Other" is chosen.
  const typedGsm = !!view.quality && !special && (otherGsm || gsms.length === 0 || (!!view.gsm && !gsms.includes(Number(view.gsm))));
  const estimate = sheet && view.quality ? paperEstimate(o, sheet.size, special, view.quality, view.gsm, sheet.sheets, custom ? customSheetInches(custom) : undefined) : null;
  const digital = pr.kind === "digital";
  const noPrinting = pr.kind === "none";
  const dig = digitalChoices(o, basics);
  const plotter = opt("plotter") as { size?: string; material?: string } | undefined;
  const cuts = plotterChoices(o, basics);
  const cut = cuts.find((c) => lc(c.size) === lc(plotter?.size));
  const cutMaterial = cut?.materials.find((m) => lc(m.material) === lc(plotter?.material));
  const digSel = dig.find((d) => d.size === pr.sheetSize);
  const printingType = noPrinting ? "none" : digital ? "digital" : pr.metpet ? "metpet" : "regular";
  const pagesShown = prod?.hasPages !== false;

  const setPaper = (p: Paper) => setP(withPaper(pr, p));
  const pickQuality = (v: string) => {
    setOtherGsm(false);
    if (!v) return setPaper({ sheetSize: view.sheetSize, customSheet: view.customSheet });
    const [kind, ...rest] = v.split("|");
    const quality = rest.join("|");
    const sp = kind === "s";
    const list = gsmChoicesAnySheet(o, quality, sp);
    // Special: first GSM that has a priced sheet the item fits on.
    const gsm = (sp ? list.find((g) => sheetChoicesForPaper(o, basics, { quality, gsm: g, special: true }).length) : undefined) ?? list[0] ?? (sp ? undefined : view.gsm ?? 130);
    // Sheets valid for the new paper; keep the current one when it still fits.
    const valid = sheetChoicesForPaper(o, basics, { quality, gsm, special: sp });
    const keep = !sp && view.customSheet ? undefined : valid.find((c) => c.size === view.sheetSize);
    const next = keep ?? (valid.length ? preferredSheet(valid) : undefined);
    setPaper({ quality, gsm, sheetSize: next?.size ?? view.sheetSize, customSheet: sp ? undefined : view.customSheet });
  };
  const pickSheet = (size: string) => {
    if (size === CUSTOM_SHEET) return setPaper({ ...view, customSheet: { width: 0, height: 0, unit: "inch" }, sheetSize: view.sheetSize });
    setPaper({ ...view, sheetSize: size || undefined, customSheet: undefined });
  };
  const setCustom = (patch: Partial<CustomSheet>) => setPaper({ ...view, customSheet: { ...(custom ?? { width: 0, height: 0, unit: "inch" }), ...patch } });
  const groups: [string, SheetChoice[]][] = [
    ["Regular paper sizes", sheets.filter((c) => !c.special && !c.sticker)],
    ["Special paper sizes", sheets.filter((c) => c.special)],
    ["Sticker sheets", sheets.filter((c) => c.sticker)],
  ];
  const sheetLabel = (c: SheetChoice) => `${c.size} — ${c.sheets.toLocaleString("en-IN")} sheet${c.sheets === 1 ? "" : "s"}`;

  return (
    <MissingCtx.Provider value={missing}>
    <div className="space-y-6">
      <div className={fields}>
        <L label="Product" field="product" required>
          <SearchSelect
            className={input}
            value={spec.product ?? ""}
            fallbackLabel={spec.product}
            options={o.products.map((p) => ({ value: p.name, label: `${p.name}${p.upcoming ? " (coming soon)" : ""}`, disabled: p.upcoming }))}
            onChange={(next) => {
              const toBc = isBusinessCard(next);
              const fromBc = bc && !toBc && isBcStandard(size);
              set({
                product: next,
                ...(toBc && size.kind === "standard" ? { itemSize: { kind: "custom", ...BUSINESS_CARD_SIZE, unit: "inch" } } : {}),
                ...(fromBc ? { itemSize: { kind: "standard", value: o.standardSizes[0] ?? "1/16" } } : {}),
              });
            }}
          />
        </L>
        {prod?.hasPages !== false && (
          <L label="Pages per item" field="pagesInItem" required>
            <input className={input} type="number" min={1} value={spec.pagesInItem ?? 1} onChange={(e) => set({ pagesInItem: num(e.target.value) })} />
          </L>
        )}
        <L label="Quantity" field="quantity" required>
          <input className={input} type="number" min={1} value={spec.quantity ?? ""} onChange={(e) => set({ quantity: num(e.target.value) })} />
        </L>
        <L label="Item size" field="itemSize" required>
          <SearchSelect
            className={input}
            value={size.kind === "standard" ? size.value : bc && isBcStandard(size) ? BC_STANDARD : "custom"}
            options={[
              ...(bc ? [{ value: BC_STANDARD, label: "Standard size (92 × 54 mm)" }] : o.standardSizes.map((s) => ({ value: s, label: `${s} sheet` }))),
              { value: "custom", label: "Custom size…" },
            ]}
            onChange={(v) => {
              set({
                itemSize:
                  v === BC_STANDARD ? { kind: "custom", ...BUSINESS_CARD_SIZE, unit: "inch" }
                  : v === "custom" ? { kind: "custom", width: 0, height: 0, unit: "mm" }
                  : { kind: "standard", value: v },
              });
            }}
          />
        </L>
      </div>
      {size.kind === "custom" && !(bc && isBcStandard(size)) && (
        <div className="grid gap-x-4 gap-y-5 sm:grid-cols-3">
          <L label="Width" field="itemSize.width" required><input className={input} type="number" step="0.01" min={0} value={size.width || ""} onChange={(e) => set({ itemSize: { ...size, width: Number(e.target.value) } })} /></L>
          <L label="Height" field="itemSize.height" required><input className={input} type="number" step="0.01" min={0} value={size.height || ""} onChange={(e) => set({ itemSize: { ...size, height: Number(e.target.value) } })} /></L>
          <L label="Unit">
            <select className={select} value={size.unit} onChange={(e) => set({ itemSize: { ...size, unit: e.target.value as "mm" | "inch" } })}>
              <option value="mm">Millimetre</option><option value="inch">Inch</option>
            </select>
          </L>
        </div>
      )}

      <fieldset className={group}>
        <legend className={legend}>Paper &amp; sheet{digital ? " (optional for digital)" : ""}</legend>
        {!ready ? (
          <p className="text-[15px] text-neutral-600">Enter the item size and quantity to see the sheet sizes and sheets needed.</p>
        ) : fitting.length === 0 && !custom ? (
          <p role="alert" className="text-[15px] text-red-700">The item is larger than every sheet size. Please check the item size.</p>
        ) : (
          <div className="space-y-5">
            <div className={fields}>
              <L label="Paper quality" field="paper.quality">
                <SearchSelect
                  className={input}
                  value={view.quality ? `${special ? "s" : "r"}|${view.quality}` : ""}
                  onChange={pickQuality}
                  options={[
                    { value: "", label: "No paper (customer supplies)" },
                    ...qualities.filter((q) => !q.special).map((q) => ({ value: `r|${q.quality}`, label: q.quality, group: "Regular paper" })),
                    ...qualities.filter((q) => q.special).map((q) => ({ value: `s|${q.quality}`, label: q.quality, group: "Special paper" })),
                    // Greyed out: in the price lists but not priceable yet (ask the admin).
                    ...unpriced.map((q) => ({ value: `x|${q.quality}`, label: `${q.quality} (${q.reason})`, group: "Not set up yet (ask admin)", disabled: true })),
                  ]}
                />
              </L>
              {view.quality && (
                <L label="Paper GSM" field="paper.gsm" required>
                  {typedGsm ? (
                    <div className="flex gap-2">
                      <input className={input} type="number" min={1} value={view.gsm ?? ""} onChange={(e) => { setOtherGsm(true); setPaper({ ...view, gsm: num(e.target.value) }); }} />
                      {gsms.length > 0 && <button type="button" className="mt-1.5 whitespace-nowrap px-1 text-[15px] underline" onClick={() => { setOtherGsm(false); setPaper({ ...view, gsm: gsms[0] }); }}>List</button>}
                    </div>
                  ) : gsms.length ? (
                    <SearchSelect
                      className={input}
                      value={String(view.gsm ?? "")}
                      onChange={(v) => (v === "other" ? setOtherGsm(true) : setPaper({ ...view, gsm: Number(v) }))}
                      options={[...gsms.map((g) => ({ value: String(g), label: `${g} GSM` })), ...(special ? [] : [{ value: "other", label: "Other GSM…" }])]}
                    />
                  ) : (
                    <p className="mt-1 text-[15px] text-red-700">No GSM priced for this paper.</p>
                  )}
                </L>
              )}
              {(view.quality || !digital) && (
                <L label="Sheet size — sheets needed" field="sheet" required>
                  <SearchSelect
                    className={input}
                    value={custom ? CUSTOM_SHEET : view.sheetSize ?? ""}
                    onChange={pickSheet}
                    fallbackLabel={!custom && sheets.length === 0 ? "No sheet for this paper" : undefined}
                    options={[
                      ...groups.flatMap(([g, cs]) => cs.map((c) => ({ value: c.size, label: sheetLabel(c), group: g }))),
                      ...(special ? [] : [{ value: CUSTOM_SHEET, label: "Custom size…" }]),
                    ]}
                  />
                </L>
              )}
              {sheet && (
                <div className="text-[15px] xl:self-end">
                  <p className="text-neutral-600">{sheet.sheets.toLocaleString("en-IN")} sheets of {sheet.size}{custom ? " in" : ""}</p>
                  {estimate && <p><span className="font-medium">Paper ≈ {money(estimate.price)}</span> <span className="text-neutral-600">({estimate.detail})</span></p>}
                </div>
              )}
            </div>
            {custom && (
              <div className={fields}>
                <L label="Sheet width" field="sheet.width" required><input className={input} type="number" step="0.01" min={0} value={custom.width || ""} onChange={(e) => setCustom({ width: Number(e.target.value) })} /></L>
                <L label="Sheet height" field="sheet.height" required><input className={input} type="number" step="0.01" min={0} value={custom.height || ""} onChange={(e) => setCustom({ height: Number(e.target.value) })} /></L>
                <L label="Unit">
                  <select className={select} value={custom.unit} onChange={(e) => setCustom({ unit: e.target.value as CustomSheet["unit"] })}>
                    <option value="inch">Inch</option><option value="cm">CM</option>
                  </select>
                </L>
                {custom.width > 0 && custom.height > 0 && customCount === null && (
                  <p role="alert" className="text-[15px] text-red-700 xl:self-end">The item does not fit on this sheet.</p>
                )}
              </div>
            )}
            {view.quality && !custom && sheets.length === 0 && (
              <p role="alert" className="text-[15px] text-red-700">No sheet size has a price for this paper and GSM that the item fits on.</p>
            )}
          </div>
        )}
      </fieldset>

      <fieldset className={group}>
        <legend className={legend}>Printing</legend>
        <div className={fields}>
          <L label="Printing type" field="printing.kind" required>
            <select
              className={select}
              value={printingType}
              onChange={(e) => {
                const v = e.target.value;
                const paper = view.quality && view.sheetSize ? view : undefined;
                if (v === "digital") return set({ printing: { kind: "digital", sheetSize: "", item: "", sides: pr.sides ?? "one", paper: paper ? { sheetSize: paper.sheetSize, customSheet: paper.customSheet, quality: paper.quality, gsm: paper.gsm } : undefined } });
                if (v === "none") return set({ printing: { kind: "none", sheetSize: view.sheetSize ?? "", customSheet: view.customSheet, paper: paper ? { quality: paper.quality, gsm: paper.gsm } : undefined } });
                set({ printing: { kind: "offset", sheetSize: view.sheetSize ?? "", customSheet: view.customSheet, paper: paper ? { quality: paper.quality, gsm: paper.gsm } : undefined, pressSize: "", colors: 4, sides: pr.sides ?? "one", samePrinting: true, metpet: v === "metpet" } });
              }}
            >
              <option value="none">None</option>
              <option value="regular">Offset — regular</option>
              {o.metpetSizes.length > 0 && <option value="metpet">Offset — metpet</option>}
              {o.digital.length > 0 && <option value="digital">Digital</option>}
            </select>
          </L>
          {noPrinting ? null : !digital ? (
            <>
              <L label="Printing (press) size" field="printing.pressSize" required>
                <SearchSelect
                  className={input}
                  value={String(pr.pressSize)}
                  onChange={(v) => setP({ pressSize: v })}
                  options={(pr.metpet ? o.metpetSizes : o.pressSizes.map((p) => p.size)).map((s) => ({ value: s, label: s }))}
                />
              </L>
              {!pr.metpet && (
                <L label="Printing colours" field="printing.colors" required>
                  <SearchSelect
                    className={input}
                    value={String(pr.colors ?? 4)}
                    onChange={(v) => setP({ colors: Number(v) })}
                    options={PRINT_COLOURS.map((c) => ({ value: String(c), label: c === 4 ? "4 (Multicolor)" : String(c) }))}
                  />
                </L>
              )}
              <L label="Sides" field="printing.sides" required>
                <select className={select} value={String(pr.sides)} onChange={(e) => setP({ sides: e.target.value })}>
                  <option value="one">One side</option><option value="both">Back to back</option>
                </select>
              </L>
              {!pr.metpet && pagesShown && (
                <L label="Same / different printing">
                  <select className={select} value={pr.samePrinting ? "same" : "different"} onChange={(e) => setP({ samePrinting: e.target.value === "same" })}>
                    <option value="same">Same printing</option><option value="different">Different printing</option>
                  </select>
                </L>
              )}
            </>
          ) : !ready ? null : dig.length === 0 ? (
            <p role="alert" className="text-[15px] text-red-700 sm:col-span-3">The item is larger than every digital sheet size.</p>
          ) : (
            <>
              <L label="Digital sheet — sheets needed" field="printing.sheetSize" required>
                <SearchSelect
                  className={input}
                  value={String(pr.sheetSize)}
                  onChange={(v) => setP({ sheetSize: v })}
                  options={dig.map((d) => ({ value: d.size, label: `${d.size} — ${d.sheets.toLocaleString("en-IN")} sheets` }))}
                />
              </L>
              <L label="Print on" field="printing.item" required>
                <SearchSelect
                  className={input}
                  value={String(pr.item)}
                  onChange={(v) => setP({ item: v })}
                  options={(digSel?.items ?? []).map((it) => ({ value: it, label: it }))}
                />
              </L>
              <L label="Sides" field="printing.sides" required>
                <select className={select} value={String(pr.sides)} onChange={(e) => setP({ sides: e.target.value })}>
                  <option value="one">One side</option><option value="both">Both sides</option>
                </select>
              </L>
            </>
          )}
        </div>
      </fieldset>

      <fieldset className={group}>
        <legend className={legend}>Finishing</legend>
        <div className="grid items-start gap-x-4 gap-y-3 xl:grid-cols-2">
          <Toggle label="Lamination" field="lamination" on={!!opt("lamination")} onToggle={() => toggle("lamination", { type: o.lamination[0], kind: "Normal", bothSides: false })}>
            <Pick value={String(opt("lamination")?.type)} options={lamThermal ? thermalTypes : o.lamination} onChange={(v) => set({ lamination: { ...opt("lamination"), type: v } })} />
            <select
              className={select}
              aria-label="Normal or thermal lamination"
              value={lamThermal ? "Thermal" : "Normal"}
              onChange={(e) => {
                const kind = e.target.value;
                // A type priced only as thermal cannot stay selected for normal lamination.
                const type = kind === "Normal" && !hasType(o.lamination, lamType) && hasType(o.thermalLamination, lamType) ? o.lamination[0] : opt("lamination")?.type;
                set({ lamination: { ...opt("lamination"), kind, type } });
              }}
            >
              <option value="Normal">Normal</option><option value="Thermal">Thermal</option>
            </select>
            <Sides value={!!opt("lamination")?.bothSides} onChange={(b) => set({ lamination: { ...opt("lamination"), bothSides: b } })} />
            {lamThermal && lamType && !hasType(o.thermalLamination, lamType) && (
              <p className="sm:col-span-2 text-sm text-amber-700">No thermal price is set for {lamType}, so its normal price is used.</p>
            )}
          </Toggle>
          <Toggle
            label="Binding"
            on={!!opt("binding")}
            disabled={(spec.pagesInItem ?? 1) <= 1}
            hint={(spec.pagesInItem ?? 1) <= 1 ? (prod?.hasPages === false ? "Not available for this product." : "Enter the number of pages first.") : undefined}
            onToggle={() => toggle("binding", { type: o.binding[0], size: "small" })}
          >
            <Pick value={String(opt("binding")?.type)} options={o.binding} onChange={(v) => set({ binding: { ...opt("binding"), type: v } })} />
            <Pick value={String(opt("binding")?.size)} options={["small", "medium", "large"]} onChange={(v) => set({ binding: { ...opt("binding"), size: v } })} />
          </Toggle>
          <Toggle label="Coating" field="coating" on={!!opt("coating")} onToggle={() => toggle("coating", { type: o.coating[0]?.type, bothSides: false })}>
            <Pick value={String(opt("coating")?.type)} options={[...new Set(o.coating.map((c) => c.type))]} onChange={(v) => set({ coating: { ...opt("coating"), type: v } })} />
            <Sides value={!!opt("coating")?.bothSides} onChange={(b) => set({ coating: { ...opt("coating"), bothSides: b } })} />
          </Toggle>
          <Toggle label="UV print" field="specialEffect" on={!!opt("specialEffect")} onToggle={() => toggle("specialEffect", { type: o.specialEffects[0]?.type, bothSides: false })}>
            <Pick value={String(opt("specialEffect")?.type)} options={[...new Set(o.specialEffects.map((c) => c.type))]} onChange={(v) => set({ specialEffect: { ...opt("specialEffect"), type: v } })} />
            <Sides value={!!opt("specialEffect")?.bothSides} onChange={(b) => set({ specialEffect: { ...opt("specialEffect"), bothSides: b } })} />
          </Toggle>
          <Toggle label="Foiling" field="goldFoil" on={!!opt("goldFoil")} onToggle={() => toggle("goldFoil", { type: "Regular", bothSides: false })}>
            <select className={select} aria-label="Foiling type" value={String(opt("goldFoil")?.type ?? "Regular")} onChange={(e) => set({ goldFoil: { ...opt("goldFoil"), type: e.target.value } })}>
              <option value="Regular">Regular</option><option value="Digital">Digital</option>
            </select>
            <Sides value={!!opt("goldFoil")?.bothSides} onChange={(b) => set({ goldFoil: { ...opt("goldFoil"), bothSides: b } })} />
            {(["width", "height"] as const).map((k) => (
              <L key={k} label={k === "width" ? "Foil width" : "Foil height"} field={`goldFoil.${k}`}>
                <OptionalNumber min={0} step="any" value={opt("goldFoil")?.[k] as number | undefined} onChange={(v) => set({ goldFoil: { ...opt("goldFoil"), [k]: v } })} />
              </L>
            ))}
            <L label="Unit">
              <select className={select} value={String(opt("goldFoil")?.unit ?? "inch")} onChange={(e) => set({ goldFoil: { ...opt("goldFoil"), unit: e.target.value } })}>
                <option value="inch">Inch</option><option value="cm">CM</option><option value="mm">Millimetre</option>
              </select>
            </L>
            <L label="Foil quantity" field="goldFoil.quantity">
              <OptionalNumber min={1} placeholder={spec.quantity ? `${spec.quantity} (item quantity)` : "Item quantity"} value={opt("goldFoil")?.quantity as number | undefined} onChange={(quantity) => set({ goldFoil: { ...opt("goldFoil"), quantity } })} />
            </L>
            {foilHasNoPrice && <p className="sm:col-span-2 text-sm text-amber-700">No {foilType} foiling price yet. Add it in Price lists &gt; Foiling.</p>}
          </Toggle>
          <Toggle label="Punching / half cut" field="punching" on={!!opt("punching")} onToggle={() => toggle("punching", { size: "Small", halfCut: false })}>
            <span className="sm:col-span-2"><Pick value={String(opt("punching")?.size)} options={["Small", "Medium", "Large"]} onChange={(v) => set({ punching: { ...opt("punching"), size: v } })} /></span>
            <input className={`${input} sm:col-span-2`} type="number" min={1} placeholder={`Punching qty (default ${spec.quantity ?? ""})`} value={Number(opt("punching")?.quantity ?? 0) || ""} onChange={(e) => set({ punching: { ...opt("punching"), quantity: num(e.target.value) } })} />
            <label className="mt-1.5 flex min-h-11 cursor-pointer items-center gap-3 text-base sm:col-span-2"><input type="checkbox" className={checkbox} checked={!!opt("punching")?.halfCut} onChange={(e) => set({ punching: { ...opt("punching"), halfCut: e.target.checked } })} />Half cut</label>
            <input className={`${input} sm:col-span-2`} type="number" min={0} placeholder="Die making charges ₹" value={Number(opt("punching")?.dieCharges ?? 0) || ""} onChange={(e) => set({ punching: { ...opt("punching"), dieCharges: num(e.target.value) } })} />
          </Toggle>
          <Toggle label="Pasting" field="pasting" on={!!opt("pasting")} onToggle={() => toggle("pasting", { table: o.pasting[0]?.table, cardQuality: o.pasting[0]?.quality, size: "Small" })}>
            <select
              className={select}
              value={String(opt("pasting")?.table)}
              onChange={(e) => { const table = e.target.value; set({ pasting: { ...opt("pasting"), table, cardQuality: o.pasting.find((p) => p.table === table)?.quality, rope: undefined } }); }}
            >
              {o.pasting.some((p) => p.table === "pasting") && <option value="pasting">Envelope</option>}
              {o.pasting.some((p) => p.table === "box_pasting") && <option value="box_pasting">Box</option>}
              {o.pasting.some((p) => p.table === "paper_bag_pasting") && <option value="paper_bag_pasting">Paper bag</option>}
            </select>
            <Pick value={String(opt("pasting")?.size)} options={["Small", "Medium", "Large"]} onChange={(v) => set({ pasting: { ...opt("pasting"), size: v } })} />
            <span className="sm:col-span-2">
              <SearchSelect
                className={input}
                value={String(opt("pasting")?.cardQuality)}
                onChange={(v) => set({ pasting: { ...opt("pasting"), cardQuality: v } })}
                options={o.pasting.filter((p) => p.table === opt("pasting")?.table).map((p) => ({ value: p.quality, label: p.quality }))}
              />
            </span>
            {opt("pasting")?.table === "paper_bag_pasting" && (o.bagRopes.length > 0 || !!opt("pasting")?.rope) && (
              <select className={select} aria-label="Rope" value={String(opt("pasting")?.rope ?? "")} onChange={(e) => set({ pasting: { ...opt("pasting"), rope: e.target.value || undefined } })}>
                <option value="">No rope</option>
                {o.bagRopes.map((r) => <option key={r} value={r}>Rope: {r}</option>)}
                {/* A saved rope that is no longer offered (list hidden or row removed) stays visible (and can be changed) instead of silently failing. */}
                {!!opt("pasting")?.rope && !o.bagRopes.some((r) => r.toLowerCase() === String(opt("pasting")?.rope).toLowerCase()) && (
                  <option value={String(opt("pasting")?.rope)}>Rope: {String(opt("pasting")?.rope)} (no longer offered)</option>
                )}
              </select>
            )}
          </Toggle>
          <Toggle label="Creasing / Half cutting" field="creasingLines" on={!!spec.creasingLines} onToggle={() => set({ creasingLines: spec.creasingLines ? undefined : 1 })}>
            <SearchSelect
              className={input}
              value={String(spec.creasingLines ?? 1)}
              onChange={(v) => set({ creasingLines: Number(v) })}
              options={[1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({ value: String(n), label: `${n} line${n > 1 ? "s" : ""}` }))}
            />
          </Toggle>
          <Toggle
            label="Plotter / Shape cutting"
            field="plotter"
            on={!!plotter}
            disabled={cuts.length === 0}
            hint={o.plotter.length === 0 ? "No plotter prices yet. Add them in the price lists." : !ready ? "Enter the item size and quantity first." : cuts.length === 0 ? "The item is larger than every plotter size." : undefined}
            onToggle={() => toggle("plotter", { size: cuts[0]?.size, material: cuts[0]?.materials[0]?.material })}
          >
            {cut && cutMaterial ? (
              <>
                <select className={select} aria-label="Plotter size" value={cut.size} onChange={(e) => {
                  // A size without a price for the current material switches to the material it has.
                  const next = cuts.find((c) => c.size === e.target.value)!;
                  set({ plotter: { size: next.size, material: (next.materials.find((m) => m.material === cutMaterial.material) ?? next.materials[0]).material } });
                }}>
                  {cuts.map((c) => (
                    <option key={c.size} value={c.size}>
                      {`${c.size} — ${(c.materials.find((m) => m.material === cutMaterial.material) ?? c.materials[0]).sheets.toLocaleString("en-IN")} sheets`}
                    </option>
                  ))}
                </select>
                <select className={select} aria-label="Plotter material" value={cutMaterial.material} onChange={(e) => set({ plotter: { ...plotter, material: e.target.value } })}>
                  {cut.materials.map((m) => <option key={m.material} value={m.material}>{m.material}</option>)}
                </select>
              </>
            ) : (
              // Saved choice whose price row was removed (or the item no longer fits): shown, not silently changed.
              <p className="sm:col-span-2 text-sm text-amber-700">{plotter?.material} on {plotter?.size} has no price for this item. Untick this section, or untick and tick it again to choose another size.</p>
            )}
          </Toggle>
          <Toggle label="Embossing" field="embossing" on={!!opt("embossing")} onToggle={() => toggle("embossing", { dyeCharges: 0 })}>
            <input className={`${input} sm:col-span-2`} type="number" min={0} placeholder="Emboss dye charges ₹ (if any)" value={Number(opt("embossing")?.dyeCharges ?? 0) || ""} onChange={(e) => set({ embossing: { dyeCharges: Number(e.target.value) } })} />
          </Toggle>
          <Toggle label="Pouch" field="pouch" on={!!opt("pouch")} onToggle={() => toggle("pouch", { type: o.pouches[0] })}>
            <Pick value={String(opt("pouch")?.type)} options={o.pouches} onChange={(v) => set({ pouch: { type: v } })} />
          </Toggle>
          <div className={finishBox}>
            <label className={`${finishLabel} cursor-pointer`}><input type="checkbox" className={checkbox} checked={!!spec.grinding} onChange={(e) => set({ grinding: e.target.checked || undefined })} />Grinding</label>
          </div>
        </div>
      </fieldset>

      <fieldset className={`${group} ${fields}`}>
        <legend className={legend}>Extra charges</legend>
        {(["designing", "handling", "miscellaneous"] as const).map((k) => (
          <L key={k} label={`${k[0].toUpperCase()}${k.slice(1)} ₹`} field={`extras.${k}`}>
            <input className={input} type="number" min={0} value={Number((spec.extras as Record<string, number>)?.[k] ?? 0) || ""} onChange={(e) => set({ extras: { ...(spec.extras as object), [k]: num(e.target.value) } })} />
          </L>
        ))}
        <L label="Service charge" field="serviceCharge">
          <div className="flex gap-2">
            <input className={input} type="number" min={0} value={Number((spec.serviceCharge as { value?: number })?.value ?? 0) || ""} onChange={(e) => set({ serviceCharge: e.target.value ? { kind: (spec.serviceCharge as { kind?: string })?.kind ?? "percent", value: Number(e.target.value) } : undefined })} />
            <select className={select} value={(spec.serviceCharge as { kind?: string })?.kind ?? "percent"} onChange={(e) => spec.serviceCharge && set({ serviceCharge: { ...(spec.serviceCharge as object), kind: e.target.value } })}>
              <option value="percent">%</option><option value="rupees">₹</option>
            </select>
          </div>
        </L>
      </fieldset>
    </div>
    </MissingCtx.Provider>
  );
}

const finishBox = "rounded-md border border-neutral-200 bg-neutral-50";
/** Fills the box, so a click anywhere on it ticks the choice. */
const finishLabel = "flex min-h-12 items-center gap-3 px-3 text-base font-medium sm:px-4";

function Toggle({ label, on, onToggle, disabled, hint, field, children }: { label: string; on: boolean; onToggle: () => void; disabled?: boolean; hint?: string; field?: string; children: React.ReactNode }) {
  const missing = useContext(MissingCtx);
  const bad = !!field && !!missing && [...missing.keys()].some((k) => k === field || k.startsWith(`${field}.`));
  return (
    <div className={`${finishBox} ${bad ? "ring-2 ring-red-500" : ""}`} data-missing={bad || undefined}>
      <label className={`${finishLabel} ${disabled ? "text-neutral-500" : "cursor-pointer"}`}><input type="checkbox" className={checkbox} checked={on} disabled={disabled && !on} onChange={onToggle} />{label}</label>
      {hint && <p className="-mt-1 pb-3 pl-11 pr-4 sm:pl-12 text-sm text-neutral-600">{hint}</p>}
      {on && <div className="grid gap-x-3 gap-y-2 px-3 pb-4 sm:grid-cols-2 sm:px-4">{children}</div>}
    </div>
  );
}
/** A number that may stay blank; 0 counts as blank. Keeps the typed text, so "0.5" can be typed from the 0. */
function OptionalNumber({ value, onChange, ...rest }: { value?: number; onChange: (v?: number) => void; min?: number; step?: string; placeholder?: string }) {
  const [text, setText] = useState("");
  const shown = (num(text) || undefined) === value ? text : String(value ?? "");
  return <input {...rest} className={input} type="number" value={shown} onChange={(e) => { setText(e.target.value); onChange(num(e.target.value) || undefined); }} />;
}
function Pick({ value, options, onChange }: { value: string; options: string[]; onChange: (v: string) => void }) {
  return <SearchSelect className={input} value={value} onChange={onChange} options={options.map((x) => ({ value: x, label: x }))} />;
}
function Sides({ value, onChange }: { value: boolean; onChange: (b: boolean) => void }) {
  return (
    <select className={select} value={value ? "both" : "one"} onChange={(e) => onChange(e.target.value === "both")}>
      <option value="one">One side</option><option value="both">Both sides</option>
    </select>
  );
}

/**
 * The words the customer reads under an item. Once a price is calculated the automatic details stand in the box;
 * they are only saved (`customerText`) when edited, so untouched details always follow the choices above.
 */
function DescriptionBox({ item, priced, onChange }: { item: Item; priced: boolean; onChange: (text: string | undefined) => void }) {
  const auto = itemText(item.parts, item.title);
  const value = item.customerText ?? (priced ? auto : "");
  const own = !!item.customerText?.trim();
  return (
    <label className="mb-5 block text-[15px]">
      <span className="font-medium">Description for customer (optional)</span>
      <textarea
        className={`${box} py-2.5`}
        rows={Math.min(10, Math.max(2, value.split("\n").length))}
        maxLength={CUSTOMER_TEXT_MAX}
        placeholder="e.g. A4 brochure, 16 pages, glossy cover"
        value={value}
        onChange={(e) => onChange(e.target.value === auto ? undefined : e.target.value)}
      />
      <span className="mt-1.5 block text-sm text-neutral-600">
        {own
          ? "Your own words are printed on the quotation PDF. Update them if you change the item. To get the automatic details back, clear the box and press Calculate price."
          : value
            ? "Filled in from your choices and printed on the quotation PDF. Edit it to use your own words."
            : `If blank, the PDF shows: ${item.parts.map((p) => customerLines(p.spec, item.title).join(" · ")).filter(Boolean).join(" | ") || "the item name only"}`}
      </span>
      {own && value.length > CUSTOMER_TEXT_MAX && <span className="mt-1 block text-sm text-red-700">Shorten this to {CUSTOMER_TEXT_MAX} characters before saving.</span>}
    </label>
  );
}

export function QuoteBuilder(props: {
  id: string | null;
  /** Editing a finalised quotation: nothing is stored until Finalise replaces it as the next revision. */
  revising?: boolean;
  revision: number;
  version: number;
  options: BuilderOptions;
  customers: Customer[];
  customerLocked: boolean;
  /** Staff without customers.edit cannot add customers from here. */
  canAddCustomer?: boolean;
  /** What finalising costs, shown in the bar; null = this user cannot finalise, so the bar offers "Save draft". */
  finaliseCost: { cost: number; balance: number } | null;
  /** Open with the missing fields outlined (after "Save draft" stored an incomplete new quotation). */
  showMissing?: boolean;
  /** Pre-selected customer for a new quotation (e.g. started from the customer's page). */
  defaultCustomerId?: string;
  /** quotes: the saved price of each part ([item][part]; null when it has none). */
  initial?: { customerId: string | null; items: Item[]; quotes?: (ItemQuote | null)[][]; notes?: string; gstPercent?: number; extraRows?: ExtraRowInput[] };
}) {
  const o = props.options;
  const router = useRouter();
  const [customers, setCustomers] = useState(props.customers);
  const [customerId, setCustomerId] = useState<string | null>(props.initial?.customerId ?? props.defaultCustomerId ?? null);
  const [items, setItems] = useState<Item[]>(
    // A part without the basics (e.g. an old-app item that could not be converted) starts from a fresh form.
    props.initial?.items.map((it) => ({ ...it, parts: it.parts.map((p) => (p.spec?.itemSize && p.spec?.printing ? p : { ...p, spec: emptySpec(o) })) })) ?? [
      { title: "Item 1", parts: [{ label: "Main", spec: emptySpec(o) }] },
    ],
  );
  const [notes, setNotes] = useState(props.initial?.notes ?? "");
  const [gst, setGst] = useState<string>(props.initial?.gstPercent ? String(props.initial.gstPercent) : "");
  const [extraRows, setExtraRows] = useState<ExtraRowForm[]>(() => (props.initial?.extraRows ?? []).map(toFormRow));
  const setRow = (k: number, patch: Parameters<typeof editRow>[1]) => setExtraRows(extraRows.map((r, i) => (i === k ? editRow(r, patch) : r)));
  const extraTotal = rowsAmount(extraRows);
  const [quotes, setQuotes] = useState<PartQuotes>(() => {
    // A saved draft opens with its saved prices (not for a part that had to be reset above).
    const out: PartQuotes = {};
    items.forEach((it, i) =>
      it.parts.forEach((p, j) => {
        const quote = props.initial?.quotes?.[i]?.[j];
        if (quote && p.spec === props.initial?.items[i]?.parts[j]?.spec) out[partKey(i, j)] = { spec: p.spec, quote };
      }),
    );
    return out;
  });
  const [message, setMessage] = useState<{ kind: "error" | "ok" | "warn"; text: string } | null>(
    props.showMissing ? { kind: "warn", text: "Saved as draft. Fill the required fields before finalising." } : null,
  );
  /** The stored draft this form saves to; a new quotation gets one on its first save. */
  const [stored, setStored] = useState({ id: props.id, revision: props.revision, version: props.version });
  /** Finalised, and the page is on its way to the finalised view. */
  const [done, setDone] = useState(false);
  /** Outline missing fields once the user has tried to price, save or finalise (not while they are still typing a new form). */
  const [checked, setChecked] = useState(!!props.showMissing);
  const showMissing = checked;
  const partMissing = useMemo(() => items.map((it) => it.parts.map((p) => missingFields(p.spec))), [items]);
  const missingList = useMemo(() => {
    const out: string[] = customerId ? [] : ["Customer (needed to finalise)"];
    items.forEach((it, i) =>
      it.parts.forEach((p, j) => {
        const m = partMissing[i][j];
        if (m.length) out.push(`${it.title || `Item ${i + 1}`}${it.parts.length > 1 ? ` › ${p.label}` : ""}: ${m.map((f) => f.label).join(", ")}`);
      }),
    );
    return out;
  }, [customerId, items, partMissing]);
  const [pending, start] = useTransition();
  const [newCustomer, setNewCustomer] = useState<{ companyName: string; contactPerson: string; mobile: string } | null>(null);

  const snapshot = { customerId, items, notes, gst, extraRows };
  /** What the user has changed since the page loaded (a saved draft only; a new quotation has nothing saved). */
  // Taken from the raw saved items, so a part the builder had to reset (old-app item) counts as changed.
  const [saved, setSaved] = useState(() => ({ ...snapshot, items: props.initial?.items ?? items }));
  const changes = useMemo(() => (stored.id ? diffDraft(saved, { customerId, items, notes, gst, extraRows }) : []), [stored.id, saved, customerId, items, notes, gst, extraRows]);

  /** The item name follows the main part's product until the user types their own name. */
  const autoTitle = (title: string, it: Item) => /^Item \d+$/.test(title.trim()) || title.trim() === "" || title === it.parts[0]?.spec.product;
  const setPart = (i: number, j: number, spec: Spec) =>
    setItems(
      items.map((it, a) => {
        if (a !== i) return it;
        const title = j === 0 && spec.product && spec.product !== it.parts[0]?.spec.product && autoTitle(it.title, it) ? spec.product : it.title;
        return { ...it, title, parts: it.parts.map((p, b) => (b !== j ? p : { ...p, spec })) };
      }),
    );
  const setPartLabel = (i: number, j: number, label: string) =>
    setItems(items.map((it, a) => (a !== i ? it : { ...it, parts: it.parts.map((p, b) => (b !== j ? p : { ...p, label })) })));
  /** Old app "Next (for outer impression)": another part of the same item, priced separately and added to the item. */
  const addPart = (i: number) =>
    setItems(
      items.map((it, a) => {
        if (a !== i) return it;
        const main = it.parts[0].spec;
        const base = emptySpec(o);
        // Same product, quantity and size as the main part; the user changes paper / printing for the cover.
        // normalize: the default sheet may be too small for the copied size.
        const spec = normalize({ ...base, product: main.product, quantity: main.quantity, itemSize: main.itemSize, pagesInItem: it.parts.length === 1 ? 1 : main.pagesInItem }, o);
        return { ...it, parts: [...it.parts, { label: it.parts.length === 1 ? "Outer / cover" : `Part ${it.parts.length + 1}`, spec }] };
      }),
    );

  const total = useMemo(() => quotedTotal(quotes, items), [quotes, items]);
  /** Same sum as the saved quotation and the PDF: parts + extra rows + GST. */
  const grandTotal = totalsOf(Math.round((total + extraTotal) * 100) / 100, Number(gst) || 0).total;

  function preview(i: number, j: number) {
    setChecked(true);
    // An emptied description box is filled with the automatic details again.
    if (items[i].customerText !== undefined && !items[i].customerText.trim()) setItems(items.map((it, a) => (a === i ? { ...it, customerText: undefined } : it)));
    start(async () => {
      const spec = items[i].parts[j].spec;
      const r = await previewPartAction(spec);
      setQuotes((q) => ({ ...q, [partKey(i, j)]: { spec, quote: r.ok ? r.data! : r.error } }));
    });
  }
  /**
   * Finalise: one click (owner decision 2026-12-23). With fields missing nothing is saved; otherwise the form is
   * stored, because the server finalises the stored quotation. Staff who cannot finalise only save the draft.
   */
  function save() {
    const shown = props.finaliseCost;
    setMessage(null);
    setChecked(true);
    const sent = snapshot;
    const stillMissing = missingList;
    const showFields = () => setTimeout(() => document.querySelector("#missing-fields")?.scrollIntoView({ behavior: "smooth", block: "center" }), 50);
    if (shown && stillMissing.length) {
      setMessage({ kind: "warn", text: `Fill the required fields to finalise (${stillMissing.length} to go).` });
      showFields();
      return;
    }
    const input = { customerId, items, notes: notes || undefined, gstPercent: gst ? Number(gst) : undefined, extraRows: toSavedRows(extraRows) };
    if (props.revising && props.id && shown) {
      // The version this form was opened with, not a refreshed one: someone else's newer edit must not be overwritten.
      const target = { id: props.id, revision: stored.revision, version: stored.version, confirmedCost: shown.cost };
      start(async () => {
        const r = await reviseAction(target, input);
        if (!r.ok) {
          router.refresh(); // show today's cost and balance
          return setMessage({ kind: "error", text: `Not finalised. ${r.error}` });
        }
        setDone(true);
        router.push(`/quotations/${target.id}`);
        router.refresh();
      });
      return;
    }
    start(async () => {
      const r = await saveQuotationAction(stored.id, { revision: stored.revision, version: stored.version }, input);
      if (!r.ok) return setMessage({ kind: "error", text: r.error });
      const { id, revision, version, unpriced } = r.data!;
      setStored({ id, revision, version });
      setSaved(sent);
      if (stillMissing.length) {
        setMessage({ kind: "warn", text: `Saved as draft. Fill the required fields before finalising (${stillMissing.length} to go).` });
        if (props.id) {
          router.refresh();
          showFields();
        } else router.push(`/quotations/${id}?check=1`);
        return;
      }
      if (!shown) {
        setMessage({ kind: "ok", text: "Saved" });
        router.push(`/quotations/${id}`);
        router.refresh();
        return;
      }
      if (props.id) router.refresh(); // the page's other forms (Delete draft) need the new version
      if (unpriced.length) return setMessage({ kind: "error", text: `Not finalised. ${unpriced.slice(0, 3).join("; ")}` });
      // The server refuses if it now costs more than the bar showed.
      const f = await finaliseAction({ id, revision, version, confirmedCost: shown.cost });
      if (!f.ok) {
        router.refresh(); // show today's cost and balance
        return setMessage({ kind: "error", text: `Not finalised. ${f.error}` });
      }
      setDone(true);
      router.push(`/quotations/${id}`);
      router.refresh();
    });
  }
  function addCustomer() {
    if (!newCustomer) return;
    start(async () => {
      const r = await quickAddCustomerAction(newCustomer);
      if (!r.ok) return setMessage({ kind: "error", text: r.error });
      setCustomers([...customers, r.data!]);
      setCustomerId(r.data!.id);
      setNewCustomer(null);
    });
  }

  return (
    <div className="space-y-6">
      {showMissing && missingList.length > 0 && (
        <div role="alert" id="missing-fields" className="rounded-lg border border-red-200 bg-red-50 p-3 text-[15px] text-red-800">
          <p className="font-medium">Fill in or fix these before finalising (required fields are marked <span className="text-red-600">*</span>):</p>
          <ul className="mt-1 list-disc pl-6">{missingList.map((m) => <li key={m}>{m}</li>)}</ul>
        </div>
      )}
      <section className={card}>
        <div className="text-[15px]">
          <span className="font-medium">Customer</span> <span className={showMissing && !customerId ? "text-sm font-medium text-red-700" : "text-sm text-neutral-600"} data-missing={(showMissing && !customerId) || undefined}>(needed to finalise)</span>
          <div className="flex flex-wrap items-start gap-2">
            <div className="min-w-full flex-1 sm:min-w-0">
              <CustomerPicker customers={customers} value={customerId} onChange={setCustomerId} disabled={props.customerLocked} />
            </div>
            {!props.customerLocked && props.canAddCustomer !== false && <button type="button" className={`mt-1.5 ${btn}`} onClick={() => setNewCustomer({ companyName: "", contactPerson: "", mobile: "" })}>New customer</button>}
          </div>
        </div>
        {props.customerLocked && <p className="mt-1 text-sm text-neutral-600">A finalised quotation keeps its customer. Use “Duplicate as new” for another customer.</p>}
        {newCustomer && (
          <div className="mt-3 grid gap-x-4 gap-y-2 sm:grid-cols-2 xl:grid-cols-4">
            <input className={input} placeholder="Company / name" value={newCustomer.companyName} onChange={(e) => setNewCustomer({ ...newCustomer, companyName: e.target.value })} />
            <input className={input} placeholder="Contact person" value={newCustomer.contactPerson} onChange={(e) => setNewCustomer({ ...newCustomer, contactPerson: e.target.value })} />
            <input className={input} placeholder="Mobile" value={newCustomer.mobile} onChange={(e) => setNewCustomer({ ...newCustomer, mobile: e.target.value })} />
            <button type="button" className="mt-1.5 min-h-11 rounded-md bg-neutral-900 px-4 text-base font-medium text-white hover:bg-neutral-800" onClick={addCustomer}>Add</button>
          </div>
        )}
      </section>

      {items.map((item, i) => (
        <section key={i} className={card}>
          <div className="mb-5 flex flex-wrap items-start gap-3">
            <label className="block min-w-[16rem] flex-1 text-[15px] sm:max-w-md">
              <span className="font-medium">Product {items.length > 1 ? i + 1 : ""} / item name</span>
              <input
                className={`${input} font-medium`}
                list={`item-names-${i}`}
                maxLength={120}
                placeholder="e.g. Brochure 12 pages"
                value={item.title}
                onChange={(e) => setItems(items.map((it, a) => (a === i ? { ...it, title: e.target.value } : it)))}
              />
              <datalist id={`item-names-${i}`}>
                {o.products.filter((p) => !p.upcoming).map((p) => <option key={p.name} value={p.name} />)}
              </datalist>
              <span className="mt-1.5 block text-sm text-neutral-600">Pick from the list or type your own; printed on the quotation</span>
            </label>
            {items.length > 1 && <button type="button" className="ml-auto min-h-11 text-[15px] text-red-700 underline sm:mt-7" onClick={() => setItems(items.filter((_, a) => a !== i))}>Remove item</button>}
          </div>
          {item.parts.length > 1 && (
            <p className="mb-3 rounded-md bg-neutral-50 px-3 py-2 text-sm text-neutral-600">
              This item has {item.parts.length} parts (e.g. inner pages and an outer cover printed on different paper). Each part is priced on its own and the quotation shows them as separate rows under this item.
            </p>
          )}
          {item.parts.map((part, j) => {
            const { quote: q, stale } = quoteOf(quotes, partKey(i, j), part.spec);
            return (
              <div key={j} className="mb-6 border-t border-neutral-100 pt-5">
                {item.parts.length > 1 && (
                  <div className="mb-4 flex items-center justify-between gap-3">
                    <label className="flex items-center gap-2 text-base">
                      <span className="shrink-0 font-semibold">Part {j + 1}:</span>
                      <input className={`${input} mt-0`} maxLength={40} list="part-labels" value={part.label} onChange={(e) => setPartLabel(i, j, e.target.value)} aria-label={`Part ${j + 1} name`} />
                    </label>
                    {j > 0 && <button type="button" className="text-[15px] text-red-700 underline" onClick={() => setItems(items.map((it, a) => (a === i ? { ...it, parts: it.parts.filter((_, b) => b !== j) } : it)))}>Remove part</button>}
                  </div>
                )}
                <PartForm spec={part.spec} onChange={(s) => setPart(i, j, s)} o={o} missing={showMissing ? new Map(partMissing[i][j].map((f) => [f.key, f.reason ?? ""])) : null} />
                <div className="mt-5 flex flex-wrap items-start gap-4">
                  <button type="button" disabled={pending} className="min-h-11 rounded-md bg-neutral-900 px-5 text-base font-medium text-white hover:bg-neutral-800 disabled:opacity-60" onClick={() => preview(i, j)}>Calculate price</button>
                  {stale && <p role="status" className="py-2.5 text-[15px] text-amber-700">Something changed. Press Calculate price to update.</p>}
                  {typeof q === "string" && <p role="alert" className="text-[15px] text-red-700">{q}</p>}
                  {q && typeof q !== "string" && (
                    <table className="text-[15px]">
                      <tbody>
                        <tr><td className="pr-4 text-neutral-600">Sheets</td><td>{q.sheets.count} × {q.sheets.size}</td></tr>
                        {q.lines.map((l) => <tr key={l.key}><td className="pr-4">{l.label}</td><td className="text-right">{money(l.amount)}</td></tr>)}
                        {q.serviceCharge > 0 && <tr><td className="pr-4">Service charge</td><td className="text-right">{money(q.serviceCharge)}</td></tr>}
                        <tr className="font-semibold"><td className="pr-4">Part total</td><td className="text-right">{money(q.totalRounded)}</td></tr>
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
            );
          })}
          <DescriptionBox
            item={item}
            priced={item.parts.some((p, j) => typeof quoteOf(quotes, partKey(i, j), p.spec).quote === "object")}
            onChange={(customerText) => setItems(items.map((it, a) => (a === i ? { ...it, customerText } : it)))}
          />
          {item.parts.length < 3 && (
            <button type="button" className="min-h-11 w-full rounded-md border border-dashed border-neutral-400 px-3 py-2 text-[15px] text-neutral-700 hover:bg-neutral-50" onClick={() => addPart(i)}>
              + Next part of this item — e.g. outer impression / cover on different paper
            </button>
          )}
        </section>
      ))}
      <datalist id="part-labels">
        <option value="Main" /><option value="Inner pages" /><option value="Outer / cover" /><option value="Inner pages 2" />
      </datalist>
      <button type="button" className={btn} onClick={() => setItems([...items, { title: `Item ${items.length + 1}`, parts: [{ label: "Main", spec: emptySpec(o) }] }])}>+ Add item</button>

      <section className={card}>
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold">Extra rows</h2>
            <p className="text-sm text-neutral-600">Anything else to charge, e.g. delivery or plate making. Quantity × price; no quantity counts as 1. Printed as its own row.</p>
          </div>
          {extraRows.length < 20 && (
            <button type="button" className={btn} onClick={() => setExtraRows([...extraRows, { description: "", quantity: "", price: "" }])}>+ Add row</button>
          )}
        </div>
        {extraRows.length > 0 && (
          <div className="mt-3 space-y-4 sm:space-y-2">
            {extraRows.map((r, k) => (
              <div key={k} className="grid grid-cols-12 gap-2">
                <input className={`${input} col-span-12 sm:col-span-4`} placeholder="Description" aria-label={`Description, row ${k + 1}`} maxLength={200} value={r.description} onChange={(e) => setRow(k, { description: e.target.value })} />
                <input className={`${input} col-span-6 sm:col-span-3`} type="number" min={1} placeholder="Qty (optional)" aria-label={`Quantity, row ${k + 1}`} value={r.quantity} onChange={(e) => setRow(k, { quantity: e.target.value })} />
                <input className={`${input} col-span-6 sm:col-span-2`} type="number" min={0} step="any" placeholder="Price ₹" aria-label={`Price per unit, row ${k + 1}`} value={r.price} onChange={(e) => setRow(k, { price: e.target.value })} />
                <span className="col-span-10 mt-1.5 self-center text-right text-[15px] font-medium tabular-nums sm:col-span-2">{money(rowAmount(r))}</span>
                <button type="button" className="col-span-2 mt-1.5 min-h-11 text-base text-red-700 sm:col-span-1" aria-label={`Remove row ${k + 1}`} onClick={() => setExtraRows(extraRows.filter((_, i) => i !== k))}>✕</button>
              </div>
            ))}
            <p className="text-right text-[15px] text-neutral-600">Extra rows: <strong>{money(extraTotal)}</strong></p>
          </div>
        )}
      </section>

      <section className={`${card} grid gap-x-4 gap-y-5 sm:grid-cols-4`}>
        <div className="sm:col-span-3">
          <L label="Notes on the quotation">
            <textarea className={`${box} py-2.5`} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </L>
        </div>
        <L label="GST % on the quotation (optional)">
          <input className={input} type="number" min={0} max={100} step="0.01" placeholder="e.g. 18" value={gst} onChange={(e) => setGst(e.target.value)} />
        </L>
      </section>
      <div className="sticky bottom-0 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-t-lg border sm:flex-nowrap border-neutral-200 bg-white px-4 py-3">
        <span className="text-[15px] text-neutral-600">
          Total: <strong className="text-lg text-neutral-900">{money(grandTotal)}</strong>
          {/* For the printer only: the builder is never part of the PDF or the customer share link. */}
          <span className="mt-0.5 hidden text-sm text-neutral-600 sm:block">{CHECK_NOTE}</span>
        </span>
        <div className="flex items-center gap-3">
          {message ? (
            <span role={message.kind === "error" ? "alert" : "status"} className={message.kind === "error" ? "text-[15px] text-red-700" : message.kind === "warn" ? "text-[15px] text-amber-700" : "text-[15px] text-green-700"}>{message.text}</span>
          ) : (
            changes.length > 0 && <span className="text-sm font-medium text-amber-700" title={changes.join("\n")}>Unsaved changes</span>
          )}
          {props.finaliseCost ? (
            <div className="flex shrink-0 flex-col items-end gap-1">
              <button type="button" disabled={pending || done} onClick={save} className="min-h-11 rounded-md bg-green-700 px-6 font-medium text-white disabled:opacity-60">{pending || done ? "Finalising…" : "Finalise"}</button>
              <span className={`whitespace-nowrap text-sm ${props.finaliseCost.cost > props.finaliseCost.balance ? "text-red-700" : "text-neutral-600"}`}>
                {props.finaliseCost.cost ? `Uses ${props.finaliseCost.cost} credit${props.finaliseCost.cost === 1 ? "" : "s"}` : "Free"} · you have {props.finaliseCost.balance}
              </span>
            </div>
          ) : (
            <button type="button" disabled={pending} onClick={save} className="min-h-11 whitespace-nowrap rounded-md bg-neutral-900 px-6 font-medium text-white disabled:opacity-60">{pending ? "Saving…" : "Save draft"}</button>
          )}
        </div>
        {/* Phones: on its own line, so the fixed bar stays low. */}
        <p className="basis-full text-xs text-neutral-600 sm:hidden">{CHECK_NOTE}</p>
      </div>
    </div>
  );
}
