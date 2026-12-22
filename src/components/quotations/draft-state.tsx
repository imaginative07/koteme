"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";

/**
 * Shared state between the quotation builder and the Finalise bar on a draft's page.
 * Finalising prices the SAVED version, so the bar must know about edits the user has not saved yet.
 */
type DraftState = {
  /** Human-readable list of unsaved changes; empty when the form matches the saved draft. */
  changes: string[];
  setChanges: (c: string[]) => void;
  /** Required fields still empty on screen, e.g. "Flyer › Main: Quantity". */
  missing: string[];
  setMissing: (m: string[]) => void;
  /** Set by Finalise: the builder outlines every missing field. */
  reveal: boolean;
  setReveal: (r: boolean) => void;
  /** Runs the builder's save, if a builder is mounted. */
  save: () => void;
  registerSave: (fn: (() => void) | null) => void;
};

const Ctx = createContext<DraftState | null>(null);

export function DraftStateProvider({ children }: { children: React.ReactNode }) {
  const [changes, setChanges] = useState<string[]>([]);
  const [missing, setMissing] = useState<string[]>([]);
  const [reveal, setReveal] = useState(false);
  const saveRef = useRef<(() => void) | null>(null);
  const [value] = useState(() => ({
    save: () => saveRef.current?.(),
    registerSave: (fn: (() => void) | null) => {
      saveRef.current = fn;
    },
  }));
  return <Ctx.Provider value={{ changes, setChanges, missing, setMissing, reveal, setReveal, ...value }}>{children}</Ctx.Provider>;
}

/** Optional: the new-quotation page has no provider, and the builder then reports nowhere. */
export function useDraftState() {
  return useContext(Ctx);
}

/** Builder side: report unsaved changes and missing fields, and expose save. */
export function useReportDraft(changes: string[], missing: string[], save: () => void) {
  const ctx = useContext(Ctx);
  const key = changes.join("\n");
  const missingKey = missing.join("\n");
  useEffect(() => {
    ctx?.setChanges(key ? key.split("\n") : []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  useEffect(() => {
    ctx?.setMissing(missingKey ? missingKey.split("\n") : []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [missingKey]);
  useEffect(() => {
    if (!ctx) return;
    ctx.registerSave(save);
    return () => ctx.registerSave(null);
  });
}

const FIELD_LABELS: Record<string, string> = {
  plotter: "Plotter / Shape cutting",
  product: "Product",
  itemSize: "Item size",
  pagesInItem: "Pages per item",
  quantity: "Quantity",
  paper: "Paper",
  paperQuality: "Paper quality",
  paperGsm: "Paper GSM",
  sheet: "Sheet size",
  printing: "Printing",
};

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const label = (k: string) => FIELD_LABELS[k] ?? k.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (c) => c.toUpperCase());

type Snapshot = {
  customerId: string | null;
  items: { title: string; parts: { label: string; spec: Record<string, unknown> }[] }[];
  notes: string;
  gst: string;
  extraRows: { description: string; quantity: string; price: string; keptAmount?: number }[];
};

/** Lists what differs between the saved draft and the form, e.g. "Item 1 › Main: Quantity". */
export function diffDraft(saved: Snapshot, now: Snapshot): string[] {
  const out: string[] = [];
  if (saved.customerId !== now.customerId) out.push("Customer");
  const n = Math.max(saved.items.length, now.items.length);
  for (let i = 0; i < n; i++) {
    const a = saved.items[i];
    const b = now.items[i];
    const name = b?.title || a?.title || `Item ${i + 1}`;
    if (!a) { out.push(`${name}: added`); continue; }
    if (!b) { out.push(`${name}: removed`); continue; }
    if (a.title !== b.title) out.push(`${name}: Item name`);
    const m = Math.max(a.parts.length, b.parts.length);
    for (let j = 0; j < m; j++) {
      const p = a.parts[j];
      const q = b.parts[j];
      const where = `${name} › ${q?.label || p?.label || `Part ${j + 1}`}`;
      if (!p) { out.push(`${where}: added`); continue; }
      if (!q) { out.push(`${where}: removed`); continue; }
      if (p.label !== q.label) out.push(`${where}: Part name`);
      const keys = new Set([...Object.keys(p.spec ?? {}), ...Object.keys(q.spec ?? {})]);
      const changed = [...keys].filter((k) => !same(p.spec?.[k], q.spec?.[k])).map(label);
      if (changed.length) out.push(`${where}: ${changed.join(", ")}`);
    }
  }
  if (saved.notes !== now.notes) out.push("Notes");
  if (saved.gst !== now.gst) out.push("GST %");
  if (!same(saved.extraRows, now.extraRows)) out.push("Extra rows");
  return out;
}
