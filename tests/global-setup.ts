import { execSync } from "node:child_process";

// Applies migrations to the local TEST database (never the dev or a hosted one).
export default function setup() {
  process.loadEnvFile(".env.local");
  const url = process.env.TEST_DATABASE_URL;
  if (!url || !url.includes("koteme_test")) throw new Error("TEST_DATABASE_URL must point at koteme_test");
  execSync("npx prisma migrate deploy", { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
}
