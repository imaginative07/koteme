import { createHash, randomBytes } from "node:crypto";
import { prisma } from "@/lib/db/prisma";
import { tenantDb } from "@/lib/tenancy/tenant-db";
import { toE164, type WhatsAppSender } from "@/lib/notify/whatsapp";
import { WHATSAPP_DAILY_LIMIT } from "@/modules/jobs/notify";
import { TX_OPTIONS } from "@/modules/billing/credits";
import { quotationPdf } from "./document";
import { MAX_MESSAGE } from "./wa-link";

export { MAX_MESSAGE, waLink } from "./wa-link";

/**
 * Sending a finalised quotation to the customer on WhatsApp (owner decision 2026-12-01):
 * 1. "Send on WhatsApp" — opens the printer's OWN WhatsApp (wa.me) with an editable message and a
 *    public link to view / download the PDF.
 * 2. "Send automatically" — Koteme's shared UltraMsg number sends the PDF file itself (fallback: the link).
 *
 * Public link rules (design review 2026-12-01):
 * - Random 32-byte token in the URL only; the database keeps its sha256. Looked up by hash ONLY, then
 *   everything is read through tenantDb(share.organizationId) — never an id from the URL.
 * - Valid while: not switched off, not expired (30 days), the unit is active (not suspended/spam), and the
 *   quotation is FINALISED at the SAME revision the link was made for. A revision in progress or a newer
 *   finalised revision shows "updated — ask the unit" (never silently new prices).
 * - The shared number is protected: automatic sends only go to the customer's saved number, with DB-counted
 *   limits per quotation, per recipient, per unit and platform-wide.
 */

export const SHARE_DAYS = 30;
const MAX_ACTIVE_LINKS = 20;
const PER_QUOTATION_DAILY = 3;
const PER_RECIPIENT_DAILY = 5;
const platformDailyLimit = () => Number(process.env.WHATSAPP_PLATFORM_DAILY_LIMIT ?? 1000);

export class ShareError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ShareError";
  }
}

export type ShareActor = { userId: string; organizationId: string };

const sha256 = (v: string) => createHash("sha256").update(v).digest("hex");
const TOKEN = /^[A-Za-z0-9_-]{43}$/; // base64url of 32 bytes

export const shareUrl = (token: string) => new URL(`/s/${token}`, process.env.APP_URL ?? "http://localhost:3000").toString();

function rupees(n: number) {
  return `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}

/** Default WhatsApp text; the person sending can edit it. */
export function defaultMessage(p: { customer: string | null; number: string; unit: string; total: number; url: string; unitPhone?: string | null }) {
  const hello = p.customer ? `Hello ${p.customer},` : "Hello,";
  const contact = p.unitPhone ? `\nFor any questions call ${p.unitPhone}.` : "";
  return `${hello} your quotation ${p.number} from ${p.unit} is ready.\nTotal: ${rupees(p.total)}\nView / download: ${p.url}${contact}\nThank you.`;
}

async function finalisedQuotation(actor: ShareActor, quotationId: string) {
  const db = tenantDb(actor.organizationId);
  const q = await db.quotation.findFirst({
    where: { id: quotationId },
    select: { id: true, number: true, status: true, revision: true, total: true, customer: { select: { companyName: true, contactPerson: true, whatsapp: true, mobile: true } } },
  });
  if (!q) throw new ShareError("Quotation not found");
  if (q.status !== "FINALISED" || !q.number) throw new ShareError("Only a finalised quotation can be sent.");
  const org = await db.organization.findFirst({ where: { id: actor.organizationId }, select: { name: true, phone: true } });
  return { db, q, org: org! };
}

/** Creates a 30-day link for the quotation's current revision; returns the raw token (shown once). */
export async function createShareLink(actor: ShareActor, quotationId: string, now = new Date()) {
  const { q, org } = await finalisedQuotation(actor, quotationId);
  const token = randomBytes(32).toString("base64url");
  const orgId = actor.organizationId;
  // Count + insert under the quotation row lock, so parallel requests cannot pass the cap together.
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM Quotation WHERE id = ${quotationId} AND organizationId = ${orgId} FOR UPDATE`;
    const active = await tx.quotationShare.count({ where: { organizationId: orgId, quotationId, revokedAt: null, expiresAt: { gt: now } } });
    if (active >= MAX_ACTIVE_LINKS) throw new ShareError(`This quotation already has ${MAX_ACTIVE_LINKS} active links. Switch some off first.`);
    await tx.quotationShare.create({
      data: { organizationId: orgId, quotationId, revision: q.revision, tokenHash: sha256(token), createdById: actor.userId, expiresAt: new Date(now.getTime() + SHARE_DAYS * 86_400_000) },
    });
  }, TX_OPTIONS);
  const url = shareUrl(token);
  const phone = toE164(q.customer?.whatsapp) ?? toE164(q.customer?.mobile);
  const message = defaultMessage({ customer: q.customer?.contactPerson || q.customer?.companyName || null, number: q.number!, unit: org.name, total: Number(q.total), url, unitPhone: org.phone });
  return { token, url, message, phone };
}

export async function listShareLinks(actor: ShareActor, quotationId: string, now = new Date()) {
  const rows = await tenantDb(actor.organizationId).quotationShare.findMany({ where: { quotationId }, orderBy: { createdAt: "desc" }, take: 50 });
  return rows.map((s) => ({ id: s.id, revision: s.revision, createdAt: s.createdAt, expiresAt: s.expiresAt, views: s.views, lastViewedAt: s.lastViewedAt, active: !s.revokedAt && s.expiresAt > now }));
}

export async function revokeShareLink(actor: ShareActor, shareId: string, now = new Date()) {
  const { count } = await tenantDb(actor.organizationId).quotationShare.updateMany({ where: { id: shareId, revokedAt: null }, data: { revokedAt: now } });
  if (count !== 1) throw new ShareError("Link not found or already switched off.");
}

// ---------------------------------------------------------------- public side

export type ShareState = "ok" | "not-found" | "expired" | "off" | "updated" | "cancelled" | "unavailable";

/**
 * Public lookup. The ONLY query by token; everything after is scoped to the share's own unit.
 * Returns state + (when ok) unit-level display fields only (no customer details on the page).
 */
export async function resolveShare(token: string, now = new Date()) {
  if (!TOKEN.test(token)) return { state: "not-found" as ShareState };
  const share = await prisma.quotationShare.findUnique({ where: { tokenHash: sha256(token) } });
  if (!share) return { state: "not-found" as ShareState };
  const db = tenantDb(share.organizationId);
  const org = await db.organization.findFirst({ where: { id: share.organizationId }, select: { name: true, phone: true, city: true, logoUrl: true, status: true, spamAt: true, isArchive: true } });
  if (!org || org.status === "SUSPENDED" || org.spamAt || org.isArchive) return { state: "unavailable" as ShareState };
  const unit = { name: org.name, phone: org.phone, city: org.city, hasLogo: !!org.logoUrl };
  if (share.revokedAt) return { state: "off" as ShareState, unit };
  if (share.expiresAt <= now) return { state: "expired" as ShareState, unit };
  const q = await db.quotation.findFirst({ where: { id: share.quotationId }, select: { id: true, number: true, status: true, revision: true, total: true, finalisedAt: true } });
  if (!q) return { state: "not-found" as ShareState };
  if (q.status === "CANCELLED") return { state: "cancelled" as ShareState, unit };
  if (q.status !== "FINALISED" || q.revision !== share.revision) return { state: "updated" as ShareState, unit };
  return { state: "ok" as ShareState, unit, share: { id: share.id, organizationId: share.organizationId, expiresAt: share.expiresAt }, quotation: { id: q.id, number: q.number!, total: Number(q.total), date: q.finalisedAt } };
}

/** Link previews (WhatsApp/Facebook) and other bots do not count as views. */
export const isPreviewBot = (ua: string | null) => /facebookexternalhit|WhatsApp\/|Twitterbot|TelegramBot|Slackbot|bot\b|crawler|spider|preview/i.test(ua ?? "");

export async function recordShareView(shareId: string, now = new Date()) {
  await prisma.quotationShare.update({ where: { id: shareId }, data: { views: { increment: 1 }, lastViewedAt: now } });
}

// ---------------------------------------------------------------- automatic send (shared number)

export type AutoSendResult = { sent: "pdf" | "link" } | { sent: false; reason: string };

const LINK_IN_TEXT = /https?:\/\/\S+?\/s\/([A-Za-z0-9_-]{43})/g;

/** The active link of THIS quotation revision already in the edited text (from "Send on WhatsApp"), if any. */
async function reusableLink(actor: ShareActor, quotationId: string, revision: number, text: string, now: Date) {
  for (const m of text.matchAll(LINK_IN_TEXT)) {
    const share = await prisma.quotationShare.findUnique({ where: { tokenHash: sha256(m[1]) } });
    if (share && share.organizationId === actor.organizationId && share.quotationId === quotationId && share.revision === revision && !share.revokedAt && share.expiresAt > now) {
      return shareUrl(m[1]);
    }
  }
  return null;
}

/** Puts exactly one link (this one) in the text, replacing any other share link, within MAX_MESSAGE. */
function withLink(text: string, url: string) {
  const replaced = text.replace(LINK_IN_TEXT, url);
  const body = replaced.includes(url) ? replaced : `${replaced.trimEnd()}\n${url}`;
  if (body.length <= MAX_MESSAGE) return body;
  const rest = body.replace(url, "").slice(0, MAX_MESSAGE - url.length - 1).trimEnd();
  return `${rest}\n${url}`;
}

/**
 * Sends the quotation PDF from Koteme's WhatsApp number to the customer's SAVED number (never a typed one).
 * Only for verified (ACTIVE) units. Limits are reserved BEFORE sending: under the unit's row lock the
 * counts are taken and a PENDING MessageLog row is written, so parallel clicks cannot pass a cap; the row
 * is then marked SENT / FAILED / UNKNOWN. A text fallback (with the link) is used only when the provider
 * clearly rejected the PDF — never after a timeout (it may have been delivered). Every provider call is
 * logged. Never throws for provider problems.
 */
export async function sendQuotationAutomatically(sender: WhatsAppSender, actor: ShareActor, quotationId: string, messageInput: string, now = new Date()): Promise<AutoSendResult> {
  if (!sender.configured()) return { sent: false, reason: "Automatic WhatsApp is not set up yet. Use “Send on WhatsApp” instead." };
  const { db, q, org } = await finalisedQuotation(actor, quotationId);
  const unit = await prisma.organization.findUnique({ where: { id: actor.organizationId }, select: { status: true, spamAt: true } });
  if (unit?.status !== "ACTIVE" || unit.spamAt) return { sent: false, reason: "Confirm your email first to send from Koteme's WhatsApp number. You can still use “Send on WhatsApp”." };
  const to = toE164(q.customer?.whatsapp) ?? toE164(q.customer?.mobile);
  if (!to) return { sent: false, reason: "The customer has no valid WhatsApp or mobile number. Add it to the customer first." };
  const since = new Date(now.getTime() - 86_400_000);
  const orgId = actor.organizationId;

  const reserved = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM Organization WHERE id = ${orgId} FOR UPDATE`;
    const wa = { channel: "whatsapp", createdAt: { gt: since } };
    const [perQuote, perRecipient, perUnit, platform] = await Promise.all([
      tx.messageLog.count({ where: { ...wa, organizationId: orgId, quotationId } }),
      tx.messageLog.count({ where: { ...wa, recipient: to } }),
      tx.messageLog.count({ where: { ...wa, organizationId: orgId } }),
      tx.messageLog.count({ where: wa }),
    ]);
    if (perQuote >= PER_QUOTATION_DAILY) return { reason: `This quotation was already sent ${PER_QUOTATION_DAILY} times today.` };
    if (perRecipient >= PER_RECIPIENT_DAILY) return { reason: "This number has received enough WhatsApp messages today. Try tomorrow or use “Send on WhatsApp”." };
    if (perUnit >= WHATSAPP_DAILY_LIMIT) return { reason: "Your daily WhatsApp limit is reached." };
    if (platform >= platformDailyLimit()) return { reason: "Automatic WhatsApp is busy today. Use “Send on WhatsApp” instead." };
    const log = await tx.messageLog.create({ data: { organizationId: orgId, quotationId, channel: "whatsapp", recipient: to, status: "PENDING", sentById: actor.userId } });
    return { logId: log.id };
  }, TX_OPTIONS);
  if ("reason" in reserved) return { sent: false, reason: reserved.reason! };

  const finish = (id: string, r: { ok: true } | { ok: false; error: string; uncertain?: boolean }) =>
    prisma.messageLog.update({ where: { id }, data: { status: r.ok ? "SENT" : r.uncertain ? "UNKNOWN" : "FAILED", error: r.ok ? null : r.error.slice(0, 300) } });

  try {
    const draft = messageInput.trim();
    const url = (draft && (await reusableLink(actor, quotationId, q.revision, draft, now))) || (await createShareLink(actor, quotationId, now)).url;
    const fallbackText = defaultMessage({ customer: q.customer?.contactPerson || q.customer?.companyName || null, number: q.number!, unit: org.name, total: Number(q.total), url, unitPhone: org.phone });
    const text = withLink(draft || fallbackText, url);

    if (sender.sendDocument) {
      const pdf = await quotationPdf(db, orgId, quotationId);
      if (pdf) {
        const doc = await sender.sendDocument(to, { filename: pdf.file, base64: pdf.pdf.toString("base64"), caption: text });
        await finish(reserved.logId, doc);
        if (doc.ok) return { sent: "pdf" };
        if (doc.uncertain) return { sent: false, reason: "WhatsApp did not confirm in time. Check with the customer before sending again." };
        // Clear rejection of the PDF: send the link as text, logged as its own message.
        const second = await prisma.messageLog.create({ data: { organizationId: orgId, quotationId, channel: "whatsapp", recipient: to, status: "PENDING", sentById: actor.userId } });
        const t = await sender.send(to, text);
        await finish(second.id, t);
        return t.ok ? { sent: "link" } : { sent: false, reason: t.error };
      }
    }
    const t = await sender.send(to, text);
    await finish(reserved.logId, t);
    return t.ok ? { sent: "link" } : { sent: false, reason: t.error };
  } catch (e) {
    await finish(reserved.logId, { ok: false, error: e instanceof Error ? e.message : "error" });
    if (e instanceof ShareError) return { sent: false, reason: e.message };
    throw e;
  }
}
