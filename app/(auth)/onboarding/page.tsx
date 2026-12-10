import { redirect } from "next/navigation";
import { ActionForm, AuthCard, Field, SelectField } from "@/components/ui/form";
import { INDIA_STATES } from "@/lib/geo/india-states";
import { prisma } from "@/lib/db/prisma";
import { requireUser } from "@/lib/auth/session";
import { onboardingAction } from "../actions";

export default async function OnboardingPage() {
  const user = await requireUser();
  const hasUnit = await prisma.membership.findFirst({ where: { userId: user.id }, select: { id: true } });
  if (user.onboardedAt || hasUnit || user.platformRole !== "NONE") redirect("/home");
  return (
    <AuthCard title="Set up your printing unit">
      <p className="mb-4 text-sm text-neutral-600">Signed in as {user.email}. Tell us about your printing unit to start quoting.</p>
      <ActionForm action={onboardingAction} submitLabel="Create printing unit">
        <Field label="Printing unit name" name="unitName" required autoComplete="organization" />
        <Field label="Phone" name="phone" type="tel" required autoComplete="tel" />
        <div className="grid grid-cols-2 gap-3">
          <Field label="City" name="city" autoComplete="address-level2" />
          <SelectField label="State" name="state" options={INDIA_STATES} autoComplete="address-level1" />
        </div>
      </ActionForm>
    </AuthCard>
  );
}
