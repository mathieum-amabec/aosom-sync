/**
 * Production wiring for deal-tags.ts: active products from Shopify, external references from Turso, the tag write.
 */
import { getSetting, setSetting } from "@/lib/database";
import { loadDisplayedPriceSources } from "@/lib/price-history-db";
import { referencePrice, parseMinDays, COMPARE_AT_MIN_DAYS_KEY } from "@/lib/compare-at";
import { shopifyFetch } from "@/lib/shopify-client";
import { loadExternalReferences } from "@/lib/compare-at-references-db";
import type { DealProduct, DealTagsDeps, ExternalPrices, OwnReferences } from "@/lib/deal-tags";

const MAX_PAGES = 60;
/** Shopify Admin REST allows about 2 req/s. */
const PAGE_DELAY_MS = 550;
const WRITE_DELAY_MS = 600;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

interface RestVariant { sku: string | null; price: string; compare_at_price: string | null; inventory_quantity: number | null; inventory_management: string | null }
interface RestProduct { id: number; status: string; published_at: string | null; product_type: string | null; tags: string; variants: RestVariant[] }

const num = (s: string | null): number | null => {
  const n = s == null || s === "" ? NaN : Number(s);
  return Number.isFinite(n) && n > 0 ? n : null;
};

/** Pure: one REST product -> DealProduct. Untracked inventory (inventory_management null) is reported as null. */
export function toDealProduct(p: RestProduct): DealProduct {
  return {
    id: String(p.id),
    status: p.status,
    published: !!p.published_at,
    productType: p.product_type ?? "",
    tags: (p.tags ?? "").split(",").map((t) => t.trim()).filter(Boolean),
    variants: (p.variants ?? [])
      .filter((v) => !!v.sku)
      .map((v) => ({
        sku: String(v.sku),
        price: Number(v.price),
        compareAtPrice: num(v.compare_at_price),
        inventory: v.inventory_management ? Number(v.inventory_quantity ?? 0) : null,
      })),
  };
}

const nextPageInfo = (link: string | null): string | null => {
  const m = (link ?? "").match(/<[^>]*[?&]page_info=([^&>]+)[^>]*>;\s*rel="next"/);
  return m ? m[1] : null;
};

/** Every ACTIVE product with its tags and variants. Throws on a truncated listing. */
export async function loadDealProducts(): Promise<DealProduct[]> {
  const out: DealProduct[] = [];
  let pageInfo: string | null = null;
  for (let i = 0; i < MAX_PAGES; i++) {
    const qs = pageInfo
      ? `limit=250&page_info=${pageInfo}&fields=id,status,published_at,product_type,tags,variants`
      : `limit=250&status=active&fields=id,status,published_at,product_type,tags,variants`;
    const res = await shopifyFetch(`/products.json?${qs}`);
    if (!res.ok) throw new Error(`Shopify products fetch failed: ${res.status}`);
    const data = (await res.json()) as { products: RestProduct[] };
    out.push(...data.products.map(toDealProduct));
    pageInfo = nextPageInfo(res.headers.get("Link"));
    if (!pageInfo) return out;
    await sleep(PAGE_DELAY_MS);
  }
  throw new Error(`deal-tags: more than ${MAX_PAGES} pages of products; refusing to plan on a partial listing`);
}

export async function loadExternalPrices(): Promise<ExternalPrices> {
  const refs = await loadExternalReferences();
  const out: ExternalPrices = new Map();
  for (const [sku, list] of refs) out.set(sku, list.map((r) => r.price));
  return out;
}

/**
 * Our own previous price per Aosom SKU: the highest price we held (same rule and min-days setting as the compare-at
 * sync), whatever the discount (the 20 % liquidation threshold is applied by deal-tags.ts).
 */
export async function loadOwnReferences(): Promise<OwnReferences> {
  const sources = await loadDisplayedPriceSources();
  const minDays = parseMinDays(await getSetting(COMPARE_AT_MIN_DAYS_KEY));
  const nowS = Math.floor(Date.now() / 1000);
  const out: OwnReferences = new Map();
  for (const [sku, src] of sources) out.set(sku.trim().toUpperCase(), referencePrice(src.dbPrice, src.steps, src.firstSeenAt, nowS, { minDays, minDiscount: 0 }));
  return out;
}

/** Writes the product's full tag list (Shopify replaces the list). */
export async function writeProductTags(productId: string, tags: string[]): Promise<void> {
  const res = await shopifyFetch(`/products/${productId}.json`, {
    method: "PUT",
    body: JSON.stringify({ product: { id: Number(productId), tags: tags.join(", ") } }),
  });
  if (!res.ok) throw new Error(`Shopify tag update failed for ${productId}: ${res.status} ${await res.text()}`);
}

export function defaultDealTagsDeps(): DealTagsDeps {
  return {
    now: () => new Date(),
    getSetting,
    setSetting,
    loadProducts: loadDealProducts,
    loadExternalPrices,
    loadOwnReferences,
    async writeTags(productId, tags) {
      await writeProductTags(productId, tags);
      await sleep(WRITE_DELAY_MS);
    },
  };
}
