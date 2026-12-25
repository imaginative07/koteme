/** How a quotation is named everywhere: "Q-2026-00001", then "Q-2026-00001 Rev 2" once it was edited after finalising. */
export const quotationName = (q: { number: string | null; revision: number }) => (q.number ? `${q.number}${q.revision > 1 ? ` Rev ${q.revision}` : ""}` : "Draft");

/** The same as a file name: "Q-2026-00001-Rev-2.pdf". */
export const quotationFile = (q: { number: string | null; revision: number }) =>
  `${(q.number ? quotationName(q) : "draft-quotation").replace(/ /g, "-").replace(/[^A-Za-z0-9-]/g, "")}.pdf`;
