"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useTransition } from "react";

const DELAY_MS = 300;

/**
 * Search box that updates a server-rendered list while typing: the text goes to `?q=` shortly after the
 * last key press (back to page 1). Without JavaScript it is a normal form that searches on Enter.
 */
export function LiveSearch({ path, q, placeholder }: { path: string; q: string; placeholder: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const input = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const sent = useRef(q);

  const search = useCallback(() => {
    clearTimeout(timer.current);
    const text = input.current?.value.trim() ?? "";
    if (text === sent.current) return;
    sent.current = text;
    // replace: Back leaves the list instead of stepping through every search.
    startTransition(() => router.replace(text ? `${path}?q=${encodeURIComponent(text)}` : path, { scroll: false }));
  }, [path, router]);

  // The address changed some other way (Back, the menu link): show that search in the box.
  useEffect(() => {
    if (pending || q === sent.current) return;
    clearTimeout(timer.current);
    sent.current = q;
    if (input.current) input.current.value = q;
  }, [q, pending]);

  useEffect(() => () => clearTimeout(timer.current), []);

  return (
    <form action={path} role="search" className="mt-4 flex items-center gap-3" onSubmit={(e) => { e.preventDefault(); search(); }}>
      <input
        ref={input}
        type="search"
        name="q"
        defaultValue={q}
        placeholder={placeholder}
        aria-label={placeholder}
        autoComplete="off"
        onChange={() => {
          clearTimeout(timer.current);
          timer.current = setTimeout(search, DELAY_MS);
        }}
        // Search at once when leaving the box, so a late timer cannot cancel a link the user just clicked.
        onBlur={search}
        className="w-full max-w-md rounded-md border border-neutral-300 px-3 py-2 text-sm"
      />
      <span role="status" className="text-xs text-neutral-500">{pending ? "Searching…" : ""}</span>
    </form>
  );
}
