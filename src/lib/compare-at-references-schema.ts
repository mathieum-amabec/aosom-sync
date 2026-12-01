/**
 * DDL of `compare_at_references` (external crossed-price references A/C, see compare-at.ts). Lives in its own module so
 * database.ts (ensureSchema) and the tests run the exact same statements without an import cycle.
 *
 * One row per (SKU, source, price): `observed_at` = the EARLIEST time that price was seen (with its URL and proof),
 * `last_seen_at` = the latest. Nothing in the app deletes or lowers a row. SKUs are stored upper-case.
 */
export const COMPARE_AT_REFERENCES_DDL: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS compare_at_references (
    id INTEGER PRIMARY KEY AUTOINCREMENT, sku TEXT NOT NULL, source TEXT NOT NULL, price REAL NOT NULL,
    observed_at INTEGER NOT NULL, last_seen_at INTEGER NOT NULL, url TEXT, evidence TEXT,
    created_at INTEGER NOT NULL DEFAULT (strftime('%s','now')),
    UNIQUE (sku, source, price)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_compare_at_references_sku ON compare_at_references(sku)`,
];
