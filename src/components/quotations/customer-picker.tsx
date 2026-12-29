"use client";

import { useId, useMemo, useState } from "react";

type Customer = { id: string; companyName: string };

/** Type-to-search customer chooser (hundreds of customers do not fit a plain dropdown). */
export function CustomerPicker({ customers, value, onChange, disabled }: { customers: Customer[]; value: string | null; onChange: (id: string | null) => void; disabled?: boolean }) {
  const id = useId();
  const selected = customers.find((c) => c.id === value) ?? null;
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (q ? customers.filter((c) => c.companyName.toLowerCase().includes(q)) : customers).slice(0, 8);
  }, [customers, query]);

  if (selected && !open) {
    return (
      <div className="mt-1.5 flex min-h-11 items-center justify-between gap-2 rounded-md border border-neutral-300 bg-white px-3 text-base">
        <span className="truncate font-medium">{selected.companyName}</span>
        {!disabled && (
          <button type="button" className="min-h-11 shrink-0 text-[15px] text-neutral-600 underline" onClick={() => { setQuery(""); setOpen(true); }}>Change</button>
        )}
      </div>
    );
  }
  const pick = (c: Customer) => {
    onChange(c.id);
    setOpen(false);
    setQuery("");
  };
  return (
    <div className="relative mt-1.5">
      <input
        role="combobox"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        disabled={disabled}
        autoFocus={!!selected}
        className="block h-11 w-full rounded-md border border-neutral-300 bg-white px-3 text-base outline-none focus:border-neutral-900 focus:ring-2 focus:ring-neutral-900/20"
        placeholder={`Search ${customers.length} customers…`}
        value={query}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onChange={(e) => { setQuery(e.target.value); setActive(0); setOpen(true); }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, matches.length - 1)); }
          if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
          if (e.key === "Enter" && matches[active]) { e.preventDefault(); pick(matches[active]); }
          if (e.key === "Escape") setOpen(false);
        }}
      />
      {open && (
        <ul id={`${id}-list`} role="listbox" className="absolute z-20 mt-1 max-h-72 w-full overflow-auto rounded-md border border-neutral-200 bg-white py-1 text-base shadow-lg">
          {matches.map((c, i) => (
            <li key={c.id} role="option" aria-selected={i === active}>
              <button type="button" className={`block w-full truncate px-3 py-2 text-left ${i === active ? "bg-neutral-100" : "hover:bg-neutral-50"}`} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(c)}>
                {c.companyName}
              </button>
            </li>
          ))}
          {matches.length === 0 && <li className="px-3 py-2 text-neutral-600">No customer matches. Use “New customer”.</li>}
        </ul>
      )}
    </div>
  );
}
