import { csvRows } from "@/lib/csv";
import { buildXlsx } from "@/lib/xlsx";

/**
 * Bulk customer import, browser side: reads the person's own Excel or CSV file, finds the headings and
 * matches them to Koteme's fields. The file never leaves the browser; only the matched rows are sent to
 * the server, which checks everything again (import.ts).
 */

export const MAX_IMPORT_ROWS = 2000;
export const MAX_FILE_BYTES = 5_000_000;
/** Longer than any field allows, so an over-long value still reaches the server's "too long" check. */
const MAX_CELL = 400;

export const IMPORT_FIELDS = [
  { key: "companyName", label: "Company / customer name", required: true },
  { key: "contactPerson", label: "Contact person", required: false },
  { key: "mobile", label: "Mobile", required: false },
  { key: "taxNumber", label: "GST / TAX no", required: false },
  { key: "email", label: "Email", required: false },
  { key: "address", label: "Address", required: false },
] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number]["key"];
/** Column index for each field, or null: not in the file / do not import. */
export type Mapping = Record<ImportField, number | null>;
/** `row` is the row number in the person's own file. */
export type ImportRow = { row: number } & Record<ImportField, string>;
export type Sheet = { name: string; rows: string[][] };

export class SheetError extends Error {}

const NO_MAPPING: Mapping = { companyName: null, contactPerson: null, mobile: null, taxNumber: null, email: null, address: null };

// ---------------------------------------------------------------- reading the file

export function cellText(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  // Koteme's own CSV export puts ' before + = - @ (formula protection): take it off again.
  return String(v).trim().replace(/^'(?=[=+\-@])/, "").slice(0, MAX_CELL);
}

function decodeCsv(bytes: ArrayBuffer): string {
  const b = new Uint8Array(bytes);
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes); // Excel "Unicode Text"
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes); // Excel "CSV" on Windows
  }
}

/**
 * Excel writes ; in some regions, and tabs for "Unicode Text". Commas inside addresses must not win, so
 * the separator that gives recognisable headings comes first, then the one found on most lines.
 */
function delimiterOf(text: string): string {
  const lines = text.split(/\r?\n/).filter((l) => l.trim()).slice(0, 20);
  const rank = (d: string) => Math.max(0, ...csvRows(lines.join("\n"), d).map(headingScore)) * 100 + lines.filter((l) => l.includes(d)).length;
  return [",", ";", "\t"].map((d) => [d, rank(d)] as const).sort((x, y) => y[1] - x[1])[0][0];
}

export async function readSheets(fileName: string, bytes: ArrayBuffer): Promise<Sheet[]> {
  if (bytes.byteLength > MAX_FILE_BYTES) throw new SheetError("The file is too large (5 MB max).");
  const ext = fileName.toLowerCase().split(".").pop();
  if (ext === "xls") throw new SheetError("This is an old Excel file (.xls). Open it in Excel, choose File → Save As → Excel Workbook (.xlsx), and upload that one.");
  let sheets: Sheet[];
  if (ext === "xlsx" || ext === "xlsm") {
    // Loaded only when needed: most visits to the app never open an Excel file.
    const { default: readXlsx } = await import("read-excel-file/universal-single-thread");
    try {
      sheets = (await readXlsx(bytes)).map((s) => ({ name: s.sheet, rows: s.data.map((r) => r.map(cellText)) }));
    } catch {
      throw new SheetError("This Excel file could not be read. If it has a password, remove it, save the file again and retry.");
    }
  } else if (ext === "csv" || ext === "txt") {
    const text = decodeCsv(bytes);
    sheets = [{ name: fileName, rows: csvRows(text, delimiterOf(text)).map((r) => r.map(cellText)) }];
  } else throw new SheetError("Choose an Excel (.xlsx) or CSV file.");
  sheets = sheets.filter((s) => s.rows.some((r) => r.some(Boolean)));
  if (!sheets.length) throw new SheetError("The file is empty.");
  return sheets;
}

// ---------------------------------------------------------------- matching the headings

const norm = (h: string) => h.toLowerCase().replace(/[^\p{L}\p{M}\p{N}%]+/gu, " ").trim();

const WHATSAPP = /whats ?app|^wa( (no|number))?$|व्हाट्सएप/;

/** Tried in this order; within a field, an earlier name wins. A column is used once. */
const NAMES: [ImportField, RegExp[]][] = [
  // Not "GST %" or "GST amount".
  ["taxNumber", [/gst ?in/, /^(gst|tax|vat|tin|pan)( tax)?( (no|num|number|id))?$/, /(gst|tax|vat).* (no|num|number)$/, /जीएसटी/]],
  ["email", [/e ?mail/, /^mail( id)?$/, /ईमेल/]],
  ["address", [/^(full |billing |office |postal )?address$/, /address/, /पता/]],
  ["mobile", [/mobile/, /^mob( |$)/, /^(tele)?phone/, /phone|^cell( |$)|^ph( |$)/, /^contact (no|num|number|nos)$/, /^(tel|number)$/, /मोबाइल|फोन/, WHATSAPP]],
  ["contactPerson", [/contact (person|name)/, /^(person|owner|proprietor|attn|attention)( name)?$/, /^contact$/]],
  ["companyName", [/^(company|firm|business|party|customer|client|dealer|shop|organi[sz]ation)( name)?$/, /(company|firm|business|party|customer|client|dealer|shop).*name/, /^name of (the )?(company|firm|business|party|customer|client|dealer|shop)$/, /^(full )?name$/, /नाम|ग्राहक/]],
];

const looksLikePhone = (v: string) => v.replace(/\D/g, "").length >= 8 && !/\p{L}/u.test(v);

export function guessMapping(headings: string[], body: string[][] = []): Mapping {
  const names = headings.map(norm);
  const map: Mapping = { ...NO_MAPPING };
  const used = new Set<number>();
  const take = (field: ImportField, i: number) => {
    map[field] = i;
    used.add(i);
  };
  for (const [field, patterns] of NAMES) {
    for (const p of patterns) {
      const i = names.findIndex((n, k) => !used.has(k) && p.test(n));
      if (i < 0) continue;
      take(field, i);
      break;
    }
  }
  const wa = names.findIndex((n) => WHATSAPP.test(n));
  // "Contact" can be a person or a number: look at what is in the column.
  const c = map.contactPerson;
  if (c !== null && (map.mobile === null || map.mobile === wa)) {
    const filled = body.map((r) => r[c] ?? "").filter(Boolean).slice(0, 50);
    if (filled.length && filled.filter(looksLikePhone).length > filled.length / 2) {
      map.mobile = c;
      map.contactPerson = null;
    }
  }
  // Koteme sends WhatsApp to the mobile, so a WhatsApp column beats a "Phone" column of landlines or gaps.
  const mobiles = (i: number) => body.filter((r) => /^(0|91|0091)?[6-9]\d{9}$/.test((r[i] ?? "").replace(/\D/g, ""))).length;
  if (wa >= 0 && map.mobile !== null && mobiles(wa) > mobiles(map.mobile)) map.mobile = wa;
  // "Company" and "Name" side by side: the second one is the person.
  if (map.companyName !== null && map.contactPerson === null) {
    const i = names.findIndex((n, k) => !used.has(k) && /^(customer |client |full )?name$/.test(n));
    if (i >= 0) map.contactPerson = i;
  }
  return map;
}

/** How many of our fields the cells of this row name. */
export const headingScore = (row: string[]) => new Set(Object.values(guessMapping(row)).filter((v) => v !== null)).size;

/** "The sheet has no column names": every row is a customer. */
export const NO_HEADINGS = -1;

/**
 * Index of the headings row: sheets often start with a title. One match is not enough to skip rows above
 * it (a customer called "Verma Mobiles" looks like a mobile heading), so then the first real table row wins.
 */
export function findHeaderRow(rows: string[][]): number {
  const top = rows.slice(0, 20);
  const scores = top.map(headingScore);
  const best = Math.max(0, ...scores);
  if (best >= 2) return scores.indexOf(best);
  const table = top.findIndex((r) => r.filter(Boolean).length >= 2);
  if (table >= 0) return table;
  return best === 1 ? scores.indexOf(1) : Math.max(0, rows.findIndex((r) => r.some(Boolean)));
}

/** The sheet that looks most like a customer list. */
export function bestSheet(sheets: Sheet[]): number {
  const scores = sheets.map((s) => Math.max(0, ...s.rows.slice(0, 20).map(headingScore)));
  return scores.indexOf(Math.max(...scores));
}

export function toImportRows(rows: string[][], headerRow: number, map: Mapping): ImportRow[] {
  const out: ImportRow[] = [];
  rows.forEach((r, i) => {
    if (i <= headerRow) return;
    const get = (f: ImportField) => (map[f] === null ? "" : (r[map[f]] ?? ""));
    const row: ImportRow = { row: i + 1, companyName: get("companyName"), contactPerson: get("contactPerson"), mobile: get("mobile"), taxNumber: get("taxNumber"), email: get("email"), address: get("address") };
    if (IMPORT_FIELDS.some((f) => row[f.key] !== "")) out.push(row);
  });
  return out;
}

/** The server takes at most 2 MB per request (next.config.mjs). The rest is room for the ticked rows. */
export const MAX_SEND_BYTES = 1_900_000;
/** Long addresses reach this before the row limit does, mostly in Hindi: 3 bytes a letter. */
export const tooBigToSend = (rows: ImportRow[]) => new TextEncoder().encode(JSON.stringify(rows)).length > MAX_SEND_BYTES;

// ---------------------------------------------------------------- Excel files to download

const WIDTHS = [32, 24, 18, 18, 28, 44];
const HEADINGS = IMPORT_FIELDS.map((f) => f.label);

/** Koteme's own format: an empty sheet to fill, and a second sheet that explains the columns. */
export function templateXlsx() {
  return buildXlsx([
    { name: "Customers", rows: [HEADINGS], widths: WIDTHS },
    {
      name: "How to fill",
      widths: [28, 12, 60],
      rows: [
        ["Column", "Needed?", "What to write"],
        ["Company / customer name", "Yes", "Sharma Traders"],
        ["Contact person", "No", "Ravi Sharma"],
        ["Mobile", "No", "One number only, also used for WhatsApp: 9876543210 or +91 98765 43210"],
        ["GST / TAX no", "No", "27ABCDE1234F1Z5"],
        ["Email", "No", "name@company.com"],
        ["Address", "No", "Shop, street, city, state and PIN code in one cell"],
        ["", "", `One customer per row, at most ${MAX_IMPORT_ROWS} rows. Fill the "Customers" sheet, save, and upload it in Koteme.`],
      ],
    },
  ]);
}

/** The rows that were not imported, in Koteme's format with the reason, ready to fix and upload again. */
export function leftOutXlsx(rows: (ImportRow & { reason: string })[]) {
  return buildXlsx([{ name: "Customers", widths: [...WIDTHS, 50], rows: [[...HEADINGS, "Why it was left out"], ...rows.map((r) => [...IMPORT_FIELDS.map((f) => r[f.key]), r.reason])] }]);
}
