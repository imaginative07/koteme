import { beforeEach, describe, expect, it } from "vitest";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import type { WhatsAppSender } from "@/lib/notify/whatsapp";
import { createShareLink, defaultMessage, isPreviewBot, listShareLinks, resolveShare, revokeShareLink, sendQuotationAutomatically, waLink } from "@/modules/quotations/share";
import { quotationFile, quotationName } from "@/modules/quotations/name";
import { resetDb } from "../helpers";

const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
let aId: string, bId: string, qId: string, custId: string;
const A = () => ({ userId: "uA", organizationId: aId });
const tokenOf = (url: string) => url.split("/s/")[1];

beforeEach(async () => {
  await resetDb();
  aId = (await prisma.organization.create({ data: { name: "Sharma Offset", phone: "9876543210", status: "ACTIVE" } })).id;
  bId = (await prisma.organization.create({ data: { name: "Other", status: "ACTIVE" } })).id;
  custId = (await prisma.customer.create({ data: { organizationId: aId, companyName: "Ramesh Traders", contactPerson: "Ramesh", mobile: "+919812345678" } })).id;
  qId = (await prisma.quotation.create({
    data: { organizationId: aId, customerId: custId, number: "Q-2026-0042", status: "FINALISED", revision: 1, finalisedAt: new Date(), itemsJson: { version: 1, items: [] } as never, subtotal: D(11000), taxAmount: D(1390), total: D(12390) },
  })).id;
});

function fakeSender(over: Partial<WhatsAppSender> = {}) {
  const sent: { to: string; body: string; doc?: string }[] = [];
  const s: WhatsAppSender = {
    configured: () => true,
    send: async (to, body) => (sent.push({ to, body }), { ok: true }),
    sendDocument: async (to, doc) => (sent.push({ to, body: doc.caption, doc: doc.filename }), { ok: true }),
    ...over,
  };
  return { s, sent };
}

describe("share links", () => {
  it("message, wa.me link and a working public link", async () => {
    const r = await createShareLink(A(), qId);
    expect(r.message).toContain("Hello Ramesh, your quotation Q-2026-0042 from Sharma Offset is ready.");
    expect(r.message).toContain("₹12,390");
    expect(r.message).toContain(r.url);
    expect(r.phone).toBe("+919812345678");
    expect(waLink(r.phone, "hi there")).toBe("https://wa.me/919812345678?text=hi%20there");
    expect(waLink(null, "x")).toBe("https://wa.me/?text=x");
    const s = await resolveShare(tokenOf(r.url));
    expect(s).toMatchObject({ state: "ok", unit: { name: "Sharma Offset" }, quotation: { number: "Q-2026-0042", total: 12390 } });
    expect(JSON.stringify(s)).not.toContain("Ramesh"); // no customer data for the public page
    expect(await prisma.quotationShare.count({ where: { tokenHash: tokenOf(r.url) } })).toBe(0); // raw token never stored
  });
  it("revision in progress or newer revision → updated; cancelled; expired; switched off; suspended unit", async () => {
    const r = await createShareLink(A(), qId);
    const t = tokenOf(r.url);
    await prisma.quotation.update({ where: { id: qId }, data: { status: "DRAFT", revision: 2 } });
    expect((await resolveShare(t)).state).toBe("updated");
    await prisma.quotation.update({ where: { id: qId }, data: { status: "FINALISED" } });
    expect((await resolveShare(t)).state).toBe("updated"); // never silently shows revision 2
    const r2 = await createShareLink(A(), qId);
    expect((await resolveShare(tokenOf(r2.url))).state).toBe("ok");
    expect((await resolveShare(t, new Date(Date.now() + 31 * 86_400_000))).state).toBe("expired");
    const [link] = await listShareLinks(A(), qId);
    await revokeShareLink(A(), link.id);
    expect((await resolveShare(tokenOf(r2.url))).state).toBe("off");
    await expect(revokeShareLink(A(), link.id)).rejects.toThrow(/already/);
    const r3 = await createShareLink(A(), qId);
    await prisma.organization.update({ where: { id: aId }, data: { spamAt: new Date() } });
    expect((await resolveShare(tokenOf(r3.url))).state).toBe("unavailable");
    await prisma.organization.update({ where: { id: aId }, data: { spamAt: null } });
    await prisma.quotation.update({ where: { id: qId }, data: { status: "CANCELLED" } });
    expect((await resolveShare(tokenOf(r3.url))).state).toBe("cancelled");
    expect((await resolveShare("not-a-token")).state).toBe("not-found");
  });
  it("a revised quotation is named with its revision in the message, public page and PDF file", async () => {
    await prisma.quotation.update({ where: { id: qId }, data: { revision: 3 } });
    const r = await createShareLink(A(), qId);
    expect(r.message).toContain("your quotation Q-2026-0042 Rev 3 from");
    expect((await resolveShare(tokenOf(r.url))).quotation?.number).toBe("Q-2026-0042 Rev 3");
    const { s, sent } = fakeSender();
    await sendQuotationAutomatically(s, A(), qId, "");
    expect(sent[0].doc).toBe("Q-2026-0042-Rev-3.pdf");
    expect([quotationName({ number: null, revision: 1 }), quotationFile({ number: null, revision: 1 }), quotationFile({ number: "Q-1", revision: 1 })]).toEqual(["Draft", "draft-quotation.pdf", "Q-1.pdf"]);
  });
  it("only finalised; other units cannot create, list or switch off", async () => {
    await expect(createShareLink({ userId: "uB", organizationId: bId }, qId)).rejects.toThrow(/not found/);
    const r = await createShareLink(A(), qId);
    const [link] = await listShareLinks(A(), qId);
    expect(await listShareLinks({ userId: "uB", organizationId: bId }, qId)).toEqual([]);
    await expect(revokeShareLink({ userId: "uB", organizationId: bId }, link.id)).rejects.toThrow(/not found/);
    expect((await resolveShare(tokenOf(r.url))).state).toBe("ok");
    await prisma.quotation.update({ where: { id: qId }, data: { status: "DRAFT" } });
    await expect(createShareLink(A(), qId)).rejects.toThrow(/finalised/);
  });
  it("link previews are not views", () => {
    expect(isPreviewBot("WhatsApp/2.23.20.0 A")).toBe(true);
    expect(isPreviewBot("facebookexternalhit/1.1")).toBe(true);
    expect(isPreviewBot("Mozilla/5.0 (Linux; Android 14) Chrome/120 Mobile")).toBe(false);
    expect(defaultMessage({ customer: null, number: "Q-1", unit: "U", total: 1, url: "u" })).toMatch(/^Hello, your quotation/);
  });
});

describe("automatic send (shared number)", () => {
  it("sends the PDF to the saved number with this link; falls back to the link; limits per quotation", async () => {
    const { s, sent } = fakeSender();
    expect(await sendQuotationAutomatically(s, A(), qId, "")).toEqual({ sent: "pdf" });
    expect(sent[0]).toMatchObject({ to: "+919812345678", doc: "Q-2026-0042.pdf" });
    expect(sent[0].body).toMatch(/\/s\/[A-Za-z0-9_-]{43}/);
    const noDoc = fakeSender({ sendDocument: async () => ({ ok: false, error: "x" }) });
    expect(await sendQuotationAutomatically(noDoc.s, A(), qId, "Custom text")).toEqual({ sent: "link" });
    expect(noDoc.sent[0].body).toMatch(/^Custom text\nhttp/);
    // the rejected PDF and the fallback text are two logged provider calls → 3 today → next is refused
    expect(await prisma.messageLog.count({ where: { quotationId: qId } })).toBe(3);
    expect(await sendQuotationAutomatically(s, A(), qId, "")).toEqual({ sent: false, reason: expect.stringMatching(/3 times today/) });
  });
  it("needs a saved customer number and a configured provider; never sends to other units' quotations", async () => {
    const { s } = fakeSender();
    expect(await sendQuotationAutomatically({ ...s, configured: () => false }, A(), qId, "")).toMatchObject({ sent: false, reason: expect.stringMatching(/not set up/) });
    await prisma.customer.update({ where: { id: custId }, data: { mobile: "123" } });
    expect(await sendQuotationAutomatically(s, A(), qId, "")).toMatchObject({ sent: false, reason: expect.stringMatching(/no valid/) });
    await expect(sendQuotationAutomatically(s, { userId: "uB", organizationId: bId }, qId, "")).rejects.toThrow(/not found/);
  });
  it("per-recipient daily cap across quotations", async () => {
    const { s } = fakeSender();
    for (let i = 0; i < 5; i++) {
      await prisma.messageLog.create({ data: { organizationId: bId, channel: "whatsapp", recipient: "+919812345678", status: "SENT" } });
    }
    expect(await sendQuotationAutomatically(s, A(), qId, "")).toMatchObject({ sent: false, reason: expect.stringMatching(/enough WhatsApp/) });
  });
});

describe("end-review fixes (WhatsApp)", () => {
  it("parallel automatic sends never pass the per-quotation cap", async () => {
    const { s, sent } = fakeSender();
    const rs = await Promise.all(Array.from({ length: 8 }, () => sendQuotationAutomatically(s, A(), qId, "")));
    expect(rs.filter((r) => r.sent === "pdf")).toHaveLength(3);
    expect(sent).toHaveLength(3);
  });
  it("timeout on the PDF: no text fallback, logged UNKNOWN", async () => {
    const { s, sent } = fakeSender({ sendDocument: async () => ({ ok: false, error: "No answer", uncertain: true }) });
    expect(await sendQuotationAutomatically(s, A(), qId, "")).toMatchObject({ sent: false, reason: expect.stringMatching(/did not confirm/) });
    expect(sent).toHaveLength(0);
    expect((await prisma.messageLog.findFirstOrThrow({ where: { quotationId: qId } })).status).toBe("UNKNOWN");
  });
  it("unverified units cannot use the shared number", async () => {
    await prisma.organization.update({ where: { id: aId }, data: { status: "PENDING_VERIFICATION" } });
    expect(await sendQuotationAutomatically(fakeSender().s, A(), qId, "")).toMatchObject({ sent: false, reason: expect.stringMatching(/Confirm your email/) });
  });
  it("reuses the link already in the edited message (no second link)", async () => {
    const prepared = await createShareLink(A(), qId);
    const { s, sent } = fakeSender();
    await sendQuotationAutomatically(s, A(), qId, prepared.message);
    expect(sent[0].body.match(/\/s\//g)).toHaveLength(1);
    expect(sent[0].body).toContain(prepared.url);
    expect(await prisma.quotationShare.count({ where: { quotationId: qId } })).toBe(1);
    // a link from another quotation / unknown token is replaced, not kept
    const fake = `${prepared.message}`.replace(prepared.url.split("/s/")[1], "B".repeat(43));
    await sendQuotationAutomatically(s, A(), qId, fake);
    expect(sent[1].body).not.toContain("B".repeat(43));
  });
});
