/**
 * compare_at_references storage against a real in-memory libsql DB, with the exact production DDL
 * (compare-at-references-schema.ts) and the production read/write functions (client injected).
 */
import { describe, it, expect, beforeEach } from "vitest";
import { createClient, type Client } from "@libsql/client";
import { COMPARE_AT_REFERENCES_DDL } from "@/lib/compare-at-references-schema";
import { recordReferenceObservations, loadExternalReferences } from "@/lib/compare-at-references-db";

let db: Client;
const T = 1_796_000_000;

beforeEach(async () => {
  db = createClient({ url: ":memory:" });
  for (const s of COMPARE_AT_REFERENCES_DDL) await db.execute(s);
});

describe("recordReferenceObservations", () => {
  it("inserts, ignores a duplicate, and upper-cases the SKU", async () => {
    const r1 = await recordReferenceObservations([{ sku: " 835-325v01bk ", source: "aosom_regular", price: 229.99, observedAt: T, url: "u1" }], db);
    expect(r1).toEqual({ inserted: 1, refreshed: 0, unchanged: 0, invalid: 0 });
    const r2 = await recordReferenceObservations([{ sku: "835-325V01BK", source: "aosom_regular", price: 229.99, observedAt: T }], db);
    expect(r2).toEqual({ inserted: 0, refreshed: 0, unchanged: 1, invalid: 0 });
    const rows = (await db.execute(`SELECT sku, url FROM compare_at_references`)).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0].sku).toBe("835-325V01BK");
  });

  it("a later sighting moves last_seen_at; an earlier one becomes the proof (date + URL)", async () => {
    await recordReferenceObservations([{ sku: "S", source: "competitor", price: 150, observedAt: T, url: "mid" }], db);
    await recordReferenceObservations([{ sku: "S", source: "competitor", price: 150, observedAt: T + 100, url: "late" }], db);
    await recordReferenceObservations([{ sku: "S", source: "competitor", price: 150, observedAt: T - 100, url: "early" }], db);
    const row = (await db.execute(`SELECT observed_at, last_seen_at, url FROM compare_at_references`)).rows[0];
    expect(Number(row.observed_at)).toBe(T - 100);
    expect(Number(row.last_seen_at)).toBe(T + 100);
    expect(row.url).toBe("early");
  });

  it("keeps one row per distinct price and never deletes anything", async () => {
    await recordReferenceObservations([
      { sku: "S", source: "aosom_regular", price: 200, observedAt: T },
      { sku: "S", source: "aosom_regular", price: 180, observedAt: T + 10 },
    ], db);
    const refs = await loadExternalReferences(db);
    expect(refs.get("S")?.map((r) => r.price).sort()).toEqual([180, 200]);
  });

  it("counts invalid rows (millisecond date, unknown source, zero price) without storing them", async () => {
    const r = await recordReferenceObservations([
      { sku: "S", source: "aosom_regular", price: 10, observedAt: T * 1000 },
      { sku: "S", source: "bogus" as never, price: 10, observedAt: T },
      { sku: "S", source: "competitor", price: 0, observedAt: T },
    ], db);
    expect(r.invalid).toBe(3);
    expect((await db.execute(`SELECT COUNT(*) AS n FROM compare_at_references`)).rows[0].n).toBe(0);
  });

  it("rounds prices to cents so the unique key is stable", async () => {
    await recordReferenceObservations([{ sku: "S", source: "aosom_regular", price: 229.994, observedAt: T }], db);
    const r = await recordReferenceObservations([{ sku: "S", source: "aosom_regular", price: 229.99, observedAt: T }], db);
    expect(r.unchanged).toBe(1);
  });
});
