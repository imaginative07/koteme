"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";

export type NavItem = { href: string; label: string; icon: keyof typeof ICONS };
export type NavGroup = { title?: string; items: NavItem[] };
type Props = {
  unitName: string;
  logoSrc: string | null;
  userName: string;
  /** Shown under the user's name, e.g. "Owner", "Staff", "Superadmin". */
  roleLabel: string;
  groups: NavGroup[];
  /** Primary button above the links (omit for none). */
  cta?: { href: string; label: string };
  /** Small line above the user block, e.g. credits left. */
  status?: { href: string; text: string };
  homeHref: string;
  logout: () => Promise<void>;
};

const ICONS = {
  home: "M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z",
  doc: "M7 3h7l5 5v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zm7 0v5h5M9 13h6M9 17h6",
  box: "M3 7l9-4 9 4-9 4-9-4zm0 0v10l9 4 9-4V7M12 11v10",
  users: "M16 20v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm13 9v-1a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8",
  tag: "M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8zM7.5 7.5h.01",
  team: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm-7 9a7 7 0 0 1 14 0",
  card: "M3 6h18v12H3zM3 10h18",
  stock: "M4 7h16v13H4zM4 7l2-4h12l2 4M9 11h6",
  gear: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm7.4-3a7.4 7.4 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7.6 7.6 0 0 0-2-1.2L14.5 3h-5l-.4 2.6a7.6 7.6 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6a7.4 7.4 0 0 0 0 2.4l-2 1.6 2 3.4 2.4-1a7.6 7.6 0 0 0 2 1.2l.4 2.6h5l.4-2.6a7.6 7.6 0 0 0 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2z",
  menu: "M4 6h16M4 12h16M4 18h16",
  close: "M6 6l12 12M18 6 6 18",
} as const;

function Icon({ name, className = "h-5 w-5" }: { name: keyof typeof ICONS; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      <path d={ICONS[name]} />
    </svg>
  );
}

/** App navigation: sidebar on wide screens, slide-in drawer on phones. */
export function AppNav({ unitName, logoSrc, userName, roleLabel, groups, cta, status, homeHref, logout }: Props) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  // A new page closes the drawer for good, so coming back to the old page does not reopen it.
  const [shownOn, setShownOn] = useState(pathname);
  if (shownOn !== pathname) {
    setShownOn(pathname);
    setOpen(false);
  }

  const active = (href: string) => pathname === href || (href !== homeHref && pathname.startsWith(`${href}/`));

  const brand = (
    <Link href={homeHref} className="flex min-w-0 items-center gap-2">
      {logoSrc ? (
        // eslint-disable-next-line @next/next/no-img-element -- private, per-user image from our own route
        <img src={logoSrc} alt="" className="h-8 w-auto max-w-[96px] shrink-0 object-contain" />
      ) : (
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-neutral-900 text-sm font-semibold text-white">{unitName.slice(0, 1).toUpperCase()}</span>
      )}
      <span className="truncate text-sm font-semibold" title={unitName}>{unitName}</span>
    </Link>
  );

  const panel = (
    <div className="flex h-full flex-col">
      <div className="hidden border-b border-neutral-200 px-4 py-4 lg:block">
        {logoSrc ? (
          <Link href={homeHref} className="block">
            {/* eslint-disable-next-line @next/next/no-img-element -- private, per-user image from our own route */}
            <img src={logoSrc} alt="" className="h-10 w-auto max-w-full object-contain" />
            <span className="mt-2 block text-sm font-semibold leading-snug">{unitName}</span>
          </Link>
        ) : (
          brand
        )}
      </div>
      {cta && (
        <div className="px-3 pt-4">
          <Link href={cta.href} className="flex items-center justify-center gap-2 rounded-md bg-neutral-900 px-3 py-2 text-sm font-medium text-white hover:bg-neutral-800">
            <span aria-hidden className="text-base leading-none">+</span> {cta.label}
          </Link>
        </div>
      )}
      <nav className="mt-4 flex-1 space-y-5 overflow-y-auto px-3" aria-label="Main">
        {groups.map((g, i) => (
          <div key={i}>
            {g.title && <p className="px-2 pb-1 text-xs font-medium uppercase tracking-wide text-neutral-400">{g.title}</p>}
            <ul className="space-y-0.5">
              {g.items.map((it) => (
                <li key={it.href}>
                  <Link
                    href={it.href}
                    aria-current={active(it.href) ? "page" : undefined}
                    className={`flex items-center gap-3 rounded-md px-2 py-2 text-sm ${active(it.href) ? "bg-neutral-100 font-medium text-neutral-900" : "text-neutral-600 hover:bg-neutral-50 hover:text-neutral-900"}`}
                  >
                    <Icon name={it.icon} className="h-[18px] w-[18px]" />
                    {it.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
      <div className="border-t border-neutral-200 p-3">
        {status && (
          <Link href={status.href} className="mb-3 block rounded-md bg-neutral-50 px-3 py-2 text-xs text-neutral-600 hover:bg-neutral-100">
            {status.text}
          </Link>
        )}
        <div className="flex items-center justify-between gap-2 px-1">
          <div className="min-w-0">
            <p className="truncate text-sm font-medium" title={userName}>{userName}</p>
            <p className="text-xs text-neutral-500">{roleLabel}</p>
          </div>
          <form action={logout}>
            <button className="rounded-md px-2 py-1 text-xs text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900">Log out</button>
          </form>
        </div>
      </div>
    </div>
  );

  return (
    <>
      {/* Phone / tablet top bar */}
      <header className="sticky top-0 z-30 flex items-center justify-between gap-3 border-b border-neutral-200 bg-white px-4 py-3 lg:hidden">
        <div className="min-w-0">{brand}</div>
        <button type="button" onClick={() => setOpen(true)} className="rounded-md p-1.5 text-neutral-700 hover:bg-neutral-100" aria-label="Open menu" aria-expanded={open}>
          <Icon name="menu" />
        </button>
      </header>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <button type="button" className="absolute inset-0 bg-black/30" aria-label="Close menu" onClick={() => setOpen(false)} />
          {/* Any link closes it, also one to the page already shown (the path does not change then). */}
          <aside className="absolute inset-y-0 left-0 w-72 max-w-[85%] bg-white shadow-xl" onClick={(e) => (e.target as Element).closest("a") && setOpen(false)}>
            <div className="flex items-center justify-between border-b border-neutral-200 px-4 py-3">
              <div className="min-w-0">{brand}</div>
              <button type="button" onClick={() => setOpen(false)} className="rounded-md p-1.5 hover:bg-neutral-100" aria-label="Close menu">
                <Icon name="close" />
              </button>
            </div>
            <div className="h-[calc(100%-57px)]">{panel}</div>
          </aside>
        </div>
      )}
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-20 hidden w-60 border-r border-neutral-200 bg-white lg:block">{panel}</aside>
    </>
  );
}
