import { describe, it, expect } from "vitest";
import { appendUtm } from "@/lib/utm";
import { tagEmailLinks } from "@/lib/email/link-tags";
import { buildEmail, type OutgoingEmail } from "@/lib/email/engine";
import { button } from "@/lib/email/layout";

const utm = { source: "courriel", medium: "email", campaign: "relance-1" };
const TAGS = "utm_source=courriel&utm_medium=email&utm_campaign=relance-1";

describe("appendUtm", () => {
  it("keeps what the link already carries byte for byte", () => {
    const recover = "https://ameublodirect.ca/123/checkouts/ac/abc/recover?key=a%2Fb+c~d&locale=fr-CA";
    expect(appendUtm(recover, utm)).toBe(`${recover}&${TAGS}`);
    expect(appendUtm("https://ameublodirect.ca/discount/X1?redirect=/collections/all", utm)).toBe(`https://ameublodirect.ca/discount/X1?redirect=/collections/all&${TAGS}`);
    expect(appendUtm("https://furnishdirect.ca/discount/X1", utm)).toBe(`https://furnishdirect.ca/discount/X1?${TAGS}`);
    expect(appendUtm("https://27u5y2-kp.myshopify.com/cart#top", utm)).toBe(`https://27u5y2-kp.myshopify.com/cart?${TAGS}#top`);
  });

  it("leaves other hosts, existing tags and junk alone", () => {
    for (const url of ["https://outils.ameublodirect.ca/api/confirm?t=1", "https://example.com/a", "https://ameublodirect.ca/a?utm_source=x", "mailto:a@ameublodirect.ca", "pas une url"]) {
      expect(appendUtm(url, utm)).toBe(url);
    }
  });
});

describe("tagEmailLinks", () => {
  const body = {
    bodyHtml: button("https://ameublodirect.ca/discount/X1?redirect=/collections/all&a=1", "Go") + '<img src="https://ameublodirect.ca/cdn/shop/files/a.jpg"><a href="https://example.com/">x</a>',
    bodyText: "Magasiner : https://ameublodirect.ca/discount/X1.\nAilleurs : https://example.com/",
  };

  it("tags the storefront links of the HTML and the text, never an image or a third party", () => {
    const out = tagEmailLinks("relance-1", body);
    expect(out.bodyHtml).toContain(`href="https://ameublodirect.ca/discount/X1?redirect=/collections/all&amp;a=1&amp;${TAGS.replace(/&/g, "&amp;")}"`);
    expect(out.bodyHtml).toContain('<img src="https://ameublodirect.ca/cdn/shop/files/a.jpg">');
    expect(out.bodyHtml).toContain('<a href="https://example.com/">');
    expect(out.bodyText).toBe(`Magasiner : https://ameublodirect.ca/discount/X1?${TAGS}.\nAilleurs : https://example.com/`);
  });

  it("leaves our internal reports as they are", () => {
    expect(tagEmailLinks("rapport-matinal", body)).toEqual(body);
    expect(tagEmailLinks("alerte-publication", body)).toEqual(body);
  });

  it("is applied to what is sent, with the flow as campaign, and not to the unsubscribe link", () => {
    const msg: OutgoingEmail = { to: "a@example.com", flow: "parrainage-merci", idemKey: "k", kind: "marketing", locale: "fr", subject: "s", preheader: "p", bodyHtml: button("https://ameublodirect.ca/discount/X1", "Go"), bodyText: "https://ameublodirect.ca/discount/X1" };
    const sent = buildEmail(msg, { from: "a@ameublodirect.ca", replyTo: "", mailingAddress: "", tokenSecret: "x".repeat(32), baseUrl: "https://ameublodirect.ca" });
    expect(sent.html).toContain("utm_campaign=parrainage-merci");
    expect(sent.text).toContain("https://ameublodirect.ca/discount/X1?utm_source=courriel&utm_medium=email&utm_campaign=parrainage-merci");
    expect(sent.headers?.["List-Unsubscribe"]).not.toContain("utm_");
    expect(sent.text.split("\n--\n")[1]).not.toContain("utm_");
    expect(sent.html.split("</table>").pop()).not.toContain("utm_");
  });
});
