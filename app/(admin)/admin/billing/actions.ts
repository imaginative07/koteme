"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireSuperadmin } from "@/lib/auth/session";
import { CreditError } from "@/modules/billing/credits";
import { BillingError, adjustCredits, createCoupon, grantPlan, resolveIssue, setCouponActive, updatePlan } from "@/modules/billing/service";

async function sa() {
  const u = await requireSuperadmin();
  return { userId: u.id, platformRole: u.platformRole };
}
const str = (f: FormData, k: string) => String(f.get(k) ?? "");
/** Where to return after a unit action: that unit's admin page if it came from there, else the list. */
const backTo = (f: FormData) => (/^\/admin\/units\/[A-Za-z0-9]{1,40}$/.test(str(f, "back")) ? str(f, "back") : "/admin/units");
function back(path: string, msg: string, kind: "error" | "ok" = "error"): never {
  redirect(`${path}?${kind}=${encodeURIComponent(msg)}`);
}
async function run(path: string, okMsg: string, fn: () => Promise<unknown>) {
  try {
    await fn();
  } catch (e) {
    if (e instanceof BillingError || e instanceof CreditError) back(path, e.message);
    throw e;
  }
  revalidatePath(path);
  back(path, okMsg, "ok");
}

export async function updatePlanAction(form: FormData) {
  const admin = await sa();
  await run("/admin/billing", "Plan saved. New prices apply to new purchases only.", () =>
    updatePlan(admin, str(form, "id"), {
      name: str(form, "name"),
      priceInr: str(form, "priceInr"),
      periodDays: str(form, "periodDays"),
      creditsPerMonth: str(form, "creditsPerMonth"),
      maxStaff: str(form, "maxStaff"),
      aiMessagesPerMonth: str(form, "aiMessagesPerMonth"),
      inventory: form.get("inventory") === "on",
      active: form.get("active") === "on",
    }),
  );
}

export async function createCouponAction(form: FormData) {
  const admin = await sa();
  const max = str(form, "maxRedemptions").trim();
  await run("/admin/billing", "Coupon created.", () =>
    createCoupon(admin, {
      code: str(form, "code"),
      name: str(form, "name"),
      planId: str(form, "planId"),
      discountPct: str(form, "discountPct"),
      validFrom: str(form, "validFrom"),
      validTo: str(form, "validTo"),
      maxRedemptions: max ? max : undefined,
    }),
  );
}

export async function setCouponActiveAction(form: FormData) {
  const admin = await sa();
  await run("/admin/billing", "Coupon updated.", () => setCouponActive(admin, str(form, "id"), form.get("active") === "1"));
}

export async function resolveIssueAction(form: FormData) {
  const admin = await sa();
  await run("/admin/billing", "Marked as handled.", () => resolveIssue(admin, str(form, "id")));
}

export async function adjustCreditsAction(form: FormData) {
  const admin = await sa();
  const r = await (async () => {
    try {
      return await adjustCredits(admin, { organizationId: str(form, "organizationId"), delta: str(form, "delta"), note: str(form, "note"), requestId: str(form, "requestId") });
    } catch (e) {
      if (e instanceof BillingError || e instanceof CreditError) back(backTo(form), e.message);
      throw e;
    }
  })();
  revalidatePath("/admin/units");
  revalidatePath(backTo(form));
  back(backTo(form), r.duplicate ? "Already applied (duplicate submit ignored)." : "Credits adjusted.", "ok");
}

export async function grantPlanAction(form: FormData) {
  const admin = await sa();
  await run(backTo(form), "Plan granted.", () => grantPlan(admin, { organizationId: str(form, "organizationId"), planId: str(form, "planId"), days: str(form, "days") }));
}
