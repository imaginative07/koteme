"use client";

import { useState } from "react";

/** Owner's per-staff checklist, grouped by module, with one-click presets. */
export function StaffPermissions(props: {
  id: string;
  action: (form: FormData) => Promise<void>;
  granted: string[];
  labels: Record<string, string>;
  groups: { title: string; keys: string[] }[];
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
  const modules = props.groups.filter((g) => g.keys.some((k) => props.granted.includes(k))).map((g) => g.title);
  return (
    <div className="w-full">
      <button type="button" className="text-xs text-neutral-600 underline" onClick={() => setOpen(!open)} aria-expanded={open}>
        {open ? "Hide permissions" : `Permissions: ${modules.length ? modules.join(", ") : "no access"}`}
      </button>
      {open && (
        <form action={props.action} className="mt-2 rounded-md bg-neutral-50 p-3">
          <input type="hidden" name="id" value={props.id} />
          <div className="mb-3 flex flex-wrap gap-1 text-xs">
            <span className="self-center text-neutral-500">Presets:</span>
            {Object.entries(props.presets).map(([name, ks]) => (
              <button key={name} type="button" className="rounded-full border border-neutral-300 bg-white px-2 py-0.5" onClick={() => setKeys(new Set(ks))}>{name}</button>
            ))}
            <button type="button" className="rounded-full border border-neutral-300 bg-white px-2 py-0.5" onClick={() => setKeys(new Set())}>No access</button>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {props.groups.map((g) => (
              <fieldset key={g.title}>
                <legend className="text-sm font-medium">
                  {g.title}
                  {(g.title === "Inventory" || g.title === "Purchases") && !props.inventoryOnPlan && <span className="ml-1 text-xs font-normal text-amber-800">(Pro / Max plans)</span>}
                </legend>
                <div className="mt-1 space-y-1">
                  {g.keys.map((k) => (
                    <label key={k} className="flex items-start gap-2 text-sm">
                      <input type="checkbox" name="perm" value={k} checked={keys.has(k)} onChange={() => toggle(k)} className="mt-1" />
                      {props.labels[k]}
                    </label>
                  ))}
                </div>
              </fieldset>
            ))}
          </div>
          <p className="mt-3 text-xs text-neutral-500">“See …” is added automatically when you tick anything else in that module. Billing and staff are always owner-only. Nothing ticked = no access to anything except the dashboard.</p>
          <button className="mt-3 rounded-md bg-neutral-900 px-3 py-1.5 text-sm text-white">Save permissions</button>
        </form>
      )}
    </div>
  );
}
