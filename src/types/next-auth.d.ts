import "next-auth";

declare module "next-auth" {
  interface Session {
    sv?: number;
    user: { id: string; email?: string | null; name?: string | null };
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    uid?: string;
    sv?: number;
  }
}
