import { describe, expect, it } from "vitest";
import { plainText } from "@/lib/text";
import { parsePriceData } from "@/modules/price-masters/registry";

describe("plain text from legacy rich-text values", () => {
  it("removes tags and decodes entities", () => {
    expect(plainText("<div>Duplex Greyback</div>")).toBe("Duplex Greyback");
    expect(plainText("Duplex Whiteback<br>")).toBe("Duplex Whiteback");
    expect(plainText("Art&nbsp;Card &amp; Board")).toBe("Art Card & Board");
    expect(plainText("  13 X 19  ")).toBe("13 X 19");
  });
  it("price-list names are saved as plain text (and an HTML-only name is refused)", () => {
    const r = parsePriceData("paper_gsm", { paper_quality: "<div>Duplex Greyback</div>", gsm_thickness: 300, gsm_price: "12.50", sheet_size: "23x36", sheet_id: 0, no_of_sheets: 0 });
    expect(r.ok && r.data.paper_quality).toBe("Duplex Greyback");
    const bad = parsePriceData("paper_gsm", { paper_quality: "<div></div>", gsm_thickness: 300, gsm_price: "1", sheet_size: "23x36", sheet_id: 0, no_of_sheets: 0 });
    expect(bad.ok).toBe(false);
  });
});
