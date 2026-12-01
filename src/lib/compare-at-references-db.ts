/**
 * Storage of external crossed-price references (compare-at.ts `ExternalReference`): the Aosom regular price (A) and a
 * competitor's crossed price (C), each observation kept with its date, URL and proof. APPEND-ONLY by design — the
 * compare-at sync reads every observation ever stored, so a reference never expires and is never lowered.
 */
import { ensureSchema } from "@/lib/database";
import type { ExternalReference, ExternalReferenceSource } from "@/lib/compare-at";

export interface ReferenceObservation {
  sku: string;
  source: ExternalReferenceSource;
  price: number;
  /** Epoch seconds the price was observed. */
  observedAt: number;
  url?: string | null;
  /** Free-form proof: screenshot path, page excerpt, collector name. */
  evidence?: string | null;
}

const SOURCES: ReadonlySet<string> = new Set<ExternalReferenceSource>(["aosom_regular", "competitor"]);

/** Valid observation? (positive finite price, known source, non-empty SKU, plausible date). */
export function isValidObservation(o: ReferenceObservation): boolean {
  return (
    typeof o.sku === "string" && o.sku.trim() !== "" &&
    SOURCES.has(o.source) &&
    Number.isFinite(o.price) && o.price > 0 &&
    Number.isInteger(o.observedAt) && o.observedAt > 1_600_000_000
  );
}

/** Stores observations; an identical one (same SKU, source, price and date) is ignored. Returns rows inserted. */
export async function recordReferenceObservations(rows: ReferenceObservation[]): Promise<number> {
  const db = await ensureSchema();
  let inserted = 0;
  for (const o of rows) {
    if (!isValidObservation(o)) continue;
    const r = await db.execute({
      sql: `INSERT OR IGNORE INTO compare_at_references (sku, source, price, observed_at, url, evidence) VALUES (?, ?, ?, ?, ?, ?)`,
      args: [o.sku.trim(), o.source, Math.round(o.price * 100) / 100, o.observedAt, o.url ?? null, o.evidence ?? null],
    });
    inserted += r.rowsAffected;
  }
  return inserted;
}

/** Every stored reference, per SKU. */
export async function loadExternalReferences(): Promise<Map<string, ExternalReference[]>> {
  const db = await ensureSchema();
  const r = await db.execute(`SELECT sku, source, price, observed_at FROM compare_at_references WHERE price > 0`);
  const out = new Map<string, ExternalReference[]>();
  for (const row of r.rows) {
    const source = String(row.source);
    if (!SOURCES.has(source)) continue;
    const sku = String(row.sku);
    const list = out.get(sku) ?? [];
    list.push({ source: source as ExternalReferenceSource, price: Number(row.price), observedAt: Number(row.observed_at) });
    out.set(sku, list);
  }
  return out;
}
