import type { TenantDb } from "@/lib/tenancy/tenant-db";

/**
 * Database-backed limits for quotation emails (survive restarts, shared by every server instance):
 * - per unit: 30 per hour, 150 per day;
 * - per quotation: at most 3 distinct recipients per day other than the customer's saved email.
 * Counts are checked then the send is logged; two simultaneous sends may each pass once (soft limit).
 */
export const EMAIL_LIMITS = { perUnitHour: 30, perUnitDay: 150, extraRecipientsPerQuotationDay: 3 };

export class EmailLimitError extends Error {}

const HOUR = 60 * 60 * 1000;

export async function checkAndLogQuotationEmail(
  db: TenantDb,
  args: { quotationId: string; to: string; customerEmail: string | null; userId: string },
  now = new Date(),
) {
  const to = args.to.trim().toLowerCase();
  const customer = args.customerEmail?.trim().toLowerCase() ?? null;
  const [hour, day] = await Promise.all([
    db.emailLog.count({ where: { createdAt: { gte: new Date(now.getTime() - HOUR) } } }),
    db.emailLog.count({ where: { createdAt: { gte: new Date(now.getTime() - 24 * HOUR) } } }),
  ]);
  if (hour >= EMAIL_LIMITS.perUnitHour) throw new EmailLimitError("Too many emails this hour. Try again later.");
  if (day >= EMAIL_LIMITS.perUnitDay) throw new EmailLimitError("Daily email limit reached. Try again tomorrow.");
  if (to !== customer) {
    const recent = await db.emailLog.findMany({
      where: { quotationId: args.quotationId, createdAt: { gte: new Date(now.getTime() - 24 * HOUR) } },
      select: { recipient: true },
    });
    const extra = new Set(recent.map((r) => r.recipient).filter((r) => r !== customer));
    if (!extra.has(to) && extra.size >= EMAIL_LIMITS.extraRecipientsPerQuotationDay) {
      throw new EmailLimitError("This quotation was already sent to 3 other addresses today. Save the customer's email to send it to them.");
    }
  }
  await db.emailLog.create({ data: { quotationId: args.quotationId, recipient: to, sentById: args.userId } as never });
}
