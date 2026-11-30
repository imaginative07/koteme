import PDFDocument from "pdfkit";
import { prisma } from "@/lib/db/prisma";

export class LogoError extends Error {}
export const MAX_LOGO_BYTES = 500 * 1024;
/** Pixel limit: pdfkit decodes PNGs with transparency fully in memory (w × h × channels), synchronously. */
export const MAX_LOGO_SIDE = 2000;

/** Width/height from the PNG IHDR or the JPEG SOF marker, without decoding pixels. null if not found. */
export function imageSize(bytes: Uint8Array, mime: "image/png" | "image/jpeg"): { width: number; height: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (mime === "image/png") {
    // signature (8) + IHDR length (4) + "IHDR" (4) + width (4) + height (4)
    if (bytes.length < 24 || String.fromCharCode(...bytes.subarray(12, 16)) !== "IHDR") return null;
    // pdfkit's PNG reader lets a LATER IHDR overwrite the size: refuse files with more than one.
    let ihdr = 0;
    for (let i = 8; i + 8 <= bytes.length; ) {
      const len = view.getUint32(i);
      if (String.fromCharCode(...bytes.subarray(i + 4, i + 8)) === "IHDR") ihdr++;
      i += 12 + len;
    }
    if (ihdr !== 1) return null;
    return { width: view.getUint32(16), height: view.getUint32(20) };
  }
  let i = 2;
  while (i + 9 < bytes.length) {
    if (bytes[i] !== 0xff) return null;
    const marker = bytes[i + 1];
    const len = view.getUint16(i + 2);
    // SOF0..SOF15 except DHT (C4), JPG (C8), DAC (CC)
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: view.getUint16(i + 5), width: view.getUint16(i + 7) };
    }
    i += 2 + len;
  }
  return null;
}

/** Detects PNG/JPEG from the file's first bytes (the browser-sent type and file name are not trusted). */
export function sniffImage(bytes: Uint8Array): "image/png" | "image/jpeg" | null {
  if (bytes.length > 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => bytes[i] === b)) return "image/png";
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  return null;
}

/** Owner only (checked by caller). Validates size, real type, and that the PDF library can decode it. */
export async function setLogo(organizationId: string, bytes: Uint8Array) {
  if (bytes.length === 0) throw new LogoError("Choose an image file.");
  if (bytes.length > MAX_LOGO_BYTES) throw new LogoError("The logo must be 500 KB or smaller.");
  const mime = sniffImage(bytes);
  if (!mime) throw new LogoError("Upload a PNG or JPEG image.");
  const size = imageSize(bytes, mime);
  if (!size || size.width < 1 || size.height < 1) throw new LogoError("This image file could not be read. Try saving it again as PNG or JPEG.");
  if (size.width > MAX_LOGO_SIDE || size.height > MAX_LOGO_SIDE) {
    throw new LogoError(`The logo is ${size.width} × ${size.height} pixels; use at most ${MAX_LOGO_SIDE} × ${MAX_LOGO_SIDE}.`);
  }
  // Also check the size pdfkit itself will use (its parser is the one that decodes at render time).
  let decoded: { width: number; height: number };
  try {
    // openImage exists at runtime (pdfkit image mixin) but is missing from @types/pdfkit.
    decoded = (new PDFDocument({ autoFirstPage: false }) as unknown as { openImage(src: Buffer): { width: number; height: number } }).openImage(Buffer.from(bytes));
  } catch {
    throw new LogoError("This image file could not be read. Try saving it again as PNG or JPEG.");
  }
  if (decoded.width !== size.width || decoded.height !== size.height || decoded.width > MAX_LOGO_SIDE || decoded.height > MAX_LOGO_SIDE) {
    throw new LogoError("This image file could not be read safely. Try saving it again as PNG or JPEG.");
  }
  const data = Buffer.from(bytes);
  await prisma.organizationLogo.upsert({ where: { organizationId }, create: { organizationId, mime, data }, update: { mime, data } });
  await prisma.organization.update({ where: { id: organizationId }, data: { logoUrl: "db" } });
}

export async function removeLogo(organizationId: string) {
  await prisma.organizationLogo.deleteMany({ where: { organizationId } });
  await prisma.organization.update({ where: { id: organizationId }, data: { logoUrl: null } });
}

export async function getLogo(organizationId: string) {
  return prisma.organizationLogo.findUnique({ where: { organizationId } });
}
