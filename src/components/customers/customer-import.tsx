"use client";

import Link from "next/link";
import { useState } from "react";
import {
  IMPORT_FIELDS, MAX_IMPORT_ROWS, NO_HEADINGS, SheetError, bestSheet, findHeaderRow, guessMapping, headingScore, leftOutXlsx, readSheets, templateXlsx, toImportRows, tooBigToSend,
  type ImportField, type ImportRow, type Mapping, type Sheet,
} from "@/modules/customers/import-sheet";
import type { RowCheck } from "@/modules/customers/import";

type Props = {
  check: (rows: ImportRow[]) => Promise<{ error: string } | { checks: RowCheck[] }>;
  save: (rows: ImportRow[], addAnyway: number[]) => Promise<{ error: string } | { added: number; leftOut: RowCheck[] }>;
};
type Opened = { fileName: string; sheets: Sheet[]; sheet: number; header: number; map: Mapping };

const card = "rounded-lg border border-neutral-200 bg-white p-4";
const primary = "rounded-md bg-neutral-900 px-4 py-2 text-sm text-white disabled:opacity-60";
const secondary = "rounded-md border border-neutral-300 bg-white px-4 py-2 text-sm disabled:opacity-60";
const select = "w-full rounded-md border border-neutral-300 bg-white px-2 py-1.5 text-sm";
const FAILED = "Something went wrong, so nothing was changed on this page. Check your connection and try again.";

function download(name: string, bytes: Uint8Array<ArrayBuffer>) {
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

const TemplateButton = () => <button type="button" className={secondary} onClick={() => download("koteme-customers.xlsx", templateXlsx())}>Download Koteme Excel format</button>;
const plural = (n: number) => `${n.toLocaleString("en-IN")} customer${n === 1 ? "" : "s"}`;

function openSheet(fileName: string, sheets: Sheet[], sheet: number, header = findHeaderRow(sheets[sheet].rows)): Opened {
  const rows = sheets[sheet].rows;
  return { fileName, sheets, sheet, header, map: guessMapping(rows[header] ?? [], rows.slice(header + 1)) };
}

/** Upload → match columns → review → done. The file is read here in the browser; only the matched rows are sent. */
export function CustomerImport({ check, save }: Props) {
  const [file, setFile] = useState<Opened | null>(null);
  const [checks, setChecks] = useState<RowCheck[] | null>(null);
  const [ticked, setTicked] = useState<ReadonlySet<number>>(new Set());
  const [result, setResult] = useState<{ added: number; leftOut: RowCheck[] } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      setError(e instanceof SheetError ? e.message : FAILED);
    } finally {
      setBusy(false);
    }
  };
  const restart = () => {
    setFile(null);
    setChecks(null);
    setResult(null);
    setTicked(new Set());
    setError("");
  };
  const upload = (f: File) =>
    run(async () => {
      const sheets = await readSheets(f.name, await f.arrayBuffer());
      setFile(openSheet(f.name, sheets, bestSheet(sheets)));
    });

  const problem = error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>;

  if (!file) {
    return (
      <div className="space-y-4">
        {problem}
        <section className={`${card} space-y-3`}>
          <label className="block text-sm font-medium" htmlFor="import-file">Your customer list</label>
          <input
            id="import-file"
            type="file"
            accept=".xlsx,.xlsm,.xls,.csv,.txt"
            disabled={busy}
            className="block text-sm"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = ""; // the same file can be chosen again after fixing it
              if (f) void upload(f);
            }}
          />
          <p className="text-xs text-neutral-500">{busy ? "Reading the file…" : `Excel (.xlsx) or CSV, up to 5 MB and ${MAX_IMPORT_ROWS.toLocaleString("en-IN")} customers. Any column names are fine: you match them in the next step.`}</p>
        </section>
        <section className={`${card} flex flex-wrap items-center justify-between gap-3`}>
          <p className="text-sm text-neutral-700">No list yet? Start with our format.</p>
          <TemplateButton />
        </section>
      </div>
    );
  }

  const sheetRows = file.sheets[file.sheet].rows;
  const headings = sheetRows[file.header] ?? [];
  const body = sheetRows.slice(file.header + 1);
  const rows = toImportRows(sheetRows, file.header, file.map);
  const byRow = new Map(rows.map((r) => [r.row, r]));

  if (result) {
    const left = result.leftOut.flatMap((c) => (byRow.has(c.row) ? [{ ...byRow.get(c.row)!, reason: c.reason }] : []));
    return (
      <section className={`${card} space-y-4`}>
        <p role="status" className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">{plural(result.added)} added.</p>
        {left.length > 0 && (
          <div className="space-y-2 text-sm">
            <p>{plural(left.length)} left out. Download them with the reason, fix them in Excel and upload that file.</p>
            <button type="button" className={secondary} onClick={() => download("customers-left-out.xlsx", leftOutXlsx(left))}>Download left out rows</button>
          </div>
        )}
        <div className="flex flex-wrap gap-3">
          <Link href="/customers" className={primary}>See customers</Link>
          <button type="button" className={secondary} onClick={restart}>Import another file</button>
        </div>
      </section>
    );
  }

  if (checks) {
    const of = (s: RowCheck["status"]) => checks.filter((c) => c.status === s);
    const duplicates = of("duplicate");
    const adding = of("ready").length + duplicates.filter((c) => ticked.has(c.row)).length;
    const toggle = (row: number) => setTicked((t) => {
      const next = new Set(t);
      if (!next.delete(row)) next.add(row);
      return next;
    });
    return (
      <fieldset disabled={busy} className="min-w-0 space-y-4">
        {problem}
        <Group title="Ready to add" tone="text-green-800" checks={of("ready")} byRow={byRow} />
        <Group
          title="Possible duplicates"
          tone="text-amber-800"
          note="Left out unless you tick them."
          checks={duplicates}
          byRow={byRow}
          ticked={ticked}
          toggle={toggle}
          toggleAll={() => setTicked(duplicates.every((c) => ticked.has(c.row)) ? new Set() : new Set(duplicates.map((c) => c.row)))}
        />
        <Group title="Problems" tone="text-red-700" note="Left out. You can download them after the import, fix them and upload them again." checks={of("problem")} byRow={byRow} />
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            className={primary}
            disabled={busy || adding === 0}
            onClick={() => run(async () => {
              const r = await save(rows, [...ticked]);
              if ("error" in r) setError(r.error);
              else setResult(r);
            })}
          >
            {busy ? "Adding…" : `Add ${plural(adding)}`}
          </button>
          <button type="button" className={secondary} disabled={busy} onClick={() => { setChecks(null); setError(""); }}>Back to columns</button>
        </div>
      </fieldset>
    );
  }

  const mapped = new Set(Object.values(file.map));
  const heading = (i: number) => headings[i] || `Column ${i + 1}`;
  const width = Math.max(0, ...sheetRows.slice(0, 200).map((r) => r.length));
  const columns = Array.from({ length: width }, (_, i) => i).filter((i) => headings[i] || body.some((r) => r[i]));
  const samples = (i: number) => body.map((r) => r[i]).filter(Boolean).slice(0, 3).join(" · ");
  const missing = IMPORT_FIELDS.filter((f) => file.map[f.key] === null);
  const noName = file.map.companyName === null;
  const ignored = columns.filter((i) => !mapped.has(i));
  const setField = (field: ImportField, value: string) => setFile({ ...file, map: { ...file.map, [field]: value === "" ? null : Number(value) } });

  const above = sheetRows.slice(0, Math.max(0, file.header)).filter((r) => r.some(Boolean)).length;
  const tooMany = rows.length > MAX_IMPORT_ROWS;
  const tooBig = !tooMany && tooBigToSend(rows);
  const unsure = file.header !== NO_HEADINGS && headingScore(headings) === 0;

  // Locked while checking: the answer must belong to the columns on screen.
  return (
    <fieldset disabled={busy} className="min-w-0 space-y-4">
      {problem}
      <section className={`${card} space-y-4`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-medium">Match your columns</h2>
          <button type="button" onClick={restart} className="text-sm underline">Choose another file</button>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {file.sheets.length > 1 && (
            <label className="block text-sm">
              <span className="font-medium">Sheet</span>
              <select className={`mt-1 ${select}`} value={file.sheet} onChange={(e) => setFile(openSheet(file.fileName, file.sheets, Number(e.target.value)))}>
                {file.sheets.map((s, i) => <option key={i} value={i}>{s.name}</option>)}
              </select>
            </label>
          )}
          <label className="block text-sm">
            <span className="font-medium">Column names are in</span>
            <select className={`mt-1 ${select}`} value={file.header} onChange={(e) => setFile(openSheet(file.fileName, file.sheets, file.sheet, Number(e.target.value)))}>
              {sheetRows.slice(0, 20).map((r, i) => (r.some(Boolean) || i === file.header) && <option key={i} value={i}>{`Row ${i + 1}: ${r.filter(Boolean).join(", ").slice(0, 60)}`}</option>)}
              <option value={NO_HEADINGS}>My sheet has no column names</option>
            </select>
          </label>
        </div>
        {unsure && <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">We did not recognise the column names in row {file.header + 1}. If that row is a customer, choose “My sheet has no column names” above.</p>}
        {above > 0 && <p className="text-xs text-neutral-600">{above === 1 ? "1 row" : `${above} rows`} above the column names will not be imported.</p>}
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="text-left text-neutral-600"><tr><th className="py-2 pr-4 font-medium">In Koteme</th><th className="py-2 pr-4 font-medium">In your sheet</th><th className="py-2 font-medium">Example</th></tr></thead>
            <tbody>
              {IMPORT_FIELDS.map((f) => {
                const col = file.map[f.key];
                return (
                  <tr key={f.key} className="border-t border-neutral-100">
                    <td className="py-2 pr-4">{f.label}{f.required && <span className="text-red-700"> *</span>}</td>
                    <td className="min-w-48 py-2 pr-4">
                      <select aria-label={`Your column for ${f.label}`} className={select} value={col ?? ""} onChange={(e) => setField(f.key, e.target.value)}>
                        <option value="">{f.required ? "Choose a column" : "Don't import"}</option>
                        {columns.map((i) => <option key={i} value={i}>{heading(i)}</option>)}
                      </select>
                    </td>
                    <td className="max-w-xs truncate py-2 text-neutral-600">{col === null ? "" : samples(col)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {ignored.length > 0 && <p className="text-xs text-neutral-500">Not imported from your sheet: {ignored.map(heading).join(", ")}.</p>}
      </section>
      {missing.length > 0 && (
        <section className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4 text-sm ${noName ? "border-red-200 bg-red-50 text-red-800" : "border-amber-200 bg-amber-50 text-amber-900"}`}>
          <p className="max-w-xl">
            {noName
              ? "Choose the column with the company or customer name. If your sheet has none, download our format, copy your customers into it and upload it again."
              : `Not matched: ${missing.map((f) => f.label).join(", ")}. You can continue without ${missing.length === 1 ? "it" : "them"}, or add ${missing.length === 1 ? "it" : "them"} to our format and upload it again.`}
          </p>
          <TemplateButton />
        </section>
      )}
      {tooMany && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">This sheet has {plural(rows.length)}. Import at most {MAX_IMPORT_ROWS.toLocaleString("en-IN")} at a time: split the file into parts.</p>}
      {tooBig && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">This list has too much text to import at once. Split the file into two parts and import them one after the other.</p>}
      {!noName && rows.length === 0 && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">There are no customers below the column names.</p>}
      <button
        type="button"
        className={primary}
        disabled={busy || noName || rows.length === 0 || tooMany || tooBig}
        onClick={() => run(async () => {
          const r = await check(rows);
          if ("error" in r) return setError(r.error);
          setTicked(new Set());
          setChecks(r.checks);
        })}
      >
        {busy ? "Checking…" : noName ? "Review customers" : `Review ${plural(rows.length)}`}
      </button>
    </fieldset>
  );
}

function Group({ title, tone, note, checks, byRow, ticked, toggle, toggleAll }: {
  title: string; tone: string; note?: string; checks: RowCheck[]; byRow: Map<number, ImportRow>;
  ticked?: ReadonlySet<number>; toggle?: (row: number) => void; toggleAll?: () => void;
}) {
  if (!checks.length) return null;
  const reasons = checks.some((c) => c.reason);
  return (
    <section className={card}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className={`font-medium ${tone}`}>{title} ({checks.length.toLocaleString("en-IN")})</h2>
        {toggleAll && <button type="button" onClick={toggleAll} className="text-sm underline">{checks.every((c) => ticked?.has(c.row)) ? "Untick all" : "Tick all"}</button>}
      </div>
      {note && <p className="text-xs text-neutral-600">{note}</p>}
      <div className="mt-3 max-h-80 overflow-auto">
        <table className="min-w-full text-sm">
          <thead className="sticky top-0 bg-white text-left text-neutral-600">
            <tr>{toggle && <th className="py-1.5 pr-3 font-medium">Add</th>}{["Row", "Name", "Contact", "Mobile", ...(reasons ? ["Why"] : ["Email"])].map((h) => <th key={h} className="py-1.5 pr-3 font-medium">{h}</th>)}</tr>
          </thead>
          <tbody>
            {checks.map((c) => {
              const r = byRow.get(c.row);
              return (
                <tr key={c.row} className="border-t border-neutral-100 align-top">
                  {toggle && <td className="py-1.5 pr-3"><input type="checkbox" className="h-4 w-4" checked={ticked?.has(c.row) ?? false} onChange={() => toggle(c.row)} aria-label={`Add row ${c.row}, ${r?.companyName ?? ""}`} /></td>}
                  <td className="py-1.5 pr-3 tabular-nums text-neutral-500">{c.row}</td>
                  <td className="py-1.5 pr-3">{r?.companyName || "—"}</td>
                  <td className="py-1.5 pr-3">{r?.contactPerson || "—"}</td>
                  <td className="py-1.5 pr-3">{r?.mobile || "—"}</td>
                  <td className="py-1.5 pr-3">{reasons ? c.reason : r?.email || "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
