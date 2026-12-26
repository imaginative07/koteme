"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useTransition } from "react";

const DELAY_MS = 300;

type Props = {
  path: string;
  q: string;
  placeholder: string;
  /** Other filters in the address that a search must keep (status tab, customer…). */
  params?: Record<string, string | undefined>;
  /** A dropdown filter next to the box; it applies as soon as an option is picked. */
  select?: { name: string; label: string; value: string; options: readonly { value: string; label: string }[] };
  maxLength?: number;
  className?: string;
  boxClassName?: string;
};

/**
 * Search box that updates a server-rendered list while typing: the text goes to `?q=` shortly after the
 * last key press (back to page 1). Without JavaScript it is a normal form that searches on Enter.
 */
export function LiveSearch({ path, q: rawQ, placeholder, params = {}, select, maxLength, className = "", boxClassName = "" }: Props) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const input = useRef<HTMLInputElement>(null);
  const dropdown = useRef<HTMLSelectElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const q = rawQ.trim();
  const choice = select?.value ?? "";
  const sent = useRef({ q, choice });

  const search = () => {
    clearTimeout(timer.current);
    const next = { q: input.current?.value.trim() ?? "", choice: dropdown.current?.value ?? "" };
    if (next.q === sent.current.q && next.choice === sent.current.choice) return;
    sent.current = next;
    const query = new URLSearchParams();
    if (next.q) query.set("q", next.q);
    if (select && next.choice) query.set(select.name, next.choice);
    for (const [k, v] of Object.entries(params)) if (v) query.set(k, v);
    const s = query.toString();
    // replace: Back leaves the list instead of stepping through every search.
    startTransition(() => router.replace(s ? `${path}?${s}` : path, { scroll: false }));
  };
  // The timer runs the newest version, so a tab opened while typing is not undone by older filters.
  const latest = useRef(search);
  useEffect(() => { latest.current = search; });

  // The address changed some other way (Back, a menu or "Clear filters" link): show that search here.
  useEffect(() => {
    if (pending || (q === sent.current.q && choice === sent.current.choice)) return;
    clearTimeout(timer.current);
    sent.current = { q, choice };
    if (input.current) input.current.value = q;
    if (dropdown.current) dropdown.current.value = choice;
  }, [q, choice, pending]);

  useEffect(() => () => clearTimeout(timer.current), []);

  return (
    <form action={path} role="search" className={`flex flex-wrap items-center gap-2 ${className}`} onSubmit={(e) => { e.preventDefault(); search(); }}>
      {Object.entries(params).map(([k, v]) => v && <input key={k} type="hidden" name={k} value={v} />)}
      <div className={`relative w-full ${boxClassName}`}>
        <input
          ref={input}
          type="search"
          name="q"
          defaultValue={q}
          placeholder={placeholder}
          aria-label={placeholder}
          autoComplete="off"
          maxLength={maxLength}
          onChange={() => {
            clearTimeout(timer.current);
            timer.current = setTimeout(() => latest.current(), DELAY_MS);
          }}
          // Search at once when leaving the box, so a late timer cannot cancel a link the user just clicked.
          onBlur={search}
          className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm"
        />
        <span role="status" className="pointer-events-none absolute right-9 top-1/2 -translate-y-1/2 bg-white text-xs text-neutral-500">{pending ? "Searching…" : ""}</span>
      </div>
      {select && (
        <select ref={dropdown} name={select.name} defaultValue={choice} aria-label={select.label} onChange={search} className="rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm">
          {select.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      )}
    </form>
  );
}
