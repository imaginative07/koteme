/**
 * One-off fixes for data errors carried over from the old app (owner request 2026-11-30):
 *  1. sheet_area = 0 on some sheets → label W × H (inches) × 645.16, rounded (the rule every other
 *     stored area follows, e.g. 18X23 → 414 × 645.16 = 267096). Lamination prices from this area.
 *  2. paper_type 0 ("not set") on a unit's own sheets → 1 (regular paper; no special paper exists for them).
 *  6. A unit's paper GSM row for a sheet size that does not exist (e.g. "31x41") → the one sheet with the
 *     same whole-inch size ("31.5X41.5"); ambiguous or no match → left as is and reported.
 *  5. HTML left in text by the old app's rich-text inputs ("<div>Duplex Greyback</div>", "…<br>") in
 *     price rows (default + the unit's) and in imported quotations' printed descriptions → plain text.
 *  4. A unit's paper GSM row with thickness 0 (a typo; the same paper at 90 GSM / same price exists
 *     in the defaults) → removed, so the form never offers "0 GSM".
 *  3. A unit's Natural Kraft override of ₹559995/kg (typo; default ₹55/kg, never used in a quotation)
 *     → reset to the default.
 * Goes through the normal price-list service (same validation and rules as editing on screen).
 *   npx tsx scripts/migrate-legacy/fix-price-data.ts --unit 3            # dry run
 *   npx tsx scripts/migrate-legacy/fix-price-data.ts --unit 3 --apply
 */
process.loadEnvFile(".env.local");
const apply = process.argv.includes("--apply");
const unitArg = Number(process.argv[process.argv.indexOf("--unit") + 1]);

const areaOf = (label: string) => {
  const [w, h] = label.toUpperCase().split("X").map(Number);
  return (Math.round(w * h * 645.16)).toFixed(2);
};

async function main() {
  const { prisma } = await import("../../src/lib/db/prisma");
  const { saveGlobal, saveUnitRow, deleteUnitRow } = await import("../../src/modules/price-masters/service");
  const admin = await prisma.user.findFirstOrThrow({ where: { platformRole: "SUPERADMIN" } });
  const sa = { userId: admin.id, platformRole: "SUPERADMIN" as const };
  const org = unitArg ? await prisma.organization.findUniqueOrThrow({ where: { legacyUserId: unitArg } }) : null;
  const owner = org ? await prisma.membership.findFirstOrThrow({ where: { organizationId: org.id, role: "OWNER" } }) : null;
  const ua = org && owner ? { userId: owner.userId, organizationId: org.id, role: "OWNER" as const } : null;

  const sheets = await prisma.priceItem.findMany({ where: { table: "sheet", OR: [{ organizationId: null }, ...(org ? [{ organizationId: org.id }] : [])] } });
  for (const s of sheets) {
    const d = s.data as Record<string, string | number>;
    const next = { ...d };
    if (Number(d.sheet_area) === 0) next.sheet_area = areaOf(String(d.sheet_size));
    if (s.organizationId && Number(d.paper_type) === 0) next.paper_type = 1;
    if (JSON.stringify(next) === JSON.stringify(d)) continue;
    console.log(`${s.organizationId ? "unit  " : "global"} sheet ${d.sheet_size}: area ${d.sheet_area} → ${next.sheet_area}, paper type ${d.paper_type} → ${next.paper_type}`);
    if (apply) {
      if (s.organizationId) await saveUnitRow(ua!, "sheet", next, s.id);
      else await saveGlobal(sa, "sheet", next, s.id);
    }
  }

  if (org && ua) {
    const kraft = await prisma.priceItem.findFirst({ where: { table: "gsm_prices", organizationId: org.id, naturalKey: { contains: "natural kraft" } } });
    const d = kraft?.data as Record<string, string> | undefined;
    if (kraft && d && Number(d.paper_price_per_kg) > 10_000) {
      const global = await prisma.priceItem.findFirst({ where: { id: kraft.baseId ?? "" } });
      console.log(`unit   Natural Kraft ₹${d.paper_price_per_kg}/kg → reset to default ₹${(global?.data as Record<string, string> | undefined)?.paper_price_per_kg}/kg`);
      if (apply) await deleteUnitRow(ua, kraft.id);
    }
  }
  if (org && ua) {
    const zero = (await prisma.priceItem.findMany({ where: { table: "paper_gsm", organizationId: org.id } })).filter((r) => Number((r.data as Record<string, unknown>).gsm_thickness) <= 0);
    for (const r of zero) {
      const d = r.data as Record<string, unknown>;
      console.log(`unit   paper GSM row ${d.paper_quality} ${d.gsm_thickness} GSM on ${d.sheet_size} (₹${d.gsm_price}) → removed`);
      if (apply) await deleteUnitRow(ua, r.id);
    }
  }
  const { plainText } = await import("../../src/lib/text");
  const HTML = /<\/?[a-z][^>]*>|&(nbsp|amp|lt|gt|quot|#\d+);/i;
  const priceRows = await prisma.priceItem.findMany({ where: { OR: [{ organizationId: null }, ...(org ? [{ organizationId: org.id }] : [])] } });
  for (const r of priceRows) {
    const d = r.data as Record<string, unknown>;
    // HTML, or text that cleaning would change (e.g. a double space) — store the clean form.
    if (!Object.values(d).some((v) => typeof v === "string" && (HTML.test(v) || plainText(v) !== v))) continue;
    const clean = Object.fromEntries(Object.entries(d).map(([k, v]) => [k, typeof v === "string" ? plainText(v) : v]));
    console.log(`${r.organizationId ? "unit  " : "global"} ${r.table}: ${JSON.stringify(d)} → ${JSON.stringify(clean)}`);
    if (apply) {
      if (r.organizationId) await saveUnitRow(ua!, r.table, clean, r.id);
      else await saveGlobal(sa, r.table, clean, r.id);
    }
  }
  if (org) {
    for (const q of await prisma.quotation.findMany({ where: { organizationId: org.id, legacyId: { not: null } }, select: { id: true, number: true, itemsJson: true } })) {
      const doc = q.itemsJson as { items: { parts: { legacyDescription?: string[] }[] }[] };
      let changed = false;
      for (const it of doc.items) for (const part of it.parts) if (part.legacyDescription?.some((l) => HTML.test(l))) {
        part.legacyDescription = part.legacyDescription.map(plainText);
        changed = true;
      }
      if (!changed) continue;
      console.log(`unit   quotation ${q.number}: description cleaned (prices unchanged)`);
      if (apply) await prisma.quotation.update({ where: { id: q.id }, data: { itemsJson: doc as never, version: { increment: 1 } } });
    }
  }
  if (org && ua) {
    const sheetLabels = (await prisma.priceItem.findMany({ where: { table: "sheet", OR: [{ organizationId: null }, { organizationId: org.id }] } })).map((r) => String((r.data as Record<string, unknown>).sheet_size));
    const whole = (l: string) => l.toLowerCase().split("x").map((n) => Math.trunc(Number(n))).join("x");
    for (const r of await prisma.priceItem.findMany({ where: { table: "paper_gsm", organizationId: org.id } })) {
      const d = r.data as Record<string, unknown>;
      const size = String(d.sheet_size);
      if (sheetLabels.some((l) => l.toLowerCase() === size.toLowerCase())) continue;
      const candidates = [...new Set(sheetLabels.filter((l) => whole(l) === whole(size)))];
      if (candidates.length !== 1) {
        console.log(`unit   paper GSM ${d.paper_quality} ${d.gsm_thickness} on "${size}": no single matching sheet (${candidates.join(", ") || "none"}) — left as is`);
        continue;
      }
      const next = { ...d, sheet_size: candidates[0].toLowerCase() };
      const existing = await prisma.priceItem.findFirst({ where: { table: "paper_gsm", organizationId: org.id, naturalKey: r.naturalKey.replace(size.toLowerCase(), String(next.sheet_size)) } });
      if (existing) {
        const same = JSON.stringify(existing.data) === JSON.stringify(next);
        console.log(`unit   paper GSM ${d.paper_quality} ${d.gsm_thickness}: "${size}" row ${same ? "duplicates the corrected row → removed" : "differs from the existing corrected row — left, check by hand"}`);
        if (apply && same) await deleteUnitRow(ua, r.id);
        continue;
      }
      console.log(`unit   paper GSM ${d.paper_quality} ${d.gsm_thickness}: sheet "${size}" → "${next.sheet_size}"`);
      if (apply) await saveUnitRow(ua, "paper_gsm", next, r.id);
    }
  }
  console.log(apply ? "APPLIED" : "DRY RUN (add --apply)");
  await prisma.$disconnect();
}
main();
export {};
