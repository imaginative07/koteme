import NextAuth, { CredentialsSignin, type NextAuthConfig } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import Google from "next-auth/providers/google";
import { resolveGoogleSignIn } from "@/modules/accounts/google";
import { authenticateWithPassword } from "@/modules/accounts/accounts";
import { ipFromHeaders } from "@/lib/client-ip";
import { MAX_LOGIN_EMAIL, MAX_LOGIN_PASSWORD, passwordNotChecked, passwordWasRight, startLogin } from "@/lib/auth/login-limits";
import { normaliseEmail } from "@/lib/auth/email";
import { LONG_SESSION_SECONDS, encodeSession, isRemembered, rememberFlag } from "@/lib/auth/session-length";

class UnverifiedEmail extends CredentialsSignin {
  code = "unverified";
}
class TooManyAttempts extends CredentialsSignin {
  code = "rate_limited";
}
class Locked extends CredentialsSignin {
  code = "locked";
}
class AccountDisabled extends CredentialsSignin {
  code = "disabled";
}

// JWT sessions: Auth.js v5 does not create database sessions for the Credentials provider.
// Revocation works through `sv` (User.sessionVersion), checked by requireSession() on every request.
export const authConfig: NextAuthConfig = {
  session: { strategy: "jwt", maxAge: LONG_SESSION_SECONDS },
  // "Remember me": the token lifetime depends on token.remember (src/lib/auth/session-length.ts).
  jwt: { encode: encodeSession },
  pages: { signIn: "/login", error: "/login" },
  trustHost: true,
  providers: [
    Credentials({
      credentials: { email: {}, password: {}, remember: {} },
      async authorize(credentials, request) {
        const email = typeof credentials?.email === "string" ? credentials.email : "";
        const password = typeof credentials?.password === "string" ? credentials.password : "";
        if (!email || !password) return null;
        if (email.length > MAX_LOGIN_EMAIL || password.length > MAX_LOGIN_PASSWORD) return null;
        const key = normaliseEmail(email);
        const ip = ipFromHeaders(request?.headers ?? new Headers());
        const start = startLogin(key, ip);
        if (start === "locked") throw new Locked();
        if (start === "rate_limited") throw new TooManyAttempts();
        const result = await authenticateWithPassword(email, password).catch((error) => {
          passwordNotChecked(key, ip);
          throw error;
        });
        // "unverified" and "disabled" are only given for the right password.
        if (result.ok || result.reason !== "invalid") passwordWasRight(key, ip);
        if (!result.ok) {
          if (result.reason === "unverified") throw new UnverifiedEmail();
          if (result.reason === "disabled") throw new AccountDisabled();
          return null;
        }
        // Only the exact value "1" (the checkbox) means remember; anything else is a short session.
        return { id: result.user.id, email: result.user.email, name: result.user.name, sv: result.user.sessionVersion, remember: isRemembered(credentials?.remember) };
      },
    }),
    // Credentials come from AUTH_GOOGLE_ID / AUTH_GOOGLE_SECRET (read by Auth.js). Without them the provider is off.
    ...(process.env.AUTH_GOOGLE_ID && process.env.AUTH_GOOGLE_SECRET ? [Google] : []),
  ],
  callbacks: {
    // Google: our own rules decide (src/modules/accounts/google.ts). Without a database adapter Auth.js
    // passes this same `user` object on to jwt(), so writing our id and sessionVersion here is what the token carries.
    async signIn({ user, account, profile }) {
      if (account?.provider !== "google") return true;
      const result = await resolveGoogleSignIn({
        sub: account.providerAccountId,
        email: profile?.email,
        emailVerified: profile?.email_verified,
        name: profile?.name,
        image: typeof profile?.picture === "string" ? profile.picture : null,
      });
      if (!result.ok) return `/login?error=${result.code}`;
      user.id = result.user.id;
      user.name = result.user.name;
      (user as { sv?: number }).sv = result.user.sessionVersion;
      (user as { remember?: boolean }).remember = true; // the checkbox cannot cross the Google redirect: always 30 days
      return true;
    },
    jwt({ token, user }) {
      if (user) {
        token.uid = user.id as string;
        token.sv = (user as { sv?: number }).sv ?? 0;
        // Explicit boolean: false = short session; true (also any non-password path) = long.
        token.remember = rememberFlag(user as { remember?: boolean });
      }
      return token;
    },
    session({ session, token }) {
      if (session.user) {
        session.user.id = token.uid as string;
        session.sv = token.sv as number;
      }
      return session;
    },
  },
};

export const { handlers, auth, signIn, signOut } = NextAuth(authConfig);
