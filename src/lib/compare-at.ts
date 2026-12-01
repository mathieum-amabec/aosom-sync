/**
 * Compare-at ("Ancien prix") sync — shows a struck-through previous price as soon as a product's price sits 10 %
 * or more below a price it really held, whatever path the new price took to reach Shopify.
 *
 * WHY A SEPARATE JOB (diagnosis 2026-10-14): the price writers only look at the LAST step
 * (`updateShopifyVariantPrice`: oldPrice vs price), so
 *   - a slide in small steps (53.99 -> 48.99 -> 45.99, each < 10 %) never shows a crossed price although the total
 *     is 15 %: 35 of 67 missing displays;
 *   - a price re-written later (price == oldPrice) clears the field;
 *   - 32 products with a single drop >= 10 % still had none.
 * This job derives the field from `price_history`, per product, independent of how the price arrived.
 *
 * REFERENCE RULE (Mat, 2026-10-14): the highest price the product held for at least 14 days within the last 90 days,
 * shown when the current price is 10 % or more below it. The label on the storefront is "Ancien prix" — true for any
 * drop, with no claim of being the ordinary price.
 *
 * Pure functions + dependency-injected orchestrator, like price-reconcile.ts. LIMIT: `price_history` is the AOSOM
 * price history. While our price equals the Aosom price (markup off) that is our price history; when the sell-price
 * rule goes live this must read our own sell-price history instead.
 */
import { SYNC } from "@/lib/config";
import { effectiveSellPrice } from "@/lib/pricing";

export const COMPARE_AT_MODE_KEY = "compare_at_mode";
export const COMPARE_AT_PLAN_KEY = "compare_at_last_plan";
export type CompareAtMode = "off" | "dry" | "live";

export const REFERENCE_MIN_DAYS = 14;
export const REFERENCE_WINDOW_DAYS = 90;
/**
 * Override of REFERENCE_MIN_DAYS (days, 1..90). Mat, 2026-10-28, on his lawyer's advice: the prices raised on
 * 2026-10-15..28 may be shown crossed out once they come back down, even when held only a few days.
 */
export const COMPARE_AT_MIN_DAYS_KEY = "compare_at_min_days";

export function parseMinDays(raw: string | null): number {
  const n = Number(raw);
  return raw !== null && raw.trim() !== "" && Number.isFinite(n) && n >= 1 && n <= REFERENCE_WINDOW_DAYS ? n : REFERENCE_MIN_DAYS;
}
/** Safety valve: Shopify writes per run (about 2 req/s). A first run adds ~100; a normal day a handful. */
export const MAX_WRITES_PER_RUN = 300;
/** A variant listing smaller than this is treated as truncated; the run changes nothing. */
export const MIN_VARIANTS_SEEN = 500;

const DAY = 86_400;
const EPS = 0.005;

export function parseCompareAtMode(raw: string | null): CompareAtMode {
  return raw === "dry" || raw === "live" ? raw : "off";
}

export interface PriceStep {
  oldPrice: number;
  newPrice: number;
  /** Epoch seconds the change was detected. */
  at: number;
}

export interface ReferenceOpts {
  minDays?: number;
  windowDays?: number;
  /** Fraction, e.g. 0.10. Defaults to the shared MIN_DISCOUNT_DISPLAY_PERCENT. */
  minDiscount?: number;
}

/**
 * The previous price to show crossed out, or null. `steps` are the product's price changes (no-op rows are ignored);
 * `firstSeenAt` is when the product first entered the catalogue (start of the first price segment).
 */
export function referencePrice(
  currentPrice: number,
  steps: PriceStep[],
  firstSeenAt: number | null,
  nowS: number,
  opts: ReferenceOpts = {},
): number | null {
  const minDays = opts.minDays ?? REFERENCE_MIN_DAYS;
  const windowDays = opts.windowDays ?? REFERENCE_WINDOW_DAYS;
  const minDiscount = opts.minDiscount ?? SYNC.MIN_DISCOUNT_DISPLAY_PERCENT / 100;
  if (!Number.isFinite(currentPrice) || currentPrice <= 0) return null;

  const real = steps
    .filter((s) => Number.isFinite(s.oldPrice) && Number.isFinite(s.newPrice) && s.oldPrice > 0 && s.newPrice > 0 && Math.abs(s.oldPrice - s.newPrice) > EPS)
    .sort((a, b) => a.at - b.at);
  if (real.length === 0) return null;

  // Segments of constant price: [from, to). The first starts when the product was first seen; if that is unknown the
  // first segment cannot be proven and is skipped.
  const segments: Array<{ price: number; from: number; to: number }> = [];
  if (firstSeenAt !== null) segments.push({ price: real[0].oldPrice, from: Math.min(firstSeenAt, real[0].at), to: real[0].at });
  real.forEach((s, i) => segments.push({ price: s.newPrice, from: s.at, to: i + 1 < real.length ? real[i + 1].at : nowS }));

  const windowStart = nowS - windowDays * DAY;
  let ref: number | null = null;
  for (const seg of segments) {
    if (seg.price <= currentPrice + EPS) continue;
    const days = (Math.min(seg.to, nowS) - Math.max(seg.from, windowStart)) / DAY;
    if (days >= minDays && (ref === null || seg.price > ref)) ref = seg.price;
  }
  if (ref === null) return null;
  return (ref - currentPrice) / ref >= minDiscount - 1e-9 ? ref : null;
}

export interface LiveVariant {
  sku: string;
  variantId: string;
  price: number;
  compareAtPrice: number | null;
}
export interface PriceSource {
  /** The price Shopify is expected to show (our sell price once set, the Aosom price before). */
  dbPrice: number;
  steps: PriceStep[];
  firstSeenAt: number | null;
  /** Reference prices observed outside our own history (table `compare_at_references`), kept forever. */
  external?: ExternalReference[];
}

/**
 * EXTERNAL REFERENCE PRICES (Mat, 2026-12-01, on his lawyer's advice): as a dropshipper we may show as the crossed
 * price the supplier's regular price (aosom.ca, source A) and, failing that, the crossed price of another store selling
 * the same SKU (source C). Each observation is stored with its date and URL as proof and is NEVER expired or lowered by
 * the sync: once the higher price is taken it stays, and it comes back by itself if a price writer replaced it.
 */
export type ExternalReferenceSource = "aosom_regular" | "competitor";
export interface ExternalReference {
  source: ExternalReferenceSource;
  price: number;
  /** Epoch seconds the price was observed. */
  observedAt: number;
}
/**
 * A competitor's crossed price is only used when it implies at most this discount on OUR price (their anchors were
 * seen 22-52 % above Aosom's own crossed price), and never above Aosom's regular price when that one is known. An
 * out-of-bounds competitor price is ignored, never trimmed: a crossed price must be a price really observed.
 */
export const MAX_COMPETITOR_DISCOUNT = 0.5;

/**
 * The external reference to show crossed out, or null: the highest Aosom regular price, or a competitor crossed price
 * when it passes the guards above, whichever is higher — and only when the price is MIN_DISCOUNT or more below it.
 */
export function externalReferencePrice(currentPrice: number, refs: ExternalReference[] | undefined, opts: { minDiscount?: number } = {}): number | null {
  return evaluateExternalReferences(currentPrice, refs, opts).ref;
}

export interface ExternalEvaluation {
  /** The reference to show, or null. */
  ref: number | null;
  /** Which source `ref` comes from. */
  source: ExternalReferenceSource | null;
  /** Competitor prices that are stored but NOT allowed at the current price (above A, or > 50 % off). */
  rejectedCompetitor: number[];
}

/** Same rule as externalReferencePrice, also telling the source and the competitor prices it rejects. */
export function evaluateExternalReferences(currentPrice: number, refs: ExternalReference[] | undefined, opts: { minDiscount?: number } = {}): ExternalEvaluation {
  const minDiscount = opts.minDiscount ?? SYNC.MIN_DISCOUNT_DISPLAY_PERCENT / 100;
  const none: ExternalEvaluation = { ref: null, source: null, rejectedCompetitor: [] };
  if (!refs || refs.length === 0 || !Number.isFinite(currentPrice) || currentPrice <= 0) return none;
  const valid = refs.filter((r) => Number.isFinite(r.price) && r.price > 0);
  const aosom = valid.filter((r) => r.source === "aosom_regular").map((r) => r.price);
  const aosomMax = aosom.length ? Math.max(...aosom) : null;
  const allowed: number[] = [];
  const rejected: number[] = [];
  for (const r of valid) {
    if (r.source !== "competitor") continue;
    const ok = (r.price - currentPrice) / r.price <= MAX_COMPETITOR_DISCOUNT + 1e-9 && (aosomMax === null || r.price <= aosomMax + EPS);
    (ok ? allowed : rejected).push(r.price);
  }
  const compMax = allowed.length ? Math.max(...allowed) : null;
  let ref: number | null = null;
  let source: ExternalReferenceSource | null = null;
  if (aosomMax !== null) { ref = aosomMax; source = "aosom_regular"; }
  if (compMax !== null && (ref === null || compMax > ref + EPS)) { ref = compMax; source = "competitor"; }
  const shown = ref !== null && ref > currentPrice + EPS && (ref - currentPrice) / ref >= minDiscount - 1e-9;
  return { ref: shown ? ref : null, source: shown ? source : null, rejectedCompetitor: rejected };
}

/** One change of OUR sell price (`sell_price_history`). `oldPrice` is null for the first one. */
export interface SellStep {
  oldPrice: number | null;
  newPrice: number;
  aosomPrice: number | null;
  at: number;
}

/**
 * Turns an Aosom-price source into a source for the price WE display. Once the sell-price rule is live our price is no
 * longer the Aosom price: the expected Shopify price is the sell price (otherwise every marked-up variant looks like a
 * "drift" and is skipped), and the history the reference is taken from is ours — the Aosom steps up to our first sell
 * price, then our own sell-price steps. A markup is therefore never mistaken for a price the customer once paid.
 */
export function displayedPriceSource(aosom: PriceSource, sellPrice: number | null, sellSteps: SellStep[]): PriceSource {
  const expected = effectiveSellPrice(aosom.dbPrice, sellPrice);
  const dbPrice = Number.isFinite(expected) ? expected : aosom.dbPrice;
  const own = sellSteps.filter((s) => Number.isFinite(s.newPrice) && s.newPrice > 0).sort((a, b) => a.at - b.at);
  if (own.length === 0) return { ...aosom, dbPrice };
  const steps: PriceStep[] = aosom.steps.filter((s) => s.at < own[0].at);
  for (const s of own) {
    const before = s.oldPrice ?? s.aosomPrice;
    if (before !== null && Number.isFinite(before) && before > 0) steps.push({ oldPrice: before, newPrice: s.newPrice, at: s.at });
  }
  return { ...aosom, dbPrice, steps };
}
export type CompareAtAction = "set" | "clear";
export interface CompareAtChange {
  sku: string;
  variantId: string;
  action: CompareAtAction;
  from: number | null;
  to: number | null;
  price: number;
  /** What justifies a "set": our own price history or an external reference (audit trail). */
  basis?: "history" | ExternalReferenceSource;
}
export interface CompareAtPlan {
  changes: CompareAtChange[];
  keptValid: number;
  noHistory: number;
  /** Shopify price differs from the database price: the price reconcile will fix it first, so we wait. */
  skippedDrift: number;
  alreadyRight: number;
}

const validCrossed = (compareAt: number | null, price: number, minDiscount: number): boolean =>
  compareAt !== null && compareAt > price && (compareAt - price) / compareAt >= minDiscount - 1e-9;

export function planCompareAt(live: LiveVariant[], sources: Map<string, PriceSource>, nowS: number, opts: ReferenceOpts = {}): CompareAtPlan {
  const minDiscount = opts.minDiscount ?? SYNC.MIN_DISCOUNT_DISPLAY_PERCENT / 100;
  const plan: CompareAtPlan = { changes: [], keptValid: 0, noHistory: 0, skippedDrift: 0, alreadyRight: 0 };
  for (const v of live) {
    const src = sources.get(v.sku);
    if (!src) { plan.noHistory++; continue; }
    if (Math.abs(v.price - src.dbPrice) > 0.01) { plan.skippedDrift++; continue; }
    const fromHistory = referencePrice(v.price, src.steps, src.firstSeenAt, nowS, opts);
    const ext = evaluateExternalReferences(v.price, src.external, { minDiscount });
    const fromExternal = ext.ref;
    const desired = fromHistory === null ? fromExternal : fromExternal === null ? fromHistory : Math.max(fromHistory, fromExternal);
    const basis: CompareAtChange["basis"] =
      fromExternal !== null && (fromHistory === null || fromExternal > fromHistory + EPS) ? (ext.source ?? undefined) : "history";
    const hasValid = validCrossed(v.compareAtPrice, v.price, minDiscount);
    // A competitor price (C) on display that the guards now refuse (Aosom's regular price became known and is lower, or
    // the price fell so far that it implies > 50 % off) is replaced by the best allowed reference, or cleared. This is the
    // ONLY case where a crossed price is lowered, and only when the value shown IS that refused competitor price.
    const shownIsRefusedC =
      v.compareAtPrice !== null &&
      ext.rejectedCompetitor.some((p) => Math.abs(p - (v.compareAtPrice as number)) <= EPS) &&
      !(desired !== null && Math.abs(desired - v.compareAtPrice) <= EPS);
    if (shownIsRefusedC) {
      if (desired !== null) {
        plan.changes.push({ sku: v.sku, variantId: v.variantId, action: "set", from: v.compareAtPrice, to: desired, price: v.price, basis });
      } else {
        // Nothing reaches 10 % any more: fall back to the best ALLOWED reference still above the price (like any crossed
        // price kept under 10 %, rule of 2026-11-10), else clear.
        const fallback = evaluateExternalReferences(v.price, src.external, { minDiscount: 0 });
        if (fallback.ref !== null && Math.abs(fallback.ref - (v.compareAtPrice as number)) > EPS) {
          plan.changes.push({ sku: v.sku, variantId: v.variantId, action: "set", from: v.compareAtPrice, to: fallback.ref, price: v.price, basis: fallback.source ?? undefined });
        } else {
          plan.changes.push({ sku: v.sku, variantId: v.variantId, action: "clear", from: v.compareAtPrice, to: null, price: v.price });
        }
      }
      continue;
    }
    // An external reference (A/C) is permanent: when the crossed price shown is LOWER than it (never set, or replaced by
    // a price writer that put the last price back), raise it. A crossed price already higher is never lowered.
    if (fromExternal !== null && desired !== null && (v.compareAtPrice === null || v.compareAtPrice < desired - EPS)) {
      plan.changes.push({ sku: v.sku, variantId: v.variantId, action: "set", from: v.compareAtPrice, to: desired, price: v.price, basis });
      continue;
    }
    if (desired === null) {
      // RULE (Mat, 2026-11-10): a crossed price already shown and still ABOVE the price is kept even when the discount
      // has fallen under MIN_DISCOUNT (e.g. after a price rise): "montrer qu'on a des rabais est toujours bon".
      // MIN_DISCOUNT only gates SETTING a new crossed price. Only a crossed price at or below the price is cleared.
      const shownAbove = v.compareAtPrice !== null && v.compareAtPrice > v.price + EPS;
      if (v.compareAtPrice !== null && !shownAbove) plan.changes.push({ sku: v.sku, variantId: v.variantId, action: "clear", from: v.compareAtPrice, to: null, price: v.price });
      else if (shownAbove) plan.keptValid++;
      else plan.alreadyRight++;
      continue;
    }
    if (hasValid) { plan.keptValid++; continue; } // never overwrite an already-valid crossed price
    plan.changes.push({ sku: v.sku, variantId: v.variantId, action: "set", from: v.compareAtPrice, to: desired, price: v.price, basis });
  }
  // Under the per-run write cap, corrections go first: clears, then fixes of a crossed price already shown (restores,
  // raises, refused competitor prices), then first-time sets — so a bulk load of A/C never delays a correction.
  const rank = (c: CompareAtChange) => (c.action === "clear" ? 0 : c.from !== null ? 1 : 2);
  plan.changes = plan.changes.map((c, i) => ({ c, i })).sort((a, b) => rank(a.c) - rank(b.c) || a.i - b.i).map((x) => x.c);
  return plan;
}

export interface CompareAtDeps {
  now(): Date;
  getSetting(key: string): Promise<string | null>;
  setSetting(key: string, value: string): Promise<void>;
  loadLiveVariants(): Promise<LiveVariant[]>;
  loadSources(): Promise<Map<string, PriceSource>>;
  writeCompareAt(variantId: string, value: number | null): Promise<void>;
}

export interface CompareAtResult {
  mode: CompareAtMode;
  skipped?: string;
  variantsSeen: number;
  plan: CompareAtPlan;
  applied: number;
  failed: number;
  deferred: number;
}

const emptyPlan = (): CompareAtPlan => ({ changes: [], keptValid: 0, noHistory: 0, skippedDrift: 0, alreadyRight: 0 });

export async function runCompareAtSync(opts: {
  deps: CompareAtDeps;
  mode?: CompareAtMode;
  persistPlan?: boolean;
  /** Truncation guard; a caller passing a known, complete subset (the Costway job) lowers it. */
  minVariantsSeen?: number;
}): Promise<CompareAtResult> {
  const d = opts.deps;
  const mode = opts.mode ?? parseCompareAtMode(await d.getSetting(COMPARE_AT_MODE_KEY));
  const base: CompareAtResult = { mode, variantsSeen: 0, plan: emptyPlan(), applied: 0, failed: 0, deferred: 0 };
  if (mode === "off") return { ...base, skipped: "off" };

  const live = await d.loadLiveVariants();
  const minSeen = opts.minVariantsSeen ?? MIN_VARIANTS_SEEN;
  if (live.length < minSeen) return { ...base, variantsSeen: live.length, skipped: `listing-incomplete:${live.length}` };
  const sources = await d.loadSources();
  const now = d.now();
  const minDays = parseMinDays(await d.getSetting(COMPARE_AT_MIN_DAYS_KEY));
  const plan = planCompareAt(live, sources, Math.floor(now.getTime() / 1000), { minDays });
  const result: CompareAtResult = { ...base, variantsSeen: live.length, plan };

  if (mode === "dry") {
    if (opts.persistPlan !== false) {
      await d.setSetting(COMPARE_AT_PLAN_KEY, JSON.stringify({ at: now.toISOString(), set: plan.changes.filter((c) => c.action === "set").length, clear: plan.changes.filter((c) => c.action === "clear").length, sample: plan.changes.slice(0, 40) }));
    }
    return { ...result, skipped: "dry-run" };
  }

  const todo = plan.changes.slice(0, MAX_WRITES_PER_RUN);
  result.deferred = plan.changes.length - todo.length;
  for (const c of todo) {
    try {
      await d.writeCompareAt(c.variantId, c.to);
      result.applied++;
    } catch {
      result.failed++;
    }
  }
  return result;
}
