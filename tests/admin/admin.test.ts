import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { adminAreas } from "@/lib/auth/admin-areas";
import { AdminError, addAdmin, markSpam, removeAdmin, setAdminAccess, unmarkSpam } from "@/modules/admin/service";
import { resetDb } from "../helpers";

const url = (p: string) => `http://localhost${p}`;
let sa: { userId: string; platformRole: string };
let unitId: string, ownerId: string;

beforeEach(async () => {
  await resetDb();
  sa = { userId: (await prisma.user.create({ data: { name: "Super", email: "sa@x.test", platformRole: "SUPERADMIN" } })).id, platformRole: "SUPERADMIN" };
  unitId = (await prisma.organization.create({ data: { name: "Bot Unit", status: "ACTIVE" } })).id;
  ownerId = (await prisma.user.create({ data: { name: "Bot", email: "bot@testform.xyz" } })).id;
  await prisma.membership.create({ data: { userId: ownerId, organizationId: unitId, role: "OWNER" } });
});

describe("spam units", () => {
  it("superadmin marks units as spam: suspended, sessions ended, archive untouched; restore works", async () => {
    const archive = (await prisma.organization.create({ data: { name: "Archive", isArchive: true } })).id;
    await expect(markSpam({ userId: "x", platformRole: "ADMIN" }, [unitId])).rejects.toThrow(AdminError);
    const before = (await prisma.user.findUniqueOrThrow({ where: { id: ownerId } })).sessionVersion;
    expect(await markSpam(sa, [unitId, archive, "nope"])).toBe(1);
    const u = await prisma.organization.findUniqueOrThrow({ where: { id: unitId } });
    expect(u.status).toBe("SUSPENDED");
    expect(u.spamAt).not.toBeNull();
    expect((await prisma.user.findUniqueOrThrow({ where: { id: ownerId } })).sessionVersion).toBe(before + 1); // logged out everywhere
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: archive } })).spamAt).toBeNull();
    await unmarkSpam(sa, unitId);
    expect(await prisma.organization.findUniqueOrThrow({ where: { id: unitId } })).toMatchObject({ status: "ACTIVE", spamAt: null });
  });
});

describe("admin team", () => {
  it("adds a view-only admin with areas; refuses a unit's login email; not twice", async () => {
    const a = await addAdmin(sa, { name: "Accounts", email: "Acc@X.test", areas: ["billing"] }, url);
    expect(a).toMatchObject({ email: "acc@x.test", platformRole: "ADMIN" });
    expect(adminAreas(a)).toEqual(["billing"]);
    await expect(addAdmin(sa, { name: "Bot", email: "bot@testform.xyz", areas: ["units"] }, url)).rejects.toThrow(/printing unit/);
    await expect(addAdmin(sa, { name: "Again", email: "acc@x.test", areas: ["units"] }, url)).rejects.toThrow(/already an admin/);
    await expect(addAdmin(sa, { name: "None", email: "n@x.test", areas: [] }, url)).rejects.toThrow(/at least one/);
    await expect(addAdmin({ userId: a.id, platformRole: "ADMIN" }, { name: "Z", email: "z@x.test", areas: ["units"] }, url)).rejects.toThrow(/Superadmin/);
  });
  it("changes access and removes admins; cannot remove self or a superadmin", async () => {
    const a = await addAdmin(sa, { name: "Support", email: "s@x.test", areas: ["units"] }, url);
    await setAdminAccess(sa, a.id, ["units", "billing"]);
    expect(adminAreas(await prisma.user.findUniqueOrThrow({ where: { id: a.id } }))).toEqual(["units", "billing"]);
    await expect(removeAdmin(sa, sa.userId)).rejects.toThrow(/yourself/);
    await removeAdmin(sa, a.id);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: a.id } })).platformRole).toBe("NONE");
    expect(adminAreas({ platformRole: "SUPERADMIN" })).toEqual(["units", "billing"]);
    expect(adminAreas({ platformRole: "ADMIN", adminAccess: ["units", "hack"] })).toEqual(["units"]);
  });
});
