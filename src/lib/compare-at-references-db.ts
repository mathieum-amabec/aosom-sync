/**
 * Storage of external crossed-price references (compare-at.ts `ExternalReference`): the Aosom regular price (A) and a
 * competitor's crossed price (C). One row per (SKU, source, price) keeps the first observation (date, URL, proof) and
 * the last time the same price was seen again. Nothing in the app deletes or lowers a row — the compare-at sync reads
 * them all, so a reference never expires. SKUs are normalised to upper case on write and on read.
 */
import { ensureSchema } from "@/lib/database";
import type { ExternalReference, ExternalReferenceSource } from "@/lib/compare-at";

export interface ReferenceObservation {
  sku: string;
  source: ExternalReferenceSource;
  price: number;
  /** Epoch SECONDS the price was observed. */
  observedAt: number;
  url?: string | null;
  /** Free-form proof: screenshot path, page excerpt, collector name. */
  evidence?: string | null;
}

const SOURCES: ReadonlySet<string> = new Set<ExternalReferenceSource>(["aosom_regular", "competitor"]);

export const normaliseRefSku = (sku: string): string => sku.trim().toUpperCase();

/** Valid observation? (known source, non-empty SKU, positive price, a date in seconds between 2020 and tomorrow). */
export function isValidObservation(o: ReferenceObservation, nowS: number = Math.floor(Date.now() / 1000)): boolean {
  return (
    typeof o.sku === "string" && o.sku.trim() !== "" &&
    SOURCES.has(o.source) &&
    Number.isFinite(o.price) && o.price > 0 &&
    Number.isInteger(o.observedAt) && o.observedAt > 1_600_000_000 && o.observedAt <= nowS + 86_400
  );
}

/**
 * Stores observations. A price already stored for the same SKU and source only gets its `last_seen_at` moved forward
 * (its first date, URL and proof are kept). Returns { inserted, refreshed, invalid }.
 */
export async function recordReferenceObservations(rows: ReferenceObservation[]): Promise<{ inserted: number; refreshed: number; invalid: number }> {
  const db = await ensureSchema();
  const res = { inserted: 0, refreshed: 0, invalid: 0 };
  for (const o of rows) {
    if (!isValidObservation(o)) { res.invalid++; continue; }
    const sku = normaliseRefSku(o.sku);
    const price = Math.round(o.price * 100) / 100;
    const ins = await db.execute({
      sql: `INSERT OR IGNORE INTO compare_at_references (sku, source, price, observed_at, last_seen_at, url, evidence) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      args: [sku, o.source, price, o.observedAt, o.observedAt, o.url ?? null, o.evidence ?? null],
    });
    if (ins.rowsAffected > 0) { res.inserted++; continue; }
    const up = await db.execute({
      sql: `UPDATE compare_at_references SET last_seen_at = ? WHERE sku = ? AND source = ? AND price = ? AND last_seen_at < ?`,
      args: [o.observedAt, sku, o.source, price, o.observedAt],
    });
    if (up.rowsAffected > 0) res.refreshed++;
  }
  return res;
}

/** Every stored reference, per upper-case SKU. */
export async function loadExternalReferences(): Promise<Map<string, ExternalReference[]>> {
  const db = await ensureSchema();
  const r = await db.execute(`SELECT sku, source, price, observed_at FROM compare_at_references WHERE price > 0`);
  const out = new Map<string, ExternalReference[]>();
  for (const row of r.rows) {
    const source = String(row.source);
    if (!SOURCES.has(source)) continue;
    const sku = normaliseRefSku(String(row.sku));
    const list = out.get(sku) ?? [];
    list.push({ source: source as ExternalReferenceSource, price: Number(row.price), observedAt: Number(row.observed_at) });
    out.set(sku, list);
  }
  return out;
}
