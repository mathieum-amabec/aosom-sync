/**
 * Deal tags (Mat, 2026-12-01) — separates a "regular price" reference from a REAL deal.
 *
 * Once the crossed price also comes from the Aosom regular price / a competitor (compare-at.ts, A/C), almost the whole
 * catalogue shows a crossed price. So the red "-XX %" badge and the Liquidation collection are reserved for two tags
 * this job manages (it adds/removes ONLY its own tags, atomically; every other tag is left as is):
 *   - `liquidation`     — OUR OWN selling price really dropped by >= 20 %, measured on our price history (the same
 *                         rule as compare-at.ts), NOT on the crossed price shown, which may be a higher A/C reference;
 *   - `aubaine-semaine` — 40 products picked every Monday (Toronto time) and rotated: active, lifestyle-verified,
 *                         more than 40 units in stock, the deepest discounts, at most 5 per sub-category,
 *                         none from last week's pick.
 *   - `presque-epuise`  — 1 to 40 units left to sell. 61 % of variants are not inventory-tracked in Shopify, so the
 *                         quantity comes from the supplier feed with the site's own safety buffer (deal-tags-db.ts).
 *
 * Pure functions + dependency-injected orchestrator (same pattern as compare-at.ts). `deal_tags_mode` off|dry|live.
 */
export const DEAL_TAG_LIQUIDATION = "liquidation";
export const DEAL_TAG_WEEK = "aubaine-semaine";
export const DEAL_TAG_LOW_STOCK = "presque-epuise";
export const MANAGED_TAGS: readonly string[] = [DEAL_TAG_LIQUIDATION, DEAL_TAG_WEEK, DEAL_TAG_LOW_STOCK];
/** "Presque épuisé" from 1 to this many units left (Mat, 2026-12-01). */
export const LOW_STOCK_MAX = 40;
/** Hysteresis: a product already tagged keeps the tag up to this many units, so daily stock noise around 40 does not
 * flip it on and off (and eat the write cap). */
export const LOW_STOCK_KEEP_MAX = 45;
export const DEAL_TAGS_MODE_KEY = "deal_tags_mode";
export const DEAL_WEEK_KEY = "deal_week_selection";
export const DEAL_PLAN_KEY = "deal_tags_last_plan";
export type DealTagsMode = "off" | "dry" | "live";

export const LIQUIDATION_MIN_DISCOUNT = 0.2;
export const WEEK_SIZE = 40;
export const WEEK_MIN_DISCOUNT = 0.1;
/** Weekly deals must not be on the edge of selling out (the low-stock message starts at 40). */
export const WEEK_MIN_INVENTORY = 41;
export const WEEK_MAX_PER_CATEGORY = 5;
export const LIFESTYLE_TAG = "lifestyle-verified";
export const MAX_TAG_WRITES_PER_RUN = 250;
/** Writes stop after this long so the run always ends (and is recorded) inside the function time limit. */
export const WRITE_BUDGET_MS = 600_000;
/** A product listing smaller than this is treated as truncated; nothing is written. */
export const MIN_PRODUCTS_SEEN = 1000;

const EPS = 0.005;

export function parseDealTagsMode(raw: string | null): DealTagsMode {
  return raw === "dry" || raw === "live" ? raw : "off";
}

export interface DealVariant {
  sku: string;
  price: number;
  compareAtPrice: number | null;
  /** Shopify inventory; null when the variant is not tracked (treated as available). */
  inventory: number | null;
}
export interface DealProduct {
  id: string;
  status: string;
  published: boolean;
  productType: string;
  tags: string[];
  variants: DealVariant[];
}
/** Upper-case SKU -> external reference prices (A/C) stored for it. */
export type ExternalPrices = Map<string, number[]>;
/**
 * Upper-case SKU -> the highest price WE held (our price history, compare-at.ts referencePrice), or null when we never
 * charged more. Only SKUs with a price history are present (Aosom catalogue); for the others (Costway) the crossed
 * price shown is used when it is not an A/C reference, since their crossed price is always our own history.
 */
export type OwnReferences = Map<string, number | null>;

/** Upper-case SKU -> units we may sell, from the supplier feed with the site's safety buffer (untracked variants). */
export type SupplierStock = Map<string, number>;

/** Untracked variants (inventory null) take their sellable quantity from the supplier feed when it is known. */
export function withSupplierStock(products: DealProduct[], stock: SupplierStock): DealProduct[] {
  if (stock.size === 0) return products;
  return products.map((p) => ({
    ...p,
    variants: p.variants.map((v) => {
      if (v.inventory !== null) return v;
      const q = stock.get(v.sku.trim().toUpperCase());
      return q === undefined ? v : { ...v, inventory: q };
    }),
  }));
}

/**
 * `presque-epuise`: an active, published product whose EVERY sellable variant has a known 1..max units left (one colour
 * at 5 while another has 500 is not "almost sold out"). Unknown stock is never claimed.
 */
export function lowStockEligible(p: DealProduct, max = LOW_STOCK_MAX): boolean {
  if (p.status !== "active" || !p.published) return false;
  const sellable = p.variants.filter((v) => v.inventory === null || v.inventory > 0);
  return sellable.length > 0 && sellable.every((v) => v.inventory !== null && v.inventory <= max);
}

const discountOf = (v: DealVariant): number =>
  v.compareAtPrice !== null && v.compareAtPrice > v.price + EPS && v.price > 0 ? (v.compareAtPrice - v.price) / v.compareAtPrice : 0;
const available = (v: DealVariant): boolean => v.inventory === null || v.inventory > 0;
const hasTag = (tags: string[], t: string): boolean => tags.some((x) => x.trim().toLowerCase() === t);

/** True when the crossed price shown equals a stored supplier/competitor reference (i.e. it is not OUR old price). */
export function isExternalCrossed(v: DealVariant, external: ExternalPrices): boolean {
  if (v.compareAtPrice === null) return false;
  const list = external.get(v.sku.trim().toUpperCase());
  return !!list && list.some((p) => Math.abs(p - (v.compareAtPrice as number)) <= EPS);
}

/** Our own previous price for a variant (see OwnReferences), or null. */
export function ownReference(v: DealVariant, external: ExternalPrices, own: OwnReferences): number | null {
  const key = v.sku.trim().toUpperCase();
  if (own.has(key)) return own.get(key) ?? null;
  return v.compareAtPrice !== null && !isExternalCrossed(v, external) ? v.compareAtPrice : null;
}

/** `liquidation`: an available variant whose OWN price dropped >= LIQUIDATION_MIN_DISCOUNT. */
export function liquidationEligible(p: DealProduct, external: ExternalPrices, own: OwnReferences = new Map(), minDiscount = LIQUIDATION_MIN_DISCOUNT): boolean {
  if (p.status !== "active" || !p.published) return false;
  return p.variants.some((v) => {
    if (!available(v) || v.price <= 0) return false;
    const ref = ownReference(v, external, own);
    return ref !== null && ref > v.price + EPS && (ref - v.price) / ref >= minDiscount - 1e-9;
  });
}

/** Best discount among the variants that qualify for the weekly pick, or null when the product does not qualify. */
export function weekScore(p: DealProduct): number | null {
  if (p.status !== "active" || !p.published || !hasTag(p.tags, LIFESTYLE_TAG)) return null;
  let best: number | null = null;
  for (const v of p.variants) {
    // Unknown stock (untracked, no supplier row) never qualifies: a weekly deal must be really available.
    if (v.inventory === null || v.inventory < WEEK_MIN_INVENTORY) continue;
    const d = discountOf(v);
    if (d >= WEEK_MIN_DISCOUNT - 1e-9 && (best === null || d > best)) best = d;
  }
  return best;
}

/**
 * Winter rule for the weekly pick (Mat, 2026-12-01: raised garden beds were picked in December). From Nov 1 to the end
 * of February (Toronto date), summer products are not picked: patio, garden, shade, camping, outdoor play, lawn games,
 * bikes. Kept, as for the winter Meta catalogue set (2026-11-08): sheds and outdoor storage, fire pits, car shelters,
 * snow and ice gear, heaters.
 */
const SUMMER_TYPE = /^(patio & garden|toys & games > kids outdoor play|sports & recreation > (lawn games|bikes & scooters|water sports|camping))/i;
const WINTER_OK_TYPE = /\bsheds?\b|outdoor storage|deck box|fire pits?|car shelters?|snow|\bsleds?\b|ice fishing|heaters?|chicken coops?/i;
export function isOffSeasonForWeek(productType: string, now: Date): boolean {
  const md = Number(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", month: "2-digit", day: "2-digit" }).format(now).replace(/\D/g, ""));
  const winter = md >= 1101 || md < 301;
  return winter && SUMMER_TYPE.test(productType.trim()) && !WINTER_OK_TYPE.test(productType);
}

/** Category used for the per-category cap: the first TWO levels ("Home Furnishings > Bedroom Furniture"); the top level
 * alone has only ~7 values, which would cap the weekly pick near 35. */
const topCategory = (t: string): string => t.split(">").slice(0, 2).map((x) => x.trim().toLowerCase()).join(" > ") || "other";

/** The week's pick: deepest discounts first, at most `maxPerCategory` per sub-category, none from `previous`. */
export function selectWeek(products: DealProduct[], previous: ReadonlySet<string>, size = WEEK_SIZE, maxPerCategory = WEEK_MAX_PER_CATEGORY, now?: Date): string[] {
  const ranked = products
    .filter((p) => !now || !isOffSeasonForWeek(p.productType, now))
    .map((p) => ({ p, s: weekScore(p) }))
    .filter((x): x is { p: DealProduct; s: number } => x.s !== null && !previous.has(x.p.id))
    .sort((a, b) => b.s - a.s || a.p.id.localeCompare(b.p.id));
  const perCat = new Map<string, number>();
  const out: string[] = [];
  for (const { p } of ranked) {
    if (out.length >= size) break;
    const c = topCategory(p.productType);
    if ((perCat.get(c) ?? 0) >= maxPerCategory) continue;
    perCat.set(c, (perCat.get(c) ?? 0) + 1);
    out.push(p.id);
  }
  return out;
}

/** Week key "YYYY-MM-DD" of the Monday that starts the week in America/Toronto. */
export function weekKey(now: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", year: "numeric", month: "2-digit", day: "2-digit", weekday: "short" }).formatToParts(now);
  const get = (t: string) => parts.find((x) => x.type === t)?.value ?? "";
  const dow = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(get("weekday"));
  const local = Date.UTC(Number(get("year")), Number(get("month")) - 1, Number(get("day")));
  return new Date(local - Math.max(0, dow) * 86_400_000).toISOString().slice(0, 10);
}

export interface WeekSelection { key: string; ids: string[]; previousIds: string[] }

export function parseWeekSelection(raw: string | null): WeekSelection | null {
  if (!raw) return null;
  try {
    const j = JSON.parse(raw) as Partial<WeekSelection>;
    if (typeof j.key !== "string" || !Array.isArray(j.ids)) return null;
    return { key: j.key, ids: j.ids.map(String), previousIds: Array.isArray(j.previousIds) ? j.previousIds.map(String) : [] };
  } catch {
    return null;
  }
}

/** Keeps the stored pick during its week; on a new week, picks again excluding the last week's products. */
export function resolveWeek(stored: WeekSelection | null, products: DealProduct[], now: Date): { selection: WeekSelection; fresh: boolean } {
  const key = weekKey(now);
  if (stored && stored.key === key) return { selection: stored, fresh: false };
  const previous = new Set(stored?.ids ?? []);
  return { selection: { key, ids: selectWeek(products, previous, WEEK_SIZE, WEEK_MAX_PER_CATEGORY, now), previousIds: [...previous] }, fresh: true };
}

export interface TagChange {
  productId: string;
  add: string[];
  remove: string[];
  /** The full tag list to write. */
  tags: string[];
}

/** Tag changes so that exactly the eligible products carry each managed tag. Other tags are never touched. */
export function planDealTags(products: DealProduct[], external: ExternalPrices, weekIds: ReadonlySet<string>, own: OwnReferences = new Map()): TagChange[] {
  const changes: TagChange[] = [];
  for (const p of products) {
    const want = new Set<string>();
    if (liquidationEligible(p, external, own)) want.add(DEAL_TAG_LIQUIDATION);
    // A weekly pick keeps its tag all week while it is still sellable; it drops out if it sells out or goes inactive.
    if (weekIds.has(p.id) && p.status === "active" && p.published && p.variants.some(available)) want.add(DEAL_TAG_WEEK);
    const hadLow = hasTag(p.tags, DEAL_TAG_LOW_STOCK);
    if (lowStockEligible(p, hadLow ? LOW_STOCK_KEEP_MAX : LOW_STOCK_MAX)) want.add(DEAL_TAG_LOW_STOCK);
    const have = new Set(MANAGED_TAGS.filter((t) => hasTag(p.tags, t)));
    const add = [...want].filter((t) => !have.has(t));
    // Remove with the exact spelling the product carries (a hand-typed "Liquidation"), in case matching is case-exact.
    const remove = p.tags.filter((t) => { const x = t.trim().toLowerCase(); return MANAGED_TAGS.includes(x) && !want.has(x); });
    if (!add.length && !remove.length) continue;
    const kept = p.tags.filter((t) => !MANAGED_TAGS.includes(t.trim().toLowerCase()));
    changes.push({ productId: p.id, add, remove, tags: [...kept, ...want] });
  }
  // Under the write cap: removals first (a stale red badge goes before new ones appear), then the week's picks.
  const rank = (c: TagChange) => (c.remove.length ? 0 : c.add.includes(DEAL_TAG_WEEK) ? 1 : 2);
  return changes.map((c, i) => ({ c, i })).sort((a, b) => rank(a.c) - rank(b.c) || a.i - b.i).map((x) => x.c);
}

export interface DealTagsDeps {
  now(): Date;
  getSetting(key: string): Promise<string | null>;
  setSetting(key: string, value: string): Promise<void>;
  loadProducts(): Promise<DealProduct[]>;
  loadExternalPrices(): Promise<ExternalPrices>;
  loadOwnReferences(): Promise<OwnReferences>;
  loadSupplierStock(): Promise<SupplierStock>;
  /** Adds then removes ONLY the given tags (atomic per call); never rewrites the whole tag list. */
  writeTags(change: TagChange): Promise<void>;
}

export interface DealTagsResult {
  mode: DealTagsMode;
  skipped?: string;
  productsSeen: number;
  week: { key: string; size: number; fresh: boolean } | null;
  planned: number;
  liquidation: number;
  applied: number;
  failed: number;
  deferred: number;
}

export async function runDealTags(opts: { deps: DealTagsDeps; mode?: DealTagsMode }): Promise<DealTagsResult> {
  const d = opts.deps;
  const mode = opts.mode ?? parseDealTagsMode(await d.getSetting(DEAL_TAGS_MODE_KEY));
  const base: DealTagsResult = { mode, productsSeen: 0, week: null, planned: 0, liquidation: 0, applied: 0, failed: 0, deferred: 0 };
  if (mode === "off") return { ...base, skipped: "off" };
  const t0 = d.now().getTime();
  const listed = await d.loadProducts();
  if (listed.length < MIN_PRODUCTS_SEEN) return { ...base, productsSeen: listed.length, skipped: `listing-incomplete:${listed.length}` };
  const products = withSupplierStock(listed, await d.loadSupplierStock());
  const external = await d.loadExternalPrices();
  const own = await d.loadOwnReferences();
  const now = d.now();
  const { selection, fresh } = resolveWeek(parseWeekSelection(await d.getSetting(DEAL_WEEK_KEY)), products, now);
  const changes = planDealTags(products, external, new Set(selection.ids), own);
  const liquidation = products.filter((p) => liquidationEligible(p, external, own)).length;
  const result: DealTagsResult = { ...base, productsSeen: products.length, week: { key: selection.key, size: selection.ids.length, fresh }, planned: changes.length, liquidation };
  await d.setSetting(DEAL_PLAN_KEY, JSON.stringify({ at: now.toISOString(), mode, week: selection, planned: changes.length, liquidation, sample: changes.slice(0, 40) }));
  if (mode === "dry") return { ...result, skipped: "dry-run" };
  if (fresh) await d.setSetting(DEAL_WEEK_KEY, JSON.stringify(selection));
  const todo = changes.slice(0, MAX_TAG_WRITES_PER_RUN);
  for (const c of todo) {
    if (d.now().getTime() - t0 > WRITE_BUDGET_MS) break;
    try {
      await d.writeTags(c);
      result.applied++;
    } catch {
      result.failed++;
    }
  }
  result.deferred = changes.length - result.applied - result.failed;
  return result;
}
