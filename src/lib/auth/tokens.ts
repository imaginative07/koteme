import { createHash, randomBytes } from "node:crypto";
import { prisma, type Tx } from "@/lib/db/prisma";

export type TokenPurpose = "verify-email" | "reset-password";

const TTL_MS: Record<TokenPurpose, number> = {
  "verify-email": 24 * 60 * 60 * 1000,
  "reset-password": 60 * 60 * 1000,
};

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

/** Creates a single-use token. Only its hash is stored; the raw token goes in the emailed link. */
export async function createToken(purpose: TokenPurpose, userId: string): Promise<string> {
  const raw = randomBytes(32).toString("base64url");
  const identifier = `${purpose}:${userId}`;
  // One live token per user + purpose: issuing a new one invalidates older links.
  await prisma.verificationToken.deleteMany({ where: { identifier } });
  await prisma.verificationToken.create({
    data: { identifier, token: sha256(raw), expires: new Date(Date.now() + TTL_MS[purpose]) },
  });
  return raw;
}

/** Makes any unused emailed link of this kind stop working. */
export async function deleteTokens(tx: Tx, purpose: TokenPurpose, userId: string): Promise<void> {
  await tx.verificationToken.deleteMany({ where: { identifier: `${purpose}:${userId}` } });
}

/** Consumes a token atomically. Returns the userId, or null if unknown, expired or already used. */
export async function consumeToken(purpose: TokenPurpose, raw: string): Promise<string | null> {
  const token = sha256(raw);
  const row = await prisma.verificationToken.findUnique({ where: { token } });
  if (!row || !row.identifier.startsWith(`${purpose}:`)) return null;
  // deleteMany returns a count, so two concurrent consumers cannot both succeed.
  const { count } = await prisma.verificationToken.deleteMany({
    where: { token, expires: { gt: new Date() } },
  });
  if (count !== 1) return null;
  return row.identifier.slice(purpose.length + 1);
}
