"use client";

import { useMemo, useState, useTransition } from "react";
import type { PriceFieldDef } from "@/modules/price-masters/registry";

export type InlineResult = { ok: true } | { ok: false; error: string };

/**
 * One row of a price list.
 * - standard: the platform's price the unit has not changed (saving creates the unit's own price)
 * - yours: the unit's own price for a standard row (can go back to standard)
 * - added: a row only this unit has
 * - global: a platform row (superadmin screen)
 */
export type EditorRow = {
  id: string;
  kind: "standard" | "yours" | "added" | "global";
  data: Record<string, string | number | null>;
  /** Display text per field (choices shown as their short label). */
  display: Record<string, string>;
  /** Row id to update; absent when saving creates a new row (customising a standard row). */
  saveId?: string;
  lockedKeys: string[];
  standardText?: string;
  standardChanged?: boolean;
  canEdit: boolean;
  /** No Edit button; the row can still be removed. */
  readOnly?: boolean;
  removeLabel?: string;
  removeConfirm?: string;
};

type Props = {
  table: string;
  fields: readonly PriceFieldDef[];
  rows: EditorRow[];
  saveAction: (form: FormData) => Promise<InlineResult>;
  removeAction: (form: FormData) => Promise<InlineResult>;
  savedMessage: string;
  removedMessage: string;
  showFilter?: boolean;
  /** Row button text (unit screens: "Change price"; superadmin global prices: "Edit"). */
  editLabel?: string;
};

const BADGES = {
  standard: { label: "Standard", cls: "bg-neutral-100 text-neutral-700" },
  yours: { label: "Your price", cls: "bg-blue-50 text-blue-800" },
  added: { label: "Added by you", cls: "bg-green-50 text-green-800" },
  global: null,
} as const;

/** Price list with in-place editing: Change price (or Edit) → edit the row → Save / Cancel (no page changes). */
export function PriceEditor({ table, fields: all, rows, saveAction, removeAction, savedMessage, removedMessage, showFilter, editLabel = "Change price" }: Props) {
  const fields = useMemo(() => all.filter((f) => !f.hidden), [all]);
  const [query, setQuery] = useState("");
  const [only, setOnly] = useState<"all" | "yours">("all");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (only === "yours" && r.kind !== "yours" && r.kind !== "added") return false;
      if (!q) return true;
      return fields.some((f) => (r.display[f.key] ?? "").toLowerCase().includes(q));
    });
  }, [rows, query, only, fields]);

  const startEdit = (r: EditorRow) => {
    setEditingId(r.id);
    setConfirmId(null);
    setError(null);
    setFlash(null);
    // A blank choice field starts on its first option (what the select shows), so what is saved matches what is seen.
    setDraft(Object.fromEntries(all.map((f) => [f.key, String(r.data[f.key] ?? (f.hidden ? 0 : f.choices?.[0]?.value ?? ""))])));
  };

  const run = (action: (form: FormData) => Promise<InlineResult>, form: FormData, done: string) => {
    startTransition(async () => {
      const result = await action(form);
      if (result.ok) {
        setEditingId(null);
        setConfirmId(null);
        setError(null);
        setFlash(done);
      } else setError(result.error);
    });
  };

  const save = (r: EditorRow) => {
    const form = new FormData();
    form.set("table", table);
    if (r.saveId) form.set("id", r.saveId);
    for (const f of all) form.set(`f.${f.key}`, draft[f.key] ?? "");
    run(saveAction, form, savedMessage);
  };

  const remove = (r: EditorRow) => {
    const form = new FormData();
    form.set("table", table);
    form.set("id", r.id);
    run(removeAction, form, removedMessage);
  };

  if (rows.length === 0) return <p className="text-neutral-600">No rows yet.</p>;

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search this list"
          aria-label="Search this list"
          className="w-full max-w-xs rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm"
        />
        {showFilter && (
          <div role="group" aria-label="Show" className="flex overflow-hidden rounded-md border border-neutral-300 text-sm">
            {([["all", "All prices"], ["yours", "Only my changes"]] as const).map(([k, label]) => (
              <button key={k} type="button" aria-pressed={only === k} onClick={() => setOnly(k)} className={`px-3 py-2 ${only === k ? "bg-neutral-900 text-white" : "bg-white"}`}>{label}</button>
            ))}
          </div>
        )}
        <span className="text-xs text-neutral-500">{visible.length} of {rows.length}</span>
      </div>
      {flash && <p role="status" className="mb-3 rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">{flash}</p>}
      <div className="overflow-x-auto rounded-lg border border-neutral-200 bg-white">
        <table className="min-w-full text-sm">
          <thead className="bg-neutral-50 text-left">
            <tr>
              {fields.map((f) => <th key={f.key} className="whitespace-nowrap px-3 py-2 font-medium" title={f.hint}>{f.label}</th>)}
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {visible.length === 0 && <tr><td colSpan={fields.length + 1} className="px-3 py-6 text-center text-neutral-500">Nothing matches.</td></tr>}
            {visible.map((r) => {
              const editing = editingId === r.id;
              const badge = BADGES[r.kind];
              return (
                <RowFragment key={r.id}>
                  <tr className={`border-t border-neutral-100 align-top ${editing ? "bg-amber-50/50" : ""}`}>
                    {fields.map((f, i) => (
                      <td key={f.key} className="whitespace-nowrap px-3 py-2">
                        {editing && !r.lockedKeys.includes(f.key) ? (
                          f.choices ? (
                            <select aria-label={f.label} value={draft[f.key] ?? ""} onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })} className="w-full rounded-md border border-neutral-300 bg-white px-2 py-1.5">
                              {draft[f.key] !== "" && !f.choices.some((c) => String(c.value) === draft[f.key]) && <option value={draft[f.key]}>{draft[f.key]}</option>}
                              {f.choices.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                            </select>
                          ) : (
                            <input
                              aria-label={f.label}
                              value={draft[f.key] ?? ""}
                              onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })}
                              inputMode={f.kind === "text" ? "text" : "decimal"}
                              className="w-full min-w-24 rounded-md border border-neutral-300 bg-white px-2 py-1.5"
                            />
                          )
                        ) : (
                          <>
                            {r.display[f.key] ?? "—"}
                            {i === 0 && badge && <span className={`ml-2 rounded px-2 py-0.5 text-xs ${badge.cls}`}>{badge.label}</span>}
                            {i === 0 && r.kind === "yours" && r.standardText && <div className="mt-1 text-xs text-neutral-500">Standard: {r.standardText}</div>}
                            {i === 0 && r.standardChanged && <div className="mt-1 max-w-56 whitespace-normal text-xs text-amber-700">The standard price changed after you set yours.</div>}
                          </>
                        )}
                      </td>
                    ))}
                    <td className="min-w-56 px-3 py-2 text-right">
                      {editing ? (
                        <div className="flex flex-wrap justify-end gap-2">
                          <button type="button" disabled={pending} onClick={() => save(r)} className="rounded-md bg-neutral-900 px-3 py-1.5 text-white disabled:opacity-60">{pending ? "Saving…" : "Save"}</button>
                          <button type="button" disabled={pending} onClick={() => { setEditingId(null); setError(null); }} className="rounded-md border border-neutral-300 px-3 py-1.5">Cancel</button>
                        </div>
                      ) : confirmId === r.id ? (
                        <div className="flex flex-wrap items-center justify-end gap-2">
                          <span className="w-full max-w-64 text-xs text-neutral-700">{r.removeConfirm}</span>
                          <button type="button" disabled={pending} onClick={() => remove(r)} className="rounded-md bg-red-700 px-3 py-1.5 text-white disabled:opacity-60">{pending ? "Please wait…" : r.removeLabel}</button>
                          <button type="button" disabled={pending} onClick={() => setConfirmId(null)} className="rounded-md border border-neutral-300 px-3 py-1.5">Keep</button>
                        </div>
                      ) : r.canEdit ? (
                        <div className="flex flex-wrap justify-end gap-x-3 gap-y-1">
                          {!r.readOnly && <button type="button" onClick={() => startEdit(r)} className="underline">{editLabel}</button>}
                          {r.removeLabel && <button type="button" onClick={() => { setConfirmId(r.id); setEditingId(null); setError(null); setFlash(null); }} className="text-red-700 underline">{r.removeLabel}</button>}
                        </div>
                      ) : null}
                    </td>
                  </tr>
                  {(editing || confirmId === r.id) && error && (
                    <tr><td colSpan={fields.length + 1} className="px-3 pb-3"><p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p></td></tr>
                  )}
                </RowFragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function RowFragment({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
