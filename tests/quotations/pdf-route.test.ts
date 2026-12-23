import { describe, expect, it, vi } from "vitest";
import { HEAVY_LIMITS } from "@/lib/heavy-limits";
import { resetRateLimits } from "@/lib/rate-limit";

const state = { fail: null as Error | null };
vi.mock("@/lib/auth/session", () => ({ requireTenantWith: async () => ({ db: {}, organization: { id: "org1" }, user: { id: "u1" }, can: () => true }) }));
vi.mock("@/modules/quotations/document", () => ({
  quotationPdf: async () => {
    if (state.fail) throw state.fail;
    return { pdf: Buffer.from("%PDF-1.4"), file: "Q-1.pdf" };
  },
}));

describe("GET /quotations/[id]/pdf", () => {
  const call = async () => {
    const { GET } = await import("../../app/(app)/quotations/[id]/pdf/route");
    return GET(new Request("http://x"), { params: Promise.resolve({ id: "q1" }) });
  };

  it("serves the PDF inline", async () => {
    state.fail = null;
    const res = await call();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
  });

  it("answers a failed render with readable text and the error code, not an empty 500", async () => {
    state.fail = Object.assign(new Error("secret /home/u1/path"), { code: "PDF_FONTS_MISSING" });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await call();
    expect(res.status).toBe(500);
    const body = await res.text();
    expect(body).toContain("PDF_FONTS_MISSING");
    expect(body).not.toContain("/home/u1");
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });

  it("limits how many PDFs one user can render", async () => {
    state.fail = null;
    resetRateLimits();
    for (let i = 0; i < HEAVY_LIMITS.pdf; i++) expect((await call()).status).toBe(200);
    expect((await call()).status).toBe(429);
    resetRateLimits();
  });
});
