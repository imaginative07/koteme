import { describe, expect, it } from "vitest";
import { editRow, rowAmount, rowsAmount, toFormRow, toSavedRows, unitPrice } from "@/modules/quotations/extra-rows";

const row = (quantity: string, price: string, description = "Plates") => ({ description, quantity, price });

describe("extra rows", () => {
  it("charges quantity x price; blank quantity counts as 1", () => {
    expect(rowAmount(row("4", "200"))).toBe(800);
    expect(rowAmount(row("", "250"))).toBe(250);
    expect(rowAmount(row("4", ""))).toBe(0);
    expect(rowsAmount([row("4", "200"), row("", "250")])).toBe(1050);
  });
  it("rounds to the paisa without float noise", () => {
    expect(rowAmount(row("3", "0.1"))).toBe(0.3);
    expect(rowAmount(row("", "1.005"))).toBe(1.01);
    expect(rowAmount(row("1000", "0.125"))).toBe(125);
    expect(rowsAmount([row("", "0.1"), row("", "0.2")])).toBe(0.3);
  });
  it("saves the row amount and leaves blank rows out", () => {
    expect(toSavedRows([row("4", "200", " Plates "), row("", "", " ")])).toEqual([{ description: "Plates", quantity: 4, amount: 800 }]);
  });
  it("reopens a saved row with its unit price and the same amount", () => {
    expect(toFormRow({ description: "Plates", quantity: 4, amount: 800 })).toEqual(row("4", "200"));
    expect(toFormRow({ description: "Plates", amount: 250 })).toEqual(row("", "250"));
    expect(unitPrice({ quantity: 1000, amount: 125 })).toEqual({ price: 0.125, exact: true });
    for (const [quantity, amount] of [[3, 1000], [7, 99.99], [70_000, 1000], [9_999_999, 1]]) {
      expect(toSavedRows([toFormRow({ description: "x", quantity, amount })])).toEqual([{ description: "x", quantity, amount }]);
    }
  });
  it("keeps an uneven saved amount until quantity or price is edited", () => {
    const r = toFormRow({ description: "x", quantity: 70_000, amount: 1000 });
    expect(r.keptAmount).toBe(1000);
    expect(rowAmount(editRow(r, { description: "y" }))).toBe(1000);
    expect(rowAmount(editRow(r, { quantity: "100" }))).toBe(1);
    expect(rowAmount(editRow(r, { price: "2" }))).toBe(140_000);
  });
});
