"use server";

import { clientIp } from "@/lib/client-ip";
import { redirect } from "next/navigation";
import { AuthError } from "next-auth";
import { signIn, signOut } from "@/lib/auth/auth";
import { rememberValue } from "@/lib/auth/session-length";
import { rateLimit } from "@/lib/rate-limit";
import { loginState } from "@/lib/auth/login-limits";
import { normaliseEmail } from "@/lib/auth/email";
import { completeOnboarding } from "@/modules/accounts/google";
import { requireUser } from "@/lib/auth/session";
import { requestPasswordReset, resendVerification, resetPassword, signUp } from "@/modules/accounts/accounts";
import type { FormState } from "@/components/ui/form";
import { DISABLED_MESSAGE } from "@/modules/admin/org-state";

/**
 * Client IP for rate limiting. Headers are only trusted when the deployment says so:
 * - CLIENT_IP_HEADER: a header the edge proxy OVERWRITES (e.g. "x-real-ip" from nginx,
 *   "cf-connecting-ip" on Cloudflare, "x-vercel-forwarded-for" on Vercel);
 * - otherwise TRUSTED_PROXY_HOPS=n: take the n-th entry from the RIGHT of X-Forwarded-For
 *   (the one our own proxy appended), never the client-controlled leftmost entry.
 * With neither set (local dev), every request shares one bucket.
 */
const field = (form: FormData, name: string) => String(form.get(name) ?? "");

export async function signupAction(_: FormState, form: FormData): Promise<FormState> {
  if (!rateLimit(`signup:${await clientIp()}`, 5, 60 * 60 * 1000)) {
    return { error: "Too many sign-ups from this network. Try again later." };
  }
  const result = await signUp({
    name: field(form, "name"),
    email: field(form, "email"),
    phone: field(form, "phone"),
    password: field(form, "password"),
    unitName: field(form, "unitName"),
    city: field(form, "city"),
    state: field(form, "state"),
  });
  if (!result.ok) return { error: result.error };
  redirect("/verify-email?sent=1");
}

export async function loginAction(_: FormState, form: FormData): Promise<FormState> {
  // Attempt limits are in the Credentials provider (login-limits.ts), so a direct post cannot skip them.
  try {
    await signIn("credentials", {
      email: field(form, "email"),
      password: field(form, "password"),
      remember: rememberValue(form),
      redirectTo: "/home",
    });
  } catch (error) {
    if (error instanceof AuthError) {
      const code = (error as AuthError & { code?: string }).code;
      if (code === "unverified") return { error: "Confirm your email first. We sent you a link when you signed up. Lost it? Use “Forgot password?” below to get back in." };
      if (code === "disabled") return { error: DISABLED_MESSAGE };
      if (code === "rate_limited") return { error: "Too many log in attempts. Wait 15 minutes and try again." };
      const { minutesLeft, triesLeft } = loginState(normaliseEmail(field(form, "email")), await clientIp());
      if (minutesLeft > 0) return { error: `Too many wrong passwords. Reset your password to get in now, or try again in ${minutesLeft} ${minutesLeft === 1 ? "minute" : "minutes"}.`, locked: true };
      return { error: `Email or password is incorrect.${triesLeft ? ` ${triesLeft} ${triesLeft === 1 ? "try" : "tries"} left.` : ""}` };
    }
    throw error; // includes the redirect thrown on success
  }
  return undefined;
}

export async function forgotPasswordAction(_: FormState, form: FormData): Promise<FormState> {
  const email = field(form, "email");
  const allowed =
    rateLimit(`reset:${await clientIp()}`, 5, 60 * 60 * 1000) &&
    // Per-address limit stops reset-email bombing of one person from many IPs.
    rateLimit(`reset-email:${normaliseEmail(email)}`, 3, 60 * 60 * 1000);
  if (allowed && email) await requestPasswordReset(email);
  // Same answer whether or not the account exists.
  return { message: "If an account exists for that email, a reset link is on its way." };
}

export async function resetPasswordAction(_: FormState, form: FormData): Promise<FormState> {
  const password = field(form, "password");
  if (password !== field(form, "confirm")) return { error: "The passwords do not match." };
  const result = await resetPassword(field(form, "token"), password);
  if (!result.ok) return { error: result.error };
  redirect("/login?reset=1");
}

export async function logoutAction() {
  await signOut({ redirectTo: "/login" });
}

/** Resend the sign-up confirmation email (same reply whether or not the account exists). */
export async function resendVerificationAction(_: FormState, form: FormData): Promise<FormState> {
  const email = field(form, "email");
  const ok = rateLimit(`verify-resend-ip:${await clientIp()}`, 10, 60 * 60 * 1000) && rateLimit(`verify-resend:${normaliseEmail(email)}`, 3, 60 * 60 * 1000);
  if (ok && email.includes("@")) await resendVerification(email);
  return { message: "If that email has an account waiting for confirmation, we have sent a new link. Check your inbox and spam folder." };
}

/** "Continue with Google" button (login and sign-up). The Google callback creates or links the user. */
export async function googleSignInAction() {
  if (!rateLimit(`google-ip:${await clientIp()}`, 30, 15 * 60 * 1000)) redirect("/login?error=rate_limited");
  await signIn("google", { redirectTo: "/home" });
}

/** A signed-in person without a unit (Google sign-up) creates their printing unit. */
export async function onboardingAction(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  if (!rateLimit(`onboarding:${user.id}`, 10, 60 * 60 * 1000)) return { error: "Too many attempts. Try again later." };
  const result = await completeOnboarding(user.id, {
    unitName: field(form, "unitName"),
    phone: field(form, "phone"),
    city: field(form, "city"),
    state: field(form, "state"),
  });
  if (!result.ok && "error" in result) return { error: result.error };
  redirect("/home");
}
