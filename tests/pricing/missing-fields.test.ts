import { describe, expect, it } from "vitest";
import { missingFields } from "@/modules/pricing/missing";

const offset = () => ({
  product: "Flyer",
  quantity: 1000,
  pagesInItem: 1,
  itemSize: { kind: "standard", value: "1/16" },
  printing: { kind: "offset", sheetSize: "23X36", paper: { quality: "Art paper", gsm: 90 }, pressSize: "18X25", colors: 4, sides: "one", samePrinting: true, metpet: false },
  extras: {},
});

describe("missingFields", () => {
  it("is empty for a complete offset part", () => {
    expect(missingFields(offset())).toEqual([]);
  });
  it("names every blank field, mapped to the form", () => {
    const s = offset();
    const spec = { ...s, quantity: undefined, printing: { ...s.printing, sheetSize: "", pressSize: "", paper: { quality: "Art paper", gsm: undefined } } };
    expect(missingFields(spec).map((m) => m.label).sort()).toEqual(["Paper GSM", "Printing (press) size", "Quantity", "Sheet size"]);
  });
  it("maps digital sheet and print-on fields", () => {
    const spec = { ...offset(), printing: { kind: "digital", sheetSize: "", item: "", sides: "one" } };
    expect(missingFields(spec).map((m) => m.key).sort()).toEqual(["printing.item", "printing.sheetSize"]);
  });
  it("names a missing custom item width", () => {
    const spec = { ...offset(), itemSize: { kind: "custom", width: 0, height: 50, unit: "mm" } };
    expect(missingFields(spec)).toEqual([{ key: "itemSize.width", label: "Item width" }]);
  });
  it("names the printing type when printing is absent", () => {
    const { printing: _p, ...rest } = offset();
    void _p;
    expect(missingFields(rest).map((m) => m.key)).toEqual(["printing.kind"]);
  });
});

describe("missingFields reasons", () => {
  it("says why a filled-in value is refused instead of calling it missing", () => {
    const m = missingFields({ ...offset(), quantity: 20_000_000 });
    expect(m).toEqual([{ key: "quantity", label: "Quantity (must be at most 1,00,00,000)", reason: "must be at most 1,00,00,000" }]);
    expect(missingFields({ ...offset(), quantity: 10.5 })[0].reason).toBe("must be a whole number");
  });
  it("labels finishing and extras sub-fields", () => {
    const m = missingFields({ ...offset(), punching: { size: "Small", halfCut: false, quantity: 0 }, extras: { designing: -5 } });
    expect(m.map((f) => f.key)).toEqual(["punching.quantity", "extras.designing"]);
    expect(m[0].label).toBe("Punching quantity");
    expect(m[1].label).toBe("Designing ₹ (must be at least 0)");
  });
});
