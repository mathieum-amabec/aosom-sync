import { describe, it, expect } from "vitest";
import {
  externalReferencePrice,
  planCompareAt,
  MAX_COMPETITOR_DISCOUNT,
  type ExternalReference,
  type LiveVariant,
  type PriceSource,
  type PriceStep,
} from "@/lib/compare-at";
import { isValidObservation } from "@/lib/compare-at-references-db";
import { applyMerchantCompareAt, MERCHANT_MIN_DAYS } from "@/lib/feeds/external-compare-at";
import type { FeedItem } from "@/lib/feeds/feed";

const NOW = Math.floor(Date.UTC(2026, 11, 1, 12, 0, 0) / 1000);
const ago = (days: number) => NOW - days * 86_400;
const step = (oldPrice: number, newPrice: number, daysAgo: number): PriceStep => ({ oldPrice, newPrice, at: ago(daysAgo) });
const A = (price: number, daysAgo = 1): ExternalReference => ({ source: "aosom_regular", price, observedAt: ago(daysAgo) });
const C = (price: number, daysAgo = 1): ExternalReference => ({ source: "competitor", price, observedAt: ago(daysAgo) });
const live = (sku: string, price: number, compareAtPrice: number | null = null): LiveVariant => ({ sku, variantId: `v-${sku}`, price, compareAtPrice });
const src = (dbPrice: number, external: ExternalReference[] = [], steps: PriceStep[] = []): PriceSource => ({ dbPrice, steps, firstSeenAt: ago(200), external });

describe("externalReferencePrice", () => {
  it("uses the Aosom regular price (A) when the price is 10 % or more below it", () => {
    expect(externalReferencePrice(168.88, [A(229.99)])).toBe(229.99);
  });

  it("returns null when the discount against A is under 10 %", () => {
    expect(externalReferencePrice(168.88, [A(179.99)])).toBeNull();
  });

  it("keeps the HIGHEST A ever observed (references never expire)", () => {
    expect(externalReferencePrice(100, [A(140, 300), A(125, 2)])).toBe(140);
  });

  it("uses a competitor crossed price (C) when no A is known and the discount is at most 50 %", () => {
    expect(externalReferencePrice(169.99, [C(259.99)])).toBe(259.99);
  });

  it("ignores (never trims) a competitor price implying more than 50 % off", () => {
    expect(MAX_COMPETITOR_DISCOUNT).toBe(0.5);
    expect(externalReferencePrice(100, [C(260)])).toBeNull();
    expect(externalReferencePrice(100, [C(260), C(150)])).toBe(150);
  });

  it("never lets C go above A: A wins when C is higher", () => {
    expect(externalReferencePrice(100, [A(130), C(180)])).toBe(130);
  });

  it("with both A and a lower C, shows A (A is the ceiling and the highest)", () => {
    expect(externalReferencePrice(100, [A(150), C(140)])).toBe(150);
  });

  it("returns null without references or with junk values", () => {
    expect(externalReferencePrice(100, undefined)).toBeNull();
    expect(externalReferencePrice(100, [])).toBeNull();
    expect(externalReferencePrice(100, [A(NaN), C(-5)])).toBeNull();
  });
});

describe("planCompareAt with external references (A/C)", () => {
  it("sets the crossed price from A on a product that had none", () => {
    const p = planCompareAt([live("S1", 168.88)], new Map([["S1", src(168.88, [A(229.99)])]]), NOW);
    expect(p.changes).toEqual([expect.objectContaining({ sku: "S1", action: "set", from: null, to: 229.99 })]);
  });

  it("RAISES a valid but lower crossed price (from our history) to the higher A", () => {
    const p = planCompareAt([live("S1", 100, 115)], new Map([["S1", src(100, [A(140)])]]), NOW);
    expect(p.changes).toEqual([expect.objectContaining({ sku: "S1", action: "set", from: 115, to: 140 })]);
  });

  it("puts A back when a price writer replaced it with the last (lower) price — it does not re-sync down", () => {
    // A = 229.99 was shown; a 10 %+ price drop made updateShopifyVariantPrice write compare_at = old price 189.99
    const p = planCompareAt([live("S1", 168.88, 189.99)], new Map([["S1", src(168.88, [A(229.99)])]]), NOW);
    expect(p.changes).toEqual([expect.objectContaining({ action: "set", from: 189.99, to: 229.99 })]);
  });

  it("is stable: once the higher price is shown, nothing changes on the next runs", () => {
    const sources = new Map([["S1", src(168.88, [A(229.99)])]]);
    for (let i = 0; i < 3; i++) {
      const p = planCompareAt([live("S1", 168.88, 229.99)], sources, NOW + i * 86_400 * 200);
      expect(p.changes).toEqual([]);
      expect(p.keptValid).toBe(1);
    }
  });

  it("never LOWERS a crossed price already higher than every reference", () => {
    const p = planCompareAt([live("S1", 100, 180)], new Map([["S1", src(100, [A(140)])]]), NOW);
    expect(p.changes).toEqual([]);
    expect(p.keptValid).toBe(1);
  });

  it("uses our own history when it is higher than the external reference", () => {
    const steps = [step(160, 100, 20)];
    const p = planCompareAt([live("S1", 100)], new Map([["S1", src(100, [A(140)], steps)]]), NOW);
    expect(p.changes).toEqual([expect.objectContaining({ action: "set", to: 160 })]);
  });

  it("clears the display only when our price rises to/above the reference, and restores it when the price comes back down", () => {
    const sources = (price: number) => new Map([["S1", src(price, [A(150)])]]);
    const up = planCompareAt([live("S1", 155, 150)], sources(155), NOW);
    expect(up.changes).toEqual([expect.objectContaining({ action: "clear", from: 150 })]);
    // the reference is still stored: the price falls back to 120 -> A is shown again
    const down = planCompareAt([live("S1", 120, null)], sources(120), NOW);
    expect(down.changes).toEqual([expect.objectContaining({ action: "set", to: 150 })]);
  });

  it("does not touch products whose Shopify price is drifting (the reconcile goes first)", () => {
    const p = planCompareAt([live("S1", 99)], new Map([["S1", src(100, [A(150)])]]), NOW);
    expect(p.skippedDrift).toBe(1);
    expect(p.changes).toEqual([]);
  });
});

describe("planCompareAt — guards on a competitor price already shown (review 2026-12-01)", () => {
  it("replaces a shown C by A once A becomes known and is lower (C must never exceed A)", () => {
    const p = planCompareAt([live("S1", 100, 260)], new Map([["S1", src(100, [C(260, 30), A(200)])]]), NOW);
    expect(p.changes).toEqual([expect.objectContaining({ action: "set", from: 260, to: 200, basis: "aosom_regular" })]);
  });

  it("clears a shown C that now implies more than 50 % off after a price drop, when nothing else qualifies", () => {
    const p = planCompareAt([live("S1", 80, 200)], new Map([["S1", src(80, [C(200)])]]), NOW);
    expect(p.changes).toEqual([expect.objectContaining({ action: "clear", from: 200, to: null })]);
  });

  it("does NOT lower a shown price that is not a refused C (e.g. an A, or our own history)", () => {
    const p = planCompareAt([live("S1", 80, 200)], new Map([["S1", src(80, [A(200), C(300)])]]), NOW);
    expect(p.changes).toEqual([]);
    expect(p.keptValid).toBe(1);
  });

  it("records which source justifies each set (audit trail)", () => {
    const p = planCompareAt(
      [live("H", 100), live("AR", 100), live("CR", 100)],
      new Map([
        ["H", src(100, [A(115)], [step(160, 100, 20)])],
        ["AR", src(100, [A(140)])],
        ["CR", src(100, [C(150)])],
      ]),
      NOW,
    );
    const by = Object.fromEntries(p.changes.map((c) => [c.sku, c.basis]));
    expect(by).toEqual({ H: "history", AR: "aosom_regular", CR: "competitor" });
  });
});

describe("planCompareAt — write order under the per-run cap", () => {
  it("puts clears, then fixes of a shown crossed price, before first-time A/C sets", () => {
    const sources = new Map<string, PriceSource>([
      ["NEW1", src(100, [A(150)])],
      ["FIX", src(100, [A(150)])],
      ["CLR", src(100)],
      ["NEW2", src(100, [A(150)])],
    ]);
    const p = planCompareAt([live("NEW1", 100), live("FIX", 100, 120), live("CLR", 100, 90), live("NEW2", 100)], sources, NOW);
    expect(p.changes.map((c) => c.sku)).toEqual(["CLR", "FIX", "NEW1", "NEW2"]);
  });
});

describe("externalReferencePrice — boundaries", () => {
  it("accepts exactly 10 % off and exactly 50 % off for C", () => {
    expect(externalReferencePrice(90, [A(100)])).toBe(100);
    expect(externalReferencePrice(100, [C(200)])).toBe(200);
    expect(externalReferencePrice(100, [C(200.02)])).toBeNull();
  });
});

describe("isValidObservation", () => {
  const ok = { sku: "835-325V01BK", source: "aosom_regular" as const, price: 229.99, observedAt: NOW };
  it("accepts a well-formed observation", () => expect(isValidObservation(ok, NOW)).toBe(true));
  it("rejects bad SKU, source, price or date (seconds only, not in the future)", () => {
    expect(isValidObservation({ ...ok, sku: " " }, NOW)).toBe(false);
    expect(isValidObservation({ ...ok, source: "other" as never }, NOW)).toBe(false);
    expect(isValidObservation({ ...ok, price: 0 }, NOW)).toBe(false);
    expect(isValidObservation({ ...ok, observedAt: 12 }, NOW)).toBe(false);
    expect(isValidObservation({ ...ok, observedAt: NOW * 1000 }, NOW)).toBe(false); // milliseconds
    expect(isValidObservation({ ...ok, observedAt: NOW + 3 * 86_400 }, NOW)).toBe(false);
  });
});

describe("applyMerchantCompareAt (Google / Bing feeds)", () => {
  const item = (id: string, price: number, compareAtPrice: number | null) => ({ id, price, compareAtPrice }) as unknown as FeedItem;
  const ext = (m: Record<string, ExternalReference[]>) => new Map(Object.entries(m));
  const own = (m: Record<string, PriceStep[]>) => new Map(Object.entries(m));
  it("removes a supplier/competitor 'was' price when we never charged a qualifying higher price; keeps our own; SKU case-insensitive", () => {
    const items = [item("835-325v01bk", 168.88, 229.99), item("OWN", 50, 70), item("NONE", 10, null)];
    expect(applyMerchantCompareAt(items, ext({ "835-325V01BK": [A(229.99)], OWN: [A(90)] }), own({}), NOW)).toEqual({ replaced: 0, dropped: 1 });
    expect(items.map((i) => i.compareAtPrice)).toEqual([null, 70, null]);
  });
  it("replaces it by OUR own previous selling price held >= 14 days in the last 90 and >= 10 % above", () => {
    const items = [item("S1", 100, 229.99)];
    // we sold at 130 from 60 days ago to 20 days ago, then 100
    const r = applyMerchantCompareAt(items, ext({ S1: [A(229.99)] }), own({ S1: [step(120, 130, 60), step(130, 100, 20)] }), NOW);
    expect(r).toEqual({ replaced: 1, dropped: 0 });
    expect(items[0].compareAtPrice).toBe(130);
  });
  it("never counts the unproven period before our first recorded change (no creation-date anchor)", () => {
    const items = [item("S1", 100, 229.99)];
    // only one step 130 -> 100 twenty days ago: the 130 period start is unknown, so it does not qualify
    expect(applyMerchantCompareAt(items, ext({ S1: [A(229.99)] }), own({ S1: [step(130, 100, 20)] }), NOW)).toEqual({ replaced: 0, dropped: 1 });
  });
  it("is stricter than the storefront: an own price held only a few days does not qualify", () => {
    expect(MERCHANT_MIN_DAYS).toBe(14);
    const items = [item("S1", 100, 229.99)];
    const r = applyMerchantCompareAt(items, ext({ S1: [A(229.99)] }), own({ S1: [step(100, 130, 7), step(130, 100, 2)] }), NOW);
    expect(r).toEqual({ replaced: 0, dropped: 1 });
    expect(items[0].compareAtPrice).toBeNull();
  });
  it("an own previous price under 10 % above is not used", () => {
    const items = [item("S1", 100, 229.99)];
    expect(applyMerchantCompareAt(items, ext({ S1: [A(229.99)] }), own({ S1: [step(110, 105, 60), step(105, 100, 30)] }), NOW).dropped).toBe(1);
  });
  it("when in doubt (external reference, no own history at all) the 'was' price is removed", () => {
    const items = [item("NOHIST", 100, 150)];
    expect(applyMerchantCompareAt(items, ext({ NOHIST: [C(150)] }), own({}), NOW)).toEqual({ replaced: 0, dropped: 1 });
  });
  it("a crossed price with no external reference (our own, Costway) is left alone", () => {
    const items = [item("CW-1", 100, 150)];
    expect(applyMerchantCompareAt(items, ext({}), own({}), NOW)).toEqual({ replaced: 0, dropped: 0 });
    expect(items[0].compareAtPrice).toBe(150);
  });
});

describe("planCompareAt — refused C with only a small allowed reference left (review 2, 2026-12-01)", () => {
  it("replaces the refused C by A even when A is under 10 % off, instead of clearing", () => {
    const p = planCompareAt([live("S1", 100, 200)], new Map([["S1", src(100, [C(200, 30), A(105)])]]), NOW);
    expect(p.changes).toEqual([expect.objectContaining({ action: "set", from: 200, to: 105, basis: "aosom_regular" })]);
  });

  it("is then stable: the next run keeps 105 (a crossed price above the price is kept under 10 %)", () => {
    const p = planCompareAt([live("S1", 100, 105)], new Map([["S1", src(100, [C(200, 30), A(105)])]]), NOW);
    expect(p.changes).toEqual([]);
    expect(p.keptValid).toBe(1);
  });
});
