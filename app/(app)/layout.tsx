import { requireTenant } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { AppNav, type NavGroup } from "@/components/app-nav";
import { creditsLeft, getCreditSettings } from "@/modules/billing/credits";
import { logoutAction } from "../(auth)/actions";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { user, organization, role, permissions } = await requireTenant();
  const { createCost } = await getCreditSettings();
  const credits = creditsLeft(organization);
  const owner = role === "OWNER";
  const has = (k: Parameters<typeof can>[1]) => can({ role, permissions }, k);
  const inventory = has("inventory.view");
  const groups: NavGroup[] = [
    {
      items: [
        { href: "/dashboard", label: "Dashboard", icon: "home" },
        ...(has("quotations.view") ? [{ href: "/quotations", label: "Quotations", icon: "doc" } as const] : []),
        ...(has("jobs.view") ? [{ href: "/jobs", label: "Job works", icon: "box" } as const] : []),
        ...(has("customers.view") ? [{ href: "/customers", label: "Customers", icon: "users" } as const] : []),
        ...(inventory ? [{ href: "/inventory", label: "Inventory", icon: "stock" } as const] : []),
      ],
    },
    { title: "Setup", items: [...(has("quotations.edit") || has("prices.edit") ? [{ href: "/price-masters", label: "Price lists", icon: "tag" } as const] : []), ...(owner ? [{ href: "/staff", label: "Staff", icon: "team" } as const] : [])] },
    { title: "Account", items: [{ href: "/billing", label: "Plan & billing", icon: "card" }, ...(has("settings.edit") ? [{ href: "/settings", label: "Settings", icon: "gear" } as const] : [])] },
  ];
  return (
    <div className="min-h-screen">
      <AppNav
        unitName={organization.name}
        logoSrc={organization.logoUrl ? `/settings/logo?v=${organization.updatedAt.getTime()}` : null}
        userName={user.name}
        roleLabel={owner ? "Owner" : "Staff"}
        groups={groups.filter((g) => g.items.length > 0)}
        cta={has("quotations.edit") ? { href: "/quotations/new", label: "New quotation" } : undefined}
        status={{ href: "/billing", text: `${credits} credits left${credits < createCost ? " · not enough for a new quotation" : ""}` }}
        homeHref="/dashboard"
        logout={logoutAction}
      />
      <div className="lg:pl-60">
        <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:py-8">{children}</div>
      </div>
    </div>
  );
}
