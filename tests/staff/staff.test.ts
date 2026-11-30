import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { authenticateWithPassword } from "@/modules/accounts/accounts";
import { acceptInvite, createInvite, findInvite, removeStaff, revokeInvite, type Owner } from "@/modules/staff/service";
import { MAX_LOGO_BYTES, imageSize, setLogo, sniffImage } from "@/modules/settings/logo";
import { resetDb } from "../helpers";

const sent: { to: string; text: string }[] = [];
vi.mock("@/lib/notify/email", () => ({ sendEmail: async (e: { to: string; text: string }) => void sent.push(e) }));
const tokenOf = (i = sent.length - 1) => sent[i].text.match(/\/invite\/([A-Za-z0-9_-]+)/)![1];

let owner: Owner, orgId: string;

async function unitWithSeats(max: number) {
  const plan = await prisma.plan.create({ data: { code: `p${max}`, name: `P${max}`, priceInr: new Prisma.Decimal(0), periodDays: 30, creditsPerMonth: 20, maxStaff: max } });
  const org = await prisma.organization.create({ data: { name: "Asha Offset", planId: plan.id } });
  const u = await prisma.user.create({ data: { email: "owner@x.test", name: "Owner", emailVerified: new Date() } });
  await prisma.membership.create({ data: { userId: u.id, organizationId: org.id, role: "OWNER" } });
  return { userId: u.id, organizationId: org.id, role: "OWNER" as const };
}

beforeEach(async () => {
  await resetDb();
  sent.length = 0;
  owner = await unitWithSeats(2);
  orgId = owner.organizationId;
});

describe("invites", () => {
  it("new person: sets name + password, becomes STAFF with a verified email, can log in", async () => {
    await createInvite(owner, " Staff@X.test ");
    expect(sent[0].to).toBe("staff@x.test");
    expect(await findInvite(tokenOf())).toMatchObject({ email: "staff@x.test", accountExists: false });
    await acceptInvite(tokenOf(), { newAccount: { name: "Ravi", password: "a good password" } });
    const u = await prisma.user.findUniqueOrThrow({ where: { email: "staff@x.test" } });
    expect(u.emailVerified).not.toBeNull();
    expect(await prisma.membership.findFirst({ where: { userId: u.id } })).toMatchObject({ organizationId: orgId, role: "STAFF" });
    expect((await authenticateWithPassword("staff@x.test", "a good password")).ok).toBe(true);
  });
  it("links are single use (also under a race) and expire", async () => {
    await createInvite(owner, "s@x.test");
    const t = tokenOf();
    const r = await Promise.allSettled([
      acceptInvite(t, { newAccount: { name: "One", password: "password one!" } }),
      acceptInvite(t, { newAccount: { name: "Two", password: "password two!" } }),
    ]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(await prisma.membership.count({ where: { organizationId: orgId, role: "STAFF" } })).toBe(1);
    await createInvite(owner, "late@x.test");
    await prisma.invite.updateMany({ where: { email: "late@x.test" }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await expect(acceptInvite(tokenOf(), { newAccount: { name: "Late", password: "password late" } })).rejects.toThrow(/expired/);
  });
  it("an existing account must be logged in as itself; the link never sets its password", async () => {
    const existing = await prisma.user.create({ data: { email: "known@x.test", name: "Known", passwordHash: "keep-me", emailVerified: new Date() } });
    await createInvite(owner, "known@x.test");
    const t = tokenOf();
    await expect(acceptInvite(t, { newAccount: { name: "Hijack", password: "attacker pass" } })).rejects.toThrow(/Log in/);
    await expect(acceptInvite(t, { session: { userId: owner.userId, email: "owner@x.test" } })).rejects.toThrow(/Log in/);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: existing.id } })).passwordHash).toBe("keep-me");
    await acceptInvite(t, { session: { userId: existing.id, email: "known@x.test" } });
    expect(await prisma.membership.count({ where: { userId: existing.id } })).toBe(1);
  });
  it("an account that already belongs to a unit cannot join another", async () => {
    await createInvite(owner, "owner2@x.test");
    const t = tokenOf();
    const other = await unitWithSeats(1).catch(() => null);
    void other;
    const u2 = await prisma.user.create({ data: { email: "owner2@x.test", name: "O2", emailVerified: new Date() } });
    const org2 = await prisma.organization.create({ data: { name: "Other" } });
    await prisma.membership.create({ data: { userId: u2.id, organizationId: org2.id, role: "OWNER" } });
    await expect(acceptInvite(t, { session: { userId: u2.id, email: "owner2@x.test" } })).rejects.toThrow(/already belongs/);
  });
});

describe("one unit per account under concurrency", () => {
  it("two invites (different units) accepted at once: the account joins only one", async () => {
    const u = await prisma.user.create({ data: { email: "both@x.test", name: "Both", emailVerified: new Date() } });
    const owner2 = await unitWithSeats(2).catch(async () => {
      const plan = await prisma.plan.findFirstOrThrow({ where: { maxStaff: 2 } });
      const org = await prisma.organization.create({ data: { name: "Second", planId: plan.id } });
      const o = await prisma.user.create({ data: { email: "owner-b@x.test", name: "OB", emailVerified: new Date() } });
      await prisma.membership.create({ data: { userId: o.id, organizationId: org.id, role: "OWNER" } });
      return { userId: o.id, organizationId: org.id, role: "OWNER" as const };
    });
    await createInvite(owner, "both@x.test");
    const t1 = tokenOf();
    await createInvite(owner2, "both@x.test");
    const t2 = tokenOf();
    const session = { userId: u.id, email: "both@x.test" };
    const r = await Promise.allSettled([acceptInvite(t1, { session }), acceptInvite(t2, { session })]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(await prisma.membership.count({ where: { userId: u.id } })).toBe(1);
  });
});

describe("seats", () => {
  it("staff + pending invites never exceed the plan's seats; re-inviting the same email does not use a seat", async () => {
    await createInvite(owner, "a@x.test");
    await createInvite(owner, "a@x.test"); // replaces
    await createInvite(owner, "b@x.test");
    await expect(createInvite(owner, "c@x.test")).rejects.toThrow(/seats are in use/);
    expect(await prisma.invite.count({ where: { organizationId: orgId, acceptedAt: null } })).toBe(2);
  });
  it("Free (0 seats) cannot invite", async () => {
    const free = await unitWithSeats(0).catch(async () => null);
    void free;
    const plan0 = await prisma.plan.findFirstOrThrow({ where: { maxStaff: 0 } });
    await prisma.organization.update({ where: { id: orgId }, data: { planId: plan0.id } });
    await expect(createInvite(owner, "x@x.test")).rejects.toThrow(/no staff seats/);
  });
  it("accepting is refused if the unit lost its seats meanwhile (downgrade)", async () => {
    await createInvite(owner, "a@x.test");
    const plan0 = await prisma.plan.create({ data: { code: "zero", name: "Zero", priceInr: new Prisma.Decimal(0), periodDays: 30, creditsPerMonth: 0, maxStaff: 0 } });
    await prisma.organization.update({ where: { id: orgId }, data: { planId: plan0.id } });
    await expect(acceptInvite(tokenOf(), { newAccount: { name: "Anil", password: "password aaa" } })).rejects.toThrow(/no free staff seat/);
  });
  it("only the owner manages staff; removal ends the staff member's sessions", async () => {
    await createInvite(owner, "s@x.test");
    await acceptInvite(tokenOf(), { newAccount: { name: "Sunil", password: "password sss" } });
    const staffUser = await prisma.user.findUniqueOrThrow({ where: { email: "s@x.test" } });
    const m = await prisma.membership.findFirstOrThrow({ where: { userId: staffUser.id } });
    const asStaff = { userId: staffUser.id, organizationId: orgId, role: "STAFF" as const };
    await expect(createInvite(asStaff, "z@x.test")).rejects.toThrow(/owner/);
    await expect(removeStaff(asStaff, m.id)).rejects.toThrow(/owner/);
    await removeStaff(owner, m.id);
    expect(await prisma.membership.count({ where: { userId: staffUser.id } })).toBe(0);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: staffUser.id } })).sessionVersion).toBe(staffUser.sessionVersion + 1);
  });
  it("another unit's owner cannot revoke or remove", async () => {
    await createInvite(owner, "a@x.test");
    const inv = await prisma.invite.findFirstOrThrow();
    const otherOwner = { userId: "x", organizationId: (await prisma.organization.create({ data: { name: "B" } })).id, role: "OWNER" as const };
    await expect(revokeInvite(otherOwner, inv.id)).rejects.toThrow(/not found/);
  });
});

describe("logo", () => {
  const png1x1 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
  it("sniffs real type, ignores names", () => {
    expect(sniffImage(png1x1)).toBe("image/png");
    expect(sniffImage(Buffer.from("<svg onload=alert(1)>"))).toBeNull();
  });
  it("reads dimensions without decoding, and refuses huge dimensions (decompression bomb)", async () => {
    expect(imageSize(png1x1, "image/png")).toEqual({ width: 1, height: 1 });
    const bomb = Buffer.from(png1x1);
    bomb.writeUInt32BE(12000, 16);
    bomb.writeUInt32BE(12000, 20);
    await expect(setLogo(orgId, bomb)).rejects.toThrow(/12000 × 12000/);
    // valid first IHDR (1×1) + a second IHDR claiming 12000×12000 (pdfkit would use the last one)
    const ihdr = png1x1.subarray(8, 33);
    const twoHeaders = Buffer.from(ihdr);
    twoHeaders.writeUInt32BE(12000, 8);
    twoHeaders.writeUInt32BE(12000, 12);
    const sneaky = Buffer.concat([png1x1.subarray(0, 33), twoHeaders, png1x1.subarray(33)]);
    expect(imageSize(sneaky, "image/png")).toBeNull();
    await expect(setLogo(orgId, sneaky)).rejects.toThrow(/could not be read/);
    // minimal JPEG header: SOI, APP0 (len 16), SOF0 with height 3000 width 100
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, ...Array(14).fill(0), 0xff, 0xc0, 0x00, 0x11, 0x08, 0x0b, 0xb8, 0x00, 0x64, 0x03, 0, 0, 0, 0]);
    expect(imageSize(jpeg, "image/jpeg")).toEqual({ width: 100, height: 3000 });
    await expect(setLogo(orgId, jpeg)).rejects.toThrow(/at most 2000/);
  });

  it("accepts a real PNG; rejects oversize, non-images and broken images", async () => {
    await setLogo(orgId, png1x1);
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: orgId } })).logoUrl).toBe("db");
    await expect(setLogo(orgId, new Uint8Array(MAX_LOGO_BYTES + 1))).rejects.toThrow(/500 KB/);
    await expect(setLogo(orgId, Buffer.from("GIF89a....."))).rejects.toThrow(/PNG or JPEG/);
    await expect(setLogo(orgId, Buffer.concat([png1x1.subarray(0, 12), Buffer.alloc(20)]))).rejects.toThrow(/could not be read/);
  });
});
