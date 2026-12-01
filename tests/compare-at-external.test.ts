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

describe("isValidObservation", () => {
  const ok = { sku: "835-325V01BK", source: "aosom_regular" as const, price: 229.99, observedAt: NOW };
  it("accepts a well-formed observation", () => expect(isValidObservation(ok)).toBe(true));
  it("rejects bad SKU, source, price or date", () => {
    expect(isValidObservation({ ...ok, sku: " " })).toBe(false);
    expect(isValidObservation({ ...ok, source: "other" as never })).toBe(false);
    expect(isValidObservation({ ...ok, price: 0 })).toBe(false);
    expect(isValidObservation({ ...ok, observedAt: 12 })).toBe(false);
  });
});
