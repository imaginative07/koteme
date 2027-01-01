import { z } from "zod";
import { plainText } from "@/lib/text";
import { PRICE_TABLES as LEGACY_PRICE_TABLES } from "./registry.generated";

/**
 * Field kinds:
 * - text: string (legacy varchar)
 * - int: whole number (legacy int)
 * - flag: small whole number 0-9 used as a code/switch (legacy int(1), e.g. paper_type 1 = regular, 2 = special)
 * - money / decimal: decimal number kept as a STRING ("85.00") so no float rounding ever touches prices
 */
export type FieldKind = "text" | "int" | "flag" | "money" | "decimal";

export type PriceFieldDef = {
  key: string;
  label: string;
  kind: FieldKind;
  maxLength?: number;
  scale?: number;
  /** NOT NULL in the legacy schema: a row (global, override or private) can never leave it blank. */
  required?: boolean;
  /** Dropdown in the form. Code fields: what each number means (`short` in the table). Text fields: the only values allowed. */
  choices?: readonly { value: number | string; label: string; short?: string }[];
  /** One-line explanation under the field. */
  hint?: string;
  /** Not shown anywhere (column the old app stored but never used); its value is kept as is. */
  hidden?: boolean;
};

export type PriceTableDef = {
  title: string;
  category: "Paper" | "Printing" | "Finishing" | "Catalogue";
  /** Fields that identify a row; a unit row with the same key OVERRIDES the global row. [] = one row per owner. */
  keyFields: readonly string[];
  fields: readonly PriceFieldDef[];
  /** What this list is for, in plain words (shown above the table). */
  description?: string;
};

const pastingFields = LEGACY_PRICE_TABLES.pasting.fields;

/**
 * Price lists added in the new app (owner 2026-12-19, thermal lamination, foiling and plotter cutting 2026-12-22). Not in the legacy schema, so the legacy import
 * and comparison scripts use LEGACY_PRICE_TABLE_KEYS and skip these.
 */
const NEW_PRICE_TABLES = {
  thermal_lamination_prices: { title: "Thermal lamination", category: "Finishing", keyFields: ["lamination_type"], fields: LEGACY_PRICE_TABLES.lamination_prices.fields },
  foiling_prices: {
    title: "Foiling",
    category: "Finishing",
    keyFields: ["foil_type"],
    fields: [
      { key: "foil_type", label: "Foiling type", kind: "text", maxLength: 50, required: true, choices: [{ value: "Regular", label: "Regular" }, { value: "Digital", label: "Digital" }] },
      { key: "min_price", label: "Min price", kind: "money", scale: 2, required: true },
      { key: "price_per_inch", label: "Price per 100 sq inch", kind: "money", scale: 2, required: true },
    ],
  },
  plotter_cutting: {
    title: "Plotter / Shape cutting",
    category: "Finishing",
    keyFields: ["material", "size"],
    fields: [
      { key: "size", label: "Size", kind: "text", maxLength: 20, required: true, hint: "Sheet size put on the plotter, in inches, e.g. 13X19." },
      { key: "material", label: "Material", kind: "text", maxLength: 50, required: true, choices: [{ value: "Card", label: "Card" }, { value: "Sticker", label: "Sticker" }] },
      { key: "sheet_width", label: "Printable width (in)", kind: "decimal", scale: 2, required: true, hint: "Usable width after margins. Used to work out how many items fit on one sheet." },
      { key: "sheet_height", label: "Printable height (in)", kind: "decimal", scale: 2, required: true, hint: "Usable height after margins." },
      { key: "sheet_qty", label: "Small run up to (sheets)", kind: "int", required: true, hint: "Up to this many sheets the small run price applies, above it the bulk price." },
      { key: "small_price", label: "Price per sheet, small run", kind: "money", scale: 2, required: true },
      { key: "bulk_price", label: "Price per sheet, bulk", kind: "money", scale: 2, required: true },
    ],
  },
  paper_bag_pasting: { title: "Paper bag pasting", category: "Finishing", keyFields: ["card_quality"], fields: pastingFields },
  paper_bag_rope: {
    title: "Paper bag rope",
    category: "Finishing",
    keyFields: ["rope_type"],
    fields: [
      { key: "rope_type", label: "Rope type", kind: "text", maxLength: 100, required: true },
      { key: "price_per_bag", label: "Price per bag ₹", kind: "money", scale: 2, required: true },
      { key: "min_price", label: "Min price ₹", kind: "money", scale: 2, required: true },
    ],
  },
} satisfies Record<string, PriceTableDef>;

export const PRICE_TABLES = { ...LEGACY_PRICE_TABLES, ...NEW_PRICE_TABLES };
export type PriceTableKey = keyof typeof PRICE_TABLES;
export const PRICE_TABLE_KEYS = Object.keys(PRICE_TABLES) as PriceTableKey[];
/** Tables that exist in the legacy database (import / compare scripts read only these). */
export const LEGACY_PRICE_TABLE_KEYS = Object.keys(LEGACY_PRICE_TABLES) as PriceTableKey[];
export const CATEGORIES = ["Paper", "Printing", "Finishing", "Catalogue"] as const;

export function isPriceTable(value: string): value is PriceTableKey {
  return Object.prototype.hasOwnProperty.call(PRICE_TABLES, value);
}

/**
 * Lists switched off for now (owner 2026-12-22: paper bag rope). Hidden from the superadmin and unit price
 * screens and not offered on new quotations; rows stay in the database and saved quotations still price.
 * Remove a key here to bring its list back.
 */
const HIDDEN_PRICE_TABLES: readonly PriceTableKey[] = ["paper_bag_rope"];
export const VISIBLE_PRICE_TABLE_KEYS = PRICE_TABLE_KEYS.filter((t) => !HIDDEN_PRICE_TABLES.includes(t));

/** A known list that the price screens may open and save. */
export function isVisiblePriceTable(value: string): value is PriceTableKey {
  return isPriceTable(value) && !HIDDEN_PRICE_TABLES.includes(value);
}

/**
 * Plain-language meaning of the legacy code (flag) columns, traced in the old code
 * (finalise_script.php SelectPaperType, Estimate.php, product dropdown). Kept here because
 * registry.generated.ts is generated from the legacy schema.
 */
const FIELD_INFO: Record<string, Record<string, Pick<PriceFieldDef, "label" | "choices" | "hint" | "hidden">>> = {
  sheet: {
    sheet_size: { label: "Sheet size", hint: "As the paper is sold, in inches, e.g. 23X36." },
    sheet_width: { label: "Printable width (in)", hint: "Usable width after margins. Used to work out how many items fit on one sheet." },
    sheet_height: { label: "Printable height (in)", hint: "Usable height after margins." },
    sheet_area: { label: "Area for lamination", hint: "Sheet size width × height × 645.16 (square mm). Lamination is priced from this." },
    paper_type: {
      label: "Papers offered",
      choices: [
        { value: 1, label: "Regular papers — priced per kg (Art paper, Maplitho, Duplex…)", short: "Regular (per kg)" },
        { value: 2, label: "Special papers — priced per sheet (textured / branded papers)", short: "Special (per sheet)" },
        { value: 0, label: "Not set — treated as regular papers", short: "Not set (regular)" },
      ],
      hint: "When this sheet is picked in a quotation, this decides which list of papers you can choose from.",
    },
    status: { label: "Status", hidden: true },
  },
  product: {
    page_status: { label: "Has pages", choices: [{ value: 1, label: "Yes — ask for number of pages", short: "Yes" }, { value: 0, label: "No", short: "No" }], hint: "Shows the “Pages per item” box (and allows binding)." },
    binding_status: { label: "Binding status", hidden: true },
    upcoming: { label: "Availability", choices: [{ value: 1, label: "Available", short: "Available" }, { value: 0, label: "Coming soon (cannot be chosen)", short: "Coming soon" }] },
  },
  printing_types: {
    printing_val: { label: "Printing kind", choices: [{ value: 1, label: "Digital" }, { value: 2, label: "Offset — regular" }, { value: 4, label: "Offset — metpet" }] },
  },
  digital_printing: {
    use_main_sheet: { label: "Use main sheet", hidden: true },
  },
  paper_gsm: {
    // Since the per-kg formula (Nov 2024) neither app prices regular paper from this column.
    gsm_price: { label: "Old per-sheet price", hidden: true },
    sheet_id: { label: "Sheet id", hidden: true },
    no_of_sheets: { label: "No of sheets", hidden: true },
  },
  special_paper: {
    gsm_price: { label: "Price per sheet ₹" },
    sheet_id: { label: "Sheet id", hidden: true },
    no_of_sheets: { label: "No of sheets", hidden: true },
  },
  gsm_prices: { paper_price_per_kg: { label: "Price per kg ₹" } },
  specialeffect_prices: { specialeffect_type: { label: "UV print type" } },
};

/** Clearer names than the legacy-derived ones where they misled. */
const TABLE_TITLE: Record<string, string> = {
  paper_gsm: "Regular paper thicknesses (GSM)",
  special_paper: "Special paper (price per sheet)",
  gsm_prices: "Regular paper price per kg",
  pasting: "Envelope pasting",
  specialeffect_prices: "UV Print",
};

const TABLE_INFO: Record<string, string> = {
  sheet:
    "The big paper sheets you buy and print on (parent sheets). The quotation form lists the ones the item fits on and how many are needed; “Papers offered” decides which papers appear for each sheet.",
  paper_gsm: "The thickness choices (GSM) offered for each regular paper on each sheet size. No price here — regular paper is priced from “Regular paper price per kg”.",
  special_paper: "The price of special papers: one price per sheet, for each thickness and sheet size. Paper cost = this price × sheets needed.",
  offsetprices: "Offset printing price for a press sheet size and number of colours, for the first slab of impressions; “price difference” is added for each further slab.",
  offset_metpet: "Offset printing price on metpet, by press sheet size.",
  digital_printing: "Digital printing price per sheet, for small runs (min qty) and bulk, one side or both sides.",
  lamination_prices: "Normal lamination price per square inch of sheet, with a minimum charge. Thermal lamination has its own list.",
  thermal_lamination_prices:
    "Thermal lamination price per square inch of sheet, with a minimum charge. Use the same type name as in the Lamination list (e.g. Matt Lamination). A type with no thermal price here is charged at its normal lamination price.",
  coating_prices: "Coating price per square inch, with a minimum charge, by size.",
  specialeffect_prices:
    "UV print (spot UV, sand UV…) price per square inch, with a minimum charge. Foiling has its own list.",
  foiling_prices:
    "One price per foiling type. Price = foil width × height (inches) × rate × quantity ÷ 100, never below the minimum. Example: 4 × 3 inch, 50,000 pieces at 0.72 = ₹4,320.",
  plotter_cutting:
    "Plotter / shape cutting price per sheet, by size and material (Card or Sticker), for small runs and bulk. Calculated like Digital printing: sheets needed × price per sheet. The quotation form offers the sizes and materials listed here.",
  binding: "Binding, impose and folding prices by size (small / medium / large), with separate prices above 1,000 copies.",
  binding_price: "Binding price by size and number of pages, with a minimum charge.",
  pasting: "Envelope pasting prices by card quality and size, with minimum charges.",
  box_pasting: "Box (side) pasting prices by card quality and size, with minimum charges.",
  paper_bag_pasting:
    "Paper bag pasting prices by card quality and size: below the min qty, the min price for the size; above it, the size price per 1,000 bags.",
  paper_bag_rope: "Rope for paper bags: price per bag, with a minimum charge. Offered in the quotation form only when Pasting is Paper bag.",
  size: "Standard item sizes as a fraction of a sheet, e.g. 1/16 = 16 pieces from one sheet.",
  product: "Products offered in the quotation form.",
};

export function getTable(key: string): PriceTableDef {
  if (!isPriceTable(key)) throw new Error(`Unknown price table: ${key}`);
  const base = PRICE_TABLES[key] as PriceTableDef;
  const def = { ...base, title: TABLE_TITLE[key] ?? base.title, description: TABLE_INFO[key] };
  const info = FIELD_INFO[key];
  if (!info) return def;
  return { ...def, fields: def.fields.map((f) => (info[f.key] ? { ...f, ...info[f.key] } : f)) };
}

/** Words for a code value ("1" → "Regular paper (priced per kg)"); the value itself when unknown. */
export function displayValue(field: PriceFieldDef, v: string | number | null | undefined): string {
  if (v === null || v === undefined || v === "") return "—";
  const c = field.choices?.find((x) => String(x.value) === String(v));
  return c ? (c.short ?? c.label) : String(v);
}

export type PriceData = Record<string, string | number | null>;

function fieldSchema(field: PriceFieldDef, required: boolean) {
  const empty = (v: unknown) => v === undefined || v === null || (typeof v === "string" && v.trim() === "");
  let schema: z.ZodType<string | number>;
  switch (field.kind) {
    case "text":
      // Names are plain text: HTML pasted from elsewhere (or left by the old app) is removed.
      schema = z.string().transform(plainText).pipe(z.string().min(1, `${field.label} is required`).max(field.maxLength ?? 191, `${field.label} is too long`));
      if (field.choices) {
        const allowed = field.choices.map((c) => String(c.value));
        schema = schema.refine((v) => allowed.includes(String(v)), `${field.label} must be ${allowed.join(" or ")}`);
      }
      break;
    case "int":
      schema = z.coerce.number({ error: `${field.label} must be a whole number` }).int(`${field.label} must be a whole number`).min(-1_000_000).max(1_000_000_000);
      break;
    case "flag":
      schema = z.coerce.number({ error: `${field.label} must be a number 0-9` }).int().min(0, `${field.label} must be 0-9`).max(9, `${field.label} must be 0-9`);
      break;
    case "money":
    case "decimal": {
      const scale = field.scale ?? 2;
      const re = scale > 0 ? new RegExp(`^-?\\d{1,10}(\\.\\d{1,${scale}})?$`) : /^-?\d{1,10}$/;
      schema = z
        .union([z.string(), z.number()])
        .transform((v) => String(v).trim())
        .refine((v) => re.test(v), `${field.label} must be a number with at most ${scale} decimals`)
        .refine((v) => field.kind !== "money" || !v.startsWith("-"), `${field.label} cannot be negative`) as unknown as z.ZodType<string>;
      break;
    }
  }
  if (required) {
    return z
      .unknown()
      .transform((v, ctx) => {
        if (empty(v)) {
          ctx.addIssue({ code: "custom", message: `${field.label} is required` });
          return z.NEVER;
        }
        return v;
      })
      .pipe(schema);
  }
  return z.preprocess((v) => (empty(v) ? null : v), schema.nullable());
}

const schemaCache = new Map<string, z.ZodType<PriceData>>();

/** Strict per-table schema: only known fields, key fields required, others optional (null). */
export function tableSchema(table: PriceTableKey): z.ZodType<PriceData> {
  const cached = schemaCache.get(table);
  if (cached) return cached;
  const def = getTable(table);
  const shape: Record<string, z.ZodTypeAny> = {};
  for (const f of def.fields) shape[f.key] = fieldSchema(f, Boolean(f.required) || def.keyFields.includes(f.key));
  const schema = z.object(shape).strict() as unknown as z.ZodType<PriceData>;
  schemaCache.set(table, schema);
  return schema;
}

/** Validation messages by field key, so a form can show each one next to its field. */
export type PriceFieldErrors = Record<string, string>;

export function parsePriceData(table: PriceTableKey, input: unknown): { ok: true; data: PriceData } | { ok: false; error: string; fieldErrors: PriceFieldErrors } {
  const result = tableSchema(table).safeParse(input);
  if (result.success) return { ok: true, data: result.data };
  const fieldErrors: PriceFieldErrors = {};
  for (const issue of result.error.issues) {
    const key = issue.path[0];
    if (typeof key === "string") fieldErrors[key] ??= issue.message;
  }
  return { ok: false, error: result.error.issues[0]?.message ?? "Invalid price data", fieldErrors };
}

/** The size of a foiling row saved when that list was priced per sheet size (before 2027-01-01), else "". */
export const oldFoilSize = (table: string, data: Record<string, unknown>) => (table === "foiling_prices" ? String(data.size ?? "") : "");

/** Normalised identity of a row: key field values, trimmed + lower-cased, joined by "|". "" for one-row tables. */
export function naturalKeyOf(table: PriceTableKey, data: PriceData): string {
  const def = getTable(table);
  const key = def.keyFields.map((k) => String(data[k] ?? "").trim().toLowerCase().replace(/\s+/g, " ")).join("|");
  if (key.length > 191) throw new Error("Key fields are too long");
  return key;
}
