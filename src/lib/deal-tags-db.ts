/**
 * Production wiring for deal-tags.ts: products from Shopify, price history / supplier stock / external references
 * from Turso, and the tag writes (GraphQL tagsAdd / tagsRemove — atomic, only our own tags).
 */
import { ensureSchema, getSetting, setSetting } from "@/lib/database";
import { loadDisplayedPriceSources } from "@/lib/price-history-db";
import { referencePrice, parseMinDays, COMPARE_AT_MIN_DAYS_KEY } from "@/lib/compare-at";
import { shopifyFetch } from "@/lib/shopify-client";
import { loadExternalReferences } from "@/lib/compare-at-references-db";
import { stockBufferQty } from "@/lib/diff-engine";
import type { DealProduct, DealTagsDeps, ExternalPrices, OwnReferences, SupplierStock, TagChange } from "@/lib/deal-tags";

const MAX_PAGES = 80;
/** Shopify Admin REST allows about 2 req/s. */
const PAGE_DELAY_MS = 550;
const WRITE_DELAY_MS = 400;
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

/**
 * Every product, ALL statuses: a drafted or archived product must lose its deal tags too (else it would come back with
 * a stale badge). Eligibility itself requires active + published (deal-tags.ts). Throws on a truncated listing.
 */
export async function loadDealProducts(): Promise<DealProduct[]> {
  const out: DealProduct[] = [];
  let pageInfo: string | null = null;
  for (let i = 0; i < MAX_PAGES; i++) {
    const qs = pageInfo
      ? `limit=250&page_info=${pageInfo}&fields=id,status,published_at,product_type,tags,variants`
      : `limit=250&fields=id,status,published_at,product_type,tags,variants`; // no status filter = every status (REST has no "any")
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
 * Our own previous price per Aosom SKU: the highest price we held for >= compare_at_min_days within the last 90 days
 * (compare-at.ts referencePrice), independent of today's price — deal-tags.ts compares it with the LIVE Shopify price.
 */
export async function loadOwnReferences(): Promise<OwnReferences> {
  const sources = await loadDisplayedPriceSources();
  const minDays = parseMinDays(await getSetting(COMPARE_AT_MIN_DAYS_KEY));
  const nowS = Math.floor(Date.now() / 1000);
  const out: OwnReferences = new Map();
  for (const [sku, src] of sources) out.set(sku.trim().toUpperCase(), referencePrice(0.01, src.steps, src.firstSeenAt, nowS, { minDays, minDiscount: 0 }));
  return out;
}

/**
 * Units we may sell per Aosom SKU, from the supplier quantity with the site's own safety buffer (diff-engine.ts
 * stockBufferQty: <= 10 -> 0, else qty - 3). Used for variants Shopify does not track.
 */
export async function loadSupplierStock(): Promise<SupplierStock> {
  const db = await ensureSchema();
  const r = await db.execute(`SELECT sku, qty FROM products WHERE shopify_product_id IS NOT NULL AND shopify_product_id != ''`);
  const out: SupplierStock = new Map();
  for (const row of r.rows) {
    const q = Number(row.qty);
    if (Number.isFinite(q)) out.set(String(row.sku).trim().toUpperCase(), stockBufferQty(q));
  }
  return out;
}

const TAGS_ADD = `mutation($id: ID!, $tags: [String!]!) { tagsAdd(id: $id, tags: $tags) { userErrors { field message } } }`;
const TAGS_REMOVE = `mutation($id: ID!, $tags: [String!]!) { tagsRemove(id: $id, tags: $tags) { userErrors { field message } } }`;

async function gqlTags(query: string, productId: string, tags: string[]): Promise<void> {
  const res = await shopifyFetch(`/graphql.json`, {
    method: "POST",
    body: JSON.stringify({ query, variables: { id: `gid://shopify/Product/${productId}`, tags } }),
  });
  if (!res.ok) throw new Error(`Shopify tag mutation failed for ${productId}: ${res.status}`);
  const j = (await res.json()) as { errors?: unknown; data?: Record<string, { userErrors?: Array<{ message: string }> }> };
  const userErrors = j.data ? Object.values(j.data)[0]?.userErrors ?? [] : [];
  if (j.errors || userErrors.length) throw new Error(`Shopify tag mutation error for ${productId}: ${JSON.stringify(j.errors ?? userErrors)}`);
}

/** Adds then removes only the managed tags of one change; other tags are never sent, so they cannot be lost. */
export async function writeTagChange(c: TagChange): Promise<void> {
  if (c.add.length) await gqlTags(TAGS_ADD, c.productId, c.add);
  // Our tags are always written lower-case, so the removal names match what we added.
  if (c.remove.length) await gqlTags(TAGS_REMOVE, c.productId, c.remove);
}

export function defaultDealTagsDeps(): DealTagsDeps {
  return {
    now: () => new Date(),
    getSetting,
    setSetting,
    loadProducts: loadDealProducts,
    loadExternalPrices,
    loadOwnReferences,
    loadSupplierStock,
    async writeTags(change) {
      await writeTagChange(change);
      await sleep(WRITE_DELAY_MS);
    },
  };
}
