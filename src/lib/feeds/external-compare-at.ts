/**
 * Merchant Center feeds (Google, Bing) must only announce a sale against a price WE charged before: their price policy
 * treats a "was" price that is the supplier's or a competitor's as misrepresentation, which can suspend the whole
 * account (free listings included). The storefront may show an external crossed price (A/C, compare-at.ts).
 *
 * For such a variant the feed sends, instead, OUR OWN previous price when we really charged it — held for at least
 * MERCHANT_MIN_DAYS days within the last 90, and at least 10 % above today's price (compare-at.ts referencePrice) —
 * and otherwise no "was" price at all. MERCHANT_MIN_DAYS is deliberately stricter than the storefront setting
 * (`compare_at_min_days`, 1 day on the lawyer's advice): Google is the stricter judge and a suspension costs every
 * free listing. Crossed prices that are already our own history are left as they are.
 */
import { referencePrice, type PriceSource } from "@/lib/compare-at";
import type { FeedItem } from "@/lib/feeds/feed";

const EPS = 0.005;
export const MERCHANT_MIN_DAYS = 14;

export interface MerchantFeedResult {
  /** External "was" price replaced by our own previous price. */
  replaced: number;
  /** External "was" price removed (no qualifying own previous price). */
  dropped: number;
}

/**
 * Pure. `sources` = per-SKU price history + stored external references (price-history-db loadDisplayedPriceSources),
 * keyed by SKU (any case). Mutates the items' compareAtPrice.
 */
export function applyMerchantCompareAt(items: FeedItem[], sources: Map<string, PriceSource>, nowS: number): MerchantFeedResult {
  const bySku = new Map<string, PriceSource>();
  for (const [sku, src] of sources) bySku.set(sku.trim().toUpperCase(), src);
  const res: MerchantFeedResult = { replaced: 0, dropped: 0 };
  for (const it of items) {
    const ca = it.compareAtPrice;
    if (ca == null) continue;
    const src = bySku.get(String(it.id).trim().toUpperCase());
    const external = src?.external ?? [];
    if (!external.some((r) => Math.abs(r.price - ca) <= EPS)) continue; // our own crossed price: unchanged
    const own = src ? referencePrice(it.price, src.steps, src.firstSeenAt, nowS, { minDays: MERCHANT_MIN_DAYS }) : null;
    if (own !== null && own > it.price + EPS) {
      it.compareAtPrice = own;
      res.replaced++;
    } else {
      it.compareAtPrice = null;
      res.dropped++;
    }
  }
  return res;
}

/** Production wiring. A read failure is NOT swallowed: the feed route then answers 500 and Merchant Center keeps its
 * previous copy, which is safer than serving external "was" prices. */
export async function stripExternalCompareAtForMerchantFeed(items: FeedItem[]): Promise<MerchantFeedResult> {
  const { loadDisplayedPriceSources } = await import("@/lib/price-history-db");
  return applyMerchantCompareAt(items, await loadDisplayedPriceSources(), Math.floor(Date.now() / 1000));
}
