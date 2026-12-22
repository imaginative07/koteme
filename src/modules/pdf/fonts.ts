import { FONT_DATA } from "./font-data";

/**
 * Fonts of every PDF we make. They are part of the server code, not read from node_modules: the build's file
 * tracing does not see files opened at runtime, so a host that keeps only traced files loses them.
 */
export type FontName = keyof typeof FONT_DATA;
/** Fontsource splits a font by script: each text run uses the file that has its characters (see scriptRuns). */
export type Script = "latin" | "latinExt" | "dev";

const decoded = new Map<FontName, Buffer>();
export function fontFile(name: FontName): Buffer {
  let font = decoded.get(name);
  if (!font) decoded.set(name, (font = Buffer.from(FONT_DATA[name], "base64")));
  return font;
}

/** Makes "<script>-<weight>" usable in doc.font(). */
export function registerFonts(doc: PDFKit.PDFDocument) {
  for (const name of Object.keys(FONT_DATA) as FontName[]) doc.registerFont(name, fontFile(name));
}
