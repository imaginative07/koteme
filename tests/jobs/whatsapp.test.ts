import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { tenantDb } from "@/lib/tenancy/tenant-db";
import { customerWhatsApp, toE164, type WhatsAppSender } from "@/lib/notify/whatsapp";
import { createCustomer } from "@/modules/customers/service";
import { createJob, setWorkStatus } from "@/modules/jobs/service";
import { STATUS_PER_RECIPIENT_DAILY, WHATSAPP_DAILY_LIMIT, notifyJobStatus, statusMessage } from "@/modules/jobs/notify";
import { resetDb } from "../helpers";

function fake(configured = true, fail = false) {
  const sent: { to: string; body: string }[] = [];
  const sender: WhatsAppSender = {
    configured: () => configured,
    send: async (to, body) => {
      if (fail) return { ok: false, error: "Provider error (500)" };
      sent.push({ to, body });
      return { ok: true };
    },
  };
  return { sender, sent };
}

let orgId: string, jobId: string;
beforeEach(async () => {
  await resetDb();
  orgId = (await prisma.organization.create({ data: { name: "Asha Prints", phone: "+91 90000 11111" } })).id;
  const db = tenantDb(orgId);
  const c = await createCustomer(db, { companyName: "Ravi Traders", contactPerson: "Ravi", mobile: "9876543210" });
  jobId = (await createJob(db, { customerId: c.id, title: "Visiting cards" })).id;
});

describe("WhatsApp on job status change", () => {
  it("normalises Indian numbers", () => {
    expect(toE164("98765 43210")).toBe("+919876543210");
    expect(toE164("09876543210")).toBe("+919876543210");
    expect(toE164("919876543210")).toBe("+919876543210");
    expect(toE164("+44 7700 900123")).toBe("+447700900123");
    expect(toE164("12345")).toBeNull();
    expect(toE164("0201234567")).toBeNull(); // landline
    expect(customerWhatsApp({ mobile: "9876543210", whatsapp: "9000000009" })).toBe("+919876543210");
    expect(customerWhatsApp({ mobile: null, whatsapp: "9000000009" })).toBe("+919000000009");
    expect(customerWhatsApp({ mobile: "0201234567", whatsapp: "9000000009" })).toBe("+919000000009");
    expect(customerWhatsApp(null)).toBeNull();
  });
  it("sends a readable message to the customer's number and logs it", async () => {
    const { sender, sent } = fake();
    expect(await notifyJobStatus(sender, { organizationId: orgId, jobId, status: "COMPLETED" })).toEqual({ sent: true });
    expect(sent).toEqual([{ to: "+919876543210", body: 'Hello Ravi, your order "Visiting cards" with Asha Prints is ready. For any questions call +91 90000 11111. Thank you.' }]);
    expect(await prisma.messageLog.count({ where: { organizationId: orgId, status: "SENT" } })).toBe(1);
  });
  it("does not send when switched off, not set up, or no number; a provider failure is logged, not thrown", async () => {
    const { sender } = fake();
    await prisma.organization.update({ where: { id: orgId }, data: { whatsappOnStatus: false } });
    expect(await notifyJobStatus(sender, { organizationId: orgId, jobId, status: "ONGOING" })).toMatchObject({ sent: false, reason: /off in Settings/ });
    await prisma.organization.update({ where: { id: orgId }, data: { whatsappOnStatus: true } });
    expect(await notifyJobStatus(fake(false).sender, { organizationId: orgId, jobId, status: "ONGOING" })).toMatchObject({ sent: false, reason: /not set up/ });
    expect(await notifyJobStatus(fake(true, true).sender, { organizationId: orgId, jobId, status: "ONGOING" })).toMatchObject({ sent: false });
    expect(await prisma.messageLog.count({ where: { status: "FAILED" } })).toBe(1);
    await prisma.customer.updateMany({ data: { mobile: null } });
    expect(await notifyJobStatus(sender, { organizationId: orgId, jobId, status: "ONGOING" })).toMatchObject({ sent: false, reason: /no valid/ });
    expect(await notifyJobStatus(sender, { organizationId: "other", jobId, status: "ONGOING" })).toMatchObject({ sent: false, reason: /not found/ });
  });
  it("stops at the per-number, per-unit and platform daily caps, counting other units' messages to that number", async () => {
    const { sender, sent } = fake();
    const send = () => notifyJobStatus(sender, { organizationId: orgId, jobId, status: "ONGOING" });
    const other = (await prisma.organization.create({ data: { name: "Other" } })).id;
    const log = (organizationId: string, recipient: string, count: number) =>
      prisma.messageLog.createMany({ data: Array.from({ length: count }, () => ({ organizationId, channel: "whatsapp", recipient, status: "SENT" })) });

    await log(other, "+919876543210", STATUS_PER_RECIPIENT_DAILY);
    expect(await send()).toMatchObject({ sent: false, reason: /enough/ });
    await prisma.messageLog.deleteMany();
    await log(orgId, "+919000000000", WHATSAPP_DAILY_LIMIT);
    expect(await send()).toMatchObject({ sent: false, reason: /Daily/ });
    await prisma.messageLog.deleteMany();
    await log(other, "+919000000000", 5);
    vi.stubEnv("WHATSAPP_PLATFORM_DAILY_LIMIT", "5");
    expect(await send()).toMatchObject({ sent: false, reason: /busy/ });
    vi.unstubAllEnvs();
    expect(sent).toEqual([]);
  });
  it("only a real change counts as a change", async () => {
    const db = tenantDb(orgId);
    expect(await setWorkStatus(db, jobId, "PENDING")).toEqual({ changed: false, status: "PENDING" });
    expect(await setWorkStatus(db, jobId, "DELIVERED")).toEqual({ changed: true, status: "DELIVERED" });
  });
  it("message wording per status", () => {
    expect(statusMessage({ name: "A", job: "J", unit: "U", status: "DELIVERED" })).toBe('Hello A, your order "J" with U has been delivered. Thank you.');
  });
});
