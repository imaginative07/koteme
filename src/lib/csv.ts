/** RFC 4180 CSV rows exactly as in the file, blank ones included, so that index + 1 is the row number people see. */
export function csvRows(text: string, delimiter = ","): string[][] {
  const s = text.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === "") quoted = true;
    else if (c === delimiter) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

/** RFC 4180 CSV parser (quotes, doubled quotes, CR/LF), tolerant of a UTF-8 BOM. Blank rows are left out. */
export const parseCsv = (text: string) => csvRows(text).filter((r) => r.some((c) => c.trim() !== ""));
