"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";

export type SelectOption = { value: string; label: string; group?: string; disabled?: boolean };

/** Lists with at least this many choices get a search box; shorter ones stay a plain dropdown. */
export const SEARCH_MIN_OPTIONS = 6;

/**
 * Case-insensitive match on the label, the value or the group name. Every word typed must appear
 * ("art 300" finds "Art Card 300 GSM"). Order is kept.
 */
export function filterOptions(options: SelectOption[], query: string): SelectOption[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return options;
  return options.filter((o) => {
    const hay = `${o.label} ${o.value} ${o.group ?? ""}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

type Props = {
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  className: string;
  /** Text shown when the value is not one of the options (e.g. an old saved choice). */
  fallbackLabel?: string;
  /** Override the 6-choice rule (tests / special cases). */
  searchable?: boolean;
};

/**
 * Drop-in replacement for a <select>: a plain dropdown for short lists; for long lists a button that
 * opens a search box + list (type to filter, ↑/↓, Enter, Esc). Works inside a <label>.
 */
export function SearchSelect({ value, options, onChange, className, fallbackLabel, searchable }: Props) {
  const useSearch = searchable ?? options.length >= SEARCH_MIN_OPTIONS;
  if (!useSearch) {
    const groups = groupOf(options);
    const known = options.some((o) => o.value === value);
    return (
      <select className={className} value={value} onChange={(e) => onChange(e.target.value)}>
        {!known && <option value={value}>{fallbackLabel ?? value}</option>}
        {groups.map(([g, os]) =>
          g ? <optgroup key={g} label={g}>{os.map(opt)}</optgroup> : os.map(opt),
        )}
      </select>
    );
  }
  return <Combo value={value} options={options} onChange={onChange} className={className} fallbackLabel={fallbackLabel} />;
}

const opt = (o: SelectOption) => <option key={`${o.group ?? ""}|${o.value}`} value={o.value} disabled={o.disabled}>{o.label}</option>;

function groupOf(options: SelectOption[]): [string, SelectOption[]][] {
  const out: [string, SelectOption[]][] = [];
  for (const o of options) {
    const g = o.group ?? "";
    const last = out[out.length - 1];
    if (last && last[0] === g) last[1].push(o);
    else out.push([g, [o]]);
  }
  return out;
}

function Combo({ value, options, onChange, className, fallbackLabel }: Omit<Props, "searchable">) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const root = useRef<HTMLSpanElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);

  const current = options.find((o) => o.value === value);
  const matches = useMemo(() => filterOptions(options, query), [options, query]);
  const pickable = matches.filter((o) => !o.disabled);

  const close = (focusTrigger: boolean) => {
    setOpen(false);
    setQuery("");
    if (focusTrigger) trigger.current?.focus();
  };
  const choose = (o: SelectOption | undefined) => {
    if (!o || o.disabled) return;
    if (o.value !== value) onChange(o.value);
    close(true);
  };
  const openList = () => {
    setOpen(true);
    setQuery("");
    setActive(Math.max(0, options.filter((o) => !o.disabled).findIndex((o) => o.value === value)));
  };

  useEffect(() => {
    if (!open) return;
    search.current?.focus();
    // The field's own caption (the surrounding <label>) counts as inside: its click goes to the
    // trigger, which toggles the list itself.
    const away = (e: MouseEvent) => {
      const inside = root.current?.closest("label") ?? root.current;
      if (inside && !inside.contains(e.target as Node)) close(false);
    };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [open]);

  // Keep the highlighted row in view while using the arrow keys.
  useEffect(() => {
    if (open) list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [open, active]);

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, pickable.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    else if (e.key === "Enter") { e.preventDefault(); choose(pickable[active]); }
    else if (e.key === "Escape") { e.preventDefault(); close(true); }
    // Tab: hand focus back to the trigger before the list (and the search box) leaves the page, so
    // the browser moves on from the field itself (Firefox/Safari would otherwise restart at the top).
    else if (e.key === "Tab") { trigger.current?.focus(); close(false); }
  };

  let index = -1;
  return (
    <span ref={root} className="relative block">
      <button
        ref={trigger}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        className={`${className} flex items-center justify-between gap-2 text-left`}
        onClick={() => (open ? close(false) : openList())}
        onKeyDown={(e) => {
          if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) { e.preventDefault(); openList(); }
        }}
      >
        <span className="truncate">{current?.label ?? fallbackLabel ?? (value || "Choose…")}</span>
        <span aria-hidden="true" className="text-neutral-400">▾</span>
      </button>
      {open && (
        // preventDefault: a click inside the panel must not re-trigger the surrounding <label>.
        <span className="absolute z-30 mt-1 block w-full min-w-56 rounded-md border border-neutral-200 bg-white shadow-lg" onClick={(e) => e.preventDefault()}>
          <input
            ref={search}
            type="search"
            aria-label="Search the list"
            aria-controls={`${id}-list`}
            aria-activedescendant={pickable[active] ? `${id}-o${active}` : undefined}
            autoComplete="off"
            placeholder={`Search ${options.length} choices…`}
            className="block w-full rounded-t-md border-b border-neutral-200 px-2 py-1.5 text-sm outline-none"
            value={query}
            onChange={(e) => { setQuery(e.target.value); setActive(0); }}
            onKeyDown={onKey}
          />
          <ul ref={list} id={`${id}-list`} role="listbox" className="max-h-64 overflow-auto py-1 text-sm">
            {groupOf(matches).map(([g, os]) => (
              <li key={g || "_"} role="presentation">
                {g && <span className="block px-2 pb-0.5 pt-1.5 text-xs font-medium uppercase tracking-wide text-neutral-500">{g}</span>}
                <ul role="presentation">
                  {os.map((o) => {
                    const i = o.disabled ? -1 : ++index;
                    const selected = o.value === value;
                    return (
                      <li
                        key={`${g}|${o.value}`}
                        id={i >= 0 ? `${id}-o${i}` : undefined}
                        data-index={i >= 0 ? i : undefined}
                        role="option"
                        aria-selected={selected}
                        aria-disabled={o.disabled || undefined}
                        className={`cursor-pointer px-2 py-1.5 ${o.disabled ? "cursor-not-allowed text-neutral-400" : i === active ? "bg-neutral-100" : "hover:bg-neutral-50"} ${selected ? "font-medium" : ""}`}
                        onMouseDown={(e) => e.preventDefault()}
                        onMouseEnter={() => i >= 0 && setActive(i)}
                        onClick={() => choose(o)}
                      >
                        {o.label}
                      </li>
                    );
                  })}
                </ul>
              </li>
            ))}
            {matches.length === 0 && <li role="presentation" className="px-2 py-2 text-neutral-500">No match. Clear the search to see every choice.</li>}
          </ul>
        </span>
      )}
    </span>
  );
}
