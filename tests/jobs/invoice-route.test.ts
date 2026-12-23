import { describe, expect, it, vi } from "vitest";

const state = { can: { "jobs.view": true, "jobs.money": true } as Record<string, boolean>, result: "ok" as "ok" | "none" | "noamount" | "fail" };
vi.mock("@/lib/auth/session", () => ({ requireTenantWith: async () => ({ db: {}, organization: { id: "org1" }, user: { id: "u1" }, can: (k: string) => !!state.can[k] }) }));
vi.mock("@/modules/jobs/invoice", () => {
  class InvoiceError extends Error {}
  return {
    InvoiceError,
    jobInvoicePdf: async () => {
      if (state.result === "none") return null;
      if (state.result === "noamount") throw new InvoiceError("Set the job amount before creating an invoice.");
      if (state.result === "fail") throw Object.assign(new Error("secret /home/u1/x"), { code: "PDF_FONTS_MISSING" });
      return { pdf: Buffer.from("%PDF-1.4"), file: "INV-ABC123.pdf" };
    },
  };
});

const call = async () => {
  const { GET } = await import("../../app/(app)/jobs/[id]/invoice/route");
  return GET(new Request("http://x"), { params: Promise.resolve({ id: "j1" }) });
};

describe("GET /jobs/[id]/invoice", () => {
  it("serves the PDF inline", async () => {
    Object.assign(state, { can: { "jobs.view": true, "jobs.money": true }, result: "ok" });
    const res = await call();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(res.headers.get("content-disposition")).toContain("INV-ABC123.pdf");
  });
  it("needs both jobs.view and jobs.money (it prints amounts and payments)", async () => {
    Object.assign(state, { can: { "jobs.view": true, "jobs.money": false }, result: "ok" });
    expect((await call()).status).toBe(403);
    Object.assign(state, { can: { "jobs.view": false, "jobs.money": true } });
    expect((await call()).status).toBe(403);
  });
  it("404 for a job that is not found, 422 with a readable message when there is no amount", async () => {
    Object.assign(state, { can: { "jobs.view": true, "jobs.money": true }, result: "none" });
    expect((await call()).status).toBe(404);
    state.result = "noamount";
    const res = await call();
    expect(res.status).toBe(422);
    expect(await res.text()).toContain("job amount");
  });
  it("a failed render answers readable text with the error code and no path", async () => {
    state.result = "fail";
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await call();
    expect(res.status).toBe(500);
    const body = await res.text();
    expect(body).toContain("PDF_FONTS_MISSING");
    expect(body).not.toContain("/home/u1");
    spy.mockRestore();
  });
});
