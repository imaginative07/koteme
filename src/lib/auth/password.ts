import { hash, verify } from "@node-rs/argon2";
import { createHash } from "node:crypto";

// OWASP-recommended argon2id baseline (m=19 MiB, t=2, p=1).
const OPTIONS = { memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

export const MIN_PASSWORD_LENGTH = 10;
export const MAX_PASSWORD_LENGTH = 200;

export function hashPassword(password: string): Promise<string> {
  return hash(password, OPTIONS);
}

export async function verifyPassword(stored: string, password: string): Promise<boolean> {
  try {
    return await verify(stored, password);
  } catch {
    return false;
  }
}

/** Legacy CodeIgniter passwords were md5(password). The import stores argon2id(md5_hex) so bare md5 never sits at rest. */
export function md5Hex(input: string): string {
  return createHash("md5").update(input, "utf8").digest("hex");
}

export function wrapLegacyMd5(md5HexValue: string): Promise<string> {
  return hash(md5HexValue.toLowerCase(), OPTIONS);
}

export function verifyLegacyPassword(wrapped: string, password: string): Promise<boolean> {
  return verifyPassword(wrapped, md5Hex(password));
}

// Fixed dummy hash so a login for an unknown email costs the same time as a real one.
let dummyHash: Promise<string> | undefined;
export async function burnPasswordCheck(password: string): Promise<void> {
  dummyHash ??= hashPassword("dummy-password-for-timing");
  await verifyPassword(await dummyHash, password);
}
