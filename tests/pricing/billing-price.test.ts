import { describe, expect, it } from "vitest";
import { purchasePrice } from "@/modules/billing/price";
import { hmacHex } from "@/modules/billing/razorpay";

describe("purchase price", () => {
  it("legacy example: 17000 base, 40% coupon → 10200 + 1836 GST = 12036", () => {
    const p = purchasePrice("17000", "40");
    expect([p.discount, p.taxable, p.gst, p.total].map(String)).toEqual(["6800", "10200", "1836", "12036"]);
    expect(p.totalPaise).toBe(1203600);
  });
  it("rounds half-up to paise without float drift", () => {
    const p = purchasePrice("999.99", "33.33");
    expect(p.discount.toFixed(2)).toBe("333.30");
    expect(p.taxable.toFixed(2)).toBe("666.69");
    expect(p.gst.toFixed(2)).toBe("120.00"); // 120.0042 → 120.00
    expect(p.total.toFixed(2)).toBe("786.69");
    expect(p.totalPaise).toBe(78669);
  });
  it("refuses free plans and bad discounts", () => {
    expect(() => purchasePrice("0", null)).toThrow();
    expect(() => purchasePrice("100", "101")).toThrow();
  });
  it("HMAC matches an independently computed SHA-256 HMAC (Python hmac)", () => {
    expect(hmacHex("secret", "order_1|pay_1")).toBe("52115a0d3400de9e86aade1f1b6eba9e8974604f4e267a9e9a16633a4c8dd2cb");
  });
});
