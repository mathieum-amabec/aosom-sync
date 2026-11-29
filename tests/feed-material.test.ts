import { describe, it, expect } from "vitest";
import { feedMaterial } from "@/lib/feeds/material";

describe("feedMaterial", () => {
  it("translates the supplier material to French", () => {
    expect(feedMaterial("Engineered Wood/Metal", "fr")).toBe("Bois d'ingénierie/Métal");
    expect(feedMaterial("Polypropylene (PP)", "fr")).toBe("Polypropylène");
    expect(feedMaterial("Galvanised Steel", "fr")).toBe("Acier galvanisé");
  });

  it("keeps English for the EN feed and dedupes", () => {
    expect(feedMaterial("PP/Polypropylene/Metal", "en")).toBe("Polypropylene/Metal");
  });

  it("omits the whole value when any part is unknown", () => {
    expect(feedMaterial("Engineered Wood/Unobtainium", "fr")).toBeNull();
    expect(feedMaterial("", "fr")).toBeNull();
    expect(feedMaterial(null, "fr")).toBeNull();
  });

  it("caps at three materials", () => {
    expect(feedMaterial("Steel/Wood/Glass/Foam", "fr")).toBe("Acier/Bois/Verre");
  });
});
