import { describe, it, expect, vi } from "vitest";
import {
  liquidationEligible,
  weekScore,
  selectWeek,
  isOffSeasonForWeek,
  weekKey,
  resolveWeek,
  planDealTags,
  runDealTags,
  parseDealTagsMode,
  parseWeekSelection,
  isExternalCrossed,
  DEAL_TAG_LIQUIDATION,
  DEAL_TAG_WEEK,
  DEAL_TAG_LOW_STOCK,
  withSupplierStock,
  lowStockEligible,
  DEAL_WEEK_KEY,
  MAX_TAG_WRITES_PER_RUN,
  type DealProduct,
  type DealVariant,
  type DealTagsDeps,
  type ExternalPrices,
} from "@/lib/deal-tags";
import { toDealProduct } from "@/lib/deal-tags-db";
import { isLiquidationItem } from "@/lib/feeds/pinterest-rss";
import { hasDealTag } from "@/lib/feeds/source";
import type { FeedItem } from "@/lib/feeds/feed";

const v = (sku: string, price: number, compareAtPrice: number | null = null, inventory: number | null = 100): DealVariant => ({ sku, price, compareAtPrice, inventory });
const prod = (id: string, variants: DealVariant[], over: Partial<DealProduct> = {}): DealProduct => ({
  id, status: "active", published: true, productType: "Home Furnishings > Sofas", tags: ["lifestyle-verified"], variants, ...over,
});
const none: ExternalPrices = new Map();

describe("liquidation = our OWN price dropped >= 20 %", () => {
  it("tags a 25 % drop of our own price", () => {
    expect(liquidationEligible(prod("1", [v("A", 75, 100)]), none)).toBe(true);
  });
  it("does not tag a 15 % drop", () => {
    expect(liquidationEligible(prod("1", [v("A", 85, 100)]), none)).toBe(false);
  });
  it("does not tag a crossed price that is an Aosom/competitor reference (A/C), whatever the discount", () => {
    const ext: ExternalPrices = new Map([["A", [229.99]]]);
    expect(isExternalCrossed(v("a", 100, 229.99), ext)).toBe(true); // SKU case-insensitive
    expect(liquidationEligible(prod("1", [v("A", 100, 229.99)]), ext)).toBe(false);
  });
  it("needs an available variant and an active, published product", () => {
    expect(liquidationEligible(prod("1", [v("A", 75, 100, 0)]), none)).toBe(false);
    expect(liquidationEligible(prod("1", [v("A", 75, 100, null)]), none)).toBe(true); // untracked = available
    expect(liquidationEligible(prod("1", [v("A", 75, 100)], { status: "draft" }), none)).toBe(false);
    expect(liquidationEligible(prod("1", [v("A", 75, 100)], { published: false }), none)).toBe(false);
  });
});

describe("liquidation uses OUR price history, not the crossed price shown (A can be higher)", () => {
  it("keeps liquidation when our own price fell 25 % but the crossed price shown is the higher Aosom price", () => {
    const ext: ExternalPrices = new Map([["A", [150]]]);
    const own = new Map([["A", 100]]); // we sold it 100, now 75
    expect(liquidationEligible(prod("1", [v("A", 75, 150)]), ext, own)).toBe(true);
  });
  it("no liquidation when our history shows no real drop, even with a big A discount", () => {
    const ext: ExternalPrices = new Map([["A", [150]]]);
    expect(liquidationEligible(prod("1", [v("A", 75, 150)]), ext, new Map([["A", null]]))).toBe(false);
  });
  it("SKUs without price history (Costway) fall back to their own crossed price", () => {
    expect(liquidationEligible(prod("1", [v("CW-1", 75, 100)]), none, new Map([["OTHER", 1]]))).toBe(true);
  });
});

describe("weekly pick", () => {
  it("scores only lifestyle-verified, > 40 in stock, >= 10 % off", () => {
    expect(weekScore(prod("1", [v("A", 70, 100, 41)]))).toBeCloseTo(0.3);
    expect(weekScore(prod("1", [v("A", 70, 100, 40)]))).toBeNull(); // low stock: not a weekly deal
    expect(weekScore(prod("1", [v("A", 95, 100)]))).toBeNull(); // 5 %
    expect(weekScore(prod("1", [v("A", 70, 100)], { tags: [] }))).toBeNull();
    expect(weekScore(prod("1", [v("A", 70, 100, null)]))).toBeNull(); // unknown stock
  });
  it("takes the deepest discounts, max 5 per sub-category, none from last week", () => {
    const ps = [
      ...Array.from({ length: 8 }, (_, i) => prod(`s${i}`, [v(`S${i}`, 50 + i, 100)], { productType: "Home Furnishings > Sofas" })),
      prod("g1", [v("G1", 60, 100)], { productType: "Patio & Garden > Gazebos" }),
      prod("g2", [v("G2", 55, 100)], { productType: "Patio & Garden > Sheds" }),
    ];
    const pick = selectWeek(ps, new Set(["s0"]), 40, 5);
    expect(pick.filter((id) => id.startsWith("s"))).toHaveLength(5);
    expect(pick).not.toContain("s0");
    expect(pick).toEqual(expect.arrayContaining(["g1", "g2"]));
    expect(pick[0]).toBe("s1"); // 49 % off, the deepest once s0 is excluded
  });
  it("caps the size", () => {
    const ps = Array.from({ length: 100 }, (_, i) => prod(`p${i}`, [v(`P${i}`, 60, 100)], { productType: `Cat${i} > x` }));
    expect(selectWeek(ps, new Set(), 40, 5)).toHaveLength(40);
  });
});

describe("winter rule for the weekly pick", () => {
  const dec = new Date("2026-12-01T16:00:00Z"), jun = new Date("2026-06-01T16:00:00Z"), feb28 = new Date("2027-02-28T16:00:00Z"), mar1 = new Date("2027-03-01T16:00:00Z");
  it("excludes summer products from Nov 1 to end of February", () => {
    expect(isOffSeasonForWeek("Patio & Garden > Lawn & Garden > Raised Garden Beds > Galvanized Planter Boxes", dec)).toBe(true);
    expect(isOffSeasonForWeek("Patio & Garden > Patio Shade > Patio Umbrellas > Sun Umbrellas", feb28)).toBe(true);
    expect(isOffSeasonForWeek("Toys & Games > Kids Outdoor Play > Gym Sets & Swings", dec)).toBe(true);
    expect(isOffSeasonForWeek("Sports & Recreation > Lawn Games > Trampolines", dec)).toBe(true);
  });
  it("keeps winter-friendly outdoor products and everything indoors", () => {
    expect(isOffSeasonForWeek("Patio & Garden > Lawn & Garden > Sheds", dec)).toBe(false);
    expect(isOffSeasonForWeek("Patio & Garden > Fire Pits", dec)).toBe(false);
    expect(isOffSeasonForWeek("Patio & Garden > Wedding & Events Tents > Car Shelters", dec)).toBe(false);
    expect(isOffSeasonForWeek("Home Furnishings > Bedroom Furniture > Beds", dec)).toBe(false);
    expect(isOffSeasonForWeek("Sports & Recreation > Exercise Equipment > Dumbbells", dec)).toBe(false);
  });
  it("allows summer products from March 1", () => {
    expect(isOffSeasonForWeek("Patio & Garden > Patio Furniture > Patio Furniture Sets", mar1)).toBe(false);
    expect(isOffSeasonForWeek("Patio & Garden > Patio Furniture > Patio Furniture Sets", jun)).toBe(false);
  });
  it("selectWeek skips them when given the date", () => {
    const ps = [prod("bed", [v("B", 50, 100)], { productType: "Patio & Garden > Lawn & Garden > Raised Garden Beds" }), prod("sofa", [v("S", 70, 100)])];
    expect(selectWeek(ps, new Set(), 40, 5, dec)).toEqual(["sofa"]);
    expect(selectWeek(ps, new Set(), 40, 5)).toEqual(["bed", "sofa"]);
  });
});

describe("weekKey (Monday, America/Toronto)", () => {
  it("maps any day of the week to its Monday", () => {
    expect(weekKey(new Date("2026-12-01T15:00:00Z"))).toBe("2026-11-30"); // Tuesday
    expect(weekKey(new Date("2026-11-30T15:00:00Z"))).toBe("2026-11-30"); // Monday
    expect(weekKey(new Date("2026-12-06T15:00:00Z"))).toBe("2026-11-30"); // Sunday
  });
  it("uses Toronto time: Monday 02:00 UTC is still Sunday in Toronto", () => {
    expect(weekKey(new Date("2026-12-07T02:00:00Z"))).toBe("2026-11-30");
    expect(weekKey(new Date("2026-12-07T06:00:00Z"))).toBe("2026-12-07");
  });
});

describe("resolveWeek", () => {
  const ps = [prod("a", [v("A", 60, 100)]), prod("b", [v("B", 70, 100)])];
  it("keeps the stored pick during its week", () => {
    const r = resolveWeek({ key: "2026-11-30", ids: ["b"], previousIds: [] }, ps, new Date("2026-12-02T12:00:00Z"));
    expect(r).toEqual({ selection: { key: "2026-11-30", ids: ["b"], previousIds: [] }, fresh: false });
  });
  it("picks again on a new week, excluding last week's products", () => {
    const r = resolveWeek({ key: "2026-11-23", ids: ["a"], previousIds: [] }, ps, new Date("2026-12-02T12:00:00Z"));
    expect(r.fresh).toBe(true);
    expect(r.selection).toEqual({ key: "2026-11-30", ids: ["b"], previousIds: ["a"] });
  });
  it("parses a stored selection defensively", () => {
    expect(parseWeekSelection("not json")).toBeNull();
    expect(parseWeekSelection(JSON.stringify({ key: "x" }))).toBeNull();
    expect(parseWeekSelection(JSON.stringify({ key: "x", ids: [1] }))).toEqual({ key: "x", ids: ["1"], previousIds: [] });
  });
});

describe("planDealTags", () => {
  it("adds and removes only the managed tags, keeps every other tag", () => {
    const ps = [
      prod("1", [v("A", 75, 100)], { tags: ["lifestyle-verified", "rabais"] }), // gains liquidation
      prod("2", [v("B", 100)], { tags: ["Liquidation", "custom"] }), // loses it (case-insensitive)
      prod("3", [v("C", 60, 100)], { tags: ["lifestyle-verified"] }), // weekly pick
      prod("4", [v("D", 60, 100, 0)], { tags: ["aubaine-semaine"] }), // picked but sold out -> loses it
    ];
    const ch = planDealTags(ps, none, new Set(["3", "4"]));
    const by = Object.fromEntries(ch.map((c) => [c.productId, c]));
    expect(by["1"].tags).toEqual(["lifestyle-verified", "rabais", DEAL_TAG_LIQUIDATION]);
    expect(by["2"]).toMatchObject({ remove: ["Liquidation"], tags: ["custom"] }); // exact spelling removed
    expect(by["3"].add).toEqual(expect.arrayContaining([DEAL_TAG_LIQUIDATION, DEAL_TAG_WEEK]));
    expect(by["4"]).toMatchObject({ remove: [DEAL_TAG_WEEK], tags: [] });
    expect(ch[0].remove.length).toBeGreaterThan(0); // removals first
  });
  it("is idempotent: nothing to do when tags already match", () => {
    const ps = [prod("1", [v("A", 75, 100)], { tags: ["lifestyle-verified", "liquidation"] })];
    expect(planDealTags(ps, none, new Set())).toEqual([]);
  });
});

function deps(over: Partial<DealTagsDeps> & { store?: Record<string, string>; products?: DealProduct[] } = {}) {
  const store = over.store ?? {};
  const products = over.products ?? [
    ...Array.from({ length: 1000 }, (_, i) => prod(`f${i}`, [v(`F${i}`, 100)], { tags: [] })),
    prod("liq", [v("L", 70, 100)], { tags: [] }),
  ];
  const d: DealTagsDeps = {
    now: () => new Date("2026-12-01T16:00:00Z"),
    getSetting: async (k) => store[k] ?? null,
    setSetting: async (k, val) => { store[k] = val; },
    loadProducts: async () => products,
    loadExternalPrices: async () => new Map(),
    loadOwnReferences: async () => new Map(),
    loadSupplierStock: async () => new Map(),
    writeTags: vi.fn(async () => {}),
    ...over,
  };
  return { d, store };
}

describe("runDealTags", () => {
  it("off by default: reads nothing", async () => {
    const { d } = deps();
    const load = vi.spyOn(d, "loadProducts");
    expect((await runDealTags({ deps: d })).skipped).toBe("off");
    expect(load).not.toHaveBeenCalled();
  });
  it("dry: plans, stores the plan, writes no tag and does not persist the week", async () => {
    const { d, store } = deps({ store: { deal_tags_mode: "dry" } });
    const r = await runDealTags({ deps: d });
    expect(r.skipped).toBe("dry-run");
    expect(r.planned).toBeGreaterThan(0);
    expect(d.writeTags).not.toHaveBeenCalled();
    expect(store[DEAL_WEEK_KEY]).toBeUndefined();
    expect(store.deal_tags_last_plan).toBeDefined();
  });
  it("live: writes the tags and persists the week", async () => {
    const { d, store } = deps({ store: { deal_tags_mode: "live" } });
    const r = await runDealTags({ deps: d });
    expect(r.applied).toBe(r.planned);
    expect(d.writeTags).toHaveBeenCalledWith(expect.objectContaining({ productId: "liq", add: [DEAL_TAG_LIQUIDATION], remove: [] }));
    expect(JSON.parse(store[DEAL_WEEK_KEY]).key).toBe("2026-11-30");
  });
  it("refuses a truncated listing", async () => {
    const { d } = deps({ store: { deal_tags_mode: "live" }, products: [prod("1", [v("A", 75, 100)])] });
    const r = await runDealTags({ deps: d });
    expect(r.skipped).toMatch(/^listing-incomplete/);
    expect(d.writeTags).not.toHaveBeenCalled();
  });
  it("caps writes per run and counts failures", async () => {
    const many = Array.from({ length: 1200 }, (_, i) => prod(`p${i}`, [v(`P${i}`, 70, 100)], { tags: [] }));
    const writeTags = vi.fn(async (c: { productId: string }) => { if (c.productId === "p0") throw new Error("boom"); });
    const { d } = deps({ store: { deal_tags_mode: "live" }, products: many, writeTags });
    const r = await runDealTags({ deps: d });
    expect(writeTags).toHaveBeenCalledTimes(MAX_TAG_WRITES_PER_RUN);
    expect(r.failed).toBe(1);
    expect(r.deferred).toBe(r.planned - MAX_TAG_WRITES_PER_RUN);
  });
  it("stops writing when the time budget is spent (the run still ends and is recorded)", async () => {
    let t = Date.parse("2026-12-01T16:00:00Z");
    const many = Array.from({ length: 1200 }, (_, i) => prod(`p${i}`, [v(`P${i}`, 70, 100)], { tags: [] }));
    const writeTags = vi.fn(async () => { t += 61_000; });
    const { d } = deps({ store: { deal_tags_mode: "live" }, products: many, writeTags, now: () => new Date(t) });
    const r = await runDealTags({ deps: d });
    expect(r.applied).toBe(10);
    expect(r.deferred).toBe(r.planned - 10);
  });
  it("uses the supplier stock for untracked variants", async () => {
    const ps = [...Array.from({ length: 1000 }, (_, i) => prod(`f${i}`, [v(`F${i}`, 100)], { tags: [] })), prod("low", [v("LOW-1", 100, null, null)], { tags: [] })];
    const { d } = deps({ store: { deal_tags_mode: "live" }, products: ps, loadSupplierStock: async () => new Map([["LOW-1", 12]]) });
    await runDealTags({ deps: d });
    expect(d.writeTags).toHaveBeenCalledWith(expect.objectContaining({ productId: "low", add: [DEAL_TAG_LOW_STOCK] }));
  });
  it("parses the mode", () => {
    expect(parseDealTagsMode("live")).toBe("live");
    expect(parseDealTagsMode("x")).toBe("off");
  });
});

describe("presque-epuise (1 to 40 units left)", () => {
  it("tags 1..40, not 0 or 41, and only active published products", () => {
    expect(lowStockEligible(prod("1", [v("A", 10, null, 40)]))).toBe(true);
    expect(lowStockEligible(prod("1", [v("A", 10, null, 1)]))).toBe(true);
    expect(lowStockEligible(prod("1", [v("A", 10, null, 41)]))).toBe(false);
    expect(lowStockEligible(prod("1", [v("A", 10, null, 0)]))).toBe(false);
    expect(lowStockEligible(prod("1", [v("A", 10, null, null)]))).toBe(false); // unknown stock: no claim
    expect(lowStockEligible(prod("1", [v("A", 10, null, 5)], { status: "draft" }))).toBe(false);
  });
  it("fills untracked variants from the supplier stock, keeps tracked ones", () => {
    const [p] = withSupplierStock([prod("1", [v("a-1", 10, null, null), v("B", 10, null, 7)])], new Map([["A-1", 30], ["B", 99]]));
    expect(p.variants.map((x) => x.inventory)).toEqual([30, 7]);
  });
  it("needs EVERY sellable variant low; unknown stock is never claimed", () => {
    expect(lowStockEligible(prod("1", [v("A", 10, null, 5), v("B", 10, null, 500)]))).toBe(false);
    expect(lowStockEligible(prod("1", [v("A", 10, null, 5), v("B", 10, null, 0)]))).toBe(true); // sold-out colour ignored
    expect(lowStockEligible(prod("1", [v("A", 10, null, 5), v("B", 10, null, null)]))).toBe(false);
  });
  it("hysteresis: tagged at <= 40, kept up to 45, removed above", () => {
    const at = (n: number, tagged: boolean) => planDealTags([prod("1", [v("A", 10, null, n)], { tags: tagged ? ["presque-epuise"] : [] })], none, new Set());
    expect(at(43, false)).toEqual([]); // not yet
    expect(at(43, true)).toEqual([]); // kept
    expect(at(46, true)).toEqual([expect.objectContaining({ remove: ["presque-epuise"] })]);
  });
  it("removes the tag from a drafted product", () => {
    const ch = planDealTags([prod("1", [v("A", 10, null, 5)], { status: "draft", tags: ["presque-epuise"] })], none, new Set());
    expect(ch).toEqual([expect.objectContaining({ productId: "1", remove: [DEAL_TAG_LOW_STOCK] })]);
  });
});

describe("planDealTags ordering under the cap", () => {
  it("removals first, then the week's picks, then the rest", () => {
    const ps = [prod("liq", [v("L", 70, 100)], { tags: [] }), prod("wk", [v("W", 95, 100)], { tags: ["lifestyle-verified"] }), prod("old", [v("O", 100)], { tags: ["liquidation"] })];
    expect(planDealTags(ps, none, new Set(["wk"])).map((c) => c.productId)).toEqual(["old", "wk", "liq"]);
  });
});

describe("hasDealTag (feed tag parsing)", () => {
  it("finds a deal tag anywhere in Shopify's comma+space list, case-insensitively", () => {
    expect(hasDealTag("lifestyle-verified, liquidation")).toBe(true);
    expect(hasDealTag("a, Aubaine-Semaine , z")).toBe(true);
    expect(hasDealTag("liquidations, presque-epuise")).toBe(false);
    expect(hasDealTag(null)).toBe(false);
  });
});

describe("toDealProduct", () => {
  it("maps REST fields; untracked inventory is null", () => {
    const p = toDealProduct({
      id: 5, status: "active", published_at: "2026-01-01", product_type: "X", tags: "a, liquidation ,b",
      variants: [
        { sku: "S1", price: "10.00", compare_at_price: "20.00", inventory_quantity: 7, inventory_management: "shopify" },
        { sku: "S2", price: "10.00", compare_at_price: null, inventory_quantity: -3, inventory_management: null },
        { sku: null, price: "1", compare_at_price: null, inventory_quantity: 0, inventory_management: null },
      ],
    });
    expect(p).toEqual({
      id: "5", status: "active", published: true, productType: "X", tags: ["a", "liquidation", "b"],
      variants: [{ sku: "S1", price: 10, compareAtPrice: 20, inventory: 7 }, { sku: "S2", price: 10, compareAtPrice: null, inventory: null }],
    });
  });
});

describe("Pinterest liquidation feed follows the deal tags", () => {
  const item = (over: Partial<FeedItem>) => ({ id: "x", price: 70, compareAtPrice: 100, ...over }) as FeedItem;
  it("uses the tag when known", () => {
    expect(isLiquidationItem(item({ dealTagged: true }))).toBe(true);
    expect(isLiquidationItem(item({ dealTagged: false }))).toBe(false); // crossed price alone is not a deal anymore
  });
  it("falls back to the 20 % markdown rule without tag information", () => {
    expect(isLiquidationItem(item({}))).toBe(true);
    expect(isLiquidationItem(item({ price: 90 }))).toBe(false);
  });
});
