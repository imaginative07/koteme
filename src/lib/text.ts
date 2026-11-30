/**
 * Plain text from a value that may carry HTML (the old app's rich-text inputs left "<div>…</div>",
 * "<br>" and "&nbsp;" in names). Tags are removed, common entities decoded, spaces collapsed.
 * Output is still escaped by React wherever it is shown; this is about clean data, not security.
 */
export function plainText(value: string): string {
  return value
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<\/?[a-z][^>]*>/gi, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, " ")
    .trim();
}
