/**
 * Homepage "Tendances" carousel: once deal tags are live (deal-tags.ts), the % badge is reserved for a REAL deal.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const store: Record<string, string | null> = {};
vi.mock("@/lib/database", () => ({
  getSetting: vi.fn(async (k: string) => store[k] ?? null),
  getTopTrendScores: vi.fn(async () => [
    { entityId: "SKU-DEAL", score: 0.9, metadata: { shopifyProductId: "1" } },
    { entityId: "SKU-REF", score: 0.8, metadata: { shopifyProductId: "2" } },
  ]),
  getTrendScoresComputedAt: vi.fn(async () => null),
}));
vi.mock("@/lib/selectors/shopify-product", () => ({
  resolveProductFields: vi.fn(async (id: string) => ({
    images: [], titleFr: `Produit ${id}`, lifestyle: { verified: true, primaryImageUrl: null }, handle: `p-${id}`,
    status: "active", price: "70.00", compareAtPrice: "100.00", dealTagged: id === "1",
  })),
}));
vi.mock("@/lib/shopify-client", () => ({ shopifyFetch: vi.fn(async () => ({ ok: false })) }));

import { getTrendingProductCards } from "@/lib/trending-sections";

beforeEach(() => { for (const k of Object.keys(store)) delete store[k]; });

describe("trending carousel % badge", () => {
  it("before deal tags are live, every >= 10 % crossed price keeps its badge", async () => {
    const cards = await getTrendingProductCards(2);
    expect(cards.map((c) => c.discountPct)).toEqual([30, 30]);
  });
  it("once live, only a deal-tagged product keeps the % badge", async () => {
    store.deal_tags_mode = "live";
    const cards = await getTrendingProductCards(2);
    // the grey struck reference stays; only the % badge is reserved for the deal
    expect(cards.map((c) => [c.sku, c.discountPct, c.compareAtPrice])).toEqual([["SKU-DEAL", 30, 100], ["SKU-REF", null, 100]]);
  });
});
