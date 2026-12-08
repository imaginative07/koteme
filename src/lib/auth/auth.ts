import NextAuth, { CredentialsSignin } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import Google from "next-auth/providers/google";
import { resolveGoogleSignIn } from "@/modules/accounts/google";
import { authenticateWithPassword } from "@/modules/accounts/accounts";
import { rateLimit } from "@/lib/rate-limit";
import { normaliseEmail } from "@/lib/auth/email";

class UnverifiedEmail extends CredentialsSignin {
  code = "unverified";
}
class TooManyAttempts extends CredentialsSignin {
  code = "rate_limited";
}

// JWT sessions: Auth.js v5 does not create database sessions for the Credentials provider.
// Revocation works through `sv` (User.sessionVersion), checked by requireSession() on every request.
export const { handlers, auth, signIn, signOut } = NextAuth({
  session: { strategy: "jwt", maxAge: 30 * 24 * 60 * 60 },
  pages: { signIn: "/login", error: "/login" },
  trustHost: true,
  providers: [
    Credentials({
      credentials: { email: {}, password: {} },
      async authorize(credentials) {
        const email = typeof credentials?.email === "string" ? credentials.email : "";
        const password = typeof credentials?.password === "string" ? credentials.password : "";
        if (!email || !password) return null;
        if (!rateLimit(`login:${normaliseEmail(email)}`, 10, 15 * 60 * 1000)) throw new TooManyAttempts();
        const result = await authenticateWithPassword(email, password);
        if (!result.ok) {
          if (result.reason === "unverified") throw new UnverifiedEmail();
          return null;
        }
        return { id: result.user.id, email: result.user.email, name: result.user.name, sv: result.user.sessionVersion };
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
      return true;
    },
    jwt({ token, user }) {
      if (user) {
        token.uid = user.id as string;
        token.sv = (user as { sv?: number }).sv ?? 0;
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
});
