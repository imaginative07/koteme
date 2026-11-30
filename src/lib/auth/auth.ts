import NextAuth, { CredentialsSignin } from "next-auth";
import Credentials from "next-auth/providers/credentials";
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
  pages: { signIn: "/login" },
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
  ],
  callbacks: {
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
