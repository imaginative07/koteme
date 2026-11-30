"use client";

import { useState } from "react";

/** Owner's per-staff checklist (inventory permissions) with one-click presets. */
export function StaffPermissions(props: {
  id: string;
  action: (form: FormData) => Promise<void>;
  granted: string[];
  labels: Record<string, string>;
  presets: Record<string, string[]>;
  inventoryOnPlan: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [keys, setKeys] = useState(new Set(props.granted));
  const toggle = (k: string) => {
    const next = new Set(keys);
    if (next.has(k)) next.delete(k);
    else next.add(k);
    setKeys(next);
  };
  return (
    <div className="w-full">
      <button type="button" className="text-xs text-neutral-600 underline" onClick={() => setOpen(!open)} aria-expanded={open}>
        {open ? "Hide permissions" : `Inventory permissions (${props.granted.length ? `${props.granted.length} on` : "none"})`}
      </button>
      {open && (
        <form action={props.action} className="mt-2 rounded-md bg-neutral-50 p-3">
          <input type="hidden" name="id" value={props.id} />
          {!props.inventoryOnPlan && <p className="mb-2 text-xs text-amber-800">Inventory is on the Pro and Max plans; these apply once you upgrade.</p>}
          <div className="mb-2 flex flex-wrap gap-1 text-xs">
            <span className="self-center text-neutral-500">Presets:</span>
            {Object.entries(props.presets).map(([name, ks]) => (
              <button key={name} type="button" className="rounded-full border border-neutral-300 bg-white px-2 py-0.5" onClick={() => setKeys(new Set(ks))}>{name}</button>
            ))}
            <button type="button" className="rounded-full border border-neutral-300 bg-white px-2 py-0.5" onClick={() => setKeys(new Set())}>No access</button>
          </div>
          <div className="grid gap-1 sm:grid-cols-2">
            {Object.entries(props.labels).map(([k, label]) => (
              <label key={k} className="flex items-start gap-2 text-sm">
                <input type="checkbox" name="perm" value={k} checked={keys.has(k)} onChange={() => toggle(k)} className="mt-1" />
                {label}
              </label>
            ))}
          </div>
          <button className="mt-3 rounded-md bg-neutral-900 px-3 py-1.5 text-sm text-white">Save permissions</button>
        </form>
      )}
    </div>
  );
}
