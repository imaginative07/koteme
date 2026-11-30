import { adminAreas, requirePlatformAdmin } from "@/lib/auth/session";
import { AppNav, type NavGroup } from "@/components/app-nav";
import { logoutAction } from "../../(auth)/actions";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await requirePlatformAdmin();
  const superadmin = user.platformRole === "SUPERADMIN";
  const areas = adminAreas(user);
  const all: NavGroup[] = [
    { items: [{ href: "/admin", label: "Overview", icon: "home" }] },
    {
      title: "Platform",
      items: [
        ...(areas.includes("units") ? [{ href: "/admin/units", label: "Units", icon: "box" } as const, { href: "/admin/users", label: "Users", icon: "users" } as const] : []),
        ...(areas.includes("billing") ? [{ href: "/admin/billing", label: "Plans & billing", icon: "card" } as const] : []),
      ],
    },
    ...(superadmin
      ? ([
          { title: "Prices", items: [{ href: "/admin/global-prices", label: "Global prices", icon: "tag" }] },
          { title: "Settings", items: [{ href: "/admin/team", label: "Admin team", icon: "team" }, { href: "/admin/signup", label: "Sign-up", icon: "gear" }] },
        ] satisfies NavGroup[])
      : []),
  ];
  const groups = all.filter((g) => g.items.length);
  return (
    <div className="min-h-screen">
      <AppNav unitName="Koteme admin" logoSrc={null} userName={user.name} roleLabel={superadmin ? "Superadmin" : `Admin · ${areas.length ? areas.map((a) => (a === "units" ? "units" : "billing")).join(", ") : "no areas"}`} groups={groups} homeHref="/admin" logout={logoutAction} />
      <div className="lg:pl-60">
        <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:py-8">{children}</div>
      </div>
    </div>
  );
}
