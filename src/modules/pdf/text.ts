import type { Script } from "./fonts";

export const INK = "#16181d";
export type Style = { size: number; bold?: boolean; color?: string; spacing?: number };

/** Which font subset covers a character (fontsource unicode-range subsets). */
export function scriptOf(ch: string): Script {
  const c = ch.codePointAt(0)!;
  if ((c >= 0x0900 && c <= 0x097f) || (c >= 0xa8e0 && c <= 0xa8ff) || (c >= 0x1cd0 && c <= 0x1cf9) || c === 0x200c || c === 0x200d || c === 0x20b9 || c === 0x20a8 || c === 0x25cc) return "dev";
  if (c <= 0xff || (c >= 0x2000 && c <= 0x206f) || c === 0x20ac || c === 0x2122) return "latin";
  return "latinExt";
}

/** Splits text into runs of one script; spaces join the current run. Punctuation does not: only the latin files have it. */
export function scriptRuns(text: string): { script: Script; text: string }[] {
  const runs: { script: Script; text: string }[] = [];
  for (const ch of Array.from(text)) {
    const neutral = /\s/.test(ch);
    const script = neutral && runs.length ? runs[runs.length - 1].script : scriptOf(ch);
    const last = runs[runs.length - 1];
    if (last && last.script === script) last.text += ch;
    else runs.push({ script, text: ch });
  }
  return runs;
}

/** Measuring, wrapping and drawing text of mixed scripts. The fonts must be registered on the document. */
export function textTools(doc: PDFKit.PDFDocument) {
  const setFont = (script: Script, s: Style) => doc.font(`${script}-${s.bold ? 700 : 400}`).fontSize(s.size);
  const widthOf = (text: string, s: Style) =>
    scriptRuns(text).reduce((a, r) => a + setFont(r.script, s).widthOfString(r.text, { characterSpacing: s.spacing ?? 0 }), 0);
  const leading = (s: Style) => s.size * 1.5;

  const graphemes = new Intl.Segmenter("en", { granularity: "grapheme" });
  const wrap = (text: string, w: number, s: Style): string[] => {
    const out: string[] = [];
    for (const paragraph of text.split(/\r?\n/)) {
      let line = "";
      for (const word of paragraph.split(/\s+/).filter(Boolean)) {
        const next = line ? `${line} ${word}` : word;
        if (widthOf(next, s) <= w) {
          line = next;
          continue;
        }
        if (line) out.push(line);
        line = "";
        // A word wider than the column is cut between characters.
        for (const { segment } of graphemes.segment(word)) {
          if (line && widthOf(line + segment, s) > w) {
            out.push(line);
            line = "";
          }
          line += segment;
        }
      }
      out.push(line);
    }
    return out;
  };
  /** One line with its top at y; `right` = the x it ends at. */
  const drawLine = (text: string, at: { x: number } | { right: number }, y: number, s: Style) => {
    let x = "x" in at ? at.x : at.right - widthOf(text, s);
    for (const r of scriptRuns(text)) {
      setFont(r.script, s).fillColor(s.color ?? INK);
      const w = doc.widthOfString(r.text, { characterSpacing: s.spacing ?? 0 });
      doc.text(r.text, x, y + s.size * 1.1, { lineBreak: false, baseline: "alphabetic", characterSpacing: s.spacing ?? 0 });
      x += w;
    }
  };
  return { widthOf, leading, wrap, drawLine };
}
