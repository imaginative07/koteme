import { beforeEach, describe, expect, it, vi } from "vitest";

const state = { can: {} as Record<string, boolean>, calls: 0 };
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: () => { throw new Error("redirect"); } }));
vi.mock("@/lib/auth/session", () => ({
  requireTenantWith: async () => ({ db: {}, user: { id: "u1" }, organization: { id: "org1" }, can: (k: string) => !!state.can[k] }),
}));
vi.mock("@/modules/jobs/bulk", () => ({
  bulkJobs: async () => {
    state.calls += 1;
    return [{ id: "j1", title: "Job", outcome: "done" }];
  },
}));

const run = async (input: Record<string, unknown>) => {
  const { bulkJobsAction } = await import("../../app/(app)/customers/actions");
  return bulkJobsAction({ customerId: "c1", ids: ["j1"], ...input } as never);
};

const KEYS = ["jobs.view", "jobs.edit", "jobs.delete", "jobs.payments", "jobs.money"];
const op = (name: string) => (name === "paid" ? { op: "paid", method: "cash" } : name === "status" ? { op: "status", status: "DELIVERED" } : { op: name });

describe("bulkJobsAction permissions", () => {
  beforeEach(() => { state.calls = 0; state.can = {}; });

  // Which keys each action needs; every OTHER combination must be refused and never reach the server logic.
  const needs: Record<string, string[]> = { paid: ["jobs.view", "jobs.payments", "jobs.money"], status: ["jobs.view", "jobs.edit"], delete: ["jobs.view", "jobs.delete"] };

  for (const [action, required] of Object.entries(needs)) {
    it(`${action}: allowed with exactly ${required.join(" + ")}, refused when any one is missing`, async () => {
      state.can = Object.fromEntries(required.map((k) => [k, true]));
      expect(await run(op(action))).toHaveProperty("outcomes");
      for (const missing of required) {
        state.can = Object.fromEntries(required.filter((k) => k !== missing).map((k) => [k, true]));
        expect(await run(op(action))).toHaveProperty("error");
      }
    });

    it(`${action}: keys that belong to the OTHER actions do not help`, async () => {
      const others = KEYS.filter((k) => !required.includes(k) || k === "jobs.view");
      state.can = Object.fromEntries(others.map((k) => [k, true]));
      const before = state.calls;
      expect(await run(op(action))).toHaveProperty("error");
      expect(state.calls).toBe(before);
    });
  }

  it("an unknown action is refused even with every permission", async () => {
    state.can = Object.fromEntries(KEYS.map((k) => [k, true]));
    expect(await run({ op: "wipe" })).toHaveProperty("error");
    expect(state.calls).toBe(0);
  });
});
