/**
 * UTM tags on the storefront links of customer emails, so Shopify and our visit tracker report an email click as
 * email (campaign = the flow) instead of "direct". Applied in one place, `buildEmail`, to the body only: the
 * footer's unsubscribe link is added afterwards and is never touched.
 */
import { appendUtm, tagTextLinks } from "@/lib/utm";
import { esc } from "./layout";

/** Mail to ourselves: its links are not campaign traffic. */
const INTERNAL_FLOWS = new Set(["rapport-matinal", "alerte-publication"]);

const ENTITIES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" };
const unesc = (s: string) => s.replace(/&(?:amp|lt|gt|quot|#39);/g, (e) => ENTITIES[e]);

export function tagEmailLinks(flow: string, body: { bodyHtml: string; bodyText: string }): { bodyHtml: string; bodyText: string } {
  if (INTERNAL_FLOWS.has(flow)) return { bodyHtml: body.bodyHtml, bodyText: body.bodyText };
  const utm = { source: "courriel", medium: "email", campaign: flow };
  return {
    bodyHtml: body.bodyHtml.replace(/(<a\b[^>]*?\shref=")([^"]*)(")/gi, (all, open: string, href: string, close: string) => {
      const url = unesc(href);
      const tagged = appendUtm(url, utm);
      return tagged === url ? all : `${open}${esc(tagged)}${close}`;
    }),
    bodyText: tagTextLinks(body.bodyText, utm),
  };
}
