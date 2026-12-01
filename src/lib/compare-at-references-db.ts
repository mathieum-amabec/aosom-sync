/**
 * Storage of external crossed-price references (compare-at.ts `ExternalReference`): the Aosom regular price (A) and a
 * competitor's crossed price (C). Schema in compare-at-references-schema.ts: one row per (SKU, source, price) keeping
 * the EARLIEST observation (date, URL, proof) and the latest time it was seen. Nothing in the app deletes or lowers a
 * row — the compare-at sync reads them all, so a reference never expires. SKUs are upper-cased on write and on read.
 *
 * SCOPE: Aosom SKUs only (`products`). Costway variants run their own crossed-price job (costway/reprice.ts) whose
 * sources carry no external references; A comes from aosom.ca and C from a store reselling Aosom, so neither applies.
 */
import type { Client } from "@libsql/client";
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

export interface RecordResult { inserted: number; refreshed: number; unchanged: number; invalid: number }

/**
 * Stores observations. For a price already stored (same SKU, source, price): an EARLIER observation becomes the proof
 * (date, URL, evidence), a later one only moves `last_seen_at` forward. `db` is injectable for tests.
 */
export async function recordReferenceObservations(rows: ReferenceObservation[], db?: Client): Promise<RecordResult> {
  const c = db ?? (await ensureSchema());
  const res: RecordResult = { inserted: 0, refreshed: 0, unchanged: 0, invalid: 0 };
  for (const o of rows) {
    if (!isValidObservation(o)) { res.invalid++; continue; }
    const sku = normaliseRefSku(o.sku);
    const price = Math.round(o.price * 100) / 100;
    const cur = await c.execute({
      sql: `SELECT observed_at, last_seen_at FROM compare_at_references WHERE sku = ? AND source = ? AND price = ?`,
      args: [sku, o.source, price],
    });
    if (cur.rows.length === 0) {
      await c.execute({
        sql: `INSERT OR IGNORE INTO compare_at_references (sku, source, price, observed_at, last_seen_at, url, evidence) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        args: [sku, o.source, price, o.observedAt, o.observedAt, o.url ?? null, o.evidence ?? null],
      });
      res.inserted++;
      continue;
    }
    const first = Number(cur.rows[0].observed_at);
    const last = Number(cur.rows[0].last_seen_at);
    if (o.observedAt < first) {
      await c.execute({
        sql: `UPDATE compare_at_references SET observed_at = ?, url = ?, evidence = ? WHERE sku = ? AND source = ? AND price = ?`,
        args: [o.observedAt, o.url ?? null, o.evidence ?? null, sku, o.source, price],
      });
      res.refreshed++;
    } else if (o.observedAt > last) {
      await c.execute({
        sql: `UPDATE compare_at_references SET last_seen_at = ? WHERE sku = ? AND source = ? AND price = ?`,
        args: [o.observedAt, sku, o.source, price],
      });
      res.refreshed++;
    } else res.unchanged++;
  }
  return res;
}

/** Every stored reference, per upper-case SKU. `db` is injectable for tests. */
export async function loadExternalReferences(db?: Client): Promise<Map<string, ExternalReference[]>> {
  const c = db ?? (await ensureSchema());
  const r = await c.execute(`SELECT sku, source, price, observed_at FROM compare_at_references WHERE price > 0`);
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
