/** LOCAL DEV ONLY: renders a sample quotation PDF for a unit as if on Pro (logo + terms). Usage: sample-pdf.ts <legacyUserId> <out.pdf> */
import { writeFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
process.loadEnvFile(".env.local");
async function main() {
  const { renderQuotationPdf } = await import("../../src/modules/quotations/pdf");
  const p = new PrismaClient();
  const org = await p.organization.findUniqueOrThrow({ where: { legacyUserId: Number(process.argv[2]) } });
  const logo = await p.organizationLogo.findUnique({ where: { organizationId: org.id } });
  const spec = { product: "Brochures", quantity: 1000, pagesInItem: 12, itemSize: { kind: "standard", value: "1/16" }, printing: { kind: "offset", sheetSize: "23X36", paper: { quality: "Art paper", gsm: 300 }, colors: 4, sides: "one", samePrinting: true }, lamination: { type: "Matt Lamination", bothSides: true } };
  const result = { sheets: { size: "23X36", count: 375 }, lines: [], subtotal: 10499.78, serviceCharge: 0, total: 10499.78, totalRounded: 10499.78 };
  const pdf = await renderQuotationPdf({
    unit: { name: org.name, address: org.address, city: org.city, state: org.state, gstin: org.gstin, phone: org.phone, altPhone: org.altPhone, termsText: org.termsText },
    showBranding: true,
    logo: logo ? Buffer.from(logo.data) : null,
    customer: { companyName: "Sample Customer", contactPerson: "Contact", mobile: "9000000000" },
    quotation: { number: "Q-2026-00001", status: "FINALISED", revision: 1, date: new Date(), subtotal: 10500, tax: 1890, total: 12390, doc: { version: 1, gstPercent: 18, items: [{ title: "Brochure", total: 10500, parts: [{ label: "Main", spec, result, error: null, price: 10500 }] }] } },
  });
  writeFileSync(process.argv[3], pdf);
  await p.$disconnect();
}
main();
export {};
