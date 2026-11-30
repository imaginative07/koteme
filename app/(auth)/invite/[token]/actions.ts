"use server";

import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import { rateLimit } from "@/lib/rate-limit";
import { StaffError, acceptInvite } from "@/modules/staff/service";
import type { FormState } from "@/components/ui/form";

export async function acceptInviteAction(_: FormState, form: FormData): Promise<FormState> {
  const token = String(form.get("token") ?? "");
  if (!rateLimit(`invite-accept:${token.slice(0, 16)}`, 10, 60 * 60 * 1000)) return { error: "Too many attempts. Try again later." };
  const user = await getCurrentUser();
  try {
    await acceptInvite(token, {
      session: user ? { userId: user.id, email: user.email ?? "" } : null,
      newAccount: form.has("password") ? { name: String(form.get("name") ?? ""), password: String(form.get("password") ?? "") } : undefined,
    });
  } catch (e) {
    if (e instanceof StaffError) return { error: e.message };
    throw e;
  }
  redirect(user ? "/home" : "/login?invited=1");
}
