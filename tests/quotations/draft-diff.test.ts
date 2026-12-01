import { describe, expect, it } from "vitest";
import { diffDraft } from "@/components/quotations/draft-state";

const base = () => ({
  customerId: "c1",
  items: [{ title: "Flyer", parts: [{ label: "Main", spec: { product: "Flyer", quantity: 1000, lamination: { kind: "Gloss" } } as Record<string, unknown> }] }],
  notes: "",
  gst: "",
  extraRows: [] as { description: string; quantity: string; amount: string }[],
});

describe("diffDraft", () => {
  it("is empty when nothing changed", () => {
    expect(diffDraft(base(), base())).toEqual([]);
  });
  it("names a cleared quantity", () => {
    const now = base();
    now.items[0].parts[0].spec = { ...now.items[0].parts[0].spec, quantity: undefined };
    expect(diffDraft(base(), now)).toEqual(["Flyer › Main: Quantity"]);
  });
  it("names nested option, customer, GST and added items", () => {
    const now = base();
    now.customerId = "c2";
    now.gst = "18";
    now.items[0].parts[0].spec = { ...now.items[0].parts[0].spec, lamination: { kind: "Matt" } };
    now.items.push({ title: "Item 2", parts: [{ label: "Main", spec: {} }] });
    expect(diffDraft(base(), now)).toEqual(["Customer", "Flyer › Main: Lamination", "Item 2: added", "GST %"]);
  });
});
