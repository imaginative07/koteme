import { describe, expect, it } from "vitest";
import { SEARCH_MIN_OPTIONS, filterOptions, type SelectOption } from "@/components/ui/search-select";

const papers: SelectOption[] = [
  { value: "", label: "No paper (customer supplies)" },
  { value: "r|Maplitho", label: "Maplitho", group: "Regular paper" },
  { value: "r|Art Card", label: "Art Card", group: "Regular paper" },
  { value: "s|Art Card 300 Textured", label: "Art Card 300 Textured", group: "Special paper" },
  { value: "s|Kraft", label: "Kraft", group: "Special paper", disabled: true },
];

describe("search in select fields", () => {
  it("an empty or blank search shows every choice in order", () => {
    expect(filterOptions(papers, "")).toEqual(papers);
    expect(filterOptions(papers, "   ")).toEqual(papers);
  });

  it("matches any part of the label, ignoring case", () => {
    expect(filterOptions(papers, "LITHO").map((o) => o.label)).toEqual(["Maplitho"]);
  });

  it("every typed word must match, in any order", () => {
    expect(filterOptions(papers, "300 art").map((o) => o.label)).toEqual(["Art Card 300 Textured"]);
    expect(filterOptions(papers, "art card").map((o) => o.label)).toEqual(["Art Card", "Art Card 300 Textured"]);
  });

  it("matches the group name, so 'special' lists the special papers", () => {
    expect(filterOptions(papers, "special").map((o) => o.label)).toEqual(["Art Card 300 Textured", "Kraft"]);
  });

  it("keeps disabled choices visible (shown greyed) and returns nothing for no match", () => {
    expect(filterOptions(papers, "kraft")).toEqual([papers[4]]);
    expect(filterOptions(papers, "zzz")).toEqual([]);
  });

  it("lists of 6 or more choices are searchable", () => {
    expect(SEARCH_MIN_OPTIONS).toBe(6);
  });
});
