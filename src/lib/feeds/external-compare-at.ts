/**
 * Merchant Center feeds (Google, Bing) must only announce a sale against a price WE charged before: their price policy
 * treats a "was" price that is the supplier's or a competitor's as misrepresentation, which can suspend the whole
 * account (free listings included). The storefront may show an external crossed price (A/C, compare-at.ts).
 *
 * For such a variant the feed sends, instead, OUR OWN previous selling price when we really charged it — taken ONLY from
 * our own sell-price history (`sell_price_history`, not the Aosom feed prices from before our pricing rule, not the
 * product's creation date), held for at least MERCHANT_MIN_DAYS days within the last 90, and at least 10 % above today's
 * price — and otherwise no "was" price at all. MERCHANT_MIN_DAYS is deliberately stricter than the storefront setting
 * (`compare_at_min_days`, 1 day on the lawyer's advice): a suspension costs every free listing. When in doubt (the SKU
 * has external references but no own history), the "was" price is removed. Our own-history crossed prices are left as is.
 */
import { referencePrice, type ExternalReference, type PriceStep } from "@/lib/compare-at";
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
 * Pure. `external` = stored A/C references per SKU; `ownSteps` = OUR sell-price changes per SKU. Keys are matched
 * case-insensitively. Mutates the items' compareAtPrice.
 */
export function applyMerchantCompareAt(
  items: FeedItem[],
  external: Map<string, ExternalReference[]>,
  ownSteps: Map<string, PriceStep[]>,
  nowS: number,
): MerchantFeedResult {
  const ext = new Map<string, ExternalReference[]>();
  for (const [sku, refs] of external) ext.set(sku.trim().toUpperCase(), refs);
  const own = new Map<string, PriceStep[]>();
  for (const [sku, steps] of ownSteps) own.set(sku.trim().toUpperCase(), steps);
  const res: MerchantFeedResult = { replaced: 0, dropped: 0 };
  for (const it of items) {
    const ca = it.compareAtPrice;
    if (ca == null) continue;
    const key = String(it.id).trim().toUpperCase();
    if (!(ext.get(key) ?? []).some((r) => Math.abs(r.price - ca) <= EPS)) continue; // our own crossed price: unchanged
    // firstSeenAt = null: the period before our first recorded change is not proven, so it never counts.
    const ref = referencePrice(it.price, own.get(key) ?? [], null, nowS, { minDays: MERCHANT_MIN_DAYS });
    if (ref !== null && ref > it.price + EPS) {
      it.compareAtPrice = ref;
      res.replaced++;
    } else {
      it.compareAtPrice = null;
      res.dropped++;
    }
  }
  return res;
}

/** Our own sell-price changes per SKU (both old and new price known), oldest first. */
async function loadOwnSellSteps(): Promise<Map<string, PriceStep[]>> {
  const { ensureSchema } = await import("@/lib/database");
  const db = await ensureSchema();
  const r = await db.execute(
    `SELECT sku, old_price, new_price, detected_at FROM sell_price_history
     WHERE old_price > 0 AND new_price > 0 AND detected_at >= ? ORDER BY sku, detected_at`,
    [Math.floor(Date.now() / 1000) - 120 * 86_400],
  );
  const out = new Map<string, PriceStep[]>();
  for (const row of r.rows) {
    const sku = String(row.sku);
    const list = out.get(sku) ?? [];
    list.push({ oldPrice: Number(row.old_price), newPrice: Number(row.new_price), at: Number(row.detected_at) });
    out.set(sku, list);
  }
  return out;
}

/** Production wiring. A read failure is NOT swallowed: the feed route then answers 500 and Merchant Center keeps its
 * previous copy, which is safer than serving external "was" prices. */
export async function stripExternalCompareAtForMerchantFeed(items: FeedItem[]): Promise<MerchantFeedResult> {
  const { loadExternalReferences } = await import("@/lib/compare-at-references-db");
  const [external, ownSteps] = await Promise.all([loadExternalReferences(), loadOwnSellSteps()]);
  return applyMerchantCompareAt(items, external, ownSteps, Math.floor(Date.now() / 1000));
}
