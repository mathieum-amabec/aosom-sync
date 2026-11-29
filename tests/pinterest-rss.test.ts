import { describe, it, expect } from "vitest";
import type { FeedItem } from "@/lib/feeds/feed";
import {
  buildPinterestRss,
  dailyWindow,
  inSeasonForPin,
  isBigMarkdown,
  onePerProduct,
  pinDescription,
  pinTitle,
  PINTEREST_RSS_THEMES,
  withPinUtm,
} from "@/lib/feeds/pinterest-rss";

function item(over: Partial<FeedItem> = {}): FeedItem {
  return {
    id: "SKU1",
    itemGroupId: "1",
    title: "Banc d'entrée avec rangement",
    description: "<p>Un banc pratique.</p>",
    link: "https://ameublodirect.ca/products/banc",
    imageLink: "https://cdn.shopify.com/banc.jpg",
    additionalImageLinks: [],
    price: 147.88,
    compareAtPrice: 259.99,
    availability: "in stock",
    condition: "new",
    brand: "Ameublo Direct",
    productType: "Home Furnishings > Storage & Organization",
    googleCategoryId: 1,
    ...over,
  };
}

const theme = (k: string) => PINTEREST_RSS_THEMES.find((t) => t.key === k)!;

describe("pinterest rss", () => {
  it("has at most 5 themes (Pinterest auto-publish limit)", () => {
    expect(PINTEREST_RSS_THEMES.length).toBeLessThanOrEqual(5);
  });

  it("big markdown = at least 20 % under the crossed price", () => {
    expect(isBigMarkdown(item({ price: 80, compareAtPrice: 100 }))).toBe(true);
    expect(isBigMarkdown(item({ price: 81, compareAtPrice: 100 }))).toBe(false);
    expect(isBigMarkdown(item({ compareAtPrice: null }))).toBe(false);
  });

  it("keeps one in-stock item per product", () => {
    const out = onePerProduct([
      item({ id: "a", availability: "out of stock" }),
      item({ id: "b" }),
      item({ id: "c" }),
      item({ id: "d", itemGroupId: "2" }),
    ]);
    expect(out.map((i) => i.id)).toEqual(["b", "d"]);
  });

  it("pins Christmas items only Oct 1 → Dec 15, Halloween never", () => {
    const xmas = item({ title: "Sapin artificiel 7 pi" });
    expect(inSeasonForPin(xmas, new Date("2026-11-20T12:00:00Z"))).toBe(true);
    expect(inSeasonForPin(xmas, new Date("2026-12-20T12:00:00Z"))).toBe(false);
    expect(inSeasonForPin(xmas, new Date("2027-03-01T12:00:00Z"))).toBe(false);
    expect(inSeasonForPin(item({ title: "Décor Halloween" }), new Date("2026-10-10T12:00:00Z"))).toBe(false);
    expect(inSeasonForPin(item(), new Date("2026-12-20T12:00:00Z"))).toBe(true);
  });

  it("daily window moves every day and covers every product over time", () => {
    const pool = Array.from({ length: 20 }, (_, i) => item({ id: `s${i}`, itemGroupId: `${i}`, link: `https://x.ca/p/${i}` }));
    const day0 = new Date("2026-12-01T12:00:00Z");
    const day1 = new Date("2026-12-02T12:00:00Z");
    const a = dailyWindow(pool, day0, 8).map((i) => i.id);
    const b = dailyWindow(pool, day1, 8).map((i) => i.id);
    expect(a).toHaveLength(8);
    expect(a).not.toEqual(b);
    const seen = new Set<string>();
    for (let d = 0; d < 3; d++) dailyWindow(pool, new Date(day0.getTime() + d * 86_400_000), 8).forEach((i) => seen.add(i.id));
    expect(seen.size).toBe(20);
    // same day → same window (Pinterest may fetch twice)
    expect(dailyWindow(pool, new Date("2026-12-01T23:00:00Z"), 8).map((i) => i.id)).toEqual(a);
  });

  it("never puts a price in a Pin and tags the link", () => {
    expect(pinDescription(item({ highlights: ["Rangement caché", "Coussin inclus — 147,88 $"] }))).not.toMatch(/\$/);
    const u = new URL(withPinUtm("https://ameublodirect.ca/products/banc", "rangement"));
    expect(u.searchParams.get("utm_source")).toBe("pinterest");
    expect(u.searchParams.get("utm_campaign")).toBe("rss-rangement");
  });

  it("drops the variant suffix from the Pin title", () => {
    expect(pinTitle(item({ title: "Classeur mobile 3 tiroirs - Noir / 3 tiroirs", color: "Noir" }))).toBe("Classeur mobile 3 tiroirs");
    expect(pinTitle(item({ title: "Banc - Gris" }))).toBe("Banc - Gris");
    expect(pinTitle(item({ title: "Lit double - Noir" }))).toBe("Lit double - Noir");
  });

  it("builds valid RSS with an image per item", () => {
    const { xml, count } = buildPinterestRss(theme("rangement"), [item(), item({ id: "x", itemGroupId: "9", productType: "Toys & Games" })], {
      now: new Date("2026-12-01T12:00:00Z"),
      perDay: 8,
      selfLink: "https://outils.ameublodirect.ca/api/feeds/pinterest-rss/rangement",
      siteLink: "https://ameublodirect.ca",
    });
    expect(count).toBe(1);
    expect(xml).toContain('<rss version="2.0"');
    expect(xml).toContain('<enclosure url="https://cdn.shopify.com/banc.jpg"');
    expect(xml).toContain("Banc d&apos;entrée");
    expect(xml).not.toMatch(/147|259/);
  });
});
