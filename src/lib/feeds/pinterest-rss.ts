// Pinterest RSS auto-publishing (free, no Pinterest API app needed).
//
// Pinterest can turn an RSS feed into Pins by itself: Settings → Bulk create Pins → Auto-publish
// (one feed per board, up to 5 feeds, ≤ 200 Pins/day per account). It reads the feed about once a
// day and creates a Pin for every item it has not seen before (by link). So each feed shows a
// moving window of a few products per day: tomorrow's window holds new products, and over the
// weeks every product of the theme gets its Pin, at a steady pace Pinterest likes.
//
// Pins are static once created, so the copy never states a price or a percentage (they move
// daily); the Pin links to the product page, which always shows today's price.

import { escapeXml, stripHtml, type FeedItem } from "./feed";

export interface PinterestRssTheme {
  key: string;
  title: string;        // RSS channel title (shown in Pinterest's feed list)
  description: string;
  match: (it: FeedItem) => boolean;
}

const pt = (it: FeedItem) => it.productType ?? "";

/** ≥ 20 % below its crossed price. */
export function isBigMarkdown(it: FeedItem): boolean {
  const ca = it.compareAtPrice ?? 0;
  return ca > 0 && it.price > 0 && it.price <= ca * 0.8;
}

/**
 * Liquidation feed = the products the Liquidation collection shows: the deal tags (deal-tags.ts). Since most of the
 * catalogue now has a crossed price (Aosom regular price, compare-at.ts), a crossed price alone is no longer a deal.
 * Items built without tag information fall back to the old big-markdown rule.
 */
export function isLiquidationItem(it: FeedItem): boolean {
  return it.dealTagged === undefined ? isBigMarkdown(it) : it.dealTagged;
}

export const PINTEREST_RSS_THEMES: PinterestRssTheme[] = [
  {
    key: "liquidation",
    title: "Ameublo Direct — Liquidation",
    description: "Meubles et articles de maison à prix réduit.",
    match: isLiquidationItem,
  },
  {
    key: "maison",
    title: "Ameublo Direct — Salon, chambre et cuisine",
    description: "Idées déco et meubles pour le salon, la chambre et la cuisine.",
    match: (it) => /Living Room|Bedroom|Kitchen & Dining|Home Décor|Home Decor/i.test(pt(it)),
  },
  {
    key: "rangement",
    title: "Ameublo Direct — Rangement et organisation",
    description: "Rangement, entrée, salle de bain et bureau.",
    match: (it) => /Storage|Bathroom|Bedding & Bath|Office/i.test(pt(it)),
  },
  {
    key: "enfants",
    title: "Ameublo Direct — Enfants",
    description: "Jouets, porteurs et meubles pour enfants.",
    match: (it) => /Toys & Games|Kids/i.test(pt(it)),
  },
  {
    key: "animaux",
    title: "Ameublo Direct — Animaux",
    description: "Arbres à chat, niches, enclos et accessoires pour animaux.",
    match: (it) => /Pet Supplies/i.test(pt(it)),
  },
];

const CHRISTMAS = /christmas|noël|noel|sapin|xmas/i;
const HALLOWEEN = /halloween/i;

/** Christmas items are pinned from Oct 1 to Dec 15 only (Pinterest users plan ahead; after
 * that a Christmas Pin is dead weight). Halloween items never (sold-out-hide drafts them
 * out of season, and a Pin outlives the season). */
export function inSeasonForPin(it: FeedItem, now: Date): boolean {
  const text = `${it.title} ${pt(it)}`;
  if (HALLOWEEN.test(text)) return false;
  if (!CHRISTMAS.test(text)) return true;
  const m = now.getUTCMonth() + 1;
  const d = now.getUTCDate();
  return m === 10 || m === 11 || (m === 12 && d <= 15);
}

/** One item per product (first in-stock variant), in stock, with a photo. */
export function onePerProduct(items: FeedItem[]): FeedItem[] {
  const seen = new Set<string>();
  const out: FeedItem[] = [];
  for (const it of items) {
    if (it.availability !== "in stock" || !it.imageLink || !it.link) continue;
    const key = it.itemGroupId || it.link;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(it);
  }
  return out;
}

/** FNV-1a: a stable order that does not depend on Shopify's listing order. */
function stableHash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

export function dayIndex(now: Date): number {
  return Math.floor(now.getTime() / 86_400_000);
}

/** Today's window: `perDay` products, moving by `perDay` each day, wrapping around. */
export function dailyWindow(items: FeedItem[], now: Date, perDay: number): FeedItem[] {
  if (items.length === 0 || perDay <= 0) return [];
  const sorted = [...items].sort((a, b) => stableHash(a.itemGroupId || a.link) - stableHash(b.itemGroupId || b.link));
  const n = sorted.length;
  if (n <= perDay) return sorted;
  const start = (dayIndex(now) * perDay) % n;
  const out: FeedItem[] = [];
  for (let i = 0; i < perDay; i++) out.push(sorted[(start + i) % n]);
  return out;
}

/** Product name without the variant suffix the feed appends (« … - Noir / 3 tiroirs »). */
export function pinTitle(it: FeedItem): string {
  const t = it.title.trim();
  if (!it.color && !it.size) return t;
  const cut = t.lastIndexOf(" - ");
  return cut > 10 ? t.slice(0, cut).trim() : t;
}

export function withPinUtm(link: string, theme: string): string {
  const u = new URL(link);
  u.searchParams.set("utm_source", "pinterest");
  u.searchParams.set("utm_medium", "organic");
  u.searchParams.set("utm_campaign", `rss-${theme}`);
  return u.toString();
}

/** Pin description: the product's own bullets, never a price (a Pin outlives the price). */
export function pinDescription(it: FeedItem): string {
  const parts = (it.highlights ?? []).map((h) => stripHtml(h)).filter(Boolean).slice(0, 3);
  let text = parts.length ? parts.join(" · ") : stripHtml(it.description);
  text = text.replace(/\s*\d+[.,]?\d*\s*\$|\$\s*\d+[.,]?\d*/g, "").trim();
  if (text.length > 400) text = text.slice(0, 397).replace(/\s+\S*$/, "") + "…";
  return text;
}

export function buildPinterestRss(
  theme: PinterestRssTheme,
  allItems: FeedItem[],
  opts: { now: Date; perDay: number; selfLink: string; siteLink: string },
): { xml: string; count: number } {
  const pool = onePerProduct(allItems.filter((it) => theme.match(it) && inSeasonForPin(it, opts.now)));
  const picked = dailyWindow(pool, opts.now, opts.perDay);
  const pubDate = opts.now.toUTCString();
  const items = picked
    .map((it) => {
      const link = withPinUtm(it.link, theme.key);
      return `    <item>
      <title>${escapeXml(pinTitle(it))}</title>
      <link>${escapeXml(link)}</link>
      <guid isPermaLink="false">${escapeXml(`${theme.key}-${it.itemGroupId || it.id}`)}</guid>
      <description>${escapeXml(pinDescription(it))}</description>
      <pubDate>${pubDate}</pubDate>
      <enclosure url="${escapeXml(it.imageLink)}" type="image/jpeg" length="0"/>
      <media:content url="${escapeXml(it.imageLink)}" medium="image"/>
    </item>`;
    })
    .join("\n");
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${escapeXml(theme.title)}</title>
    <link>${escapeXml(opts.siteLink)}</link>
    <description>${escapeXml(theme.description)}</description>
    <language>fr-CA</language>
    <atom:link href="${escapeXml(opts.selfLink)}" rel="self" type="application/rss+xml"/>
    <lastBuildDate>${pubDate}</lastBuildDate>
${items}
  </channel>
</rss>
`;
  return { xml, count: picked.length };
}
