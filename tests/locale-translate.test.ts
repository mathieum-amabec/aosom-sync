import { describe, it, expect } from "vitest";
import { acceptable, faqValid, markupSignature, postProcess } from "@/lib/locale-translate";

describe("locale-translate guards", () => {
  it("keeps HTML identical, allows translated alt text", () => {
    expect(markupSignature('<p>Bonjour <img alt="chaise" src="a.jpg"></p>')).toBe(markupSignature('<p>Hola <img alt="silla" src="a.jpg"></p>'));
    expect(acceptable("<p>Table</p>", "<div>Mesa</div>", "es")).toBe(false);
    expect(acceptable("<p>Table basse</p>", "<p>Mesa baja</p>", "es")).toBe(true);
  });
  it("rejects supplier names and Latin-only Punjabi", () => {
    expect(acceptable("Chaise de jardin", "Silla HOMCOM", "es")).toBe(false);
    expect(acceptable("Chaise de jardin", "Garden chair", "pa")).toBe(false);
    expect(acceptable("Chaise de jardin", "ਬਾਗ ਦੀ ਕੁਰਸੀ", "pa")).toBe(true);
  });
  it("rebrands and points links at furnishdirect.ca/<loc>", () => {
    expect(postProcess('Ameublo Direct <a href="https://ameublodirect.ca/collections/x">x</a> — y', "es"))
      .toBe('Furnish Direct <a href="https://furnishdirect.ca/es/collections/x">x</a>, y');
  });
  it("FAQ must keep count and numbers", () => {
    const en = [{ q: "How big?", a: "It is 120 cm wide." }];
    expect(faqValid(en, [{ q: "¿Qué tamaño?", a: "Mide 120 cm de ancho." }], "es")).toBe(true);
    expect(faqValid(en, [{ q: "¿Qué tamaño?", a: "Mide 12 cm de ancho." }], "es")).toBe(false);
    expect(faqValid(en, [], "es")).toBe(false);
  });
});
