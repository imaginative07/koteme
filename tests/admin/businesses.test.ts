import { beforeEach, describe, expect, it, vi } from "vitest";

const mail = vi.hoisted(() => ({ fail: false, sent: [] as { to: string; text: string }[] }));
vi.mock("@/lib/notify/email", () => ({
  sendEmail: vi.fn(async (e: { to: string; text: string }) => {
    if (mail.fail) throw new Error("SMTP_URL is not configured");
    mail.sent.push(e);
  }),
}));

import { prisma } from "@/lib/db/prisma";
import { authenticateWithPassword, resetPassword } from "@/modules/accounts/accounts";
import { AdminError, markSpam, unmarkSpam } from "@/modules/admin/service";
import { createBusiness, isRemoved, ownerSetPasswordLink, removeBusiness, restoreBusiness, updateBusiness, verifyUser } from "@/modules/admin/businesses";
import { resetDb } from "../helpers";

const url = (p: string) => `http://localhost${p}`;
const tokenOf = (link: string) => new URL(link).searchParams.get("token")!;
const ADMIN = { userId: "a", platformRole: "ADMIN" };
let sa: { userId: string; platformRole: string };
const input = (over: Record<string, unknown> = {}) => ({ ownerName: "Ravi Kumar", email: "Ravi@PrintShop.in", phone: "+91 98765 43210", unitName: "Ravi Offset", city: "Hyderabad", state: "Telangana", ...over });

beforeEach(async () => {
  await resetDb();
  mail.fail = false;
  mail.sent = [];
  sa = { userId: (await prisma.user.create({ data: { name: "Super", email: "sa@x.test", platformRole: "SUPERADMIN", emailVerified: new Date() } })).id, platformRole: "SUPERADMIN" };
});

describe("create business", () => {
  it("creates an active unit + verified owner with credits; the link sets the password and logs in", async () => {
    const r = await createBusiness(sa, input(), url);
    expect(r).toMatchObject({ ownerEmail: "ravi@printshop.in", emailed: true });
    const org = await prisma.organization.findUniqueOrThrow({ where: { id: r.organizationId }, include: { members: { include: { user: true } } } });
    expect(org).toMatchObject({ name: "Ravi Offset", status: "ACTIVE", monthlyCredits: 20, phone: "+91 98765 43210" });
    expect(org.members).toHaveLength(1);
    expect(org.members[0]).toMatchObject({ role: "OWNER", user: { email: "ravi@printshop.in", passwordHash: null } });
    expect(org.members[0].user.emailVerified).not.toBeNull();
    expect(mail.sent[0]?.text).toContain(r.setPasswordLink);

    expect(await resetPassword(tokenOf(r.setPasswordLink), "a brand new password")).toEqual({ ok: true });
    expect(await authenticateWithPassword("ravi@printshop.in", "a brand new password")).toMatchObject({ ok: true });
    expect(await resetPassword(tokenOf(r.setPasswordLink), "second use password")).toMatchObject({ ok: false }); // single use
  });

  it("still creates the unit and returns the link when email fails", async () => {
    mail.fail = true;
    const r = await createBusiness(sa, input(), url);
    expect(r.emailed).toBe(false);
    expect(r.setPasswordLink).toMatch(/\/reset-password\?token=/);
    expect(await prisma.organization.count()).toBe(1);
  });

  it("refuses non-superadmins, duplicate emails (any case) and bad input; nothing half-made", async () => {
    await expect(createBusiness(ADMIN, input(), url)).rejects.toThrow(/Superadmin/);
    await createBusiness(sa, input(), url);
    await expect(createBusiness(sa, input({ email: "RAVI@printshop.in", unitName: "Other" }), url)).rejects.toThrow(/already exists/);
    await expect(createBusiness(sa, input({ email: "nope" }), url)).rejects.toThrow(AdminError);
    await expect(createBusiness(sa, input({ phone: "12" }), url)).rejects.toThrow(/phone/);
    expect(await prisma.organization.count()).toBe(1);
    expect(await prisma.user.count()).toBe(2); // superadmin + the one owner
  });
});

describe("edit business", () => {
  it("edits unit and owner; an email change verifies it, signs out, unlinks Google and cancels old links", async () => {
    const r = await createBusiness(sa, input(), url);
    const owner = await prisma.user.findUniqueOrThrow({ where: { email: "ravi@printshop.in" } });
    await prisma.account.create({ data: { userId: owner.id, type: "oidc", provider: "google", providerAccountId: "g-1" } });

    expect(await updateBusiness(sa, r.organizationId, { unitName: "Ravi Prints", phone: "040-2345 6789", city: "", state: "Telangana", ownerName: "Ravi K", email: "ravi@printshop.in" })).toEqual({ emailChanged: false });
    expect(await prisma.organization.findUniqueOrThrow({ where: { id: r.organizationId } })).toMatchObject({ name: "Ravi Prints", phone: "040-2345 6789", city: null });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: owner.id } })).sessionVersion).toBe(owner.sessionVersion);

    expect(await updateBusiness(sa, r.organizationId, { unitName: "Ravi Prints", phone: "", city: "", state: "", ownerName: "Ravi K", email: "New@PrintShop.in" })).toEqual({ emailChanged: true });
    const after = await prisma.user.findUniqueOrThrow({ where: { id: owner.id } });
    expect(after).toMatchObject({ email: "new@printshop.in", name: "Ravi K", sessionVersion: owner.sessionVersion + 1 });
    expect(await prisma.account.count({ where: { userId: owner.id } })).toBe(0);
    expect(await resetPassword(tokenOf(r.setPasswordLink), "would take over")).toMatchObject({ ok: false }); // old link dead
  });

  it("refuses an email another account uses, admins, archive units and unknown units", async () => {
    const r = await createBusiness(sa, input(), url);
    await expect(updateBusiness(sa, r.organizationId, { unitName: "X Y", phone: "", ownerName: "Ravi", email: "sa@x.test" })).rejects.toThrow(/Another account/);
    await expect(updateBusiness(ADMIN, r.organizationId, { unitName: "X Y", phone: "", ownerName: "Ravi" })).rejects.toThrow(/Superadmin/);
    const archive = await prisma.organization.create({ data: { name: "Archive", isArchive: true } });
    await expect(updateBusiness(sa, archive.id, { unitName: "X Y", phone: "", ownerName: "Ravi" })).rejects.toThrow(/not found/);
    await expect(updateBusiness(sa, "nope", { unitName: "X Y", phone: "", ownerName: "Ravi" })).rejects.toThrow(/not found/);
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: r.organizationId } })).name).toBe("Ravi Offset");
  });
});

describe("remove and restore business", () => {
  it("needs the owner's email typed exactly; suspends, signs out; data kept; restore undoes it", async () => {
    const r = await createBusiness(sa, input(), url);
    const owner = await prisma.user.findUniqueOrThrow({ where: { email: "ravi@printshop.in" } });
    await prisma.customer.create({ data: { organizationId: r.organizationId, companyName: "Kept Co" } });

    await expect(removeBusiness(sa, r.organizationId, "ravi@printshop")).rejects.toThrow(/does not match/);
    await expect(removeBusiness(ADMIN, r.organizationId, "ravi@printshop.in")).rejects.toThrow(/Superadmin/);
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: r.organizationId } })).status).toBe("ACTIVE");

    await removeBusiness(sa, r.organizationId, "  RAVI@printshop.in ");
    expect(await prisma.organization.findUniqueOrThrow({ where: { id: r.organizationId } })).toMatchObject({ status: "SUSPENDED", spamAt: null });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: owner.id } })).sessionVersion).toBe(owner.sessionVersion + 1);
    expect(await prisma.customer.count({ where: { organizationId: r.organizationId } })).toBe(1);
    await expect(removeBusiness(sa, r.organizationId, "ravi@printshop.in")).rejects.toThrow(/already removed/);

    await restoreBusiness(sa, r.organizationId);
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: r.organizationId } })).status).toBe("ACTIVE");
    await expect(restoreBusiness(sa, r.organizationId)).rejects.toThrow(/not removed/);
  });

  it("keeps spam and removal apart: restore does not un-spam, un-spam does not restore", async () => {
    const r = await createBusiness(sa, input(), url);
    await markSpam(sa, [r.organizationId]);
    await expect(restoreBusiness(sa, r.organizationId)).rejects.toThrow(/not removed/);
    await expect(removeBusiness(sa, r.organizationId, "ravi@printshop.in")).rejects.toThrow(/already removed/);
    await unmarkSpam(sa, r.organizationId);
    await removeBusiness(sa, r.organizationId, "ravi@printshop.in");
    await expect(unmarkSpam(sa, r.organizationId)).rejects.toThrow(/not marked as spam/);
  });

  it("a unit with no owner email is confirmed with its name; the archive cannot be removed", async () => {
    const lone = await prisma.organization.create({ data: { name: "Old Unit", status: "ACTIVE" } });
    await removeBusiness(sa, lone.id, "old unit");
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: lone.id } })).status).toBe("SUSPENDED");
    // The legacy archive is SUSPENDED with no spamAt (import-unit.ts), but it is not a "removed" business.
    const archive = await prisma.organization.create({ data: { name: "Archive", isArchive: true, status: "SUSPENDED" } });
    expect(isRemoved(archive)).toBe(false);
    await expect(removeBusiness(sa, archive.id, "Archive")).rejects.toThrow(/not found|already removed/);
    await expect(restoreBusiness(sa, archive.id)).rejects.toThrow(/not removed/);
  });
});

describe("verify user", () => {
  it("confirms an email sign-up and activates the unit it owns; not twice; never admins", async () => {
    const org = await prisma.organization.create({ data: { name: "Waiting", status: "PENDING_VERIFICATION" } });
    const u = await prisma.user.create({ data: { name: "New", email: "new@printshop.in" } });
    await prisma.membership.create({ data: { userId: u.id, organizationId: org.id, role: "OWNER" } });
    const admin = await prisma.user.create({ data: { name: "Adm", email: "adm@x.test", platformRole: "ADMIN" } });

    await expect(verifyUser(ADMIN, u.id)).rejects.toThrow(/Superadmin/);
    await verifyUser(sa, u.id);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: u.id } })).emailVerified).not.toBeNull();
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: org.id } })).status).toBe("ACTIVE");
    await expect(verifyUser(sa, u.id)).rejects.toThrow(/already confirmed/);
    await expect(verifyUser(sa, admin.id)).rejects.toThrow(/not found/);
  });

  it("does not reactivate a removed or spam unit", async () => {
    const org = await prisma.organization.create({ data: { name: "Gone", status: "SUSPENDED" } });
    const u = await prisma.user.create({ data: { name: "Gone", email: "gone@printshop.in" } });
    await prisma.membership.create({ data: { userId: u.id, organizationId: org.id, role: "OWNER" } });
    await verifyUser(sa, u.id);
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: org.id } })).status).toBe("SUSPENDED");
  });
});

describe("owner set-password link", () => {
  it("makes a working link, cancels the previous one, superadmin only", async () => {
    const r = await createBusiness(sa, input(), url);
    await expect(ownerSetPasswordLink(ADMIN, r.organizationId, url)).rejects.toThrow(/Superadmin/);
    const link = await ownerSetPasswordLink(sa, r.organizationId, url);
    expect(await resetPassword(tokenOf(r.setPasswordLink), "old link password")).toMatchObject({ ok: false });
    expect(await resetPassword(tokenOf(link), "fresh link password")).toEqual({ ok: true });
    const lone = await prisma.organization.create({ data: { name: "No owner", status: "ACTIVE" } });
    await expect(ownerSetPasswordLink(sa, lone.id, url)).rejects.toThrow(/no owner/);
  });
});
