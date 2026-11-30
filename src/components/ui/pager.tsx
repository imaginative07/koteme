import Link from "next/link";

/** "1–50 of 948  ← Previous  Next →" for server-rendered lists; `href(page)` builds each link. */
export function Pager({ page, size, total, href }: { page: number; size: number; total: number; href: (page: number) => string }) {
  if (total <= size) return total ? <p className="mt-3 text-sm text-neutral-500">{total} shown</p> : null;
  const pages = Math.ceil(total / size);
  return (
    <div className="mt-4 flex items-center justify-between text-sm text-neutral-600">
      <span>{(page - 1) * size + 1}–{Math.min(page * size, total)} of {total}</span>
      <div className="flex gap-2">
        {page > 1 && <Link href={href(page - 1)} className="rounded-md border border-neutral-300 bg-white px-3 py-1.5 hover:bg-neutral-50">← Previous</Link>}
        {page < pages && <Link href={href(page + 1)} className="rounded-md border border-neutral-300 bg-white px-3 py-1.5 hover:bg-neutral-50">Next →</Link>}
      </div>
    </div>
  );
}

export const pageOf = (raw?: string) => Math.max(1, Number.parseInt(raw ?? "1", 10) || 1);
export function pageHref(base: string, params: Record<string, string | undefined>, page: number) {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) u.set(k, v);
  if (page > 1) u.set("page", String(page));
  const s = u.toString();
  return s ? `${base}?${s}` : base;
}
