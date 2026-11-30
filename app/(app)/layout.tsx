import { requireTenant } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { AppNav, type NavGroup } from "@/components/app-nav";
import { logoutAction } from "../(auth)/actions";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { user, organization, role, permissions } = await requireTenant();
  const owner = role === "OWNER";
  const inventory = can({ role, permissions }, "inventory.view");
  const credits = organization.monthlyCredits + organization.bonusCredits;
  const groups: NavGroup[] = [
    {
      items: [
        { href: "/dashboard", label: "Dashboard", icon: "home" },
        { href: "/quotations", label: "Quotations", icon: "doc" },
        { href: "/jobs", label: "Jobs", icon: "box" },
        { href: "/customers", label: "Customers", icon: "users" },
        ...(inventory ? [{ href: "/inventory", label: "Inventory", icon: "stock" } as const] : []),
      ],
    },
    { title: "Setup", items: [{ href: "/price-masters", label: "Price lists", icon: "tag" }, ...(owner ? [{ href: "/staff", label: "Staff", icon: "team" } as const] : [])] },
    { title: "Account", items: [{ href: "/billing", label: "Plan & billing", icon: "card" }, ...(owner ? [{ href: "/settings", label: "Settings", icon: "gear" } as const] : [])] },
  ];
  return (
    <div className="min-h-screen">
      <AppNav
        unitName={organization.name}
        logoSrc={organization.logoUrl ? `/settings/logo?v=${organization.updatedAt.getTime()}` : null}
        userName={user.name}
        roleLabel={owner ? "Owner" : "Staff"}
        groups={groups}
        cta={{ href: "/quotations/new", label: "New quotation" }}
        status={{ href: "/billing", text: `${credits} credit${credits === 1 ? "" : "s"} left · ${organization.plan?.name ?? "Free"}` }}
        homeHref="/dashboard"
        logout={logoutAction}
      />
      <div className="lg:pl-60">
        <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:py-8">{children}</div>
      </div>
    </div>
  );
}
