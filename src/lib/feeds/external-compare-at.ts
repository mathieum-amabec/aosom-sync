/**
 * Merchant Center feeds (Google, Bing) must only announce a sale against a price WE charged before: their price policy
 * treats a "was" price that is the supplier's or a competitor's as misrepresentation, which can suspend the whole
 * account (free listings included). The storefront may show an external crossed price (A/C, compare-at.ts), but these
 * feeds publish the plain selling price for such variants. Our own-history crossed prices are unaffected.
 */
import type { ExternalReference } from "@/lib/compare-at";
import type { FeedItem } from "@/lib/feeds/feed";

const EPS = 0.005;

/** Pure: drops compareAtPrice when it equals one of the SKU's external reference prices. Returns the count dropped. */
export function dropExternalCompareAt(items: FeedItem[], refs: Map<string, ExternalReference[]>): number {
  let dropped = 0;
  for (const it of items) {
    const ca = it.compareAtPrice;
    if (ca == null) continue;
    const list = refs.get(String(it.id).trim().toUpperCase());
    if (list && list.some((r) => Math.abs(r.price - ca) <= EPS)) {
      it.compareAtPrice = null;
      dropped++;
    }
  }
  return dropped;
}

/** Production wiring: loads the stored references. A read failure is NOT swallowed: the feed route then answers 500 and
 * Merchant Center keeps its previous copy, which is safer than serving external "was" prices. */
export async function stripExternalCompareAtForMerchantFeed(items: FeedItem[]): Promise<number> {
  const { loadExternalReferences } = await import("@/lib/compare-at-references-db");
  return dropExternalCompareAt(items, await loadExternalReferences());
}
