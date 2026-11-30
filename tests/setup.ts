// Runs in each test worker BEFORE test files import the Prisma client.
process.loadEnvFile(".env.local");
if (!process.env.TEST_DATABASE_URL?.includes("koteme_test")) throw new Error("TEST_DATABASE_URL must point at koteme_test");
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
(process.env as Record<string, string>).NODE_ENV = "test";
process.env.APP_URL = "http://localhost:3000";

// No network in tests: any domain "has a mail server" except ones starting with "nomail." (and the
// reserved / disposable / blocked lists, which are checked before DNS).
const { setMxResolverForTests } = await import("@/lib/auth/email-domain");
setMxResolverForTests(async (domain) => {
  if (domain.startsWith("nomail.")) throw Object.assign(new Error("no data"), { code: "ENODATA" });
  return [{ exchange: `mx.${domain}` }];
});
export {};
