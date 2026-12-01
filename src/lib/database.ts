import { createClient, type Client, type Row, type InValue, type InStatement } from "@libsql/client";
import path from "path";
import fs from "fs";
import crypto from "crypto";
import type { SyncRun, SyncLogEntry, ChangeType } from "@/types/sync";
import type { UserRole } from "@/lib/config";
import { DEFAULT_PUBLICATION_SCHEDULE, DEFAULT_BLOG_SCHEDULE } from "@/lib/config";
import type { AosomProduct } from "@/types/aosom";
import { startOfUtcDayEpoch, epochDaysAgo } from "@/lib/dashboard-metrics";
import { buildCatalogWhere, PRODUCT_HAS_DISCOUNT_SQL } from "@/lib/catalog-filters";
import type { AdImageStyle } from "@/lib/image-style";
import { isSqliteUtc } from "@/lib/draft-scheduler";
import { usageLoggingEnabled, withUsageLogging } from "@/lib/turso-usage";

let client: Client | null = null;

function getDb(): Client {
  if (!client) {
    const tursoUrl = process.env.TURSO_DATABASE_URL;
    const tursoToken = process.env.TURSO_AUTH_TOKEN;

    if (tursoUrl && tursoToken) {
      // Production: remote Turso
      client = createClient({
        url: tursoUrl,
        authToken: tursoToken,
        // Opt-in rows_read logging (TURSO_USAGE_LOG=1) — see turso-usage.ts.
        ...(usageLoggingEnabled() ? { fetch: withUsageLogging(globalThis.fetch.bind(globalThis)) } : {}),
      });
    } else if (tursoUrl || tursoToken) {
      // Partial config — one set without the other. Fail loud.
      throw new Error("Both TURSO_DATABASE_URL and TURSO_AUTH_TOKEN must be set (or neither for local SQLite)");
    } else {
      // Dev/local: SQLite file
      const dbDir = path.join(process.cwd(), "data");
      if (!fs.existsSync(dbDir)) fs.mkdirSync(dbDir, { recursive: true });
      client = createClient({ url: `file:${path.join(dbDir, "aosom-sync.db")}` });
    }
  }
  return client;
}

/** Row → plain object helper. libsql Row objects support property access by column name. */
function rowToObj(row: Row): Record<string, unknown> {
  // libsql Row is iterable and supports named property access
  return Object.fromEntries(
    Object.entries(row).filter(([key]) => key !== "length" && !/^\d+$/.test(key))
  );
}

// ─── Schema Initialization ──────────────────────────────────────────

let schemaPromise: Promise<void> | null = null;

// Schema-init behind a swappable reference. Production always runs _initSchemaImpl;
// tests inject a fail-once-then-succeed impl (via __setInitSchemaImplForTests) to
// exercise the retry/reset contract below (#186) without a live DB.
let activeInitSchemaImpl: () => Promise<void> = _initSchemaImpl;

export async function initSchema(): Promise<void> {
  if (!schemaPromise) {
    // Reset the memoized promise on failure so the next caller retries instead of
    // re-throwing the cached rejection forever (issue #186: a transient init failure
    // otherwise wedged the process down until the next cold start).
    schemaPromise = activeInitSchemaImpl().catch((err) => {
      schemaPromise = null;
      throw err;
    });
  }
  return schemaPromise;
}

/**
 * Test-only (#186): swap the schema-init implementation and clear the memoized
 * promise so initSchema()'s retry-after-failure behaviour can be unit-tested.
 * Call with no argument to restore the real implementation.
 */
export function __setInitSchemaImplForTests(impl?: () => Promise<void>): void {
  activeInitSchemaImpl = impl ?? _initSchemaImpl;
  schemaPromise = null;
}

/** Test-only (#186): read the memoized schema promise (null after a failed init). */
export function __getSchemaPromiseForTests(): Promise<void> | null {
  return schemaPromise;
}

async function _initSchemaImpl(): Promise<void> {
  const db = getDb();

  // Run a schema-init batch, naming the step in the log before re-throwing on failure.
  // _initSchemaImpl's rejection is what initSchema() memoizes, so a labelled error turns
  // an otherwise opaque "schema init failed" into an actionable "which step broke" (#186).
  const runBatch = (label: string, stmts: InStatement[]) =>
    db.batch(stmts, "write").catch((err) => {
      console.error(`[initSchema] batch "${label}" failed:`, err);
      throw err;
    });

  // Schema statements inlined for Vercel compatibility (serverless has no access to src/ files at runtime)
  const schemaStatements = [
    `CREATE TABLE IF NOT EXISTS products (
      sku TEXT PRIMARY KEY, name TEXT, price REAL, qty INTEGER, color TEXT, size TEXT,
      product_type TEXT, image1 TEXT, image2 TEXT, image3 TEXT, image4 TEXT, image5 TEXT,
      image6 TEXT, image7 TEXT, video TEXT, description TEXT, short_description TEXT,
      material TEXT, gtin TEXT, weight REAL, out_of_stock_expected TEXT, estimated_arrival TEXT,
      shopify_product_id TEXT, shopify_variant_id TEXT, shopify_handle TEXT,
      last_seen_at INTEGER, last_posted_at INTEGER,
      has_discount INTEGER DEFAULT 0,
      video_ugc TEXT,
      image_checked_at INTEGER,
      created_at INTEGER DEFAULT (strftime('%s','now'))
    )`,
    `CREATE INDEX IF NOT EXISTS idx_products_product_type ON products(product_type)`,
    // NOTE: idx_products_has_discount (partial index on the precomputed "Avec rabais" flag)
    // is created LATER — after the has_discount column migration below — NOT in this batch.
    // On a pre-existing products table the column doesn't exist yet when this batch runs,
    // so a partial index referencing it threw "no such column: has_discount" and aborted
    // the entire schema init (→ db unreachable). See the post-migration block.
    `CREATE INDEX IF NOT EXISTS idx_products_shopify_id ON products(shopify_product_id)`,
    `CREATE INDEX IF NOT EXISTS idx_products_price ON products(price)`,
    `CREATE INDEX IF NOT EXISTS idx_products_qty ON products(qty)`,
    `CREATE INDEX IF NOT EXISTS idx_products_name ON products(name)`,
    `CREATE INDEX IF NOT EXISTS idx_products_name_sku ON products(name, sku)`,
    // ── Full-text search over the catalog ────────────────────────────────────
    // The two indexes above CANNOT serve the catalog search: the predicate was
    // `name LIKE '%term%'`, and a leading wildcard defeats a B-tree, so every search was
    // a full scan of ~11,900 rows (twice, with the COUNT). FTS5 gives that search a real
    // index. Verified available on Turso (SQLite 3.47.0).
    //
    // External-content table: the rows live in `products`, FTS5 only holds the inverted
    // index and reaches back by rowid. `products` is a normal rowid table with a TEXT
    // primary key, and refreshProducts upserts with ON CONFLICT DO UPDATE (never REPLACE),
    // so rowids are stable and the triggers below stay in lockstep.
    //
    // remove_diacritics 2 makes "canape" match "canapé" — the old LIKE could not.
    //
    // `product_type` is indexed alongside sku/name (added 2026-09-17, catalog-search-bedframe-
    // gap fix) so a search term that only matches the Aosom taxonomy path — not the product's
    // own title — still finds it, e.g. "Bed Frames" as a category vs. as literal name text.
    // A pre-existing DB whose products_fts still has only 2 columns is migrated below (FTS5
    // virtual tables can't ALTER their column list, so it's dropped and rebuilt).
    `CREATE VIRTUAL TABLE IF NOT EXISTS products_fts USING fts5(
      sku, name, product_type, content='products', content_rowid='rowid',
      tokenize='unicode61 remove_diacritics 2'
    )`,
    // Keep the index in step with the table. Deleting by rowid is O(1); a trigger that
    // deleted by `sku` would rescan the whole FTS table on every one of the ~1,300 rows
    // the daily sync touches.
    `CREATE TRIGGER IF NOT EXISTS products_fts_ai AFTER INSERT ON products BEGIN
      INSERT INTO products_fts(rowid, sku, name, product_type) VALUES (new.rowid, new.sku, new.name, new.product_type);
    END`,
    `CREATE TRIGGER IF NOT EXISTS products_fts_ad AFTER DELETE ON products BEGIN
      INSERT INTO products_fts(products_fts, rowid, sku, name, product_type) VALUES('delete', old.rowid, old.sku, old.name, old.product_type);
    END`,
    `CREATE TRIGGER IF NOT EXISTS products_fts_au AFTER UPDATE OF sku, name, product_type ON products BEGIN
      INSERT INTO products_fts(products_fts, rowid, sku, name, product_type) VALUES('delete', old.rowid, old.sku, old.name, old.product_type);
      INSERT INTO products_fts(rowid, sku, name, product_type) VALUES (new.rowid, new.sku, new.name, new.product_type);
    END`,
    `CREATE TABLE IF NOT EXISTS price_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT, sku TEXT NOT NULL, old_price REAL, new_price REAL,
      old_qty INTEGER, new_qty INTEGER, change_type TEXT,
      detected_at INTEGER DEFAULT (strftime('%s','now')), applied_to_shopify INTEGER DEFAULT 0,
      FOREIGN KEY (sku) REFERENCES products(sku)
    )`,
    // Competitor price snapshot (competitor-prices.ts) and OUR sell-price history (sell-price-sync.ts).
    `CREATE TABLE IF NOT EXISTS competitor_prices (
      sku TEXT PRIMARY KEY, price REAL NOT NULL, fetched_at INTEGER NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS sell_price_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT, sku TEXT NOT NULL, old_price REAL, new_price REAL NOT NULL,
      aosom_price REAL, reason TEXT, detected_at INTEGER NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS idx_sell_price_history_sku ON sell_price_history(sku, detected_at)`,
    // External crossed-price references (compare-at.ts, Mat 2026-12-01): Aosom regular price (A) and a competitor's
    // crossed price (C), one row per (SKU, source, price) with its proof: first and last time it was seen. Nothing in the
    // app deletes or lowers them. SKUs are stored upper-case.
    `CREATE TABLE IF NOT EXISTS compare_at_references (
      id INTEGER PRIMARY KEY AUTOINCREMENT, sku TEXT NOT NULL, source TEXT NOT NULL, price REAL NOT NULL,
      observed_at INTEGER NOT NULL, last_seen_at INTEGER NOT NULL, url TEXT, evidence TEXT,
      created_at INTEGER NOT NULL DEFAULT (strftime('%s','now')),
      UNIQUE (sku, source, price)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_compare_at_references_sku ON compare_at_references(sku)`,
    `CREATE INDEX IF NOT EXISTS idx_price_history_sku ON price_history(sku)`,
    `CREATE INDEX IF NOT EXISTS idx_price_history_change_type ON price_history(change_type)`,
    `CREATE INDEX IF NOT EXISTS idx_price_history_detected_at ON price_history(detected_at)`,
    // Composite (sku, detected_at): serves the per-SKU correlated "Avec rabais" subquery
    // (catalog-filters PRODUCT_HAS_DISCOUNT_SQL) and the last_price CTE — both seek by sku
    // then need the newest row by detected_at. The #1 catalog read-cost path on Turso.
    `CREATE INDEX IF NOT EXISTS idx_price_history_sku_detected ON price_history(sku, detected_at)`,
    // Composite (change_type, detected_at): serves the dashboard new_product count and the
    // best_sellers/price_drop aggregates, which filter change_type AND a detected_at window.
    `CREATE INDEX IF NOT EXISTS idx_price_history_changetype_detected ON price_history(change_type, detected_at)`,
    // price_floor_incidents: a single, durable log of every time a Shopify price was found
    // BELOW the Aosom floor and corrected, across all 5 correction paths (import,
    // price-audit, price-reconcile, the daily sync push, and the manual force-push script).
    // Exists because 842-375V00CG's below-floor window could only be reconstructed by
    // cross-referencing price_history (90-day retention) and sync_logs (7-day retention),
    // each with a different shape and neither recording *why* the write happened. This
    // table is intentionally NOT purged — it's the answer to "how often does this happen,
    // since when", and at a few rows a day it will never be a storage concern.
    `CREATE TABLE IF NOT EXISTS price_floor_incidents (
      id INTEGER PRIMARY KEY AUTOINCREMENT, sku TEXT NOT NULL,
      old_price REAL NOT NULL, new_price REAL NOT NULL, source TEXT NOT NULL,
      detected_at INTEGER DEFAULT (strftime('%s','now'))
    )`,
    `CREATE INDEX IF NOT EXISTS idx_price_floor_incidents_sku ON price_floor_incidents(sku)`,
    `CREATE INDEX IF NOT EXISTS idx_price_floor_incidents_detected_at ON price_floor_incidents(detected_at)`,
    `CREATE TABLE IF NOT EXISTS facebook_drafts (
      id INTEGER PRIMARY KEY AUTOINCREMENT, sku TEXT NOT NULL, trigger_type TEXT NOT NULL,
      language TEXT NOT NULL, post_text TEXT NOT NULL, image_path TEXT, image_url TEXT,
      image_urls TEXT, video_url TEXT, reels_video_url TEXT,
      old_price REAL, new_price REAL, status TEXT DEFAULT 'draft', scheduled_at INTEGER,
      published_at INTEGER, facebook_post_id TEXT,
      post_text_en TEXT, channels TEXT,
      created_at INTEGER DEFAULT (strftime('%s','now')),
      FOREIGN KEY (sku) REFERENCES products(sku)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_facebook_drafts_sku ON facebook_drafts(sku)`,
    `CREATE INDEX IF NOT EXISTS idx_facebook_drafts_status ON facebook_drafts(status)`,
    // Composite (status, created_at): the drafts review list (getDraftsForReview) filters by
    // status and ORDER BY created_at DESC, and the dashboard stale-draft scan filters
    // status IN (...) AND created_at < ?. A (status, trigger_type) index does NOT help — the
    // planner only seeks status then post-filters trigger_type (verified via EXPLAIN QUERY PLAN);
    // created_at as the 2nd key serves both the range filter and the sort.
    `CREATE INDEX IF NOT EXISTS idx_facebook_drafts_status_created ON facebook_drafts(status, created_at)`,
    // Migrations for tables created before multi-channel columns existed (no-op if already present)
    `CREATE TABLE IF NOT EXISTS social_autopost_counter (
      day TEXT PRIMARY KEY, count INTEGER NOT NULL DEFAULT 0
    )`,
    // Per-ISO-week count of blog articles auto-published, for the weekly cap. Keyed by
    // isoWeekKey() ('YYYY-Www'); old weeks just sit dormant (negligible row count).
    `CREATE TABLE IF NOT EXISTS blog_publish_counter (
      week TEXT PRIMARY KEY, count INTEGER NOT NULL DEFAULT 0
    )`,
    // blog_posts: one row per article the blog pipeline generated, so the /blog dashboard
    // can show what ran — and walk the article through review — without round-tripping to
    // the Shopify Admin API. Distinct from blog_publish_counter (a bare weekly cap tally)
    // and from cron_runs (one row per cron invocation, not per article). `status`:
    // 'draft' = created in Shopify but not live, 'approved' = an operator cleared it for
    // publishing (dashboard-only state — Shopify still holds an unpublished article),
    // 'published' = live on Shopify (auto-publish gate passed, or published from /blog),
    // 'failed' = generation threw before an article existed (shopify_article_id stays NULL).
    // approved_at / published_at are unix seconds, stamped by the /blog approve + publish
    // actions (published_at is also stamped for auto-published rows).
    `CREATE TABLE IF NOT EXISTS blog_posts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      lang TEXT NOT NULL DEFAULT 'fr' CHECK (lang IN ('fr', 'en')),
      status TEXT NOT NULL CHECK (status IN ('draft', 'approved', 'published', 'failed')),
      shopify_article_id TEXT,
      approved_at INTEGER,
      published_at INTEGER,
      created_at INTEGER NOT NULL DEFAULT (strftime('%s','now'))
    )`,
    `CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL, title TEXT NOT NULL,
      message TEXT NOT NULL, read INTEGER DEFAULT 0,
      created_at INTEGER DEFAULT (strftime('%s','now'))
    )`,
    `CREATE INDEX IF NOT EXISTS idx_notifications_read ON notifications(read)`,
    `CREATE INDEX IF NOT EXISTS idx_notifications_created_at ON notifications(created_at)`,
    `CREATE TABLE IF NOT EXISTS product_type_counts (
      type TEXT PRIMARY KEY, count INTEGER NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS collection_mappings (
      aosom_category TEXT NOT NULL,
      collection_role TEXT NOT NULL DEFAULT 'sub' CHECK(collection_role IN ('main', 'sub')),
      shopify_collection_id TEXT NOT NULL,
      shopify_collection_title TEXT NOT NULL,
      updated_at INTEGER DEFAULT (strftime('%s','now')),
      PRIMARY KEY (aosom_category, collection_role)
    )`,
    /* Weekly composite trend score (see lib/trend-score.ts). `entity_type` is
       'product' (entity_id = sku) or 'collection' (entity_id = Shopify
       collection id). `metadata` is JSON holding the score components plus the
       display fields the storefront tiles need (handle, title, cover SKU), so
       serving a tile is one indexed read with no recomputation. */
    `CREATE TABLE IF NOT EXISTS trend_scores (
      entity_type TEXT NOT NULL CHECK(entity_type IN ('product', 'collection')),
      entity_id TEXT NOT NULL,
      score REAL NOT NULL,
      computed_at INTEGER NOT NULL,
      metadata TEXT,
      PRIMARY KEY (entity_type, entity_id)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_trend_scores_rank ON trend_scores(entity_type, score DESC)`,
    `CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY, value TEXT NOT NULL,
      updated_at INTEGER DEFAULT (strftime('%s','now'))
    )`,
    `CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'admin' CHECK(role IN ('admin', 'reviewer')),
      created_at INTEGER DEFAULT (strftime('%s','now')),
      last_login_at INTEGER
    )`,
    /* content_type: 'education' | 'inspiration' | 'engagement' | 'seasonal'
       Constraint enforced at application layer — SQLite ALTER TABLE cannot add CHECK constraints */
    `CREATE TABLE IF NOT EXISTS content_templates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT NOT NULL UNIQUE,
      content_type TEXT NOT NULL,
      display_name_fr TEXT NOT NULL,
      display_name_en TEXT NOT NULL,
      prompt_pattern_fr TEXT NOT NULL,
      prompt_pattern_en TEXT NOT NULL,
      image_strategy TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      frequency_per_month INTEGER NOT NULL DEFAULT 2,
      scopes TEXT NOT NULL DEFAULT '[]',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE INDEX IF NOT EXISTS idx_content_templates_slug ON content_templates(slug)`,
    `CREATE INDEX IF NOT EXISTS idx_content_templates_type ON content_templates(content_type)`,
    `CREATE TABLE IF NOT EXISTS content_generation_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      template_slug TEXT NOT NULL,
      draft_id INTEGER,
      language TEXT NOT NULL,
      category_filter TEXT,
      success INTEGER NOT NULL,
      error_message TEXT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    // Single-row cache for the pre-fetched Aosom CSV blob. CHECK(id=1) enforces singleton.
    `CREATE TABLE IF NOT EXISTS csv_blob_cache (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      blob_url TEXT NOT NULL,
      blob_key TEXT NOT NULL,
      csv_size_bytes INTEGER NOT NULL,
      fetched_at TEXT NOT NULL DEFAULT (datetime('now')),
      upload_duration_ms INTEGER NOT NULL DEFAULT 0,
      download_duration_ms INTEGER NOT NULL DEFAULT 0
    )`,
    // ─── Hook Pool (v0.1.20) ─────────────────────────────────────────────
    `CREATE TABLE IF NOT EXISTS content_hook_categories (
      id INTEGER PRIMARY KEY,
      name_fr TEXT NOT NULL,
      name_en TEXT NOT NULL,
      description TEXT
    )`,
    `CREATE TABLE IF NOT EXISTS content_hooks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category_id INTEGER NOT NULL REFERENCES content_hook_categories(id),
      language TEXT NOT NULL CHECK(language IN ('FR', 'EN')),
      text TEXT NOT NULL,
      -- JSON array of scope strings this hook applies to (e.g. ["universal"] or ["outdoor_patio","mobilier_indoor"])
      product_scopes TEXT NOT NULL DEFAULT '["universal"]',
      mode TEXT NOT NULL DEFAULT 'pool' CHECK(mode IN ('pool', 'generative_seeded')),
      used_count INTEGER NOT NULL DEFAULT 0,
      last_used_at INTEGER
    )`,
    `CREATE INDEX IF NOT EXISTS idx_content_hooks_category ON content_hooks(category_id)`,
    `CREATE INDEX IF NOT EXISTS idx_content_hooks_lang ON content_hooks(language)`,
    `CREATE INDEX IF NOT EXISTS idx_content_hooks_used ON content_hooks(used_count, last_used_at)`,
    // UNIQUE prevents double-seeding on concurrent cold starts
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_content_hooks_lang_text ON content_hooks(language, text)`,
    `CREATE TABLE IF NOT EXISTS hook_usage_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      hook_id INTEGER NOT NULL REFERENCES content_hooks(id),
      draft_id INTEGER REFERENCES facebook_drafts(id),
      used_at INTEGER NOT NULL DEFAULT (strftime('%s','now'))
    )`,
    `CREATE INDEX IF NOT EXISTS idx_hook_usage_hook ON hook_usage_history(hook_id)`,
    `CREATE INDEX IF NOT EXISTS idx_hook_usage_at ON hook_usage_history(used_at DESC)`,
  ];

  // Batch all schema + legacy table creation in a single round trip
  const legacyStatements = [
    `CREATE TABLE IF NOT EXISTS sync_runs (
      id TEXT PRIMARY KEY, started_at TEXT NOT NULL, completed_at TEXT,
      status TEXT NOT NULL DEFAULT 'running',
      total_products INTEGER DEFAULT 0, created INTEGER DEFAULT 0,
      updated INTEGER DEFAULT 0, archived INTEGER DEFAULT 0,
      errors INTEGER DEFAULT 0, error_messages TEXT DEFAULT '[]'
    )`,
    `CREATE TABLE IF NOT EXISTS sync_logs (
      id TEXT PRIMARY KEY, sync_run_id TEXT NOT NULL, timestamp TEXT NOT NULL,
      shopify_product_id TEXT, sku TEXT NOT NULL, action TEXT NOT NULL,
      field TEXT NOT NULL, old_value TEXT, new_value TEXT
    )`,
    `CREATE TABLE IF NOT EXISTS import_jobs (
      id TEXT PRIMARY KEY, group_key TEXT UNIQUE NOT NULL, product_data TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending', content TEXT, shopify_id TEXT,
      error TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    )`,
    // video_jobs: queue of product/lifestyle/promo video generations. The generation
    // engines (ffmpeg/kling/creatomate) land in a follow-up PR; this table backs the
    // dashboard "Vidéos" UI skeleton. created_at/updated_at are unix seconds.
    `CREATE TABLE IF NOT EXISTS video_jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      engine TEXT NOT NULL,
      content_type TEXT NOT NULL,
      product_skus TEXT,
      locale TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      video_url TEXT,
      video_path TEXT,
      error_message TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )`,
    // video_demand_gen: durable index of the rendered+uploaded Demand Gen video
    // assets (blob_url is the Vercel Blob source). One row per (sku, ratio,
    // duration). meta_video_id / youtube_video_id + *_status are filled later by
    // the ad-push jobs (Meta advideos file_url ingest, YouTube upload for Google
    // Demand Gen). created_at/updated_at are unix seconds. See scripts/load-demand-gen-db.mjs.
    `CREATE TABLE IF NOT EXISTS video_demand_gen (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sku TEXT NOT NULL,
      shopify_product_id TEXT,
      title_fr TEXT,
      ratio TEXT NOT NULL,
      duration_sec INTEGER NOT NULL,
      blob_path TEXT NOT NULL,
      blob_url TEXT NOT NULL,
      bytes INTEGER,
      meta_video_id TEXT,
      meta_status TEXT,
      youtube_video_id TEXT,
      youtube_status TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      UNIQUE(sku, ratio, duration_sec)
    )`,
    // Covering index for the remix selector (Module F): filters by ratio +
    // non-null blob_url, joins/returns sku + duration_sec.
    `CREATE INDEX IF NOT EXISTS idx_vdg_ratio_blob ON video_demand_gen(ratio, blob_url, sku, duration_sec)`,
    // gbp_posts: weekly Google Business Profile local-post pipeline. status starts at
    // 'pending_review' always (the first real publish needs explicit human confirmation
    // regardless of GBP_AUTO_PUBLISH — see gbp-post-generator.ts), then moves to
    // 'published' | 'rejected' | 'failed'. judge_score/reasons are the Claude quality-gate
    // verdict (mirrors blog-auto-publish.ts's scoreArticle), kept even for rejected posts
    // so a rejection can be audited without re-running the judge.
    `CREATE TABLE IF NOT EXISTS gbp_posts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sku TEXT NOT NULL,
      product_type TEXT,
      signal_type TEXT NOT NULL,
      summary_fr TEXT NOT NULL,
      cta_url TEXT NOT NULL,
      image_url TEXT,
      velocity_score REAL NOT NULL DEFAULT 0,
      price_drop_score REAL NOT NULL DEFAULT 0,
      judge_score INTEGER,
      judge_reasons TEXT,
      status TEXT NOT NULL DEFAULT 'pending_review' CHECK (status IN ('pending_review','approved','published','rejected','failed')),
      gbp_post_name TEXT,
      error_message TEXT,
      created_at INTEGER NOT NULL DEFAULT (strftime('%s','now')),
      published_at INTEGER,
      FOREIGN KEY (sku) REFERENCES products(sku)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_gbp_posts_status_created ON gbp_posts(status, created_at)`,
    // guide_pages: tracks pSEO subcategory guide pages generated against
    // collection_mappings(role='sub'). Every row is either a real Shopify blog article
    // created as a draft (published:false, via createBlogArticle — see
    // subcategory-guide-generator.ts) or a 'skipped_empty' record for a subcategory that
    // failed the data-sufficiency check (no in-stock products / can't form a comparison) —
    // logged instead of ever creating a hollow page. One row per (aosom_category) generation
    // attempt; a subcategory can be regenerated later (new row), the old one stays for history.
    `CREATE TABLE IF NOT EXISTS guide_pages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      aosom_category TEXT NOT NULL,
      shopify_collection_id TEXT NOT NULL,
      shopify_collection_title TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('pending_review','skipped_empty')),
      skip_reason TEXT,
      shopify_article_id TEXT,
      shopify_blog_id INTEGER,
      shopify_handle TEXT,
      title TEXT,
      min_price REAL,
      max_price REAL,
      in_stock_count INTEGER,
      created_at INTEGER NOT NULL DEFAULT (strftime('%s','now'))
    )`,
    `CREATE INDEX IF NOT EXISTS idx_guide_pages_category ON guide_pages(aosom_category)`,
    `CREATE TABLE IF NOT EXISTS price_alerts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL,
      sku TEXT NOT NULL,
      shopify_product_id TEXT,
      price_at_signup REAL NOT NULL,
      created_at INTEGER NOT NULL,
      notified_at INTEGER,
      confirmed INTEGER DEFAULT 0,
      confirm_token TEXT,
      token_expires_at INTEGER,
      UNIQUE(email, sku)
    )`,
    // back_in_stock_waitlist: storefront "notify me when back in stock" signups.
    // One row per (email, sku); notified_at stamped once the restock email fires
    // (Job 1 detectChanges → notifyBackInStockWaitlist). Double opt-in (CASL):
    // confirmed=0 until the recipient clicks the emailed token, and only confirmed
    // rows are ever emailed on restock — mirrors price_alerts.
    `CREATE TABLE IF NOT EXISTS back_in_stock_waitlist (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL,
      sku TEXT NOT NULL,
      shopify_product_id TEXT,
      created_at INTEGER DEFAULT (strftime('%s','now')),
      notified_at INTEGER,
      confirmed INTEGER DEFAULT 0,
      confirm_token TEXT,
      token_expires_at INTEGER,
      UNIQUE(email, sku)
    )`,
    // cron_runs: one row per cron invocation (last-run status surfaced on the dashboard).
    // mcp_keys: access keys for the remote MCP endpoint (/api/mcp). Only the SHA-256 hash is stored.
    `CREATE TABLE IF NOT EXISTS mcp_keys (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL, key_hash TEXT NOT NULL UNIQUE, key_hint TEXT NOT NULL,
      created_at INTEGER NOT NULL, last_used_at INTEGER, revoked_at INTEGER
    )`,
    // OAuth 2.1 (authorization code + PKCE) for the remote MCP endpoint — see src/lib/mcp/oauth.ts.
    `CREATE TABLE IF NOT EXISTS oauth_clients (
      client_id TEXT PRIMARY KEY, client_name TEXT NOT NULL, redirect_uris TEXT NOT NULL, created_at INTEGER NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS oauth_grants (
      id INTEGER PRIMARY KEY AUTOINCREMENT, client_id TEXT NOT NULL, client_name TEXT NOT NULL,
      created_at INTEGER NOT NULL, last_used_at INTEGER, revoked_at INTEGER
    )`,
    `CREATE TABLE IF NOT EXISTS oauth_codes (
      code_hash TEXT PRIMARY KEY, grant_id INTEGER NOT NULL, client_id TEXT NOT NULL, redirect_uri TEXT NOT NULL,
      code_challenge TEXT NOT NULL, expires_at INTEGER NOT NULL, used_at INTEGER
    )`,
    `CREATE TABLE IF NOT EXISTS oauth_tokens (
      token_hash TEXT PRIMARY KEY, grant_id INTEGER NOT NULL, kind TEXT NOT NULL, expires_at INTEGER NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS cron_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL, status TEXT NOT NULL, detail TEXT,
      ran_at INTEGER NOT NULL
    )`,
    // feed_syncs: one row per Google/Meta/Pinterest feed fetch (last successful fetch on the dashboard).
    `CREATE TABLE IF NOT EXISTS feed_syncs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      feed_type TEXT NOT NULL, item_count INTEGER, status TEXT NOT NULL, error TEXT,
      fetched_at INTEGER NOT NULL
    )`,
    // daily_llm_budget: Anthropic spend guardrail, split into independent pools so a
    // bulk batch run can never starve the public storefront assistant. One row per
    // (UTC day, pool) — pools are 'assistant' (only /api/assistant), 'batch' (imports,
    // content generation, social), 'maintenance' (operator-launched catalogue vision
    // audits) and 'video' (demand-gen-ext / assembly video QC — isolated
    // from 'batch' for the same reason 'maintenance' was split out). Resets at 00:00 UTC
    // by keying on the date string. Every Claude call asserts its pool's tokens_used <
    // that pool's budget (fail-closed) then adds its usage. (Legacy single-key tables
    // are migrated to this composite key in the migration block below.)
    `CREATE TABLE IF NOT EXISTS daily_llm_budget (
      day TEXT NOT NULL,
      pool TEXT NOT NULL DEFAULT 'batch',
      tokens_used INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (day, pool)
    )`,
    // assistant_rate_limit: one row per accepted /api/assistant message, used for a
    // per-IP SLIDING window. This lives in Turso rather than in the in-memory limiter
    // because the in-memory windows are per Fluid Compute instance and reset on cold
    // start — fine as a burst guard, useless as an hourly quota, which is the limit that
    // actually bounds what one shopper can spend of the assistant token pool.
    // Rows are pruned on every check, so the table stays at roughly (active IPs × 10).
    `CREATE TABLE IF NOT EXISTS assistant_rate_limit (
      ip TEXT NOT NULL,
      ts INTEGER NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS idx_assistant_rl_ip_ts ON assistant_rate_limit(ip, ts)`,
    // Assistant abuse protection (assistant-guard.ts, 2026-10-02). Keyed by a SALTED HASH of
    // the IP, never the raw address. assistant_ip_daily: per visitor per UTC day — tokens
    // spent (daily cap), messages, accumulated abuse score. assistant_blocklist: active and
    // past automatic blocks, liftable from the dashboard (/assistant-guard).
    `CREATE TABLE IF NOT EXISTS assistant_ip_daily (
      day TEXT NOT NULL,
      ip_hash TEXT NOT NULL,
      tokens INTEGER NOT NULL DEFAULT 0,
      messages INTEGER NOT NULL DEFAULT 0,
      abuse_score INTEGER NOT NULL DEFAULT 0,
      last_reasons TEXT,
      PRIMARY KEY (day, ip_hash)
    )`,
    `CREATE TABLE IF NOT EXISTS assistant_blocklist (
      ip_hash TEXT PRIMARY KEY,
      blocked_until INTEGER NOT NULL,
      reason TEXT NOT NULL,
      strikes INTEGER NOT NULL DEFAULT 1,
      sample TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS idx_sync_logs_run ON sync_logs(sync_run_id)`,
    `CREATE INDEX IF NOT EXISTS idx_sync_logs_sku ON sync_logs(sku)`,
    `CREATE INDEX IF NOT EXISTS idx_sync_runs_date ON sync_runs(started_at)`,
    `CREATE INDEX IF NOT EXISTS idx_import_jobs_status ON import_jobs(status)`,
    `CREATE INDEX IF NOT EXISTS idx_video_jobs_status ON video_jobs(status)`,
    `CREATE INDEX IF NOT EXISTS idx_video_jobs_created_at ON video_jobs(created_at DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_price_alerts_sku ON price_alerts(sku)`,
    `CREATE INDEX IF NOT EXISTS idx_price_alerts_pending ON price_alerts(notified_at)`,
    // (sku, notified_at): serves getPendingWaitlist — seek by sku, filter notified_at IS NULL.
    `CREATE INDEX IF NOT EXISTS idx_waitlist_sku_pending ON back_in_stock_waitlist(sku, notified_at)`,
    `CREATE INDEX IF NOT EXISTS idx_cron_runs_name_at ON cron_runs(name, ran_at DESC)`,
    // Reel measurement. publication_queue never stored WHICH post a published row became, so there was nothing to
    // read insights from. queue_post_ids is written by the publisher right after a successful publish (best-effort);
    // reel_insights holds one snapshot per (queue row, platform, UTC day), upserted by /api/cron/reel-insights.
    // Separate tables on purpose: publication_queue is rebuilt by table migrations (CHECK constraints) and must stay untouched.
    `CREATE TABLE IF NOT EXISTS queue_post_ids (
      queue_id INTEGER PRIMARY KEY,
      fb_post_id TEXT, ig_post_id TEXT,
      recorded_at TEXT DEFAULT (datetime('now'))
    )`,
    `CREATE TABLE IF NOT EXISTS reel_insights (
      queue_id INTEGER NOT NULL, platform TEXT NOT NULL, post_id TEXT NOT NULL, day TEXT NOT NULL,
      plays INTEGER, initial_plays INTEGER, avg_watch_ms INTEGER, total_watch_ms INTEGER, social_actions INTEGER,
      collected_at TEXT DEFAULT (datetime('now')),
      PRIMARY KEY (queue_id, platform, day)
    )`,
    // Serves listBlogPosts — the /blog dashboard reads newest-first, nothing else.
    `CREATE INDEX IF NOT EXISTS idx_blog_posts_created ON blog_posts(created_at DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_feed_syncs_type_at ON feed_syncs(feed_type, fetched_at DESC)`,
    // publication_queue: unified scheduling queue for social posts, Shopify product
    // drafts, and blog articles. scheduled_at/created_at/published_at are SQLite
    // datetime() TEXT ('YYYY-MM-DD HH:MM:SS' UTC) — distinct from facebook_drafts which
    // uses unix-seconds integers. payload is the JSON-stringified content the consumer
    // cron publishes for the slot. CHECK constraints reject typo'd enum values that would
    // otherwise make a row invisible to every status-filtered query.
    `CREATE TABLE IF NOT EXISTS publication_queue (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      content_type TEXT NOT NULL CHECK (content_type IN ('social', 'draft', 'blog', 'video', 'sequential_ad')),
      content_id TEXT NOT NULL,      -- ID of the source draft/post
      platform TEXT NOT NULL CHECK (platform IN ('facebook', 'instagram', 'both', 'shopify_blog')),
      payload TEXT NOT NULL,         -- JSON-stringified content
      scheduled_at TEXT NOT NULL,    -- SQLite datetime TEXT of the slot (UTC)
      -- 'draft': generated content awaiting operator approval (NOT drained by the
      -- publisher, which selects status='pending'). Approval flips draft → pending.
      status TEXT DEFAULT 'pending' CHECK (status IN ('pending', 'publishing', 'published', 'failed', 'cancelled', 'draft')),
      error TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      published_at TEXT,
      metadata TEXT                  -- JSON {style, campaign} for sequential_ad rows (nullable)
    )`,
    // Composite (status, scheduled_at): serves the consumer cron's "due pending items,
    // oldest slot first" scan (getNextPending) — seek by status then order by scheduled_at.
    `CREATE INDEX IF NOT EXISTS idx_publication_queue_status_scheduled ON publication_queue(status, scheduled_at)`,
    // Partial UNIQUE (platform, scheduled_at) over ACTIVE rows only: enforces "one active
    // item per platform per slot" as a hard integrity backstop, so the read-compute-insert
    // in /api/queue/add can't silently double-book a slot under concurrent requests. failed/
    // cancelled rows drop out of the index, freeing their slot for rebooking.
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_publication_queue_active_slot ON publication_queue(platform, scheduled_at) WHERE status IN ('pending', 'publishing', 'published')`,
    // Serves getQueueRowsForContent — the draft-list page's per-item "what will happen to
    // this post" lookup, batched by content_type + content_id.
    `CREATE INDEX IF NOT EXISTS idx_publication_queue_content ON publication_queue(content_type, content_id)`,

    // ── Vision image classification cache ────────────────────────────────────
    // One row per PHOTO (not per URL). The key is the Aosom hash stem, which survives
    // both Shopify's `_<uuid>` ingest suffix and the `_1024x1024` resize transform, so the
    // SAME picture reached through the Aosom CDN (products.image1..7) and through
    // cdn.shopify.com resolves to ONE cached verdict — see imageUrlStem() in
    // image-compliance-audit.ts. This is what makes a catalog-wide audit affordable and
    // re-runnable: a second pass over 1,730 products costs ~0 Claude calls.
    `CREATE TABLE IF NOT EXISTS image_classifications (
      url_stem TEXT PRIMARY KEY,     -- Aosom hash stem, lowercased (CDN-agnostic photo id)
      compliant INTEGER NOT NULL,    -- 1 = clean pos-1 candidate (no marketing overlay)
      reason TEXT,                   -- one-sentence model rationale
      model TEXT,                    -- model id that produced the verdict
      sample_url TEXT,               -- one URL this stem was seen at (for the report)
      confidence REAL,               -- model self-reported 0..1; NULL = not reported (legacy)
      created_at INTEGER DEFAULT (strftime('%s','now'))
    )`,
    `CREATE INDEX IF NOT EXISTS idx_image_classifications_compliant ON image_classifications(compliant)`,

    // ── Ad photo style cache (lifestyle vs studio) ───────────────────────────
    // One row per PHOTO, keyed like image_classifications (imageUrlStem). Pixel heuristic
    // only (src/lib/image-style.ts), zero tokens. Filled by /api/cron/image-styles; read by
    // the Meta feeds so catalog ads only ever show lifestyle photos (Mat, 2026-10-30).
    `CREATE TABLE IF NOT EXISTS image_styles (
      url_stem TEXT PRIMARY KEY,
      style TEXT NOT NULL,           -- 'lifestyle' | 'studio'
      sample_url TEXT,
      created_at INTEGER DEFAULT (strftime('%s','now'))
    )`,

    // ── pos-1 image review queue (operator approval) ─────────────────────────
    // Populated by the sync's image-compliance pass when it finds a pos-1 image carrying a
    // marketing/measurement overlay AND a clean alternative in the same image set. NOTHING
    // is written to Shopify until a human approves the row in /images. Rows with no clean
    // alternative are NOT queued (nothing better to offer) — they are logged instead.
    `CREATE TABLE IF NOT EXISTS image_review_queue (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      shopify_product_id TEXT NOT NULL,
      sku TEXT NOT NULL,
      name TEXT,
      current_url TEXT NOT NULL,          -- pos-1 image judged non-compliant
      current_reason TEXT,
      proposed_image_id TEXT,             -- Shopify image id to promote (NULL = feed-only, needs upload)
      proposed_url TEXT NOT NULL,
      proposed_position INTEGER,          -- its position in the gallery at scan time
      proposed_reason TEXT,
      source TEXT NOT NULL DEFAULT 'shopify' CHECK (source IN ('shopify', 'feed')),
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'applied', 'failed')),
      error TEXT,
      created_at INTEGER DEFAULT (strftime('%s','now')),
      decided_at INTEGER
    )`,
    `CREATE INDEX IF NOT EXISTS idx_image_review_queue_status ON image_review_queue(status, created_at)`,
    // One OPEN review per product: re-running the audit must update the existing row rather
    // than stack duplicates for the same product. Decided rows drop out and keep the history.
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_image_review_queue_open ON image_review_queue(shopify_product_id) WHERE status IN ('pending', 'approved')`,
    // Costway supplier catalogue — deliberately a SEPARATE table from `products` (Aosom):
    // the two feeds never mix, and nothing in the Aosom sync/stock/stale jobs reads it.
    // One row per variant (Variant SKU); item_no groups a product's variants. Written only
    // by src/lib/costway/sync.ts. content_hash covers the heavy text/image fields so the
    // daily sync rewrites a full row only when its content changed; stock/price changes go
    // through a light UPDATE. removed_at is set when a SKU leaves the feed (never deleted).
    `CREATE TABLE IF NOT EXISTS costway_products (
      sku TEXT PRIMARY KEY,
      item_no TEXT NOT NULL,
      handle TEXT,
      title TEXT NOT NULL,
      body_html TEXT,
      category TEXT,
      top_category TEXT,
      product_type TEXT,
      color TEXT,
      product_url TEXT,
      images TEXT NOT NULL DEFAULT '[]',
      in_stock INTEGER NOT NULL DEFAULT 0,
      qty INTEGER NOT NULL DEFAULT 0,
      us_qty INTEGER,
      ca_qty INTEGER,
      price REAL,
      price_drop REAL,
      compare_at_price REAL,
      promo_tag TEXT,
      content_hash TEXT NOT NULL,
      first_seen_at INTEGER DEFAULT (strftime('%s','now')),
      updated_at INTEGER,
      removed_at INTEGER,
      shopify_product_id TEXT,
      internal_sku TEXT,
      imported_at INTEGER,
      shopify_handle TEXT,
      import_batch TEXT,
      sell_price REAL,
      import_status TEXT
    )`,
    `CREATE INDEX IF NOT EXISTS idx_costway_products_item_no ON costway_products(item_no)`,
    `CREATE INDEX IF NOT EXISTS idx_costway_products_top_category ON costway_products(top_category)`,
    // One row per Costway SKU whose stock moved between two daily syncs (2026-10-17). A drop is a
    // proxy for what sells at Costway, the same way price_history stock_change is for Aosom.
    `CREATE TABLE IF NOT EXISTS costway_stock_history (
      sku TEXT NOT NULL,
      item_no TEXT,
      old_qty INTEGER,
      new_qty INTEGER,
      old_ca_qty INTEGER,
      new_ca_qty INTEGER,
      detected_at INTEGER NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS idx_costway_stock_history_at ON costway_stock_history(detected_at)`,
    // PDP "Complétez la pièce" suggestions (assistant mode=complementary), cached per product
    // so the LLM runs once per product per TTL instead of on every product-page view
    // (~1,100 calls/day burned the whole assistant pool by ~20:30 Montréal). See
    // src/lib/assistant-complementary-cache.ts.
    `CREATE TABLE IF NOT EXISTS assistant_complementary_cache (
      cache_key TEXT PRIMARY KEY,
      payload TEXT NOT NULL,
      created_at INTEGER NOT NULL DEFAULT (strftime('%s','now'))
    )`,
    // Storefront assistant first-question answers (chips + identical opening questions), 1 h TTL.
    // See src/lib/assistant-answer-cache.ts.
    `CREATE TABLE IF NOT EXISTS assistant_answer_cache (
      cache_key TEXT PRIMARY KEY,
      payload TEXT NOT NULL,
      created_at INTEGER NOT NULL DEFAULT (strftime('%s','now'))
    )`,
    // "Studio Ameublo": mascot test videos for review only. Never published — nothing reads
    // this table into publication_queue. See scripts/ameublo-test-series.mts.
    `CREATE TABLE IF NOT EXISTS ameublo_test_videos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      series TEXT NOT NULL,
      sku TEXT,
      campaign TEXT,
      label TEXT,
      video_url TEXT NOT NULL,
      source_queue_id INTEGER,
      verdict TEXT CHECK (verdict IN ('ok','bad')),
      note TEXT,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`,
    // Roue de bienvenue: one spin per normalized email. The row is reserved BEFORE the Shopify code exists
    // (code NULL), so two concurrent spins for one email cannot both create a code. See welcome-wheel.ts.
    `CREATE TABLE IF NOT EXISTS wheel_spins (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email_key TEXT NOT NULL UNIQUE,
      email TEXT NOT NULL,
      prize_key TEXT NOT NULL,
      code TEXT,
      discount_id TEXT,
      expires_at INTEGER,
      ip_hash TEXT,
      locale TEXT,
      created_at INTEGER NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS idx_wheel_spins_ip ON wheel_spins(ip_hash, created_at)`,
    // Offre de remerciement (thank-you page): eligible add-on variants, rebuilt nightly by /api/cron/merci-catalog.
    // Rows of one build share `gen`; readers take the generation named by settings `merci_catalog_gen`, so a
    // half-written rebuild is never read. See src/lib/post-purchase/.
    `CREATE TABLE IF NOT EXISTS merci_candidates (
      gen INTEGER NOT NULL,
      variant_id TEXT NOT NULL,
      product_id TEXT NOT NULL,
      sku TEXT NOT NULL,
      source TEXT NOT NULL CHECK (source IN ('aosom', 'costway')),
      handle TEXT NOT NULL,
      title TEXT NOT NULL,
      type TEXT NOT NULL,
      colour TEXT,
      price REAL NOT NULL,
      compare_at REAL,
      cost REAL NOT NULL,
      image_url TEXT NOT NULL,
      pct INTEGER NOT NULL,
      PRIMARY KEY (gen, variant_id)
    )`,
    // One row per order that reached the thank-you page offer. Reserved ('pending') before any Shopify code exists so
    // two concurrent requests cannot both create codes; expires_at is fixed once, so the timer never resets. `claim`
    // is the reserving request's random token: only that request may finish or release the row.
    `CREATE TABLE IF NOT EXISTS post_purchase_offers (
      order_id TEXT PRIMARY KEY,
      order_name TEXT,
      status TEXT NOT NULL CHECK (status IN ('pending', 'ready', 'none')),
      claim TEXT,
      offers TEXT,
      expires_at INTEGER,
      created_at INTEGER NOT NULL
    )`,
    // Programme de parrainage: one row per enrolled customer (scripts/referral-launch.mts). Their personal MERCI10-
    // code, their AMI- code to give a friend, and how many referrer credits they earned (max 5). Phone and address
    // are kept only as salted hashes (Loi 25), for the self-referral check. See src/lib/referral/.
    `CREATE TABLE IF NOT EXISTS referrals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      customer_id TEXT UNIQUE,
      email_key TEXT NOT NULL UNIQUE,
      email TEXT NOT NULL,
      lang TEXT NOT NULL CHECK (lang IN ('fr', 'en')),
      personal_code TEXT,
      personal_discount_id TEXT,
      personal_expires_at INTEGER,
      friend_code TEXT UNIQUE,
      friend_discount_id TEXT,
      friend_expires_at INTEGER,
      credits INTEGER NOT NULL DEFAULT 0,
      phone_hashes TEXT,
      address_hashes TEXT,
      source TEXT,
      klaviyo_synced INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    )`,
    // One row per friend order carrying an AMI- code, written ONCE: 'pending' is reserved under a random claim before
    // any Shopify code exists (an hourly double-fire cannot credit twice), then 'credited' / 'rejected' (+ reason),
    // and later 'revoked' when the friend was refunded before the referrer used the credit.
    `CREATE TABLE IF NOT EXISTS referral_uses (
      order_id TEXT PRIMARY KEY,
      order_name TEXT,
      friend_code TEXT NOT NULL,
      referral_id INTEGER,
      verdict TEXT NOT NULL CHECK (verdict IN ('pending', 'credited', 'rejected', 'revoked')),
      reason TEXT,
      claim TEXT,
      credit_code TEXT,
      credit_discount_id TEXT,
      credit_expires_at INTEGER,
      notified INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS idx_referral_uses_referral ON referral_uses(referral_id, verdict)`,
    // "Bientôt" teasers (Vois-le chez toi, Ameublo décorateur): anonymous interest events, no PII. visitor_hash is
    // a hash of a random id the browser keeps, so unique visitors can be counted. See src/lib/teaser.ts.
    // source = where the shopper met the teaser ("pdp" photo pill, "sheet" link inside it, "chat" assistant button),
    // so two entry points never blend into one funnel. One row per (feature, event, source, visitor).
    `CREATE TABLE IF NOT EXISTS teaser_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      feature TEXT NOT NULL,
      event TEXT NOT NULL,
      source TEXT NOT NULL,
      visitor_hash TEXT NOT NULL,
      handle TEXT,
      locale TEXT,
      created_at INTEGER NOT NULL,
      UNIQUE (feature, event, source, visitor_hash)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_teaser_events_feature ON teaser_events(feature, event, created_at)`,
    // "M'avertir au lancement": one row per (feature, email), used for ONE launch notice, never for newsletters, and
    // to be deleted once that notice is sent. consent_text keeps the exact wording the shopper agreed to (CASL proof).
    `CREATE TABLE IF NOT EXISTS teaser_signups (
      feature TEXT NOT NULL,
      email_key TEXT NOT NULL,
      email TEXT NOT NULL,
      source TEXT NOT NULL,
      consent_text TEXT NOT NULL,
      locale TEXT,
      handle TEXT,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (feature, email_key)
    )`,
    // AI room visualiser / decorator calls once switched on: per-IP daily cap (ip_hash), never the photo itself.
    `CREATE TABLE IF NOT EXISTS visualiser_uses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL,
      ip_hash TEXT NOT NULL,
      handle TEXT,
      ok INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS idx_visualiser_uses_ip ON visualiser_uses(ip_hash, created_at)`,
    // Own email engine (Resend, src/lib/email/): addresses never to mail again (unsubscribe, hard bounce, spam
    // complaint). email = trimmed lower-case address. The first reason recorded is kept.
    `CREATE TABLE IF NOT EXISTS email_suppressions (
      email TEXT PRIMARY KEY,
      reason TEXT NOT NULL,
      source TEXT NOT NULL,
      detail TEXT,
      created_at INTEGER NOT NULL,
      in_klaviyo INTEGER NOT NULL DEFAULT 0
    )`,
    // One row per email the engine tried to send. idem_key (flow + step + trigger) makes a second send of the same
    // email impossible, even from two overlapping cron runs. status: sending → sent | failed | skipped, then the
    // Resend webhook moves sent → delivered → opened → clicked (or bounced / complained).
    // First visit vs return (src/lib/visitor-tracking.ts): one row per (visitor, visit number). visitor_hash is a hash
    // of a random browser id, no PII and no IP. pre = the id existed before counting began (its visit 1 is not its
    // first). atc / checkout = that visit added to the cart / headed to checkout.
    `CREATE TABLE IF NOT EXISTS visitor_sessions (
      visitor_hash TEXT NOT NULL,
      visit_n INTEGER NOT NULL,
      pre INTEGER NOT NULL DEFAULT 0,
      first_seen INTEGER,
      gap_days REAL,
      host TEXT,
      landing TEXT,
      referrer TEXT,
      utm_source TEXT,
      fbclid INTEGER NOT NULL DEFAULT 0,
      country TEXT,
      device TEXT,
      atc INTEGER NOT NULL DEFAULT 0,
      checkout INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (visitor_hash, visit_n)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_visitor_sessions_created ON visitor_sessions(created_at)`,
    `CREATE TABLE IF NOT EXISTS email_sends (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      idem_key TEXT NOT NULL UNIQUE,
      email TEXT NOT NULL,
      flow TEXT NOT NULL,
      kind TEXT NOT NULL,
      status TEXT NOT NULL,
      resend_id TEXT,
      error TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS idx_email_sends_resend ON email_sends(resend_id)`,
    `CREATE INDEX IF NOT EXISTS idx_email_sends_flow ON email_sends(flow, created_at)`,
    // Free email (Resend, src/lib/email/outbox.ts): emails waiting for room under Resend's free daily cap (100/day).
    // payload = the OutgoingEmail JSON, sent as-is. idem_key is the same key email_sends uses, so a queued email can
    // never go out twice. Drained by /api/cron/email-flows, highest priority (0) first.
    `CREATE TABLE IF NOT EXISTS email_outbox (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      idem_key TEXT NOT NULL UNIQUE,
      priority INTEGER NOT NULL,
      not_before INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      payload TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'skipped', 'failed', 'expired')),
      attempts INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS idx_email_outbox_due ON email_outbox(status, priority, not_before)`,
    // Marketing consent collected by OUR forms (the wheel today), kept here so it no longer needs a Klaviyo profile
    // (settings email_provider = "resend"). email = trimmed lower-case. 'unsubscribed' is never turned back by a form.
    // in_shopify: 0 = not pushed to the Shopify customer, 1 = pushed, 2 = Shopify refused it for good.
    `CREATE TABLE IF NOT EXISTS email_consents (
      email TEXT PRIMARY KEY,
      status TEXT NOT NULL CHECK (status IN ('subscribed', 'unsubscribed')),
      source TEXT NOT NULL,
      locale TEXT,
      in_shopify INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )`,
  ];

  const allStatements = [...schemaStatements, ...legacyStatements];
  await runBatch("schema+legacy DDL", allStatements.map(sql => ({ sql, args: [] })));

  // publication_queue.content_type CHECK migration: ('social','draft','blog') → +'video'.
  // SQLite can't ALTER a CHECK, so rebuild the table when the live DDL still lacks 'video'.
  // Guarded on the stored table SQL → runs at most once, and is a no-op on fresh DBs (whose
  // CREATE already includes 'video'). runBatch is transactional, so the swap is atomic.
  const pqDef = await db.execute(
    `SELECT sql FROM sqlite_master WHERE type='table' AND name='publication_queue'`,
  );
  const pqSql = pqDef.rows[0] ? String((pqDef.rows[0] as unknown as Record<string, unknown>).sql ?? "") : "";
  if (pqSql && !pqSql.includes("'video'")) {
    await runBatch("publication_queue content_type CHECK +video", [
      // Drop any leftover scratch table from a crashed prior attempt so the rebuild is re-runnable.
      { sql: `DROP TABLE IF EXISTS publication_queue_new`, args: [] },
      { sql: `CREATE TABLE publication_queue_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        content_type TEXT NOT NULL CHECK (content_type IN ('social', 'draft', 'blog', 'video')),
        content_id TEXT NOT NULL,
        platform TEXT NOT NULL CHECK (platform IN ('facebook', 'instagram', 'both', 'shopify_blog')),
        payload TEXT NOT NULL,
        scheduled_at TEXT NOT NULL,
        status TEXT DEFAULT 'pending' CHECK (status IN ('pending', 'publishing', 'published', 'failed', 'cancelled', 'draft')),
        error TEXT,
        created_at TEXT DEFAULT (datetime('now')),
        published_at TEXT
      )`, args: [] },
      { sql: `INSERT INTO publication_queue_new (id, content_type, content_id, platform, payload, scheduled_at, status, error, created_at, published_at)
              SELECT id, content_type, content_id, platform, payload, scheduled_at, status, error, created_at, published_at FROM publication_queue`, args: [] },
      { sql: `DROP TABLE publication_queue`, args: [] },
      { sql: `ALTER TABLE publication_queue_new RENAME TO publication_queue`, args: [] },
      // Indexes were dropped with the old table — recreate both on the rebuilt one.
      { sql: `CREATE INDEX IF NOT EXISTS idx_publication_queue_status_scheduled ON publication_queue(status, scheduled_at)`, args: [] },
      { sql: `CREATE UNIQUE INDEX IF NOT EXISTS idx_publication_queue_active_slot ON publication_queue(platform, scheduled_at) WHERE status IN ('pending', 'publishing', 'published')`, args: [] },
    ]);
  }

  // publication_queue.status CHECK migration: add 'draft' (generated videos await
  // operator approval before becoming 'pending'). Same rebuild pattern as +video.
  // Guard on the STATUS check signature "'cancelled', 'draft'" specifically — the
  // content_type CHECK already contains the literal 'draft', so a bare
  // includes("'draft'") would false-positive and skip the migration.
  const pqDef2 = await db.execute(
    `SELECT sql FROM sqlite_master WHERE type='table' AND name='publication_queue'`,
  );
  const pqSql2 = pqDef2.rows[0] ? String((pqDef2.rows[0] as unknown as Record<string, unknown>).sql ?? "") : "";
  if (pqSql2 && !pqSql2.includes("'cancelled', 'draft'")) {
    await runBatch("publication_queue status CHECK +draft", [
      { sql: `DROP TABLE IF EXISTS publication_queue_new`, args: [] },
      { sql: `CREATE TABLE publication_queue_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        content_type TEXT NOT NULL CHECK (content_type IN ('social', 'draft', 'blog', 'video')),
        content_id TEXT NOT NULL,
        platform TEXT NOT NULL CHECK (platform IN ('facebook', 'instagram', 'both', 'shopify_blog')),
        payload TEXT NOT NULL,
        scheduled_at TEXT NOT NULL,
        status TEXT DEFAULT 'pending' CHECK (status IN ('pending', 'publishing', 'published', 'failed', 'cancelled', 'draft')),
        error TEXT,
        created_at TEXT DEFAULT (datetime('now')),
        published_at TEXT
      )`, args: [] },
      { sql: `INSERT INTO publication_queue_new (id, content_type, content_id, platform, payload, scheduled_at, status, error, created_at, published_at)
              SELECT id, content_type, content_id, platform, payload, scheduled_at, status, error, created_at, published_at FROM publication_queue`, args: [] },
      { sql: `DROP TABLE publication_queue`, args: [] },
      { sql: `ALTER TABLE publication_queue_new RENAME TO publication_queue`, args: [] },
      { sql: `CREATE INDEX IF NOT EXISTS idx_publication_queue_status_scheduled ON publication_queue(status, scheduled_at)`, args: [] },
      { sql: `CREATE UNIQUE INDEX IF NOT EXISTS idx_publication_queue_active_slot ON publication_queue(platform, scheduled_at) WHERE status IN ('pending', 'publishing', 'published')`, args: [] },
    ]);
  }

  // publication_queue: add `metadata` (JSON {style, campaign}) as a plain nullable column.
  // No CHECK to rebuild, so a guarded ALTER ADD COLUMN suffices. Runs BEFORE the CHECK
  // rebuild below so that rebuild's INSERT…SELECT can carry the column through.
  const pqInfo = await db.execute(`PRAGMA table_info(publication_queue)`);
  const pqCols = new Set(pqInfo.rows.map((r) => String((r as unknown as Record<string, unknown>).name)));
  if (!pqCols.has("metadata")) {
    await runBatch("publication_queue add metadata", [
      { sql: `ALTER TABLE publication_queue ADD COLUMN metadata TEXT`, args: [] },
    ]);
  }

  // ameublo_test_videos: classification + publication link (v0.5.107). A video is a candidate
  // for the Reels queue only once the operator approves it from /ameublo (queue_id then points
  // at its publication_queue row). Older rows (Série 1, old-music renders) keep these NULL.
  const avInfo = await db.execute(`PRAGMA table_info(ameublo_test_videos)`);
  const avCols = new Set(avInfo.rows.map((r) => String((r as unknown as Record<string, unknown>).name)));
  for (const [col, ddl] of [
    ["style", "TEXT"], ["lang", "TEXT"], ["caption", "TEXT"], ["skus", "TEXT"], ["prices", "TEXT"],
    ["music", "TEXT"], ["queue_id", "INTEGER"], ["qa_verdict", "TEXT"], ["qa_notes", "TEXT"],
  ] as const) {
    if (!avCols.has(col)) {
      await runBatch(`ameublo_test_videos add ${col}`, [{ sql: `ALTER TABLE ameublo_test_videos ADD COLUMN ${col} ${ddl}`, args: [] }]);
    }
  }

  // email_suppressions.in_klaviyo (0 = to push, 1 = in Klaviyo, 2 = Klaviyo refused it for good): added after the
  // table's first version, so a DB created by an early preview gets it here.
  const esInfo = await db.execute(`PRAGMA table_info(email_suppressions)`);
  if (!esInfo.rows.some((r) => String((r as unknown as Record<string, unknown>).name) === "in_klaviyo")) {
    await runBatch("email_suppressions add in_klaviyo", [{ sql: `ALTER TABLE email_suppressions ADD COLUMN in_klaviyo INTEGER NOT NULL DEFAULT 0`, args: [] }]);
  }
  // email_suppressions.in_shopify (0 = to push to the Shopify customer, 1 = done or no customer, 2 = refused for good):
  // an unsubscribe from one of OUR emails must also stop Shopify Email campaigns (CASL).
  if (!esInfo.rows.some((r) => String((r as unknown as Record<string, unknown>).name) === "in_shopify")) {
    await runBatch("email_suppressions add in_shopify", [{ sql: `ALTER TABLE email_suppressions ADD COLUMN in_shopify INTEGER NOT NULL DEFAULT 0`, args: [] }]);
  }
  // wheel_spins.consent (1 = box ticked) and email_via ("resend" = the 3 code emails come from our engine, which reads
  // this table; "klaviyo" = a Klaviyo event drives them): one source per spin, never both.
  const wsInfo = await db.execute(`PRAGMA table_info(wheel_spins)`);
  const wsCols = new Set(wsInfo.rows.map((r) => String((r as unknown as Record<string, unknown>).name)));
  for (const [col, ddl] of [["consent", "INTEGER"], ["email_via", "TEXT"]] as const) {
    if (!wsCols.has(col)) await runBatch(`wheel_spins add ${col}`, [{ sql: `ALTER TABLE wheel_spins ADD COLUMN ${col} ${ddl}`, args: [] }]);
  }

  // costway_products.shopify_product_id: the Shopify product a Costway variant was imported as.
  // NULL everywhere today (nothing is imported yet). The Aosom jobs that sweep every Shopify
  // product (fetchAllShopifyProducts, fetchActiveVariantInventory, fetchShopifyVariantsPage) use
  // it to skip Costway products — see getCostwayShopifyProductIds. The index is created HERE,
  // after the guarded ALTER, because on an existing DB the column does not exist yet when the
  // CREATE TABLE batch above runs.
  // MCP permissions (read / analytics / import): scope column on keys and OAuth grants. Existing rows = read only.
  const grantInfo = await db.execute(`PRAGMA table_info(oauth_grants)`);
  if (!grantInfo.rows.some((r) => String((r as unknown as Record<string, unknown>).name) === "key_id")) {
    await runBatch("oauth_grants add key_id", [{ sql: `ALTER TABLE oauth_grants ADD COLUMN key_id INTEGER`, args: [] }]);
  }
  for (const t of ["mcp_keys", "oauth_grants"]) {
    const info = await db.execute(`PRAGMA table_info(${t})`);
    if (!info.rows.some((r) => String((r as unknown as Record<string, unknown>).name) === "scope")) {
      await runBatch(`${t} add scope`, [{ sql: `ALTER TABLE ${t} ADD COLUMN scope TEXT NOT NULL DEFAULT 'read'`, args: [] }]);
    }
  }

  const cwInfo = await db.execute(`PRAGMA table_info(costway_products)`);
  const cwCols = new Set(cwInfo.rows.map((r) => String((r as unknown as Record<string, unknown>).name)));
  if (!cwCols.has("shopify_product_id")) {
    await runBatch("costway_products add shopify_product_id", [
      { sql: `ALTER TABLE costway_products ADD COLUMN shopify_product_id TEXT`, args: [] },
    ]);
  }
  await runBatch("costway_products shopify_product_id index", [
    { sql: `CREATE INDEX IF NOT EXISTS idx_costway_products_shopify_id ON costway_products(shopify_product_id)`, args: [] },
  ]);

  // costway_products.internal_sku: the opaque Ameublo SKU a Costway variant is sold under. The
  // supplier SKU ("02956471_CB10061BK") and its numeric item number must never reach Shopify, a
  // feed or an ad — see src/lib/costway/identity.ts. Assigned lazily at import time (not for all
  // ~22k rows), so it is NULL until a variant is imported. UNIQUE (partial: NULLs allowed) so two
  // variants can never share one, whatever race produced them.
  if (!cwCols.has("internal_sku")) {
    await runBatch("costway_products add internal_sku", [
      { sql: `ALTER TABLE costway_products ADD COLUMN internal_sku TEXT`, args: [] },
    ]);
  }
  await runBatch("costway_products internal_sku unique index", [
    {
      sql: `CREATE UNIQUE INDEX IF NOT EXISTS idx_costway_products_internal_sku ON costway_products(internal_sku) WHERE internal_sku IS NOT NULL`,
      args: [],
    },
  ]);

  // Import tracking (Mat, 2026-10-03: "une façon de bien les différencier dans aosom-sync pour faire
  // un suivi"). Written by src/lib/costway/importer.ts when a variant is imported to Shopify:
  //   imported_at     unix seconds of the Shopify product creation
  //   shopify_handle  our public handle for it (never the supplier's)
  //   import_batch    the batch label ("pilot-1"…) so a lot can be reviewed / rolled back together
  //   sell_price      the price we put on Shopify (CSV price, minus the Drop-Price adjustment)
  //   import_status   'draft' | 'active' | 'archived' — mirrors the Shopify product status
  // All NULL until imported; nothing in the Aosom pipeline reads them.
  for (const col of [["imported_at", "INTEGER"], ["shopify_handle", "TEXT"], ["import_batch", "TEXT"], ["sell_price", "REAL"], ["import_status", "TEXT"]] as const) {
    if (!cwCols.has(col[0])) {
      await runBatch(`costway_products add ${col[0]}`, [
        { sql: `ALTER TABLE costway_products ADD COLUMN ${col[0]} ${col[1]}`, args: [] },
      ]);
    }
  }
  await runBatch("costway_products import_batch index", [
    { sql: `CREATE INDEX IF NOT EXISTS idx_costway_products_import_batch ON costway_products(import_batch)`, args: [] },
  ]);

  // `claimed_at`: when claimQueueItem flipped this row to 'publishing' (unix seconds).
  //
  // This exists ONLY so the reaper can tell a stranded row from one being published right
  // now. Without it the only available timestamps are scheduled_at and created_at, and
  // reaping on either would resurrect an in-flight item — a duplicate post on Facebook or
  // Instagram, which is far worse than the stranded row we are fixing.
  //
  // Existing 'publishing' rows are stamped with "now" rather than left NULL, so they become
  // eligible one stale-window from this deploy instead of being reaped instantly next to a
  // publish that might still be running.
  if (!pqCols.has("claimed_at")) {
    await runBatch("publication_queue add claimed_at", [
      { sql: `ALTER TABLE publication_queue ADD COLUMN claimed_at INTEGER`, args: [] },
      {
        sql: `UPDATE publication_queue SET claimed_at = strftime('%s','now') WHERE status = 'publishing' AND claimed_at IS NULL`,
        args: [],
      },
    ]);
  }

  // daily_llm_budget: split the single global counter into per-pool counters
  // (assistant vs batch) so a bulk batch run can never exhaust the assistant's
  // reservation. Migrate the legacy (day PRIMARY KEY) table to a composite
  // (day, pool) key, assigning ALL pre-split usage to the 'batch' pool — the
  // 'assistant' pool therefore starts fresh, so the public assistant recovers
  // immediately on deploy instead of waiting for the 00:00 UTC reset. SQLite can't
  // ALTER a PRIMARY KEY, so this is a guarded table rebuild.
  const llmInfo = await db.execute(`PRAGMA table_info(daily_llm_budget)`);
  const llmCols = new Set(llmInfo.rows.map((r) => String((r as unknown as Record<string, unknown>).name)));
  if (!llmCols.has("pool")) {
    await runBatch("daily_llm_budget split into (day,pool)", [
      { sql: `DROP TABLE IF EXISTS daily_llm_budget_new`, args: [] },
      { sql: `CREATE TABLE daily_llm_budget_new (
        day TEXT NOT NULL,
        pool TEXT NOT NULL DEFAULT 'batch',
        tokens_used INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (day, pool)
      )`, args: [] },
      { sql: `INSERT INTO daily_llm_budget_new (day, pool, tokens_used)
              SELECT day, 'batch', tokens_used FROM daily_llm_budget`, args: [] },
      { sql: `DROP TABLE daily_llm_budget`, args: [] },
      { sql: `ALTER TABLE daily_llm_budget_new RENAME TO daily_llm_budget`, args: [] },
    ]);
  }

  // publication_queue.content_type CHECK migration: (…,'video') → +'sequential_ad'. Same guarded
  // table-rebuild pattern as +video / +draft above. Carries metadata AND claimed_at through the
  // copy — claimed_at is added by the guarded ALTER above, which runs earlier in ensureSchema,
  // so on a truly fresh DB it already exists by the time this migration fires and must survive
  // the rebuild (a `:memory:` test DB replays every migration in order on first use, unlike
  // prod where this migration ran once, historically, before claimed_at existed).
  const pqDef3 = await db.execute(
    `SELECT sql FROM sqlite_master WHERE type='table' AND name='publication_queue'`,
  );
  const pqSql3 = pqDef3.rows[0] ? String((pqDef3.rows[0] as unknown as Record<string, unknown>).sql ?? "") : "";
  if (pqSql3 && !pqSql3.includes("'sequential_ad'")) {
    await runBatch("publication_queue content_type CHECK +sequential_ad", [
      { sql: `DROP TABLE IF EXISTS publication_queue_new`, args: [] },
      { sql: `CREATE TABLE publication_queue_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        content_type TEXT NOT NULL CHECK (content_type IN ('social', 'draft', 'blog', 'video', 'sequential_ad')),
        content_id TEXT NOT NULL,
        platform TEXT NOT NULL CHECK (platform IN ('facebook', 'instagram', 'both', 'shopify_blog')),
        payload TEXT NOT NULL,
        scheduled_at TEXT NOT NULL,
        status TEXT DEFAULT 'pending' CHECK (status IN ('pending', 'publishing', 'published', 'failed', 'cancelled', 'draft')),
        error TEXT,
        created_at TEXT DEFAULT (datetime('now')),
        published_at TEXT,
        metadata TEXT,
        claimed_at INTEGER
      )`, args: [] },
      { sql: `INSERT INTO publication_queue_new (id, content_type, content_id, platform, payload, scheduled_at, status, error, created_at, published_at, metadata, claimed_at)
              SELECT id, content_type, content_id, platform, payload, scheduled_at, status, error, created_at, published_at, metadata, claimed_at FROM publication_queue`, args: [] },
      { sql: `DROP TABLE publication_queue`, args: [] },
      { sql: `ALTER TABLE publication_queue_new RENAME TO publication_queue`, args: [] },
      { sql: `CREATE INDEX IF NOT EXISTS idx_publication_queue_status_scheduled ON publication_queue(status, scheduled_at)`, args: [] },
      { sql: `CREATE UNIQUE INDEX IF NOT EXISTS idx_publication_queue_active_slot ON publication_queue(platform, scheduled_at) WHERE status IN ('pending', 'publishing', 'published')`, args: [] },
    ]);
  }

  // publication_queue.content_type CHECK migration: +'demand_gen_ext','before_after','assembly'
  // ('before_after' stays allowed by the CHECK only so this historical migration is a no-op on
  // existing DBs — the format itself was removed 2026-10-01, nothing writes it any more.)
  // (content-scale chantier, Étape 3-5). Same guarded table-rebuild pattern as +sequential_ad
  // above (including carrying claimed_at through — see that migration's comment). The active-
  // slot unique index stays (platform, scheduled_at) — UNCHANGED, matching every prior
  // content_type addition: slot uniqueness is platform-wide across ALL content types, not per-
  // type. getOccupiedQueueSlots(platform, contentType) only scopes the QUERY that searches for
  // a free slot to offer; it does not partition the DB constraint itself, so two different
  // content types can still collide on the exact same slot — same as sequential_ad vs. video
  // today — and callers handle that via QueueSlotTakenError + retry (see the approve routes),
  // not via a wider index.
  const pqDef4 = await db.execute(
    `SELECT sql FROM sqlite_master WHERE type='table' AND name='publication_queue'`,
  );
  const pqSql4 = pqDef4.rows[0] ? String((pqDef4.rows[0] as unknown as Record<string, unknown>).sql ?? "") : "";
  if (pqSql4 && !pqSql4.includes("'demand_gen_ext'")) {
    await runBatch("publication_queue content_type CHECK +demand_gen_ext,before_after,assembly", [
      { sql: `DROP TABLE IF EXISTS publication_queue_new`, args: [] },
      { sql: `CREATE TABLE publication_queue_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        content_type TEXT NOT NULL CHECK (content_type IN ('social', 'draft', 'blog', 'video', 'sequential_ad', 'demand_gen_ext', 'before_after', 'assembly')),
        content_id TEXT NOT NULL,
        platform TEXT NOT NULL CHECK (platform IN ('facebook', 'instagram', 'both', 'shopify_blog')),
        payload TEXT NOT NULL,
        scheduled_at TEXT NOT NULL,
        status TEXT DEFAULT 'pending' CHECK (status IN ('pending', 'publishing', 'published', 'failed', 'cancelled', 'draft')),
        error TEXT,
        created_at TEXT DEFAULT (datetime('now')),
        published_at TEXT,
        metadata TEXT,
        claimed_at INTEGER
      )`, args: [] },
      { sql: `INSERT INTO publication_queue_new (id, content_type, content_id, platform, payload, scheduled_at, status, error, created_at, published_at, metadata, claimed_at)
              SELECT id, content_type, content_id, platform, payload, scheduled_at, status, error, created_at, published_at, metadata, claimed_at FROM publication_queue`, args: [] },
      { sql: `DROP TABLE publication_queue`, args: [] },
      { sql: `ALTER TABLE publication_queue_new RENAME TO publication_queue`, args: [] },
      { sql: `CREATE INDEX IF NOT EXISTS idx_publication_queue_status_scheduled ON publication_queue(status, scheduled_at)`, args: [] },
      { sql: `CREATE UNIQUE INDEX IF NOT EXISTS idx_publication_queue_active_slot ON publication_queue(platform, scheduled_at) WHERE status IN ('pending', 'publishing', 'published')`, args: [] },
    ]);
  }

  // publication_queue: +content_type 'guide' / +platform 'shopify_guide' — the pSEO guide
  // review dashboard's "Approuver" now enqueues a real scheduled slot (deferred publish)
  // instead of calling publishBlogArticle immediately (see /api/guides/[id]/approve). Same
  // guarded rebuild pattern as every prior CHECK addition. MUST carry `claimed_at` (added by
  // the guarded ALTER above, which runs earlier in ensureSchema) through the copy — omitting
  // it here would silently wipe the reaper's stranded-claim timestamps on a DB that still
  // needed this migration.
  const pqDef5 = await db.execute(
    `SELECT sql FROM sqlite_master WHERE type='table' AND name='publication_queue'`,
  );
  const pqSql5 = pqDef5.rows[0] ? String((pqDef5.rows[0] as unknown as Record<string, unknown>).sql ?? "") : "";
  if (pqSql5 && !pqSql5.includes("'guide'")) {
    await runBatch("publication_queue content_type CHECK +guide, platform CHECK +shopify_guide", [
      { sql: `DROP TABLE IF EXISTS publication_queue_new`, args: [] },
      { sql: `CREATE TABLE publication_queue_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        content_type TEXT NOT NULL CHECK (content_type IN ('social', 'draft', 'blog', 'video', 'sequential_ad', 'demand_gen_ext', 'before_after', 'assembly', 'guide')),
        content_id TEXT NOT NULL,
        platform TEXT NOT NULL CHECK (platform IN ('facebook', 'instagram', 'both', 'shopify_blog', 'shopify_guide')),
        payload TEXT NOT NULL,
        scheduled_at TEXT NOT NULL,
        status TEXT DEFAULT 'pending' CHECK (status IN ('pending', 'publishing', 'published', 'failed', 'cancelled', 'draft')),
        error TEXT,
        created_at TEXT DEFAULT (datetime('now')),
        published_at TEXT,
        metadata TEXT,
        claimed_at INTEGER
      )`, args: [] },
      { sql: `INSERT INTO publication_queue_new (id, content_type, content_id, platform, payload, scheduled_at, status, error, created_at, published_at, metadata, claimed_at)
              SELECT id, content_type, content_id, platform, payload, scheduled_at, status, error, created_at, published_at, metadata, claimed_at FROM publication_queue`, args: [] },
      { sql: `DROP TABLE publication_queue`, args: [] },
      { sql: `ALTER TABLE publication_queue_new RENAME TO publication_queue`, args: [] },
      { sql: `CREATE INDEX IF NOT EXISTS idx_publication_queue_status_scheduled ON publication_queue(status, scheduled_at)`, args: [] },
      { sql: `CREATE UNIQUE INDEX IF NOT EXISTS idx_publication_queue_active_slot ON publication_queue(platform, scheduled_at) WHERE status IN ('pending', 'publishing', 'published')`, args: [] },
      { sql: `CREATE INDEX IF NOT EXISTS idx_publication_queue_content ON publication_queue(content_type, content_id)`, args: [] },
    ]);
  }

  // blog_posts: add approved_at / published_at, then widen the status CHECK with 'approved'
  // (the /blog dashboard's draft → approved → published flow). The ALTERs run FIRST so the
  // CHECK rebuild's INSERT…SELECT can carry both columns through — same ordering rule as
  // publication_queue's `metadata` above. Fresh DBs get everything from CREATE TABLE, so
  // both guards no-op there.
  const bpInfo = await db.execute(`PRAGMA table_info(blog_posts)`);
  const bpCols = new Set(bpInfo.rows.map((r) => String((r as unknown as Record<string, unknown>).name)));
  const bpAlters: string[] = [];
  if (!bpCols.has("approved_at")) bpAlters.push(`ALTER TABLE blog_posts ADD COLUMN approved_at INTEGER`);
  if (!bpCols.has("published_at")) bpAlters.push(`ALTER TABLE blog_posts ADD COLUMN published_at INTEGER`);
  if (bpAlters.length > 0) {
    await runBatch("blog_posts add approved_at/published_at", bpAlters.map((sql) => ({ sql, args: [] })));
  }

  const bpDef = await db.execute(
    `SELECT sql FROM sqlite_master WHERE type='table' AND name='blog_posts'`,
  );
  const bpSql = bpDef.rows[0] ? String((bpDef.rows[0] as unknown as Record<string, unknown>).sql ?? "") : "";
  if (bpSql && !bpSql.includes("'approved'")) {
    await runBatch("blog_posts status CHECK +approved", [
      { sql: `DROP TABLE IF EXISTS blog_posts_new`, args: [] },
      { sql: `CREATE TABLE blog_posts_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        lang TEXT NOT NULL DEFAULT 'fr' CHECK (lang IN ('fr', 'en')),
        status TEXT NOT NULL CHECK (status IN ('draft', 'approved', 'published', 'failed')),
        shopify_article_id TEXT,
        approved_at INTEGER,
        published_at INTEGER,
        created_at INTEGER NOT NULL DEFAULT (strftime('%s','now'))
      )`, args: [] },
      { sql: `INSERT INTO blog_posts_new (id, title, lang, status, shopify_article_id, approved_at, published_at, created_at)
              SELECT id, title, lang, status, shopify_article_id, approved_at, published_at, created_at FROM blog_posts`, args: [] },
      { sql: `DROP TABLE blog_posts`, args: [] },
      { sql: `ALTER TABLE blog_posts_new RENAME TO blog_posts`, args: [] },
      { sql: `CREATE INDEX IF NOT EXISTS idx_blog_posts_created ON blog_posts(created_at DESC)`, args: [] },
    ]);
  }

  // Column migrations for facebook_drafts (post_text_en, channels) — SQLite can't IF NOT EXISTS on ALTER
  const info = await db.execute(`PRAGMA table_info(facebook_drafts)`);
  const cols = new Set(info.rows.map((r) => String((r as unknown as Record<string, unknown>).name)));
  const alters: string[] = [];
  if (!cols.has("post_text_en")) alters.push(`ALTER TABLE facebook_drafts ADD COLUMN post_text_en TEXT`);
  if (!cols.has("channels")) alters.push(`ALTER TABLE facebook_drafts ADD COLUMN channels TEXT`);
  if (!cols.has("image_urls")) alters.push(`ALTER TABLE facebook_drafts ADD COLUMN image_urls TEXT`);
  if (!cols.has("video_url")) alters.push(`ALTER TABLE facebook_drafts ADD COLUMN video_url TEXT`);
  // reels_video_url: vertical 9:16 video for Instagram Reels (square video_url stays for Facebook)
  if (!cols.has("reels_video_url")) alters.push(`ALTER TABLE facebook_drafts ADD COLUMN reels_video_url TEXT`);
  // video_path: legacy column kept for existing rows. Rendered clips now live in
  // video_jobs.video_path (served via /api/video-serve/[id]); nothing writes this.
  if (!cols.has("video_path")) alters.push(`ALTER TABLE facebook_drafts ADD COLUMN video_path TEXT`);
  // content_type: distinguishes product posts from informative/entertaining/engagement content
  if (!cols.has("content_type")) alters.push(`ALTER TABLE facebook_drafts ADD COLUMN content_type TEXT NOT NULL DEFAULT 'product'`);
  // hook_id: FK to content_hooks — which hook seeded this draft's caption
  if (!cols.has("hook_id")) alters.push(`ALTER TABLE facebook_drafts ADD COLUMN hook_id INTEGER REFERENCES content_hooks(id)`);
  if (!cols.has("approved_at")) alters.push(`ALTER TABLE facebook_drafts ADD COLUMN approved_at INTEGER`);
  if (!cols.has("reviewed_by")) alters.push(`ALTER TABLE facebook_drafts ADD COLUMN reviewed_by TEXT`);
  if (!cols.has("review_notes")) alters.push(`ALTER TABLE facebook_drafts ADD COLUMN review_notes TEXT`);
  if (!cols.has("publish_error")) alters.push(`ALTER TABLE facebook_drafts ADD COLUMN publish_error TEXT`);
  // Unsplash image + attribution for content_template drafts (no product image of their own)
  if (!cols.has("unsplash_image_url")) alters.push(`ALTER TABLE facebook_drafts ADD COLUMN unsplash_image_url TEXT`);
  if (!cols.has("unsplash_photographer")) alters.push(`ALTER TABLE facebook_drafts ADD COLUMN unsplash_photographer TEXT`);
  if (!cols.has("unsplash_photographer_url")) alters.push(`ALTER TABLE facebook_drafts ADD COLUMN unsplash_photographer_url TEXT`);
  // topic_meta: JSON audit of a "sujet chaud" draft (source headline/url/date, flags, expiry) — shown at approval, re-checked before publish
  if (!cols.has("topic_meta")) alters.push(`ALTER TABLE facebook_drafts ADD COLUMN topic_meta TEXT`);

  // checkpoint_data on sync_runs: stores per-chunk progress for Phase 2 chunked push
  // timing_ms on sync_runs: per-phase duration map written incrementally (survives SIGKILL diagnosis)
  const syncRunsInfo = await db.execute(`PRAGMA table_info(sync_runs)`);
  const syncRunCols = new Set(syncRunsInfo.rows.map((r) => String((r as unknown as Record<string, unknown>).name)));
  if (!syncRunCols.has("checkpoint_data")) {
    alters.push(`ALTER TABLE sync_runs ADD COLUMN checkpoint_data TEXT`);
  }
  if (!syncRunCols.has("timing_ms")) {
    alters.push(`ALTER TABLE sync_runs ADD COLUMN timing_ms TEXT`);
  }
  // shopify_handle on products: storefront handle for /products/{handle} deep links.
  const productsInfo = await db.execute(`PRAGMA table_info(products)`);
  const productCols = new Set(productsInfo.rows.map((r) => String((r as unknown as Record<string, unknown>).name)));
  if (!productCols.has("shopify_handle")) {
    alters.push(`ALTER TABLE products ADD COLUMN shopify_handle TEXT`);
  }
  // sell_price: our computed selling price (sell-price-sync.ts). NULL = not computed; readers fall back to the
  // Aosom price via effectiveSellPrice().
  if (!productCols.has("sell_price")) {
    alters.push(`ALTER TABLE products ADD COLUMN sell_price REAL`);
  }
  // has_discount: precomputed rabais flag (see recomputeHasDiscount). Backfilled once
  // below when the column is first added; refreshed every sync thereafter.
  const hasDiscountColExisted = productCols.has("has_discount");
  if (!hasDiscountColExisted) {
    alters.push(`ALTER TABLE products ADD COLUMN has_discount INTEGER DEFAULT 0`);
  }
  // video_ugc: Aosom customer/UGC reel URL (aosomweb/customer/{CA,US}/{SKU}.mp4), CA-priority.
  // NOT carried by the CSV feed — backfilled by the UGC-probe script. The sync UPSERT
  // (refreshProducts) never lists this column in its DO UPDATE SET, so it survives daily syncs.
  if (!productCols.has("video_ugc")) {
    alters.push(`ALTER TABLE products ADD COLUMN video_ugc TEXT`);
  }
  // image_checked_at: epoch (s) of the last pos-1 image-compliance classification (see
  // image-compliance.ts). NULL = never checked → eligible next sync. refreshProducts
  // resets it to NULL whenever image1 changes so a new pos-1 image is re-classified.
  if (!productCols.has("image_checked_at")) {
    alters.push(`ALTER TABLE products ADD COLUMN image_checked_at INTEGER`);
  }
  // image_gallery_signature: the Shopify gallery's image ids, in position order, joined by
  // ",", as they were at the moment image_checked_at was last stamped. image_checked_at only
  // resets on an image1 (Aosom feed) change — it never notices a Shopify-side-only change
  // (re-ingest minting a new image id, a manual reorder), so a product can sit "checked" while
  // its live pos-1 has silently drifted (regression found 2026-09-17: 13/32 non-compliant
  // pos-1 images were in this state). checkGalleryDrift() (image-compliance-drift.ts) refetches
  // the live gallery for already-checked products and resets image_checked_at (+ this column)
  // to NULL when the signature no longer matches, so the drifted product falls back into the
  // normal daily classification queue.
  if (!productCols.has("image_gallery_signature")) {
    alters.push(`ALTER TABLE products ADD COLUMN image_gallery_signature TEXT`);
  }

  // image_classifications.confidence: the model always reported it, the parser always dropped
  // it. Hybrid mode routes a low-confidence verdict to a human, so it is persisted now. The
  // 3,127 rows cached before this stay NULL — "unknown", which the decision logic must not
  // read as "low", or the entire legacy cache would be treated as suspect.
  const classifInfo = await db.execute(`PRAGMA table_info(image_classifications)`);
  const classifCols = new Set(classifInfo.rows.map((r) => String(rowToObj(r).name)));
  if (!classifCols.has("confidence")) {
    alters.push(`ALTER TABLE image_classifications ADD COLUMN confidence REAL`);
  }

  // price_alerts double opt-in columns (table shipped in #99 without them).
  const priceAlertsInfo = await db.execute(`PRAGMA table_info(price_alerts)`);
  const priceAlertCols = new Set(priceAlertsInfo.rows.map((r) => String((r as unknown as Record<string, unknown>).name)));
  if (!priceAlertCols.has("confirmed")) {
    alters.push(`ALTER TABLE price_alerts ADD COLUMN confirmed INTEGER DEFAULT 0`);
  }
  if (!priceAlertCols.has("confirm_token")) {
    alters.push(`ALTER TABLE price_alerts ADD COLUMN confirm_token TEXT`);
  }
  if (!priceAlertCols.has("token_expires_at")) {
    alters.push(`ALTER TABLE price_alerts ADD COLUMN token_expires_at INTEGER`);
  }

  // guide_pages.status CHECK migration: add 'published' — the review dashboard (guides page)
  // flips a Shopify draft live via publishBlogArticle and needs to record that locally too.
  // Same rebuild-then-guard pattern as publication_queue's CHECK migrations above.
  const gpDef = await db.execute(`SELECT sql FROM sqlite_master WHERE type='table' AND name='guide_pages'`);
  const gpSql = gpDef.rows[0] ? String((gpDef.rows[0] as unknown as Record<string, unknown>).sql ?? "") : "";
  if (gpSql && !gpSql.includes("'published'")) {
    await runBatch("guide_pages status CHECK +published", [
      { sql: `DROP TABLE IF EXISTS guide_pages_new`, args: [] },
      { sql: `CREATE TABLE guide_pages_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        aosom_category TEXT NOT NULL,
        shopify_collection_id TEXT NOT NULL,
        shopify_collection_title TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('pending_review','skipped_empty','published')),
        skip_reason TEXT,
        shopify_article_id TEXT,
        shopify_blog_id INTEGER,
        shopify_handle TEXT,
        title TEXT,
        min_price REAL,
        max_price REAL,
        in_stock_count INTEGER,
        created_at INTEGER NOT NULL DEFAULT (strftime('%s','now'))
      )`, args: [] },
      { sql: `INSERT INTO guide_pages_new (id, aosom_category, shopify_collection_id, shopify_collection_title,
                status, skip_reason, shopify_article_id, shopify_blog_id, shopify_handle, title,
                min_price, max_price, in_stock_count, created_at)
              SELECT id, aosom_category, shopify_collection_id, shopify_collection_title,
                status, skip_reason, shopify_article_id, shopify_blog_id, shopify_handle, title,
                min_price, max_price, in_stock_count, created_at FROM guide_pages`, args: [] },
      { sql: `DROP TABLE guide_pages`, args: [] },
      { sql: `ALTER TABLE guide_pages_new RENAME TO guide_pages`, args: [] },
      { sql: `CREATE INDEX IF NOT EXISTS idx_guide_pages_category ON guide_pages(aosom_category)`, args: [] },
    ]);
  }

  // guide_pages: body_html (so the review dashboard can render the full text without a
  // Shopify round-trip) + the 3-pass quality pipeline's verdicts (fact-check + tone/brand
  // judge, mirroring blog-auto-publish.ts's scoreArticle). Added after the table already
  // shipped once (2026-09-22 pilot), hence a migration rather than just the CREATE TABLE.
  const guidePagesInfo = await db.execute(`PRAGMA table_info(guide_pages)`);
  const guidePagesCols = new Set(guidePagesInfo.rows.map((r) => String((r as unknown as Record<string, unknown>).name)));
  if (!guidePagesCols.has("body_html")) {
    alters.push(`ALTER TABLE guide_pages ADD COLUMN body_html TEXT`);
  }
  if (!guidePagesCols.has("fact_check_score")) {
    alters.push(`ALTER TABLE guide_pages ADD COLUMN fact_check_score INTEGER`);
  }
  if (!guidePagesCols.has("fact_check_issues")) {
    alters.push(`ALTER TABLE guide_pages ADD COLUMN fact_check_issues TEXT`);
  }
  if (!guidePagesCols.has("quality_score")) {
    alters.push(`ALTER TABLE guide_pages ADD COLUMN quality_score INTEGER`);
  }
  if (!guidePagesCols.has("quality_reasons")) {
    alters.push(`ALTER TABLE guide_pages ADD COLUMN quality_reasons TEXT`);
  }
  if (!guidePagesCols.has("overall_status")) {
    alters.push(`ALTER TABLE guide_pages ADD COLUMN overall_status TEXT`);
  }
  // quality_score/fact_check_score_before_retry: the PRE-retry snapshot for a guide that
  // triggered the automatic revision pass (quality_score < RETRY_QUALITY_THRESHOLD). NULL
  // means no retry was attempted; non-NULL means one was, even if it didn't help — the
  // dashboard shows both numbers rather than making a retried-but-still-weak guide look
  // untouched. The main quality_score/fact_check_score columns always hold the FINAL
  // (post-retry, if any) verdict.
  if (!guidePagesCols.has("quality_score_before_retry")) {
    alters.push(`ALTER TABLE guide_pages ADD COLUMN quality_score_before_retry INTEGER`);
  }
  if (!guidePagesCols.has("fact_check_score_before_retry")) {
    alters.push(`ALTER TABLE guide_pages ADD COLUMN fact_check_score_before_retry INTEGER`);
  }
  // scheduled_publish_at: SQLite datetime TEXT ('YYYY-MM-DD HH:MM:SS' UTC), set when an
  // operator approves a guide — mirrors publication_queue.scheduled_at for the linked
  // content_type='guide' row. NULL means not yet approved/scheduled. Deliberately does NOT
  // require a guide_pages.status CHECK change ("scheduled" isn't a new status value): the
  // row stays 'pending_review' with this column populated until the queue publisher actually
  // flips it to 'published', so a CHECK-rebuild (which risks silently dropping a column the
  // rebuild's copy-over forgets) is never needed for this feature.
  if (!guidePagesCols.has("scheduled_publish_at")) {
    alters.push(`ALTER TABLE guide_pages ADD COLUMN scheduled_publish_at TEXT`);
  }

  if (alters.length > 0) {
    await runBatch("column ALTERs", alters.map(sql => ({ sql, args: [] })));
  }

  // has_discount partial index — created HERE, after the ALTER above guarantees the column
  // exists (fresh DBs get it from CREATE TABLE; existing DBs from the ALTER). Creating it in
  // the early schemaStatements batch threw "no such column: has_discount" on the pre-existing
  // production table (column not added yet) and aborted schema init. Idempotent (IF NOT EXISTS).
  await db.execute(`CREATE INDEX IF NOT EXISTS idx_products_has_discount ON products(has_discount) WHERE has_discount = 1`);

  // One-time backfill of products.has_discount when the column was just added. Uses the
  // local `db` (not recomputeHasDiscount → ensureSchema) to avoid awaiting the in-flight
  // schema promise. Refreshed every sync thereafter via recomputeHasDiscount().
  if (!hasDiscountColExisted) {
    await db.execute(`UPDATE products SET has_discount = CASE WHEN ${PRODUCT_HAS_DISCOUNT_SQL} THEN 1 ELSE 0 END`);
  }

  // products_fts migration: add `product_type` to a pre-existing 2-column (sku, name) index
  // (catalog-search-bedframe-gap, 2026-09-17). FTS5 virtual tables can't ALTER their column
  // list, so an old index is dropped — along with its shadow tables — and recreated with the
  // 3-column schema from schemaStatements above (which only ran as a no-op here, since the
  // table already existed). The rebuild-marker check below re-populates it from `products`.
  const ftsSchemaRow = await db.execute(
    `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'products_fts'`
  );
  const ftsSql = ftsSchemaRow.rows.length > 0 ? String(rowToObj(ftsSchemaRow.rows[0]).sql || "") : "";
  const ftsNeedsMigration = ftsSchemaRow.rows.length > 0 && !ftsSql.includes("product_type");
  if (ftsNeedsMigration) {
    await runBatch("products_fts category migration", [
      { sql: `DROP TRIGGER IF EXISTS products_fts_ai`, args: [] },
      { sql: `DROP TRIGGER IF EXISTS products_fts_ad`, args: [] },
      { sql: `DROP TRIGGER IF EXISTS products_fts_au`, args: [] },
      { sql: `DROP TABLE IF EXISTS products_fts`, args: [] },
      {
        sql: `CREATE VIRTUAL TABLE products_fts USING fts5(
          sku, name, product_type, content='products', content_rowid='rowid',
          tokenize='unicode61 remove_diacritics 2'
        )`,
        args: [],
      },
      {
        sql: `CREATE TRIGGER products_fts_ai AFTER INSERT ON products BEGIN
          INSERT INTO products_fts(rowid, sku, name, product_type) VALUES (new.rowid, new.sku, new.name, new.product_type);
        END`,
        args: [],
      },
      {
        sql: `CREATE TRIGGER products_fts_ad AFTER DELETE ON products BEGIN
          INSERT INTO products_fts(products_fts, rowid, sku, name, product_type) VALUES('delete', old.rowid, old.sku, old.name, old.product_type);
        END`,
        args: [],
      },
      {
        sql: `CREATE TRIGGER products_fts_au AFTER UPDATE OF sku, name, product_type ON products BEGIN
          INSERT INTO products_fts(products_fts, rowid, sku, name, product_type) VALUES('delete', old.rowid, old.sku, old.name, old.product_type);
          INSERT INTO products_fts(rowid, sku, name, product_type) VALUES (new.rowid, new.sku, new.name, new.product_type);
        END`,
        args: [],
      },
    ]);
    console.info("[db] products_fts migrated to (sku, name, product_type) for category search");
  }

  // One-time backfill of products_fts. The triggers only cover writes from here on, so an
  // existing catalog (~11,900 rows) sits behind an EMPTY index until this runs, and every
  // search would silently return nothing. 'rebuild' reads the content table and regenerates
  // the inverted index.
  //
  // ⚠️ Do NOT guard this on `SELECT COUNT(*) FROM products_fts`. On an external-content FTS5
  // table that count reads THROUGH to `products`, so it reports the full catalog even when
  // the index holds nothing — the guard would skip the backfill forever and leave search
  // broken. (Verified: fresh index, 2 products, COUNT(*) = 2, MATCH hits = 0.) The shadow
  // table `products_fts_data` is no better: its row count varies with content size, so
  // there is no fixed "empty" threshold.
  //
  // A persisted marker is the one signal that is actually deterministic. Bump the version
  // suffix to force a rebuild on the next boot.
  //
  // Non-fatal by design: getProducts falls back to the LIKE predicate when FTS returns
  // nothing, so a failed rebuild degrades to the old behaviour instead of taking schema
  // init (and with it the whole app) down.
  //
  // v2: bumped by the product_type migration above — the DROP+CREATE leaves a structurally
  // correct but EMPTY index, and the old v1 marker would already be set from the original
  // 2-column backfill, so reusing it would skip this rebuild forever and leave search on an
  // empty index (worse than the pre-migration state).
  const FTS_BUILD_MARKER = "products_fts_built_v2_category";
  try {
    const built = await db.execute({
      sql: `SELECT value FROM settings WHERE key = ?`,
      args: [FTS_BUILD_MARKER],
    });
    if (built.rows.length === 0) {
      await db.execute(`INSERT INTO products_fts(products_fts) VALUES('rebuild')`);
      await db.execute({
        sql: `INSERT INTO settings (key, value) VALUES (?, ?)
              ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
        args: [FTS_BUILD_MARKER, new Date().toISOString()],
      });
      console.info("[db] products_fts rebuilt from products (one-time backfill)");
    }
  } catch (err) {
    console.warn(
      "[db] products_fts backfill failed — catalog search falls back to LIKE:",
      err instanceof Error ? err.message : String(err),
    );
  }

  // Composite indexes for the slideshow content selectors (src/lib/selectors).
  // Created HERE (post-ALTER), like the has_discount index above, because some
  // referenced columns (created_at) may be absent on a pre-existing products
  // table — a CREATE INDEX on a missing column throws and aborts schema init.
  // NOTE: the original spec asked for idx_products_category to include
  // compare_at_price; this schema has NO such column (the rabais signal lives in
  // price_history — see catalog-filters.PRODUCT_HAS_DISCOUNT_SQL), so it is
  // deliberately omitted to keep the index valid.
  const selectorIndexes: string[] = [
    // best-sellers velocity aggregate: SUM(old_qty-new_qty) per sku over a window.
    `CREATE INDEX IF NOT EXISTS idx_ph_velocity ON price_history(sku, detected_at, old_qty, new_qty)`,
    // by-category / price ordering: seek by product_type + imported, range/order on price.
    `CREATE INDEX IF NOT EXISTS idx_products_category ON products(product_type, shopify_product_id, price)`,
    // low-stock: qty range scan over imported products.
    `CREATE INDEX IF NOT EXISTS idx_products_stock ON products(qty, shopify_product_id)`,
  ];
  // created_at may not exist on legacy tables — guard before indexing it.
  if (productCols.has("created_at")) {
    selectorIndexes.push(
      `CREATE INDEX IF NOT EXISTS idx_products_created ON products(created_at, shopify_product_id)`,
    );
  }
  for (const sql of selectorIndexes) {
    await db.execute(sql);
  }

  // content_templates column migration (frequency_per_month + scopes + mode)
  const ctInfo = await db.execute(`PRAGMA table_info(content_templates)`);
  const ctCols = new Set(ctInfo.rows.map((r) => String((r as unknown as Record<string, unknown>).name)));
  const ctAlters: string[] = [];
  if (!ctCols.has("frequency_per_month")) {
    ctAlters.push(`ALTER TABLE content_templates ADD COLUMN frequency_per_month INTEGER NOT NULL DEFAULT 2`);
  }
  if (!ctCols.has("scopes")) {
    ctAlters.push(`ALTER TABLE content_templates ADD COLUMN scopes TEXT NOT NULL DEFAULT '[]'`);
  }
  if (!ctCols.has("mode")) {
    ctAlters.push(`ALTER TABLE content_templates ADD COLUMN mode TEXT NOT NULL DEFAULT 'hook_seeded'`);
  }
  if (ctAlters.length > 0) {
    await runBatch("content_templates ALTERs", ctAlters.map(sql => ({ sql, args: [] })));
  }

  // One-shot: assign mode values + update generative prompts (runs only when mode column is new)
  if (!ctCols.has("mode")) {
    const GENERATIVE_SEEDED_SLUGS = [
      "conseil_deco_piece", "guide_achat_categorie", "astuces_entretien",
      "inspiration_ambiance_maison", "inspiration_vie_outdoor", "inspiration_animaux",
      "inspiration_famille", "saisonnier_outdoor", "saisonnier_indoor",
    ];
    const HOOK_SEEDED_SLUGS = ["sondage_debat", "devine_quizz", "aide_choisir"];
    const GENERATIVE_PROMPT_REPLACEMENTS: { slug: string; replacement: string }[] = [
      { slug: "conseil_deco_piece",
        replacement: "Commence par une accroche percutante que tu génères toi-même — 8-15 mots, évoque un secret de déco, une erreur courante ou une révélation sur l'aménagement intérieur." },
      { slug: "guide_achat_categorie",
        replacement: "Commence par une accroche percutante que tu génères toi-même — 8-15 mots, évoque ce que les gens oublient souvent avant d'acheter en {{category}}. Ton de conseil bienveillant." },
      { slug: "astuces_entretien",
        replacement: "Commence par une accroche percutante que tu génères toi-même — 8-15 mots, évoque un secret de pro ou une erreur d'entretien à éviter. Pratique et utile." },
      { slug: "inspiration_ambiance_maison",
        replacement: "Commence par une accroche évocatrice que tu génères toi-même — 8-15 mots, crée une image mentale ou sensorielle d'un intérieur réussi. Poétique, désirable." },
      { slug: "inspiration_vie_outdoor",
        replacement: "Commence par une accroche évocatrice que tu génères toi-même — 8-15 mots, évoque un moment de vie idéal à l'extérieur en {{season}} au Québec. Vivant et sensoriel." },
      { slug: "inspiration_animaux",
        replacement: "Commence par une accroche évocatrice que tu génères toi-même — 8-15 mots, évoque un moment tendre et reconnaissable avec un animal de compagnie." },
      { slug: "inspiration_famille",
        replacement: "Commence par une accroche évocatrice que tu génères toi-même — 8-15 mots, évoque une scène familière et complice de la vie de famille à la maison." },
      { slug: "saisonnier_outdoor",
        replacement: "Commence par une accroche percutante que tu génères toi-même — 8-15 mots, évoque l'anticipation ou l'émotion propre à {{season}} pour les Québécois dehors." },
      { slug: "saisonnier_indoor",
        replacement: "Commence par une accroche évocatrice que tu génères toi-même — 8-15 mots, évoque l'ambiance saisonnière intérieure au Québec en {{season}}." },
    ];
    await runBatch("content_templates mode seed", [
      ...GENERATIVE_SEEDED_SLUGS.map(slug => ({
        sql: `UPDATE content_templates SET mode = 'generative_seeded' WHERE slug = ?`,
        args: [slug] as import("@libsql/client").InValue[],
      })),
      ...HOOK_SEEDED_SLUGS.map(slug => ({
        sql: `UPDATE content_templates SET mode = 'hook_seeded' WHERE slug = ?`,
        args: [slug] as import("@libsql/client").InValue[],
      })),
      ...GENERATIVE_PROMPT_REPLACEMENTS.map(({ slug, replacement }) => ({
        sql: `UPDATE content_templates SET prompt_pattern_fr = REPLACE(prompt_pattern_fr, 'Commence exactement par cette accroche: {{hook}}', ?) WHERE slug = ?`,
        args: [replacement, slug] as import("@libsql/client").InValue[],
      })),
    ]);
  }

  // Tutoiement v1 — add mandatory tutoiement constraint to 6 inspiration/seasonal templates.
  // Gated on a settings flag so it runs exactly once per database, regardless of mode column state.
  const tutoiementDone = await db.execute(`SELECT value FROM settings WHERE key = 'tutoiement_v1_migrated' LIMIT 1`);
  if (tutoiementDone.rows.length === 0) {
    const TUTOIEMENT_SLUGS = [
      "inspiration_ambiance_maison", "inspiration_vie_outdoor", "inspiration_animaux",
      "inspiration_famille", "saisonnier_outdoor", "saisonnier_indoor",
    ];
    await runBatch("tutoiement v1", [
      ...TUTOIEMENT_SLUGS.map(slug => ({
        sql: `UPDATE content_templates SET prompt_pattern_fr = REPLACE(prompt_pattern_fr, 'Contraintes:', 'Contraintes:' || char(10) || '- Tutoiement OBLIGATOIRE (tu/te/ton) dans tout le post — corps ET CTA. Jamais de vous/votre/vos.') WHERE slug = ?`,
        args: [slug] as import("@libsql/client").InValue[],
      })),
      {
        sql: `UPDATE content_templates SET prompt_pattern_fr = REPLACE(prompt_pattern_fr, 'C''est quoi votre activité préférée en famille à la maison?', 'C''est quoi ton activité préférée en famille à la maison?') WHERE slug = 'inspiration_famille'`,
        args: [] as import("@libsql/client").InValue[],
      },
    ]);
    // Flag written after updates succeed — separate statement so partial batch failure leaves flag unset
    await db.execute(`INSERT OR IGNORE INTO settings (key, value) VALUES ('tutoiement_v1_migrated', '1')`);
  }

  // Idempotent users.role migration — ALTER TABLE ADD COLUMN with a default.
  // Existing rows get 'admin' to preserve backwards compatibility for the
  // original AUTH_PASSWORD-seeded admin user.
  const usersInfo = await db.execute(`PRAGMA table_info(users)`);
  const userCols = new Set(usersInfo.rows.map((r) => String((r as unknown as Record<string, unknown>).name)));
  if (!userCols.has("role")) {
    await db.execute(`ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'admin'`);
  }
  // Backfill image_urls from legacy single image_url, one-shot idempotent.
  if (!cols.has("image_urls")) {
    await db.execute(
      `UPDATE facebook_drafts SET image_urls = json_array(image_url) WHERE image_urls IS NULL AND image_url IS NOT NULL`
    );
  }

  // Default settings — batch insert
  const defaultSettings: [string, string][] = [
    ['social_default_language', 'FR'],
    ['social_post_frequency', '1'],
    ['social_preferred_hour', '13'],
    ['social_price_drop_threshold', '10'],
    ['social_min_days_between_reposts', '30'],
    ['social_hashtags_fr', '#jardinage #patio #mobilierexterieur #canada'],
    ['social_hashtags_en', '#garden #patio #outdoorfurniture #canada'],
    ['social_include_price', 'true'],
    ['social_include_link', 'true'],
    ['social_tone', 'promotional'],
    ['prompt_new_product_fr', 'Tu es un expert en marketing pour une boutique québécoise de meubles et d’articles pour la maison. Rédige un post Facebook engageant pour ce nouveau produit : {product_name}. Prix : {price}$. Ton : enthousiaste et accessible. Maximum 150 mots. Termine avec les hashtags : {hashtags}'],
    ['prompt_new_product_en', 'You are a marketing expert for a Canadian home goods and furniture store. Write an engaging Facebook post for this new product: {product_name}. Price: {price}$. Tone: enthusiastic and approachable. Maximum 150 words. End with hashtags: {hashtags}'],
    ['prompt_price_drop_fr', 'Tu es un expert en marketing promotionnel québécois. Rédige un post Facebook pour annoncer une baisse de prix sur : {product_name}. Ancien prix : {old_price}$. Nouveau prix : {new_price}$. Mets en valeur les économies. Maximum 120 mots. Hashtags : {hashtags}'],
    ['prompt_price_drop_en', 'You are a Canadian promotional marketing expert. Write a Facebook post announcing a price drop on: {product_name}. Old price: {old_price}$. New price: {new_price}$. Highlight the savings. Maximum 120 words. Hashtags: {hashtags}'],
    ['prompt_highlight_fr', 'Tu es un expert en marketing pour une boutique québécoise de meubles et d’articles pour la maison. Rédige un post Facebook pour mettre en valeur ce produit populaire de notre catalogue : {product_name}. Prix : {price}$. Stock disponible : {qty} unités. Maximum 130 mots. Hashtags : {hashtags}'],
    ['prompt_highlight_en', 'You are a marketing expert for a Canadian home goods and furniture store. Write a Facebook post highlighting this popular product from our catalogue: {product_name}. Price: {price}$. Stock: {qty} units available. Maximum 130 words. Hashtags: {hashtags}'],
    ['social_accent_color', '#2563eb'],
    ['social_text_color', '#ffffff'],
    ['social_store_display_name', ''],
    ['social_banner_opacity', '75'],
    ['social_logo_position', 'bottom-right'],
    ['publication_schedule', JSON.stringify(DEFAULT_PUBLICATION_SCHEDULE)],
    ['blog_schedule', JSON.stringify(DEFAULT_BLOG_SCHEDULE)],
  ];

  await runBatch(
    "default settings",
    defaultSettings.map(([key, value]) => ({
      sql: `INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)`,
      args: [key, value],
    })),
  );

  // Migrate content templates to megastore spec (one-shot: detects old slugs by checking for new slug)
  const ctMigrateCheck = await db.execute(
    `SELECT slug FROM content_templates WHERE slug = 'conseil_deco_piece' LIMIT 1`
  );
  if (ctMigrateCheck.rows.length === 0) {
    const { MEGASTORE_TEMPLATES } = await import("@/lib/seed/content-templates-megastore");
    await db.execute("DELETE FROM content_templates");
    await runBatch(
      "megastore templates seed",
      MEGASTORE_TEMPLATES.map((t) => ({
        sql: `INSERT INTO content_templates
              (slug, content_type, display_name_fr, display_name_en,
               prompt_pattern_fr, prompt_pattern_en, image_strategy,
               active, frequency_per_month, scopes, mode)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [
          t.slug, t.content_type, t.display_name_fr, t.display_name_en,
          t.prompt_pattern_fr, t.prompt_pattern_en, t.image_strategy,
          t.active ? 1 : 0, t.frequency_per_month, JSON.stringify(t.scopes), t.mode,
        ],
      })),
    );
  }

  // Idempotent: ensure clickbait templates exist even on already-seeded DBs.
  // The megastore seed above runs once (guarded by the conseil_deco_piece slug),
  // so new templates added later need their own INSERT OR IGNORE pass keyed on
  // the unique slug. Safe to run on every cold start.
  {
    const { CLICKBAIT_TEMPLATES } = await import("@/lib/seed/content-templates-megastore");
    await runBatch(
      "clickbait templates seed",
      CLICKBAIT_TEMPLATES.map((t) => ({
        sql: `INSERT OR IGNORE INTO content_templates
              (slug, content_type, display_name_fr, display_name_en,
               prompt_pattern_fr, prompt_pattern_en, image_strategy,
               active, frequency_per_month, scopes, mode)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [
          t.slug, t.content_type, t.display_name_fr, t.display_name_en,
          t.prompt_pattern_fr, t.prompt_pattern_en, t.image_strategy,
          t.active ? 1 : 0, t.frequency_per_month, JSON.stringify(t.scopes), t.mode,
        ],
      })),
    );
  }

  // Enable WAL and foreign keys for local SQLite
  if (!process.env.TURSO_DATABASE_URL) {
    await db.execute("PRAGMA journal_mode = WAL");
    await db.execute("PRAGMA foreign_keys = ON");
  }

  // Seed hook pool on first run (no-op if already seeded)
  await seedHooksIfEmpty();

  // seasonal_decor hook scope — added when mapProductTypeToScope gained a rule for
  // "Home Furnishings > Holiday & Seasonal" / "> Home Décor" (previously fell through
  // to the mobilier_indoor catch-all, so a Halloween decoration could open with a
  // furniture-shopping hook like "this bedroom collection..."). No existing hook was
  // scoped "seasonal_decor" — without new rows, selectCompatibleHooks("seasonal_decor",
  // ...) only ever matches the generic "universal" hooks (safe, but never seasonal).
  // Gated the same way as tutoiement_v1: a settings flag, so this runs exactly once.
  // Must run AFTER seedHooksIfEmpty() — category_id=5 ("Saisonnier") only exists once
  // content_hook_categories has been seeded, and these rows FK-reference it.
  const seasonalHooksDone = await db.execute(
    `SELECT value FROM settings WHERE key = 'seasonal_decor_hooks_v1_migrated' LIMIT 1`,
  );
  if (seasonalHooksDone.rows.length === 0) {
    const SEASONAL_DECOR_HOOKS: Array<{ language: "FR" | "EN"; text: string; mode: "pool" | "generative_seeded" }> = [
      { language: "FR", text: "Halloween approche. Ta cour n'est pas encore prête.", mode: "pool" },
      { language: "FR", text: "Noël arrive vite. La déco qui manque à ta maison est ici.", mode: "pool" },
      { language: "FR", text: "Une déco saisonnière qui dure, pas du jetable.", mode: "generative_seeded" },
      { language: "FR", text: "Chaque année, la même décoration. Cette année, change ça.", mode: "pool" },
      { language: "EN", text: "Halloween's coming. Your yard isn't ready yet.", mode: "pool" },
      { language: "EN", text: "Christmas comes fast. The decoration your home is missing is here.", mode: "pool" },
      { language: "EN", text: "Seasonal décor that lasts, not something disposable.", mode: "generative_seeded" },
      { language: "EN", text: "Same decoration every year. This year, change that.", mode: "pool" },
    ];
    await runBatch("seasonal_decor hooks v1", [
      ...SEASONAL_DECOR_HOOKS.map(({ language, text, mode }) => ({
        sql: `INSERT OR IGNORE INTO content_hooks (category_id, language, text, product_scopes, mode) VALUES (5, ?, ?, ?, ?)`,
        args: [language, text, JSON.stringify(["seasonal_decor"]), mode] as import("@libsql/client").InValue[],
      })),
    ]);
    await db.execute(`INSERT OR IGNORE INTO settings (key, value) VALUES ('seasonal_decor_hooks_v1_migrated', '1')`);
  }

  // trend_selection_trial_until — 3-week trial (2026-09-18 strategic investigation,
  // Part B Task 8): stock-highlight selection starts favoring trend_scores-ranked SKUs
  // instead of picking uniformly at random. Fixed target date, not "N days from
  // whenever this migration runs" — a fixed date is auditable and doesn't silently
  // shift on a delayed deploy. Fail-safe by construction: once `now` passes this date,
  // getEligibleHighlightCandidatesTrendAware() falls straight back to the untouched
  // pre-trial random behavior (getEligibleHighlightCandidates) — nobody has to flip a
  // switch to turn the trial OFF, only to extend it by moving this date forward.
  const trendTrialDone = await db.execute(
    `SELECT value FROM settings WHERE key = 'trend_selection_trial_v1_migrated' LIMIT 1`,
  );
  if (trendTrialDone.rows.length === 0) {
    await runBatch("trend selection trial v1", [
      { sql: `INSERT OR IGNORE INTO settings (key, value) VALUES ('trend_selection_trial_until', '2026-10-09T00:00:00Z')`, args: [] },
      { sql: `INSERT OR IGNORE INTO settings (key, value) VALUES ('trend_selection_trial_v1_migrated', '1')`, args: [] },
    ]);
  }

  // Prompt templates framed the store as a "boutique québécoise de mobilier extérieur" /
  // "Canadian outdoor furniture store" for EVERY category — bleeding "perfect for your
  // patio" language into posts about bathroom cabinets, Christmas trees, coffee tables,
  // etc. (same root cause as the hook/hashtag scoping bugs above: a bias baked into a
  // single global string instead of following the product). Corrects the two already-
  // persisted templates that carried it, but ONLY if still the exact old default text —
  // an operator's manual edit is left untouched.
  const outdoorBiasDone = await db.execute(
    `SELECT value FROM settings WHERE key = 'outdoor_furniture_bias_v1_migrated' LIMIT 1`,
  );
  if (outdoorBiasDone.rows.length === 0) {
    const OLD_PREFIX_FR = 'Tu es un expert en marketing pour une boutique québécoise de mobilier extérieur.';
    const OLD_PREFIX_EN = 'You are a marketing expert for a Canadian outdoor furniture store.';
    const NEW_PREFIX_FR = 'Tu es un expert en marketing pour une boutique québécoise de meubles et d’articles pour la maison.';
    const NEW_PREFIX_EN = 'You are a marketing expert for a Canadian home goods and furniture store.';
    const OLD_NEW_PRODUCT_FR = `${OLD_PREFIX_FR} Rédige un post Facebook engageant pour ce nouveau produit : {product_name}. Prix : {price}$. Ton : enthousiaste et accessible. Maximum 150 mots. Termine avec les hashtags : {hashtags}`;
    const OLD_NEW_PRODUCT_EN = `${OLD_PREFIX_EN} Write an engaging Facebook post for this new product: {product_name}. Price: {price}$. Tone: enthusiastic and approachable. Maximum 150 words. End with hashtags: {hashtags}`;
    const OLD_HIGHLIGHT_FR = `${OLD_PREFIX_FR} Rédige un post Facebook pour mettre en valeur ce produit populaire de notre catalogue : {product_name}. Prix : {price}$. Stock disponible : {qty} unités. Maximum 130 mots. Hashtags : {hashtags}`;
    const OLD_HIGHLIGHT_EN = `${OLD_PREFIX_EN} Write a Facebook post highlighting this popular product from our catalogue: {product_name}. Price: {price}$. Stock: {qty} units available. Maximum 130 words. Hashtags: {hashtags}`;
    await runBatch("outdoor furniture bias v1", [
      {
        sql: `UPDATE settings SET value = ? WHERE key = 'prompt_new_product_fr' AND value = ?`,
        args: [OLD_NEW_PRODUCT_FR.replace(OLD_PREFIX_FR, NEW_PREFIX_FR), OLD_NEW_PRODUCT_FR],
      },
      {
        sql: `UPDATE settings SET value = ? WHERE key = 'prompt_new_product_en' AND value = ?`,
        args: [OLD_NEW_PRODUCT_EN.replace(OLD_PREFIX_EN, NEW_PREFIX_EN), OLD_NEW_PRODUCT_EN],
      },
      {
        sql: `UPDATE settings SET value = ? WHERE key = 'prompt_highlight_fr' AND value = ?`,
        args: [OLD_HIGHLIGHT_FR.replace(OLD_PREFIX_FR, NEW_PREFIX_FR), OLD_HIGHLIGHT_FR],
      },
      {
        sql: `UPDATE settings SET value = ? WHERE key = 'prompt_highlight_en' AND value = ?`,
        args: [OLD_HIGHLIGHT_EN.replace(OLD_PREFIX_EN, NEW_PREFIX_EN), OLD_HIGHLIGHT_EN],
      },
    ]);
    await db.execute(`INSERT OR IGNORE INTO settings (key, value) VALUES ('outdoor_furniture_bias_v1_migrated', '1')`);
  }
}

/** Ensure schema is initialized before any query */
export async function ensureSchema(): Promise<Client> {
  await initSchema();
  return getDb();
}

// ─── Products (replaces catalog_snapshots) ───────────────────────────

export interface ProductRow {
  sku: string;
  name: string;
  price: number;
  qty: number;
  color: string;
  size: string;
  product_type: string;
  image1: string;
  image2: string;
  image3: string;
  image4: string;
  image5: string;
  image6: string;
  image7: string;
  video: string;
  description: string;
  short_description: string;
  material: string;
  gtin: string;
  weight: number;
  out_of_stock_expected: string;
  estimated_arrival: string;
  shopify_product_id: string | null;
  shopify_variant_id: string | null;
  shopify_handle: string | null;
  last_seen_at: number;
  last_posted_at: number | null;
  created_at: number;
  /** old_price of the most recent price change (price_drop/price_increase) for this SKU,
   * or null if the SKU never changed price. The catalog UI compares it against `price` to
   * render the ▼/▲ movement badge. Only populated by getProducts (catalog browse). */
  prev_price?: number | null;
}

function rowToProduct(row: Row): ProductRow {
  const o = rowToObj(row);
  return {
    sku: (o.sku as string) || "",
    name: (o.name as string) || "",
    price: Number(o.price) || 0,
    qty: Number(o.qty) || 0,
    color: (o.color as string) || "",
    size: (o.size as string) || "",
    product_type: (o.product_type as string) || "",
    image1: (o.image1 as string) || "",
    image2: (o.image2 as string) || "",
    image3: (o.image3 as string) || "",
    image4: (o.image4 as string) || "",
    image5: (o.image5 as string) || "",
    image6: (o.image6 as string) || "",
    image7: (o.image7 as string) || "",
    video: (o.video as string) || "",
    description: (o.description as string) || "",
    short_description: (o.short_description as string) || "",
    material: (o.material as string) || "",
    gtin: (o.gtin as string) || "",
    weight: Number(o.weight) || 0,
    out_of_stock_expected: (o.out_of_stock_expected as string) || "",
    estimated_arrival: (o.estimated_arrival as string) || "",
    shopify_product_id: (o.shopify_product_id as string) || null,
    shopify_variant_id: (o.shopify_variant_id as string) || null,
    shopify_handle: (o.shopify_handle as string) || null,
    last_seen_at: Number(o.last_seen_at) || 0,
    last_posted_at: o.last_posted_at != null ? Number(o.last_posted_at) : null,
    created_at: Number(o.created_at) || 0,
    prev_price: o.prev_price != null ? Number(o.prev_price) : null,
  };
}

export async function refreshProducts(products: Omit<ProductRow, "shopify_product_id" | "shopify_variant_id" | "shopify_handle" | "last_posted_at" | "created_at">[]): Promise<void> {
  const db = await ensureSchema();
  const now = Math.floor(Date.now() / 1000);
  const stmts = products.map((p) => ({
    sql: `INSERT INTO products (sku, name, price, qty, color, size, product_type,
      image1, image2, image3, image4, image5, image6, image7, video,
      description, short_description, material, gtin, weight,
      out_of_stock_expected, estimated_arrival, last_seen_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(sku) DO UPDATE SET
      name=excluded.name, price=excluded.price, qty=excluded.qty,
      color=excluded.color, size=excluded.size, product_type=excluded.product_type,
      image1=excluded.image1, image2=excluded.image2, image3=excluded.image3,
      image4=excluded.image4, image5=excluded.image5, image6=excluded.image6,
      image7=excluded.image7, video=excluded.video,
      description=excluded.description, short_description=excluded.short_description,
      material=excluded.material, gtin=excluded.gtin, weight=excluded.weight,
      out_of_stock_expected=excluded.out_of_stock_expected,
      estimated_arrival=excluded.estimated_arrival, last_seen_at=excluded.last_seen_at,
      image_checked_at=CASE WHEN excluded.image1 IS NOT products.image1 THEN NULL ELSE products.image_checked_at END`,
    args: [
      p.sku, p.name, p.price, p.qty, p.color, p.size, p.product_type,
      p.image1, p.image2, p.image3, p.image4, p.image5, p.image6, p.image7,
      p.video, p.description, p.short_description, p.material, p.gtin, p.weight,
      p.out_of_stock_expected, p.estimated_arrival, now,
    ],
  }));

  // Bench 26 avril: batch_size=1000 is 4× faster than 100 on Turso
  // (super-linear efficiency from internal SQLite transaction grouping)
  // Turso HTTP API cap: ~8MB/request. At ~427KB/100 rows (bench 25 avril),
  // 1000 rows ≈ 4.27MB — within limit. Reduce if descriptions grow significantly.
  const BATCH_SIZE = 1000;
  for (let i = 0; i < stmts.length; i += BATCH_SIZE) {
    await db.batch(stmts.slice(i, i + BATCH_SIZE), "write");
  }
}

/**
 * Stamp `last_seen_at = now` for every SKU present in today's feed, changed or not.
 *
 * `last_seen_at` means "this SKU was in the Aosom feed at this time" — that is what every
 * reader assumes (getAllProductsAsAosom, stale-catalog, inventory-sweep, stock-reconcile).
 * But until 2026-09-12 the only writer was refreshProducts, which runs on CHANGED rows
 * only, so the column actually meant "last time this SKU changed". The two readings agree
 * on any day with normal churn and diverge completely on a day with none: on 2026-09-12
 * the feed was byte-identical to the previous run, nothing was written, and Phase 2 read
 * the resulting empty "seen today" set as "Aosom withdrew all 1,382 products" and began
 * drafting the live store.
 *
 * Called once per Phase 1 init on the full feed SKU list, so presence in the feed is
 * recorded independently of whether the row had anything to update.
 */
export async function markSkusSeen(skus: string[]): Promise<number> {
  if (skus.length === 0) return 0;
  const db = await ensureSchema();
  const now = Math.floor(Date.now() / 1000);

  // One UPDATE ... WHERE sku IN (...) per slice. 500 placeholders keeps each statement
  // well under Turso's parameter and request-size caps while holding the whole ~8k-SKU
  // feed to ~16 round-trips (~2s), which is noise inside Phase 1's 800s budget.
  const SLICE = 500;
  let updated = 0;
  for (let i = 0; i < skus.length; i += SLICE) {
    const slice = skus.slice(i, i + SLICE);
    const res = await db.execute({
      sql: `UPDATE products SET last_seen_at = ? WHERE sku IN (${slice.map(() => "?").join(",")})`,
      args: [now, ...slice],
    });
    updated += Number(res.rowsAffected ?? 0);
  }
  return updated;
}

export async function getProduct(sku: string): Promise<ProductRow | null> {
  const db = await ensureSchema();
  const result = await db.execute({ sql: `SELECT * FROM products WHERE sku = ?`, args: [sku] });
  return result.rows.length > 0 ? rowToProduct(result.rows[0]) : null;
}

export interface UgcVideoCandidate {
  sku: string;
  name: string;
  price: number | null;
  qty: number;
  shopifyProductId: string | null;
  shopifyHandle: string | null;
  videoUgc: string;
}

/**
 * Products with a customer UGC unboxing video, restricted to clean CA/US sources
 * (FR = Skeepers, forbidden; UK/DE = mixed, excluded here), in stock and live on
 * Shopify, most-in-stock first. Feeds the homepage "Voyez-le chez vous" video reel
 * (see `/api/ugc-videos`). The source country is encoded in the `video_ugc` URL
 * path (`.../customer/{CC}/{sku}.mp4`), so the CA/US filter is a URL LIKE.
 */
export async function getUgcVideoCandidates(limit = 9): Promise<UgcVideoCandidate[]> {
  const db = await ensureSchema();
  const result = await db.execute({
    sql: `SELECT sku, name, price, qty, shopify_product_id, shopify_handle, video_ugc
          FROM products
          WHERE video_ugc IS NOT NULL AND TRIM(video_ugc) <> ''
            AND qty > 0
            AND shopify_handle IS NOT NULL AND TRIM(shopify_handle) <> ''
            AND (video_ugc LIKE '%/customer/CA/%' OR video_ugc LIKE '%/customer/US/%')
          ORDER BY qty DESC
          LIMIT ?`,
    args: [limit],
  });
  return result.rows.map((r) => ({
    sku: String(r.sku),
    name: r.name == null ? "" : String(r.name),
    price: r.price == null ? null : Number(r.price),
    qty: Number(r.qty ?? 0),
    shopifyProductId: r.shopify_product_id == null ? null : String(r.shopify_product_id),
    shopifyHandle: r.shopify_handle == null ? null : String(r.shopify_handle),
    videoUgc: String(r.video_ugc),
  }));
}

/** Imported catalog rows (shopify_product_id set), trimmed to what the intraday stock-check
 * needs: sku, baseline qty, Shopify product id, and last_seen_at. */
export interface StockBaselineRow {
  sku: string;
  qty: number;
  shopifyProductId: string;
  lastSeenAt: number;
}

export async function getStockBaseline(): Promise<StockBaselineRow[]> {
  const db = await ensureSchema();
  const result = await db.execute(
    `SELECT sku, qty, shopify_product_id, last_seen_at FROM products WHERE shopify_product_id IS NOT NULL`
  );
  return result.rows.map((row) => {
    const o = rowToObj(row);
    return {
      sku: (o.sku as string) || "",
      qty: Number(o.qty) || 0,
      shopifyProductId: String(o.shopify_product_id),
      lastSeenAt: Number(o.last_seen_at) || 0,
    };
  });
}

/** Write back the new baseline qty (and bump last_seen_at) for the SKUs the stock-check
 * acted on, so the next run diffs from the current state. Batched; no-op on empty input. */
export async function updateStockBaselineQty(updates: Array<{ sku: string; qty: number }>): Promise<void> {
  if (updates.length === 0) return;
  const db = await ensureSchema();
  const now = Math.floor(Date.now() / 1000);
  const stmts = updates.map((u) => ({
    sql: `UPDATE products SET qty = ?, last_seen_at = ? WHERE sku = ?`,
    args: [u.qty, now, u.sku],
  }));
  const BATCH_SIZE = 1000;
  for (let i = 0; i < stmts.length; i += BATCH_SIZE) {
    await db.batch(stmts.slice(i, i + BATCH_SIZE), "write");
  }
}

/**
 * Set qty=0 for SKUs that VANISHED from the Aosom feed (removed_from_feed reconcile).
 * Deliberately does NOT touch last_seen_at: these SKUs were NOT seen in the feed, so
 * stamping last_seen_at=now would both be wrong and disable the 30-day stale-catalog
 * secondary net for anything the immediate draft skipped/failed. Only rows that are not
 * already 0 are written; returns the number of rows actually changed. Idempotent.
 */
export async function zeroQtyForRemovedSkus(skus: string[]): Promise<number> {
  if (skus.length === 0) return 0;
  const db = await ensureSchema();
  let affected = 0;
  const BATCH_SIZE = 500;
  for (let i = 0; i < skus.length; i += BATCH_SIZE) {
    const chunk = skus.slice(i, i + BATCH_SIZE);
    const placeholders = chunk.map(() => "?").join(",");
    const res = await db.execute({
      sql: `UPDATE products SET qty = 0 WHERE qty != 0 AND sku IN (${placeholders})`,
      args: chunk,
    });
    affected += Number(res.rowsAffected ?? 0);
  }
  return affected;
}

export interface CatalogFreshnessCandidate {
  sku: string;
  qty: number;
  lastSeenAt: number;
}

/**
 * Every product row with a nonzero qty — the candidate pool for the catalog-freshness
 * zero-out (removed-catalog.ts's runCatalogFreshnessZero). Unlike zeroQtyForRemovedSkus
 * above (which only reaches SKUs already linked to a live Shopify product), this covers
 * EVERY row regardless of shopify_product_id, closing the gap the 2026-09-20
 * investigation found: ~8,953 never-imported catalog rows had no reconciliation at all.
 * Only 3 columns — this can be ~10k rows, kept minimal on purpose.
 */
export async function getCatalogFreshnessCandidates(): Promise<CatalogFreshnessCandidate[]> {
  const db = await ensureSchema();
  const result = await db.execute(`SELECT sku, qty, last_seen_at FROM products WHERE qty != 0`);
  return result.rows.map((row) => {
    const o = rowToObj(row);
    return {
      sku: (o.sku as string) || "",
      qty: Number(o.qty) || 0,
      lastSeenAt: Number(o.last_seen_at) || 0,
    };
  });
}

export interface ProductSnapshot {
  sku: string;
  name: string;
  price: number;
  qty: number;
  color: string;
  size: string;
  product_type: string;
  image1: string;
  image2: string;
  image3: string;
  image4: string;
  image5: string;
  image6: string;
  image7: string;
  video: string;
  description: string;
  short_description: string;
  material: string;
  gtin: string;
  weight: number;
  out_of_stock_expected: string;
  estimated_arrival: string;
  shopify_product_id: string | null;
}

const SNAPSHOT_COLS =
  "sku, name, price, qty, color, size, product_type, " +
  "image1, image2, image3, image4, image5, image6, image7, " +
  "video, description, short_description, material, gtin, weight, " +
  "out_of_stock_expected, estimated_arrival, shopify_product_id";

/** Last known Aosom price per SKU (rows with a price only) — used when the feed gives no usable price. */
export async function getKnownPrices(): Promise<Map<string, { price: number }>> {
  const db = await ensureSchema();
  const result = await db.execute(`SELECT sku, price FROM products WHERE price > 0`);
  return new Map(result.rows.map((r) => [String(r.sku), { price: Number(r.price) }]));
}

export async function getProductsSnapshot(): Promise<Map<string, ProductSnapshot>> {
  const db = await ensureSchema();
  const result = await db.execute(`SELECT ${SNAPSHOT_COLS} FROM products`);
  const map = new Map<string, ProductSnapshot>();
  for (const row of result.rows) {
    const o = rowToObj(row);
    const snap: ProductSnapshot = {
      sku: (o.sku as string) || "",
      name: (o.name as string) || "",
      price: Number(o.price) || 0,
      qty: Number(o.qty) || 0,
      color: (o.color as string) || "",
      size: (o.size as string) || "",
      product_type: (o.product_type as string) || "",
      image1: (o.image1 as string) || "",
      image2: (o.image2 as string) || "",
      image3: (o.image3 as string) || "",
      image4: (o.image4 as string) || "",
      image5: (o.image5 as string) || "",
      image6: (o.image6 as string) || "",
      image7: (o.image7 as string) || "",
      video: (o.video as string) || "",
      description: (o.description as string) || "",
      short_description: (o.short_description as string) || "",
      material: (o.material as string) || "",
      gtin: (o.gtin as string) || "",
      weight: Number(o.weight) || 0,
      out_of_stock_expected: (o.out_of_stock_expected as string) || "",
      estimated_arrival: (o.estimated_arrival as string) || "",
      shopify_product_id: (o.shopify_product_id as string | null) ?? null,
    };
    map.set(snap.sku, snap);
  }
  return map;
}

// ─── Product Type Counts (pre-computed table, rebuilt during sync) ──

async function getCachedProductTypes(db: ReturnType<typeof getDb>): Promise<{ type: string; count: number }[]> {
  const result = await db.execute(`SELECT type, count FROM product_type_counts ORDER BY type`);
  if (result.rows.length > 0) {
    return result.rows.map(row => {
      const o = rowToObj(row);
      return { type: o.type as string, count: Number(o.count) || 0 };
    });
  }
  // Fallback: compute and persist if table is empty (first run after migration)
  await rebuildProductTypeCounts();
  const fallback = await db.execute(`SELECT type, count FROM product_type_counts ORDER BY type`);
  return fallback.rows.map(row => {
    const o = rowToObj(row);
    return { type: o.type as string, count: Number(o.count) || 0 };
  });
}

/** Rebuild the product_type_counts table. Called after sync upserts products. */
export async function rebuildProductTypeCounts(): Promise<void> {
  const db = await ensureSchema();
  const typeResult = await db.execute(
    `SELECT product_type, COUNT(*) as cnt FROM products WHERE product_type != '' GROUP BY product_type ORDER BY product_type`
  );
  const typeCounts = new Map<string, number>();
  for (const row of typeResult.rows) {
    const o = rowToObj(row);
    const pt = (o.product_type as string) || "";
    const cnt = Number(o.cnt) || 0;
    const parts = pt.split(">").map((s: string) => s.trim());
    let p = "";
    for (const part of parts) {
      p = p ? `${p} > ${part}` : part;
      typeCounts.set(p, (typeCounts.get(p) || 0) + cnt);
    }
  }
  // Rebuild table — one batch instead of N sequential execute() calls (~77s → ~2 queries)
  const inserts = [...typeCounts].map(([type, count]) => ({
    sql: `INSERT INTO product_type_counts (type, count) VALUES (?, ?)`,
    args: [type, count] as [string, number],
  }));
  await db.batch([{ sql: `DELETE FROM product_type_counts`, args: [] }, ...inserts], "write");
}

export async function getProducts(filters: {
  productType?: string;
  search?: string;
  minPrice?: number;
  maxPrice?: number;
  inStock?: boolean;
  color?: string;
  size?: string;
  notImported?: boolean;
  imported?: boolean;
  withDiscount?: boolean;
  lowStock?: boolean;
  page?: number;
  limit?: number;
  sort?: string;
  /**
   * Skip the `COUNT(*)` and the product-type lookup for callers that only want rows.
   *
   * The count is a SECOND full pass over `products` with the same WHERE clause. On a search
   * the predicate is `name LIKE '%…%'`, which no index can serve, so the count exactly
   * doubles the rows Turso bills for that call. The storefront assistant runs this up to 4x
   * per shopper question and reads neither `total` nor `productTypes` — roughly 47,500 rows
   * scanned per question for two values nothing consumed.
   *
   * When true, `total` is **-1** ("not computed") and `productTypes` is `[]`. Never render
   * either; if you need them, do not pass this flag.
   */
  skipCount?: boolean;
  /**
   * With `skipCount`, also re-run an empty FTS result on the unindexable `LIKE '%…%'` predicate
   * (a full scan of `products`). Default true; the assistant passes false on all but its last
   * relaxation attempt, since most of its attempts are expected to miss.
   */
  likeFallback?: boolean;
}): Promise<{ products: ProductRow[]; total: number; productTypes: { type: string; count: number }[] }> {
  const db = await ensureSchema();
  // WHERE clause + args are shared with getCatalogStats via buildCatalogWhere.
  //
  // Search routing. With a `search` term we prefer the indexed FTS path and keep the LIKE
  // variant ready: FTS matches whole-token prefixes, LIKE matches inside a word, so an FTS
  // search that finds nothing is re-run on LIKE before we tell anyone there are no results.
  // The fallback covers ZERO results only, so a term that matches both as a word and as an
  // infix returns fewer rows than the old LIKE did (production: "table" 1609 vs 4656 — LIKE
  // also matched "Adjustable"/"Portable"). That is the intended relevance trade; toFtsQuery
  // carries the measured numbers and how to opt back out. No term: the two are identical.
  const likeVariant = buildCatalogWhere({ ...filters, searchMode: "like" });
  const ftsVariant = filters.search ? buildCatalogWhere({ ...filters, searchMode: "fts" }) : null;
  const usingFts = !!ftsVariant && ftsVariant.where !== likeVariant.where;
  const { where, args } = usingFts && ftsVariant ? ftsVariant : likeVariant;
  const page = Math.max(1, filters.page || 1);
  const limit = Math.min(Math.max(1, filters.limit || 50), 200);
  const offset = (page - 1) * limit;

  let orderBy = "name ASC";
  let joinSort: "best_sellers" | "price_drop" | null = null;
  switch (filters.sort) {
    case "price_asc": orderBy = "price ASC"; break;
    case "price_desc": orderBy = "price DESC"; break;
    case "qty_asc": orderBy = "qty ASC"; break;
    case "qty_desc": orderBy = "qty DESC"; break;
    case "name_asc": orderBy = "name ASC"; break;
    case "name_desc": orderBy = "name DESC"; break;
    case "low_stock": orderBy = "CASE WHEN qty > 0 THEN 0 ELSE 1 END, qty ASC"; break;
    case "best_sellers": joinSort = "best_sellers"; break;
    case "price_drop": joinSort = "price_drop"; break;
    // "Nouveaux produits Aosom" — newest first, by created_at (the row's first-ever
    // INSERT into `products`, a DB-level default never touched by the upsert's ON
    // CONFLICT DO UPDATE — see refreshProducts). KNOWN LIMITATION: 85% of current rows
    // (10,269/12,013 as of 2026-09-20) share the exact same created_at, the day this
    // table was bulk-seeded — for those, created_at reflects the seed date, not the
    // SKU's true Aosom debut. The sort is fully meaningful only for SKUs first seen
    // after that seed date; older rows sort as a same-timestamp tail, which is the
    // conservative/correct behavior for a "new arrivals" sort (never falsely promoted
    // to the top). sku ASC tiebreaks for a deterministic, pagination-safe order among
    // same-timestamp rows. Columns are qualified with `f.`: the final SELECT LEFT JOINs
    // `last_price`, which also has a `sku`, so a bare `sku` is ambiguous and SQLite
    // rejects the whole query (the sort 500'd in prod until this was qualified).
    case "newest": orderBy = "f.created_at DESC, f.sku ASC"; break;
  }

  // Select only columns the catalog UI needs
  const catalogColumns = "sku, name, price, qty, color, product_type, image1, shopify_product_id, shopify_handle, created_at";

  // `prev_price` is the old_price of each SKU's most recent price change (restocks/stock-only
  // events excluded), so the catalog table's ▼/▲ badge reflects the last *price* move. Ordered
  // detected_at DESC then id DESC: detected_at is second-granularity, so the id tiebreak keeps
  // the pick deterministic when a batch sync records two changes in the same second.
  // The velocity / discount sorts use a 14-day window.
  const cutoff14d = Math.floor(Date.now() / 1000) - 14 * 86400;
  // Rows-only callers (skipCount) never render the ▼/▲ badge: prev_price is returned as NULL.
  const withPrev = !filters.skipCount;

  // Built as a function of (where, args) so the FTS→LIKE fallback can re-issue the exact
  // same query shape against the other predicate.
  const buildProductsQuery = (w: string, a: (string | number)[]): { sql: string; args: (string | number)[] } => {
  const filteredCte = `filtered AS (SELECT ${catalogColumns} FROM products ${w})`;
  const colList = `f.sku, f.name, f.price, f.qty, f.color, f.product_type, f.image1, f.shopify_product_id, f.shopify_handle, f.created_at`;

  // PERF (2026-10-03): this used to LEFT JOIN `last_price` / `ph_agg` — CTEs over the whole
  // price_history table — onto every filtered row. SQLite has no index on those derived tables,
  // so the join was ~quadratic: ONE catalog page sorted by best_sellers read 124M rows and one
  // sorted by price_drop 173M (measured on prod; Turso's "Top Queries" showed the same 79–115M
  // statements). Now: (1) the sort key is a per-row scalar subquery that hits
  // idx_price_history_sku_detected / idx_ph_velocity, (2) the page is cut FIRST (inner query,
  // LIMIT/OFFSET) and only those <=200 rows pay for the prev_price lookup (outer query).
  let innerExtra = "";
  let innerOrder = orderBy;
  let outerOrder = orderBy;
  let sortArgs: number[] = [];
  if (joinSort === "best_sellers") {
    innerExtra = `, COALESCE((SELECT SUM(ph.old_qty - ph.new_qty) FROM price_history ph
        WHERE ph.sku = f.sku AND ph.detected_at > ? AND ph.change_type = 'stock_change' AND ph.old_qty > ph.new_qty), 0) AS sortkey`;
    innerOrder = "sortkey DESC, f.sku ASC";
    outerOrder = "f.sortkey DESC, f.sku ASC";
    sortArgs = [cutoff14d];
  } else if (joinSort === "price_drop") {
    innerExtra = `, COALESCE((SELECT ROUND(((MAX(ph.old_price) - f.price) / MAX(ph.old_price)) * 100.0, 1) FROM price_history ph
        WHERE ph.sku = f.sku AND ph.detected_at > ? AND ph.change_type = 'price_drop' AND ph.old_price > f.price AND ph.old_price > 0), 0) AS sortkey`;
    innerOrder = "sortkey DESC, f.sku ASC";
    outerOrder = "f.sortkey DESC, f.sku ASC";
    sortArgs = [cutoff14d];
  }
  // Rows-only callers (skipCount) never render the ▼/▲ badge: no lookup at all.
  const prevCol = withPrev
    ? `(SELECT ph.old_price FROM price_history ph
        WHERE ph.sku = f.sku AND ph.change_type IN ('price_drop', 'price_increase') AND ph.old_price IS NOT NULL
        ORDER BY ph.detected_at DESC, ph.id DESC LIMIT 1)`
    : `NULL`;
  const productsSql = `
      WITH ${filteredCte}
      SELECT ${colList}, ${prevCol} AS prev_price
      FROM (
        SELECT ${colList}${innerExtra} FROM filtered f ORDER BY ${innerOrder} LIMIT ? OFFSET ?
      ) f
      ORDER BY ${outerOrder}`;
  const productsArgs: (string | number)[] = [...a, ...sortArgs, limit, offset];
    return { sql: productsSql, args: productsArgs };
  };

  // `skipCount` callers want rows only — issue ONE query instead of three. See the flag's
  // doc comment above for why the count is the expensive half on a search.
  if (filters.skipCount) {
    let q = buildProductsQuery(where, args);
    let rows = (await db.execute({ sql: q.sql, args: q.args })).rows;
    if (rows.length === 0 && usingFts && filters.likeFallback !== false) {
      q = buildProductsQuery(likeVariant.where, likeVariant.args);
      rows = (await db.execute({ sql: q.sql, args: q.args })).rows;
    }
    return { products: rows.map(rowToProduct), total: -1, productTypes: [] };
  }

  // Run count + data in parallel (2 round trips instead of 3)
  const first = buildProductsQuery(where, args);
  let [countResult, productsResult] = await Promise.all([
    db.execute({ sql: `SELECT COUNT(*) as cnt FROM products ${where}`, args }),
    db.execute({ sql: first.sql, args: first.args }),
  ]);

  // FTS found nothing: re-run on the LIKE predicate before reporting an empty catalog. The
  // count has to be re-run too or the pager would show 0 above a non-empty page.
  if (productsResult.rows.length === 0 && usingFts) {
    const retry = buildProductsQuery(likeVariant.where, likeVariant.args);
    [countResult, productsResult] = await Promise.all([
      db.execute({ sql: `SELECT COUNT(*) as cnt FROM products ${likeVariant.where}`, args: likeVariant.args }),
      db.execute({ sql: retry.sql, args: retry.args }),
    ]);
  }

  const total = Number(rowToObj(countResult.rows[0]).cnt) || 0;
  const products = productsResult.rows.map(rowToProduct);

  // Product types: use cached value (refreshed on sync, not on every page load)
  const productTypes = await getCachedProductTypes(db);

  return { products, total, productTypes };
}

export interface CatalogStats {
  /** Total products in the catalog. */
  total: number;
  /** How many are imported into Shopify (shopify_product_id set). */
  imported: number;
  /** How many have an active rabais (last price > current price). */
  withDiscount: number;
  /** Most recent sync cron run (sync / sync-refresh / sync-shopify / sync-finalize). */
  lastSync: { name: string; status: string; ranAt: number } | null;
}

/**
 * Header metrics for the catalog page. Each count is a single COUNT(*); the last
 * sync is the newest cron_runs row whose name starts with "sync".
 */
export async function getCatalogStats(): Promise<CatalogStats> {
  const db = await ensureSchema();
  const [totalR, importedR, discountR, syncR] = await Promise.all([
    db.execute(`SELECT COUNT(*) AS c FROM products`),
    db.execute(`SELECT COUNT(*) AS c FROM products WHERE shopify_product_id IS NOT NULL AND shopify_product_id != ''`),
    // Precomputed flag (recomputeHasDiscount, refreshed each sync) — a cheap indexed scan
    // instead of the correlated EXISTS over price_history this used to run per page load.
    db.execute(`SELECT COUNT(*) AS c FROM products WHERE has_discount = 1`),
    // Bare name/status come from the MAX(ran_at) row (SQLite single-MAX rule).
    db.execute(`SELECT name, status, MAX(ran_at) AS ran_at FROM cron_runs WHERE name LIKE 'sync%'`),
  ]);

  const syncRow = syncR.rows.length > 0 ? rowToObj(syncR.rows[0]) : null;
  const lastSync =
    syncRow && syncRow.ran_at != null
      ? { name: syncRow.name as string, status: syncRow.status as string, ranAt: Number(syncRow.ran_at) || 0 }
      : null;

  return {
    total: Number(rowToObj(totalR.rows[0]).c) || 0,
    imported: Number(rowToObj(importedR.rows[0]).c) || 0,
    withDiscount: Number(rowToObj(discountR.rows[0]).c) || 0,
    lastSync,
  };
}

// ─── Collection Mappings ────────────────────────────────────────────

export type CollectionRole = "main" | "sub";

export interface CollectionMapping {
  aosomCategory: string;
  collectionRole?: CollectionRole; // optional for back-compat; defaults to 'sub' on upsert
  shopifyCollectionId: string;
  shopifyCollectionTitle: string;
}

function rowToMapping(row: Row): CollectionMapping {
  const o = rowToObj(row);
  return {
    aosomCategory: o.aosom_category as string,
    collectionRole: (o.collection_role as CollectionRole) || "sub",
    shopifyCollectionId: o.shopify_collection_id as string,
    shopifyCollectionTitle: o.shopify_collection_title as string,
  };
}

export async function getAllCollectionMappings(): Promise<CollectionMapping[]> {
  const db = await ensureSchema();
  const result = await db.execute(
    `SELECT aosom_category, collection_role, shopify_collection_id, shopify_collection_title FROM collection_mappings ORDER BY aosom_category, collection_role`,
  );
  return result.rows.map(rowToMapping);
}

/**
 * Infer collection_role from the aosom_category key when the caller doesn't specify one.
 * Level-1 keys (no " > ") represent top-level Aosom categories → main. Level-2+ keys
 * (contain " > ") represent subcategories → sub. This matches the migration seeding
 * logic and keeps the legacy /collections UI (which POSTs without a role field) from
 * polluting the table with bogus sub rows for level-1 keys.
 */
function inferRole(aosomCategory: string, explicit?: CollectionRole): CollectionRole {
  if (explicit) return explicit;
  return aosomCategory.includes(" > ") ? "sub" : "main";
}

export async function upsertCollectionMapping(mapping: CollectionMapping): Promise<void> {
  const db = await ensureSchema();
  const role = inferRole(mapping.aosomCategory, mapping.collectionRole);
  await db.execute({
    sql: `INSERT OR REPLACE INTO collection_mappings (aosom_category, collection_role, shopify_collection_id, shopify_collection_title, updated_at) VALUES (?, ?, ?, ?, strftime('%s','now'))`,
    args: [mapping.aosomCategory, role, mapping.shopifyCollectionId, mapping.shopifyCollectionTitle],
  });
}

export async function upsertCollectionMappingsBatch(mappings: CollectionMapping[]): Promise<void> {
  const db = await ensureSchema();
  await db.batch(
    mappings.map((m) => ({
      sql: `INSERT OR REPLACE INTO collection_mappings (aosom_category, collection_role, shopify_collection_id, shopify_collection_title, updated_at) VALUES (?, ?, ?, ?, strftime('%s','now'))`,
      args: [m.aosomCategory, inferRole(m.aosomCategory, m.collectionRole), m.shopifyCollectionId, m.shopifyCollectionTitle],
    })),
    "write",
  );
}

/**
 * Look up BOTH the main and sub collections for a product.
 *
 * Lookup order for each role:
 *   1. Exact match on the full productType
 *   2. Walk up the hierarchy (strip trailing " > X" segments) and retry
 *
 * Returns an object with `main` and `sub` fields, each null if no match found.
 */
export async function findCollectionsForProduct(
  productType: string,
): Promise<{ main: CollectionMapping | null; sub: CollectionMapping | null }> {
  const db = await ensureSchema();
  const parts = productType.split(">").map((s) => s.trim()).filter(Boolean);

  async function lookup(role: CollectionRole): Promise<CollectionMapping | null> {
    // Walk from most specific to least specific
    for (let i = parts.length; i >= 1; i--) {
      const category = parts.slice(0, i).join(" > ");
      const result = await db.execute({
        sql: `SELECT * FROM collection_mappings WHERE aosom_category = ? AND collection_role = ?`,
        args: [category, role],
      });
      if (result.rows.length > 0) return rowToMapping(result.rows[0]);
    }
    return null;
  }

  const [main, sub] = await Promise.all([lookup("main"), lookup("sub")]);
  return { main, sub };
}

export interface ComplementaryProductRow {
  sku: string;
  name: string;
  price: number;
  qty: number;
  image1: string | null;
  shopify_handle: string | null;
  product_type: string;
  color: string;
}

/**
 * Cross-sell candidates for the storefront assistant's `recommend_complementary_products`
 * tool. Two guardrails are enforced IN SQL (not filtered after the fact in JS, where a
 * future edit could silently drop them):
 *
 *  1. Never out of stock — `qty > 0`, same predicate `search_catalog` already uses.
 *  2. Never a product with a known, unresolved image problem — excludes any SKU that
 *     has been checked (`image_checked_at IS NOT NULL`, so unverified rows don't pass by
 *     default) AND has no `image_review_queue` row still sitting at a status other than
 *     `applied` (pending/approved/rejected/failed all mean the live gallery may still show
 *     the flagged image). No Claude Vision call here — this is a live chat response path,
 *     so it only reads compliance state the image pipeline already computed and stored.
 *
 * `excludeSku` drops the product the shopper is already looking at. `productType`/`query`
 * are free-text filters the model supplies itself (it is told to pick a DIFFERENT category
 * than the base product — see the assistant system prompt) — this function does not encode
 * a fixed complementary-category map, matching how `search_catalog` already lets the model
 * choose its own category text.
 */
export async function getComplementaryProducts(opts: {
  excludeSku: string;
  productType?: string;
  query?: string;
  limit?: number;
}): Promise<ComplementaryProductRow[]> {
  const db = await ensureSchema();
  const limit = Math.max(1, Math.min(opts.limit ?? 12, 40));
  const conditions: string[] = [
    "qty > 0",
    "shopify_product_id IS NOT NULL",
    "shopify_handle IS NOT NULL AND TRIM(shopify_handle) <> ''",
    "image_checked_at IS NOT NULL",
    "NOT EXISTS (SELECT 1 FROM image_review_queue irq WHERE irq.sku = products.sku AND irq.status != 'applied')",
    "sku != ?",
  ];
  const args: (string | number)[] = [opts.excludeSku];
  if (opts.productType) {
    conditions.push("product_type LIKE ?");
    args.push(`%${opts.productType}%`);
  }
  if (opts.query) {
    conditions.push("(name LIKE ? OR product_type LIKE ?)");
    args.push(`%${opts.query}%`, `%${opts.query}%`);
  }
  args.push(limit);

  const result = await db.execute({
    sql: `SELECT sku, name, price, qty, image1, shopify_handle, product_type, color
          FROM products
          WHERE ${conditions.join(" AND ")}
          ORDER BY qty DESC
          LIMIT ?`,
    args,
  });
  return result.rows.map((row) => {
    const o = rowToObj(row);
    return {
      sku: String(o.sku),
      name: o.name == null ? "" : String(o.name),
      price: o.price == null ? 0 : Number(o.price),
      qty: Number(o.qty ?? 0),
      image1: o.image1 == null ? null : String(o.image1),
      shopify_handle: o.shopify_handle == null ? null : String(o.shopify_handle),
      product_type: o.product_type == null ? "" : String(o.product_type),
      color: o.color == null ? "" : String(o.color),
    };
  });
}

/**
 * Candidates for the product page's "Complétez la pièce" block (no LLM since 2026-10-02 —
 * see runComplementary). Products under the `scope` taxonomy branch, excluding the viewed
 * product's own `exclude` branch, with the same in-SQL safety guardrails as
 * getComplementaryProducts. Both strings come from the storefront request, so they are bound
 * args with LIKE wildcards escaped — a caller can only narrow, never widen, the selection.
 */
export async function getComplementaryCandidates(opts: {
  scope: string;
  exclude: string;
  limit?: number;
}): Promise<ComplementaryProductRow[]> {
  const db = await ensureSchema();
  const esc = (s: string) => s.replace(/[!%_]/g, (c) => `!${c}`);
  const limit = Math.max(1, Math.min(opts.limit ?? 60, 200));
  const result = await db.execute({
    sql: `SELECT sku, name, price, qty, image1, shopify_handle, product_type, color
          FROM products
          WHERE qty > 0
            AND shopify_product_id IS NOT NULL
            AND shopify_handle IS NOT NULL AND TRIM(shopify_handle) <> ''
            AND image_checked_at IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM image_review_queue irq WHERE irq.sku = products.sku AND irq.status != 'applied')
            AND (product_type = ? OR product_type LIKE ? ESCAPE '!')
            AND NOT (product_type = ? OR product_type LIKE ? ESCAPE '!')
          ORDER BY qty DESC
          LIMIT ?`,
    args: [opts.scope, `${esc(opts.scope)} > %`, opts.exclude, `${esc(opts.exclude)} > %`, limit],
  });
  return result.rows.map((row) => {
    const o = rowToObj(row);
    return {
      sku: String(o.sku),
      name: o.name == null ? "" : String(o.name),
      price: o.price == null ? 0 : Number(o.price),
      qty: Number(o.qty ?? 0),
      image1: o.image1 == null ? null : String(o.image1),
      shopify_handle: o.shopify_handle == null ? null : String(o.shopify_handle),
      product_type: o.product_type == null ? "" : String(o.product_type),
      color: o.color == null ? "" : String(o.color),
    };
  });
}

export async function getProductsWithShopifyId(): Promise<{ sku: string; product_type: string; shopify_product_id: string }[]> {
  const db = await ensureSchema();
  const result = await db.execute(`SELECT sku, product_type, shopify_product_id FROM products WHERE shopify_product_id IS NOT NULL AND shopify_product_id != ''`);
  return result.rows.map(row => {
    const o = rowToObj(row);
    return { sku: o.sku as string, product_type: o.product_type as string, shopify_product_id: o.shopify_product_id as string };
  });
}

export async function updateProductShopifyIds(sku: string, shopifyProductId: string, shopifyVariantId: string): Promise<void> {
  const db = await ensureSchema();
  await db.execute({ sql: `UPDATE products SET shopify_product_id = ?, shopify_variant_id = ? WHERE sku = ?`, args: [shopifyProductId, shopifyVariantId, sku] });
}

/**
 * Persist the Shopify product id + storefront handle onto every catalog row (one per
 * variant SKU) of a freshly-imported product, so the dashboard can deep-link to the
 * storefront `/products/{handle}`. Called from the import pipeline after createShopifyProduct.
 */
export async function linkProductToShopify(skus: string[], shopifyProductId: string, handle: string | null): Promise<void> {
  const unique = [...new Set(skus.filter((s) => typeof s === "string" && s.length > 0))];
  if (unique.length === 0) return;
  const db = await ensureSchema();
  await db.batch(
    unique.map((sku) => ({
      sql: `UPDATE products SET shopify_product_id = ?, shopify_handle = ? WHERE sku = ?`,
      args: [shopifyProductId, handle, sku],
    })),
    "write",
  );
}

// ─── Price History (enriched) ────────────────────────────────────────

export type ChangeTypeHistory = "price_drop" | "price_increase" | "stock_change" | "new_product" | "restock" | "floor_correction";

export async function recordPriceChanges(entries: {
  sku: string; oldPrice: number | null; newPrice: number | null;
  oldQty: number | null; newQty: number | null; changeType: ChangeTypeHistory;
}[]): Promise<void> {
  const db = await ensureSchema();
  const stmts = entries.map((e) => ({
    sql: `INSERT INTO price_history (sku, old_price, new_price, old_qty, new_qty, change_type) VALUES (?, ?, ?, ?, ?, ?)`,
    args: [e.sku, e.oldPrice, e.newPrice, e.oldQty, e.newQty, e.changeType],
  }));
  // price_history rows are small (6 cols) — 100 is fine, not the sync bottleneck
  for (let i = 0; i < stmts.length; i += 100) {
    await db.batch(stmts.slice(i, i + 100), "write");
  }
}

// ─── Daily LLM token budget (global Anthropic spend guardrail) ───────

/** UTC date key (YYYY-MM-DD) — the budget resets at 00:00 UTC by keying on this. */
/** Shared with the dashboard cost estimator; see src/lib/llm-usage.ts. */
function utcDayKeys(days: number): string[] {
  const out: string[] = [];
  const now = new Date();
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(now.getTime());
    d.setUTCDate(d.getUTCDate() - i);
    out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

function utcDayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Tokens consumed by Claude calls so far today (UTC). 0 when no row yet. */
/**
 * LLM budget pools. Kept separate so a bulk 'batch' run (imports, content, social)
 * can never exhaust the 'assistant' pool that the public storefront /api/assistant
 * draws from. Each pool has its own daily counter row and its own budget env var.
 */
export type LlmBudgetPool = "assistant" | "batch" | "maintenance" | "video" | "import" | "visualiser" | "decorateur";

/** Tokens the given pool consumed so far today (UTC). 0 when no row yet. */
export async function getDailyLlmTokensUsed(pool: LlmBudgetPool): Promise<number> {
  const db = await ensureSchema();
  const res = await db.execute({
    sql: `SELECT tokens_used FROM daily_llm_budget WHERE day = ? AND pool = ?`,
    args: [utcDayKey(), pool],
  });
  return (res.rows[0]?.tokens_used as number | undefined) ?? 0;
}

/** Add `tokens` to the given pool's today (UTC) counter. No-op for non-positive input. */
export async function addDailyLlmTokens(pool: LlmBudgetPool, tokens: number): Promise<void> {
  if (!Number.isFinite(tokens) || tokens <= 0) return;
  const db = await ensureSchema();
  await db.execute({
    sql: `INSERT INTO daily_llm_budget (day, pool, tokens_used) VALUES (?, ?, ?)
          ON CONFLICT(day, pool) DO UPDATE SET tokens_used = tokens_used + excluded.tokens_used`,
    args: [utcDayKey(), pool, Math.ceil(tokens)],
  });
}

export interface LlmUsageDay {
  day: string; // UTC YYYY-MM-DD
  assistant: number;
  batch: number;
  /** Uncapped operator-launched maintenance passes (catalogue vision audits). */
  maintenance: number;
  /** Video-batch QC (demand-gen-ext, assembly) — isolated from `batch` so a
   *  production run can never starve imports/blog/social. See llm-budget.ts. */
  video: number;
  /** Automatic daily catalogue import (src/lib/auto-import) — isolated so it can never starve `batch`. */
  import: number;
  /** Storefront "Voyez-le chez vous" image placement (room-visualizer.ts), off until `visualiser_enabled` = "1". */
  visualiser: number;
  /** Storefront "Ameublo décorateur" (room reading + assistant picks), off until `decorateur_enabled` = "1". */
  decorateur: number;
}

/**
 * Per-day, per-pool token counters for the last `days` UTC days, oldest first, with days
 * that have no row filled in as zero.
 *
 * A missing row and a zero row are NOT the same thing operationally — `recordLlmUsage`
 * only runs after a SUCCESSFUL Claude call, so a stretch of missing rows means calls were
 * failing (a blocked API key looks exactly like this), not that the app was idle. The
 * dashboard flattens both to 0 for the chart; the distinction is called out in the UI copy.
 */
export async function getLlmUsageWindow(days: number): Promise<LlmUsageDay[]> {
  const keys = utcDayKeys(days);
  const db = await ensureSchema();
  const res = await db.execute({
    sql: `SELECT day, pool, tokens_used FROM daily_llm_budget WHERE day >= ? ORDER BY day`,
    args: [keys[0]],
  });
  const byDay = new Map<string, LlmUsageDay>(
    keys.map((day) => [day, { day, assistant: 0, batch: 0, maintenance: 0, video: 0, import: 0, visualiser: 0, decorateur: 0 }]),
  );
  for (const row of res.rows) {
    const entry = byDay.get(row.day as string);
    if (!entry) continue; // row older than the window (the >= bound is inclusive of keys[0])
    const pool = row.pool as LlmBudgetPool;
    if (pool === "assistant" || pool === "batch" || pool === "maintenance" || pool === "video" || pool === "import" || pool === "visualiser" || pool === "decorateur") {
      entry[pool] = Number(row.tokens_used) || 0;
    }
  }
  return keys.map((day) => byDay.get(day)!);
}

/**
 * Count this IP's accepted assistant messages inside the trailing `windowSecs`, after
 * pruning anything older. Returns the count BEFORE the current request is recorded, so
 * the caller compares against its limit and decides.
 *
 * Read-then-write rather than an atomic upsert: two concurrent requests from one IP can
 * both read the same count and both be admitted. That is an acceptable ±1 on a quota whose
 * job is bounding cost, and it avoids a transaction on the hot path of a public endpoint.
 */
export async function countAssistantRequests(ip: string, windowSecs: number): Promise<number> {
  const db = await ensureSchema();
  const cutoff = Math.floor(Date.now() / 1000) - windowSecs;
  await db.execute({ sql: `DELETE FROM assistant_rate_limit WHERE ts < ?`, args: [cutoff] });
  const res = await db.execute({
    sql: `SELECT COUNT(*) AS n FROM assistant_rate_limit WHERE ip = ? AND ts >= ?`,
    args: [ip, cutoff],
  });
  return Number(res.rows[0]?.n ?? 0);
}

/**
 * Seconds until this IP's oldest in-window request ages out, i.e. when a slot frees up.
 *
 * Lets the 429 tell the shopper "try again in about 12 minutes" instead of an unqualified
 * refusal. Returns the full window when there is no row to read: over-stating the wait is
 * the safe direction — under-stating it invites an immediate retry that gets refused again.
 */
export async function secondsUntilAssistantSlot(ip: string, windowSecs: number): Promise<number> {
  const db = await ensureSchema();
  const now = Math.floor(Date.now() / 1000);
  const res = await db.execute({
    sql: `SELECT MIN(ts) AS oldest FROM assistant_rate_limit WHERE ip = ? AND ts >= ?`,
    args: [ip, now - windowSecs],
  });
  const oldest = Number(res.rows[0]?.oldest ?? 0);
  if (!oldest) return windowSecs;
  return Math.min(windowSecs, Math.max(1, oldest + windowSecs - now));
}

/** Record one accepted assistant message for this IP. */
export async function recordAssistantRequest(ip: string): Promise<void> {
  const db = await ensureSchema();
  await db.execute({
    sql: `INSERT INTO assistant_rate_limit (ip, ts) VALUES (?, ?)`,
    args: [ip, Math.floor(Date.now() / 1000)],
  });
}

// ─── Assistant abuse protection (assistant-guard.ts) ─────────────────

const utcDay = () => new Date().toISOString().slice(0, 10);

export interface AssistantIpDay {
  tokens: number;
  messages: number;
  abuseScore: number;
}

/** Today's usage for one hashed visitor (zeros when none). */
export async function getAssistantIpDay(ipHash: string): Promise<AssistantIpDay> {
  const db = await ensureSchema();
  const r = await db.execute({
    sql: `SELECT tokens, messages, abuse_score FROM assistant_ip_daily WHERE day = ? AND ip_hash = ?`,
    args: [utcDay(), ipHash],
  });
  const o = r.rows[0] ? rowToObj(r.rows[0]) : null;
  return { tokens: Number(o?.tokens ?? 0), messages: Number(o?.messages ?? 0), abuseScore: Number(o?.abuse_score ?? 0) };
}

/** Add to today's counters for one hashed visitor; returns the updated totals. */
export async function addAssistantIpUsage(
  ipHash: string,
  delta: { tokens?: number; messages?: number; abuse?: number; reasons?: string[] },
): Promise<AssistantIpDay> {
  const db = await ensureSchema();
  const reasons = delta.reasons?.length ? delta.reasons.join(",").slice(0, 200) : null;
  await db.execute({
    sql: `INSERT INTO assistant_ip_daily (day, ip_hash, tokens, messages, abuse_score, last_reasons)
          VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT(day, ip_hash) DO UPDATE SET
            tokens = tokens + excluded.tokens,
            messages = messages + excluded.messages,
            abuse_score = abuse_score + excluded.abuse_score,
            last_reasons = COALESCE(excluded.last_reasons, last_reasons)`,
    args: [utcDay(), ipHash, delta.tokens ?? 0, delta.messages ?? 0, delta.abuse ?? 0, reasons],
  });
  return getAssistantIpDay(ipHash);
}

export interface AssistantBlock {
  ipHash: string;
  blockedUntil: number;
  reason: string;
  strikes: number;
  sample: string | null;
  createdAt: number;
  updatedAt: number;
}

function toBlock(o: Record<string, unknown>): AssistantBlock {
  return {
    ipHash: String(o.ip_hash),
    blockedUntil: Number(o.blocked_until),
    reason: String(o.reason),
    strikes: Number(o.strikes ?? 1),
    sample: o.sample == null ? null : String(o.sample),
    createdAt: Number(o.created_at),
    updatedAt: Number(o.updated_at),
  };
}

/** The block row for a hashed visitor (active or expired), or null. */
export async function getAssistantBlock(ipHash: string): Promise<AssistantBlock | null> {
  const db = await ensureSchema();
  const r = await db.execute({ sql: `SELECT * FROM assistant_blocklist WHERE ip_hash = ?`, args: [ipHash] });
  return r.rows[0] ? toBlock(rowToObj(r.rows[0])) : null;
}

/** Block (or re-block, incrementing strikes) a hashed visitor until `until` (epoch secs). */
export async function blockAssistantIp(ipHash: string, until: number, reason: string, sample: string): Promise<void> {
  const db = await ensureSchema();
  const now = Math.floor(Date.now() / 1000);
  await db.execute({
    sql: `INSERT INTO assistant_blocklist (ip_hash, blocked_until, reason, strikes, sample, created_at, updated_at)
          VALUES (?, ?, ?, 1, ?, ?, ?)
          ON CONFLICT(ip_hash) DO UPDATE SET
            blocked_until = excluded.blocked_until, reason = excluded.reason,
            strikes = strikes + 1, sample = excluded.sample, updated_at = excluded.updated_at`,
    args: [ipHash, until, reason.slice(0, 200), sample.slice(0, 300), now, now],
  });
}

/** Lift a block now (keeps the row and its strike count, so a repeat still escalates). */
export async function unblockAssistantIp(ipHash: string): Promise<void> {
  const db = await ensureSchema();
  await db.execute({
    sql: `UPDATE assistant_blocklist SET blocked_until = 0, updated_at = ? WHERE ip_hash = ?`,
    args: [Math.floor(Date.now() / 1000), ipHash],
  });
}

/** Every block row, most recent first (dashboard). */
export async function listAssistantBlocks(limit = 100): Promise<AssistantBlock[]> {
  const db = await ensureSchema();
  const r = await db.execute({ sql: `SELECT * FROM assistant_blocklist ORDER BY updated_at DESC LIMIT ?`, args: [limit] });
  return r.rows.map((row) => toBlock(rowToObj(row)));
}

/** Today's heaviest visitors (dashboard). */
export async function listAssistantTopVisitors(limit = 20): Promise<Array<AssistantIpDay & { ipHash: string; lastReasons: string | null }>> {
  const db = await ensureSchema();
  const r = await db.execute({
    sql: `SELECT ip_hash, tokens, messages, abuse_score, last_reasons FROM assistant_ip_daily
          WHERE day = ? ORDER BY tokens DESC LIMIT ?`,
    args: [utcDay(), limit],
  });
  return r.rows.map((row) => {
    const o = rowToObj(row);
    return {
      ipHash: String(o.ip_hash),
      tokens: Number(o.tokens),
      messages: Number(o.messages),
      abuseScore: Number(o.abuse_score),
      lastReasons: o.last_reasons == null ? null : String(o.last_reasons),
    };
  });
}

export type PriceBadge = "best_30d" | "price_drop";

/**
 * Pure decision for the 30-day price badge, given the current price, the 30-day
 * minimum recorded price (`min30`, null if none), and a reference price ~30 days
 * ago (`reference`, null if none). Extracted from getPriceBadge so the branching
 * is unit-testable without a DB.
 *   - "best_30d"   — current price is the lowest known in the window (ties win here)
 *   - "price_drop" — current price is below the reference (but not the window low)
 *   - null         — no recorded activity, or price sits above both
 */
export function decidePriceBadge(
  currentPrice: number,
  min30: number | null,
  reference: number | null,
): PriceBadge | null {
  if (min30 == null && reference == null) return null;
  const EPS = 0.005;
  const overallMin = Math.min(
    currentPrice,
    min30 ?? Number.POSITIVE_INFINITY,
    reference ?? Number.POSITIVE_INFINITY,
  );
  if (currentPrice <= overallMin + EPS) return "best_30d";
  if (reference != null && currentPrice < reference - EPS) return "price_drop";
  return null;
}

/**
 * Compute the 30-day price badge for a product, identified by its variant SKUs.
 *   - "best_30d"   — the current price is the lowest it has been in the last 30 days
 *   - "price_drop" — the current price is below the reference price ~30 days ago
 *                    (but not the 30-day low)
 *   - null         — no qualifying signal / no recorded price activity in the window
 *
 * `price_history` is pruned to 30 days by runSyncFinalize, so the reference "price
 * 30 days ago" is resolved as: the newest recorded price at/just-before the 30-day
 * cutoff, else the price just before the oldest change inside the window (that row's
 * `old_price`). A product with a flat price and no recorded change in the window gets
 * no badge — the badge is a recent-price-activity signal, not a label on every price.
 */
export async function getPriceBadge(skus: string[]): Promise<PriceBadge | null> {
  const cleanSkus = skus.filter(Boolean);
  if (cleanSkus.length === 0) return null;
  const db = await ensureSchema();
  const ph = cleanSkus.map(() => "?").join(", ");

  const curRes = await db.execute({
    sql: `SELECT MIN(price) AS p FROM products WHERE sku IN (${ph})`,
    args: cleanSkus,
  });
  const currentPrice = curRes.rows[0]?.p as number | null;
  if (currentPrice == null) return null;

  const cutoff = Math.floor(Date.now() / 1000) - 30 * 86400;

  const minRes = await db.execute({
    sql: `SELECT MIN(new_price) AS m FROM price_history
          WHERE sku IN (${ph}) AND new_price IS NOT NULL AND detected_at >= ?`,
    args: [...cleanSkus, cutoff],
  });
  const min30 = minRes.rows[0]?.m as number | null;

  // Reference price ~30 days ago: prefer the price active at the cutoff, else the
  // price just before the first change recorded inside the window.
  const beforeRes = await db.execute({
    sql: `SELECT new_price AS p FROM price_history
          WHERE sku IN (${ph}) AND new_price IS NOT NULL AND detected_at <= ?
          ORDER BY detected_at DESC LIMIT 1`,
    args: [...cleanSkus, cutoff],
  });
  let reference = beforeRes.rows[0]?.p as number | null;
  if (reference == null) {
    const firstInWindow = await db.execute({
      sql: `SELECT old_price AS p FROM price_history
            WHERE sku IN (${ph}) AND old_price IS NOT NULL AND detected_at >= ?
            ORDER BY detected_at ASC LIMIT 1`,
      args: [...cleanSkus, cutoff],
    });
    reference = firstInWindow.rows[0]?.p as number | null;
  }

  return decidePriceBadge(currentPrice, min30, reference);
}

/**
 * Record a price-floor auto-correction (change_type='floor_correction'). `applied` is set to
 * 1 when the corrected price was successfully pushed to Shopify, 0 when the push failed (or no
 * variant was matched) — the latter keeps an audit trail of the unresolved violation.
 */
export async function recordFloorCorrection(entry: {
  sku: string; oldPrice: number; newPrice: number; applied: boolean;
}): Promise<void> {
  const db = await ensureSchema();
  await db.execute({
    sql: `INSERT INTO price_history (sku, old_price, new_price, old_qty, new_qty, change_type, applied_to_shopify) VALUES (?, ?, ?, NULL, NULL, 'floor_correction', ?)`,
    args: [entry.sku, entry.oldPrice, entry.newPrice, entry.applied ? 1 : 0],
  });
}

// ─── Price floor incident history ────────────────────────────────────────────
//
// One durable, unified record per below-floor correction, regardless of which of the
// 5 write paths caught it. `source` names the path so "how often, since when, from
// where" can be answered without cross-referencing price_history and sync_logs (each
// with a different retention window and neither recording *why*). See TASK 3 / the
// 842-375V00CG investigation.

export type PriceFloorIncidentSource =
  | "import" // createShopifyProduct — the create response's price didn't match what was sent
  | "price_audit" // /api/health/price-audit (daily, upward-only)
  | "price_reconcile" // /api/cron/price-reconcile (hourly, bidirectional)
  | "sync_push" // job1-sync.ts Phase 2 daily push
  | "force_push_script"; // scripts/force-push-shopify.ts (manual ops)

export interface PriceFloorIncident {
  id: number;
  sku: string;
  oldPrice: number;
  newPrice: number;
  source: PriceFloorIncidentSource;
  detectedAt: number; // epoch seconds
}

/**
 * Log one below-floor detection+correction. Callers should wrap this in a try/catch
 * (like `safeRecord` elsewhere in this file) — a logging failure must never undo or
 * mask an already-successful Shopify price correction.
 */
export async function recordPriceFloorIncident(entry: {
  sku: string; oldPrice: number; newPrice: number; source: PriceFloorIncidentSource;
}): Promise<void> {
  const db = await ensureSchema();
  await db.execute({
    sql: `INSERT INTO price_floor_incidents (sku, old_price, new_price, source) VALUES (?, ?, ?, ?)`,
    args: [entry.sku, entry.oldPrice, entry.newPrice, entry.source],
  });
}

/** Most recent incidents first, for the dashboard list. */
export async function getPriceFloorIncidents(limit = 100): Promise<PriceFloorIncident[]> {
  const db = await ensureSchema();
  const result = await db.execute({
    sql: `SELECT id, sku, old_price, new_price, source, detected_at
          FROM price_floor_incidents ORDER BY detected_at DESC LIMIT ?`,
    args: [limit],
  });
  return result.rows.map((r) => {
    const o = rowToObj(r);
    return {
      id: Number(o.id),
      sku: String(o.sku),
      oldPrice: Number(o.old_price),
      newPrice: Number(o.new_price),
      source: o.source as PriceFloorIncidentSource,
      detectedAt: Number(o.detected_at),
    };
  });
}

/** Total incident count, optionally since a given epoch-seconds cutoff. */
export async function countPriceFloorIncidents(sinceEpoch?: number): Promise<number> {
  const db = await ensureSchema();
  const result = await db.execute(
    sinceEpoch != null
      ? { sql: `SELECT COUNT(*) as c FROM price_floor_incidents WHERE detected_at >= ?`, args: [sinceEpoch] }
      : { sql: `SELECT COUNT(*) as c FROM price_floor_incidents`, args: [] },
  );
  return Number(rowToObj(result.rows[0]).c) || 0;
}

/**
 * Mark the price_history row matching a just-pushed price as applied to Shopify
 * (`applied_to_shopify = 1`). Called after a successful `updateShopifyVariantPrice`
 * in `applyToShopify` (shared by the manual sync and Phase 2 `runShopifyPush`).
 *
 * The push path works from diffs, not price_history ids, so we resolve the row by
 * **SKU + the pushed price** (`new_price ≈ newPrice`): the newest un-applied
 * price-change row whose recorded new price equals what we just pushed. Matching on
 * `new_price` (not just SKU) is what keeps this correct when Phase 2 pushes without a
 * fresh `recordPriceChanges`, and when a floor-correction has no recorded row at all
 * (then there's simply no match → no-op). Returns rows updated (0 or 1).
 */
export async function markPriceChangeAppliedBySku(sku: string, newPrice: number): Promise<number> {
  const db = await ensureSchema();
  const result = await db.execute({
    sql: `UPDATE price_history SET applied_to_shopify = 1
          WHERE id = (
            SELECT MAX(id) FROM price_history
            WHERE sku = ? AND change_type IN ('price_drop', 'price_increase')
              AND applied_to_shopify = 0 AND ABS(new_price - ?) < 0.01
          )`,
    args: [sku, newPrice],
  });
  return Number(result.rowsAffected) || 0;
}

/**
 * Delete price_history rows older than `days` (default 90). price_history grows
 * unbounded — every sync inserts price/stock change rows — which inflates both
 * Turso storage AND the row-reads of the correlated "Avec rabais" discount query
 * (catalog-filters PRODUCT_HAS_DISCOUNT_SQL).
 *
 * IMPORTANT: the discount badge / "Avec rabais" count read each SKU's *most recent*
 * price-change row (price_drop/price_increase). A product whose last price move was
 * >90 days ago is still on sale, so we must NOT purge that row or the product would
 * silently drop its badge. We therefore keep the latest price-change row per SKU and
 * only purge everything else older than the window (old stock_change rows + superseded
 * price-change rows). Called once/day at the end of the sync. Returns rows deleted.
 */
export async function purgeOldPriceHistory(days = 90): Promise<number> {
  const db = await ensureSchema();
  const result = await db.execute({
    sql: `DELETE FROM price_history
          WHERE detected_at < unixepoch('now', ?)
            AND id NOT IN (
              SELECT MAX(id) FROM price_history
              WHERE change_type IN ('price_drop', 'price_increase')
              GROUP BY sku
            )`,
    args: [`-${days} days`],
  });
  return Number(result.rowsAffected) || 0;
}

/**
 * Delete sync_logs rows older than `days` (default 7). sync_logs records one row per
 * changed field per sync, so it grows fast (~10k rows after a few weeks) and inflates
 * Turso storage / row-reads. The history UI (`getSyncLogs`) only ever reads logs for a
 * specific recent `sync_run_id`, so a 7-day window keeps every run a user can still drill
 * into while dropping the long tail. Called once/day at the end of the sync.
 *
 * NOTE: sync_logs has no `created_at` epoch column — its timestamp is an ISO-8601 TEXT
 * string (`new Date().toISOString()`, e.g. `2026-06-14T16:25:39.612Z`). We parse it with
 * `unixepoch(timestamp)` so the comparison is numeric (correct across the boundary day,
 * unlike a lexical compare of ISO `T`/`Z` text against `datetime('now',…)`). A malformed/
 * NULL timestamp yields NULL and is left in place — safe, never over-deletes. Returns rows
 * deleted.
 */
export async function purgeOldSyncLogs(days = 7): Promise<number> {
  const db = await ensureSchema();
  const result = await db.execute({
    sql: `DELETE FROM sync_logs WHERE unixepoch(timestamp) < unixepoch('now', ?)`,
    args: [`-${days} days`],
  });
  return Number(result.rowsAffected) || 0;
}

/**
 * Delete notifications older than `days` (default 30). Notifications are transient
 * dashboard alerts regenerated by each sync, so a 30-day window is ample. `created_at`
 * is a unix-seconds INTEGER, compared directly against `unixepoch('now', …)`. Purges
 * read and unread alike — a 30-day-old unseen alert is stale. Called once/day at the end
 * of the sync. Returns rows deleted.
 */
export async function purgeOldNotifications(days = 30): Promise<number> {
  const db = await ensureSchema();
  const result = await db.execute({
    sql: `DELETE FROM notifications WHERE created_at < unixepoch('now', ?)`,
    args: [`-${days} days`],
  });
  return Number(result.rowsAffected) || 0;
}

/**
 * Delete cron_runs rows older than `days` (default 30). One row is written per cron
 * invocation (the publisher runs hourly), so the table grows fast; the dashboard
 * only reads the latest run per cron name. `ran_at` is a unix-seconds INTEGER. Called
 * once/day at the end of the sync. Returns rows deleted.
 */
export async function purgeOldCronRuns(days = 30): Promise<number> {
  const db = await ensureSchema();
  const result = await db.execute({
    sql: `DELETE FROM cron_runs WHERE ran_at < unixepoch('now', ?)`,
    args: [`-${days} days`],
  });
  return Number(result.rowsAffected) || 0;
}

/**
 * Delete feed_syncs rows older than `days` (default 30). One row per feed fetch; the
 * dashboard only reads the latest success/attempt per feed_type. `fetched_at` is a
 * unix-seconds INTEGER. Called once/day at the end of the sync. Returns rows deleted.
 */
export async function purgeOldFeedSyncs(days = 30): Promise<number> {
  const db = await ensureSchema();
  const result = await db.execute({
    sql: `DELETE FROM feed_syncs WHERE fetched_at < unixepoch('now', ?)`,
    args: [`-${days} days`],
  });
  return Number(result.rowsAffected) || 0;
}

/**
 * Recompute products.has_discount for every product using the canonical
 * PRODUCT_HAS_DISCOUNT_SQL predicate (single source of truth, also used by the
 * ▼ badge logic). Runs once/day at sync finalize instead of evaluating the
 * correlated EXISTS on every catalog/dashboard page load. getCatalogStats and the
 * "Avec rabais" filter then read the precomputed, partial-indexed flag — a cheap scan.
 * products.price + price_history only change during the daily sync, so the flag stays
 * accurate between syncs.
 */
export async function recomputeHasDiscount(): Promise<void> {
  const db = await ensureSchema();
  await db.execute(`UPDATE products SET has_discount = CASE WHEN ${PRODUCT_HAS_DISCOUNT_SQL} THEN 1 ELSE 0 END`);
}

export async function getRecentPriceChanges(limit = 50): Promise<Record<string, unknown>[]> {
  const db = await ensureSchema();
  // Exclude 'floor_correction' rows: they are audit auto-corrections (surfaced on the
  // dedicated dashboard floor card), not feed-driven price changes. Including them would let a
  // batch of corrections crowd real price_drop/price_increase events out of this limited window.
  const result = await db.execute({
    sql: `SELECT ph.*, p.name, p.image1, p.shopify_product_id, p.shopify_handle
    FROM price_history ph LEFT JOIN products p ON ph.sku = p.sku
    WHERE ph.change_type != 'floor_correction'
    ORDER BY ph.detected_at DESC LIMIT ?`,
    args: [limit],
  });
  return result.rows.map(rowToObj);
}

// ─── Notifications ──────────────────────────────────────────────────

export async function createNotification(type: string, title: string, message: string): Promise<number> {
  const db = await ensureSchema();
  const result = await db.execute({ sql: `INSERT INTO notifications (type, title, message) VALUES (?, ?, ?)`, args: [type, title, message] });
  return Number(result.lastInsertRowid);
}

export async function getNotifications(opts: { unreadOnly?: boolean; limit?: number } = {}): Promise<Record<string, unknown>[]> {
  const db = await ensureSchema();
  const where = opts.unreadOnly ? "WHERE read = 0" : "";
  const limit = opts.limit || 50;
  const result = await db.execute({ sql: `SELECT * FROM notifications ${where} ORDER BY created_at DESC LIMIT ?`, args: [limit] });
  return result.rows.map(rowToObj);
}

export async function markNotificationRead(id: number): Promise<void> {
  const db = await ensureSchema();
  await db.execute({ sql: `UPDATE notifications SET read = 1 WHERE id = ?`, args: [id] });
}

// ─── Price alerts ("notify me when the price drops") ────────────────────

export interface TriggeredPriceAlert {
  id: number;
  email: string;
  sku: string;
  priceAtSignup: number;
  currentPrice: number;
  productName: string | null;
  shopifyHandle: string | null;
  shopifyProductId?: string | null;
}

/**
 * Upsert a price-drop alert (double opt-in). A signup always starts unconfirmed
 * (confirmed=0) with a fresh confirm token; re-signing up for the same
 * (email, sku) also resets the reference price, clears notified_at, and issues a
 * new token — so the visitor must (re-)confirm before any alert is sent.
 */
export async function upsertPriceAlert(alert: {
  email: string;
  sku: string;
  shopifyProductId?: string | null;
  priceAtSignup: number;
  confirmToken: string;
  tokenExpiresAt: number;
}): Promise<void> {
  const db = await ensureSchema();
  const now = Math.floor(Date.now() / 1000);
  await db.execute({
    sql: `INSERT INTO price_alerts (email, sku, shopify_product_id, price_at_signup, created_at, notified_at, confirmed, confirm_token, token_expires_at)
          VALUES (?, ?, ?, ?, ?, NULL, 0, ?, ?)
          ON CONFLICT(email, sku) DO UPDATE SET
            price_at_signup = excluded.price_at_signup,
            shopify_product_id = excluded.shopify_product_id,
            created_at = excluded.created_at,
            notified_at = NULL,
            confirmed = 0,
            confirm_token = excluded.confirm_token,
            token_expires_at = excluded.token_expires_at`,
    args: [alert.email, alert.sku, alert.shopifyProductId ?? null, alert.priceAtSignup, now, alert.confirmToken, alert.tokenExpiresAt],
  });
}

/**
 * Confirm an alert by its token (double opt-in). Matches a non-expired,
 * still-unconfirmed token; sets confirmed=1 and clears the token (single use).
 * Returns the confirmed row + product handle for the success redirect, or null
 * when the token is unknown/expired/already used.
 */
export async function confirmPriceAlert(
  token: string,
): Promise<{ sku: string; shopifyHandle: string | null } | null> {
  const db = await ensureSchema();
  const now = Math.floor(Date.now() / 1000);
  const found = await db.execute({
    sql: `SELECT a.id, a.sku, p.shopify_handle AS shopify_handle
          FROM price_alerts a LEFT JOIN products p ON p.sku = a.sku
          WHERE a.confirm_token = ? AND a.confirmed = 0 AND a.token_expires_at > ?`,
    args: [token, now],
  });
  if (found.rows.length === 0) return null;
  const row = found.rows[0];
  await db.execute({
    sql: `UPDATE price_alerts SET confirmed = 1, confirm_token = NULL, token_expires_at = NULL WHERE id = ?`,
    args: [Number(row.id)],
  });
  return { sku: String(row.sku), shopifyHandle: (row.shopify_handle as string) || null };
}

/**
 * Pending alerts whose product's current price has dropped below the signup
 * price. Joins products for the live price + name + handle; alerts for SKUs no
 * longer in the catalog are naturally excluded by the inner join.
 */
export async function getTriggeredPriceAlerts(): Promise<TriggeredPriceAlert[]> {
  const db = await ensureSchema();
  const result = await db.execute(
    `SELECT a.id, a.email, a.sku, a.price_at_signup,
            p.price AS current_price, p.name AS product_name, p.shopify_handle AS shopify_handle,
            p.shopify_product_id AS shopify_product_id
     FROM price_alerts a
     JOIN products p ON p.sku = a.sku
     WHERE a.notified_at IS NULL AND a.confirmed = 1 AND p.price < a.price_at_signup`,
  );
  return result.rows.map((r) => ({
    id: Number(r.id),
    email: String(r.email),
    sku: String(r.sku),
    priceAtSignup: Number(r.price_at_signup),
    currentPrice: Number(r.current_price),
    productName: (r.product_name as string) || null,
    shopifyHandle: (r.shopify_handle as string) || null,
    shopifyProductId: r.shopify_product_id != null && r.shopify_product_id !== "" ? String(r.shopify_product_id) : null,
  }));
}

/** Stamp notified_at on the given alert ids so they aren't re-notified. */
export async function markPriceAlertsNotified(ids: number[]): Promise<void> {
  if (ids.length === 0) return;
  const db = await ensureSchema();
  const now = Math.floor(Date.now() / 1000);
  const placeholders = ids.map(() => "?").join(",");
  await db.execute({
    sql: `UPDATE price_alerts SET notified_at = ? WHERE id IN (${placeholders})`,
    args: [now, ...ids],
  });
}

// ─── Back-in-stock waitlist ─────────────────────────────────────────
/**
 * Record a "notify me when back in stock" signup. Idempotent per (email, sku):
 * a repeat signup refreshes the row and re-arms it (notified_at → NULL, confirmed
 * → 0, new token) so a customer can re-confirm and be alerted again after the item
 * goes out of stock and returns. Stored unconfirmed (double opt-in, CASL).
 */
export async function upsertWaitlistEntry(entry: {
  email: string;
  sku: string;
  shopifyProductId?: string | null;
  confirmToken: string;
  tokenExpiresAt: number;
}): Promise<void> {
  const db = await ensureSchema();
  const now = Math.floor(Date.now() / 1000);
  await db.execute({
    sql: `INSERT INTO back_in_stock_waitlist (email, sku, shopify_product_id, created_at, notified_at, confirmed, confirm_token, token_expires_at)
          VALUES (?, ?, ?, ?, NULL, 0, ?, ?)
          ON CONFLICT(email, sku) DO UPDATE SET
            shopify_product_id = excluded.shopify_product_id,
            created_at = excluded.created_at,
            notified_at = NULL,
            confirmed = 0,
            confirm_token = excluded.confirm_token,
            token_expires_at = excluded.token_expires_at`,
    args: [entry.email, entry.sku, entry.shopifyProductId ?? null, now, entry.confirmToken, entry.tokenExpiresAt],
  });
}

/**
 * Confirm a waitlist signup by its token (double opt-in). Matches a non-expired,
 * still-unconfirmed token; sets confirmed=1 and clears the token (single use).
 * Returns the sku + product handle for the success redirect, or null when the
 * token is unknown/expired/already used.
 */
export async function confirmWaitlist(
  token: string,
): Promise<{ sku: string; shopifyHandle: string | null } | null> {
  const db = await ensureSchema();
  const now = Math.floor(Date.now() / 1000);
  const found = await db.execute({
    sql: `SELECT w.id, w.sku, p.shopify_handle AS shopify_handle
          FROM back_in_stock_waitlist w LEFT JOIN products p ON p.sku = w.sku
          WHERE w.confirm_token = ? AND w.confirmed = 0 AND w.token_expires_at > ?`,
    args: [token, now],
  });
  if (found.rows.length === 0) return null;
  const row = found.rows[0];
  await db.execute({
    sql: `UPDATE back_in_stock_waitlist SET confirmed = 1, confirm_token = NULL, token_expires_at = NULL WHERE id = ?`,
    args: [Number(row.id)],
  });
  return { sku: String(row.sku), shopifyHandle: (row.shopify_handle as string) || null };
}

/** Pending (confirmed + un-notified) waitlist subscribers for a SKU. */
export async function getPendingWaitlist(sku: string): Promise<{ id: number; email: string }[]> {
  const db = await ensureSchema();
  const result = await db.execute({
    sql: `SELECT id, email FROM back_in_stock_waitlist WHERE sku = ? AND notified_at IS NULL AND confirmed = 1`,
    args: [sku],
  });
  return result.rows.map((r) => ({ id: Number(r.id), email: String(r.email) }));
}

/** Stamp notified_at on the given waitlist ids so they aren't re-notified. */
export async function markWaitlistNotified(ids: number[]): Promise<void> {
  if (ids.length === 0) return;
  const db = await ensureSchema();
  const now = Math.floor(Date.now() / 1000);
  const placeholders = ids.map(() => "?").join(",");
  await db.execute({
    sql: `UPDATE back_in_stock_waitlist SET notified_at = ? WHERE id IN (${placeholders})`,
    args: [now, ...ids],
  });
}

export async function markAllNotificationsRead(): Promise<void> {
  const db = await ensureSchema();
  await db.execute(`UPDATE notifications SET read = 1 WHERE read = 0`);
}

export async function getUnreadNotificationCount(): Promise<number> {
  const db = await ensureSchema();
  const result = await db.execute(`SELECT COUNT(*) as count FROM notifications WHERE read = 0`);
  return Number(rowToObj(result.rows[0]).count) || 0;
}

// ─── Users ──────────────────────────────────────────────────────────

export type DbUserRole = UserRole;

export async function getUserByUsername(username: string): Promise<{ id: number; username: string; password_hash: string; role: DbUserRole } | null> {
  const db = await ensureSchema();
  const result = await db.execute({ sql: `SELECT id, username, password_hash, role FROM users WHERE username = ?`, args: [username] });
  if (result.rows.length === 0) return null;
  const o = rowToObj(result.rows[0]);
  const role = (o.role as string) === "reviewer" ? "reviewer" : "admin";
  return { id: Number(o.id), username: o.username as string, password_hash: o.password_hash as string, role };
}

export async function createUser(username: string, passwordHash: string, role: DbUserRole = "admin"): Promise<number> {
  const db = await ensureSchema();
  const result = await db.execute({ sql: `INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)`, args: [username, passwordHash, role] });
  return Number(result.lastInsertRowid);
}

export async function getUserCount(): Promise<number> {
  const db = await ensureSchema();
  const result = await db.execute(`SELECT COUNT(*) as cnt FROM users`);
  return Number(rowToObj(result.rows[0]).cnt) || 0;
}

export async function updateUserLastLogin(id: number): Promise<void> {
  const db = await ensureSchema();
  const now = Math.floor(Date.now() / 1000);
  await db.execute({ sql: `UPDATE users SET last_login_at = ? WHERE id = ?`, args: [now, id] });
}

export async function updateUserPassword(id: number, passwordHash: string): Promise<void> {
  const db = await ensureSchema();
  await db.execute({ sql: `UPDATE users SET password_hash = ? WHERE id = ?`, args: [passwordHash, id] });
}

// ─── Roue de bienvenue ───────────────────────────────────────────────

export interface WheelSpinRow {
  id: number;
  email_key: string;
  email: string;
  prize_key: string;
  code: string | null;
  discount_id: string | null;
  expires_at: number | null;
  locale: string | null;
  created_at: number;
  consent?: number | null;
  email_via?: string | null;
}

export async function getWheelSpin(emailKey: string): Promise<WheelSpinRow | null> {
  const db = await ensureSchema();
  const r = await db.execute({ sql: `SELECT * FROM wheel_spins WHERE email_key = ?`, args: [emailKey] });
  return r.rows[0] ? (rowToObj(r.rows[0]) as unknown as WheelSpinRow) : null;
}

export async function countWheelSpinsForIp(ipHash: string, sinceSec: number): Promise<number> {
  const db = await ensureSchema();
  const r = await db.execute({ sql: `SELECT COUNT(*) AS n FROM wheel_spins WHERE ip_hash = ? AND created_at >= ?`, args: [ipHash, sinceSec] });
  return Number(rowToObj(r.rows[0]).n ?? 0);
}

/** Reserve the email's only spin. False when the email already has one (the caller then reads it back). */
export async function reserveWheelSpin(s: { emailKey: string; email: string; prizeKey: string; ipHash: string; locale: string }): Promise<boolean> {
  const db = await ensureSchema();
  const r = await db.execute({
    sql: `INSERT INTO wheel_spins (email_key, email, prize_key, ip_hash, locale, created_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(email_key) DO NOTHING`,
    args: [s.emailKey, s.email, s.prizeKey, s.ipHash, s.locale, Math.floor(Date.now() / 1000)],
  });
  return r.rowsAffected === 1;
}

export async function setWheelSpinCode(emailKey: string, code: string, discountId: string, expiresAt: number): Promise<void> {
  const db = await ensureSchema();
  await db.execute({ sql: `UPDATE wheel_spins SET code = ?, discount_id = ?, expires_at = ? WHERE email_key = ?`, args: [code, discountId, expiresAt, emailKey] });
}

/** Undo a reservation whose Shopify code could not be created, so the visitor can retry. */
export async function releaseWheelSpin(emailKey: string): Promise<void> {
  const db = await ensureSchema();
  await db.execute({ sql: `DELETE FROM wheel_spins WHERE email_key = ? AND code IS NULL`, args: [emailKey] });
}

// ─── First visit vs return (visitor_sessions) ─────────────────────

export interface VisitorSessionInput {
  visitorHash: string; visitN: number; pre: boolean; firstSeen: number | null; gapDays: number | null;
  host: string | null; landing: string | null; referrer: string | null; utmSource: string | null; fbclid: boolean;
  country: string | null; device: string | null;
}

/** Record the start of a visit; a repeat beacon for the same (visitor, visit) is ignored. */
export async function insertVisitorSession(v: VisitorSessionInput): Promise<void> {
  const db = await ensureSchema();
  await db.execute({
    sql: `INSERT OR IGNORE INTO visitor_sessions (visitor_hash, visit_n, pre, first_seen, gap_days, host, landing, referrer, utm_source, fbclid, country, device, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [v.visitorHash, v.visitN, v.pre ? 1 : 0, v.firstSeen, v.gapDays, v.host, v.landing, v.referrer, v.utmSource, v.fbclid ? 1 : 0, v.country, v.device, Math.floor(Date.now() / 1000)],
  });
}

/** Flag that a visit added to the cart / headed to checkout. Creates the row when its visit beacon was lost. */
export async function markVisitorSession(visitorHash: string, visitN: number, event: "atc" | "checkout", extra: { country: string | null; device: string | null }): Promise<void> {
  const db = await ensureSchema();
  const col = event === "atc" ? "atc" : "checkout";
  await db.execute({
    sql: `INSERT INTO visitor_sessions (visitor_hash, visit_n, ${col}, country, device, created_at) VALUES (?, ?, 1, ?, ?, ?)
          ON CONFLICT(visitor_hash, visit_n) DO UPDATE SET ${col} = 1`,
    args: [visitorHash, visitN, extra.country, extra.device, Math.floor(Date.now() / 1000)],
  });
}

export interface VisitorSessionRow {
  visitor_hash: string; visit_n: number; pre: number; host: string | null; referrer: string | null; utm_source: string | null;
  fbclid: number; country: string | null; device: string | null; atc: number; checkout: number; gap_days: number | null; created_at: number;
}

const strOrNull = (v: unknown): string | null => (v == null ? null : String(v));

/** Raw visits since `sinceSec` (the report aggregates them; a month is a few tens of thousands of small rows). */
export async function getVisitorSessions(sinceSec: number, country: string | null): Promise<VisitorSessionRow[]> {
  const db = await ensureSchema();
  const r = await db.execute({
    sql: `SELECT visitor_hash, visit_n, pre, host, referrer, utm_source, fbclid, country, device, atc, checkout, gap_days, created_at
          FROM visitor_sessions WHERE created_at >= ?${country ? " AND country = ?" : ""}`,
    args: country ? [sinceSec, country] : [sinceSec],
  });
  return r.rows.map((row) => {
    const o = rowToObj(row);
    return {
      visitor_hash: String(o.visitor_hash), visit_n: Number(o.visit_n), pre: Number(o.pre),
      host: strOrNull(o.host), referrer: strOrNull(o.referrer), utm_source: strOrNull(o.utm_source), fbclid: Number(o.fbclid),
      country: strOrNull(o.country), device: strOrNull(o.device), atc: Number(o.atc), checkout: Number(o.checkout),
      gap_days: o.gap_days == null ? null : Number(o.gap_days), created_at: Number(o.created_at),
    };
  });
}

// ─── Teasers ("bientôt") + AI visualiser usage ─────────────────────

/** Log one funnel event; a repeat of the same (feature, event, source, visitor) is ignored by the UNIQUE key. */
export async function insertTeaserEvent(e: { feature: string; event: string; source: string; visitorHash: string; handle: string | null; locale: string }): Promise<void> {
  const db = await ensureSchema();
  await db.execute({
    sql: `INSERT OR IGNORE INTO teaser_events (feature, event, source, visitor_hash, handle, locale, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    args: [e.feature, e.event, e.source, e.visitorHash, e.handle, e.locale, Math.floor(Date.now() / 1000)],
  });
}

export async function upsertTeaserSignup(s: { feature: string; emailKey: string; email: string; source: string; consentText: string; locale: string; handle: string | null }): Promise<void> {
  const db = await ensureSchema();
  await db.execute({
    sql: `INSERT INTO teaser_signups (feature, email_key, email, source, consent_text, locale, handle, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(feature, email_key) DO NOTHING`,
    args: [s.feature, s.emailKey, s.email, s.source, s.consentText, s.locale, s.handle, Math.floor(Date.now() / 1000)],
  });
}

export interface TeaserStatsRow { feature: string; source: string; event: string; visitors: number }

/** Unique visitors per (feature, source, event) since `sinceSec`, plus launch signups per (feature, source). */
export async function getTeaserStats(sinceSec: number): Promise<{ events: TeaserStatsRow[]; signups: { feature: string; source: string; n: number }[] }> {
  const db = await ensureSchema();
  const ev = await db.execute({
    sql: `SELECT feature, source, event, COUNT(DISTINCT visitor_hash) AS visitors FROM teaser_events WHERE created_at >= ? GROUP BY feature, source, event ORDER BY feature, source, event`,
    args: [sinceSec],
  });
  const su = await db.execute({ sql: `SELECT feature, source, COUNT(*) AS n FROM teaser_signups WHERE created_at >= ? GROUP BY feature, source`, args: [sinceSec] });
  return {
    events: ev.rows.map((r) => { const o = rowToObj(r); return { feature: String(o.feature), source: String(o.source), event: String(o.event), visitors: Number(o.visitors) }; }),
    signups: su.rows.map((r) => { const o = rowToObj(r); return { feature: String(o.feature), source: String(o.source), n: Number(o.n) }; }),
  };
}

/**
 * Atomically take one of this visitor's daily AI uses: the row is inserted only while fewer than `cap` exist for
 * (kind, ip) since `sinceSec`, so parallel requests cannot all pass a count-then-call check. Returns the row id to
 * finish, or null when the cap is reached. The attempt counts whatever its outcome.
 */
export async function reserveVisualiserUse(u: { kind: string; ipHash: string; handle: string | null; cap: number; sinceSec: number }): Promise<number | null> {
  const db = await ensureSchema();
  const r = await db.execute({
    sql: `INSERT INTO visualiser_uses (kind, ip_hash, handle, ok, created_at)
          SELECT ?, ?, ?, 0, ? WHERE (SELECT COUNT(*) FROM visualiser_uses WHERE kind = ? AND ip_hash = ? AND created_at >= ?) < ?`,
    args: [u.kind, u.ipHash, u.handle, Math.floor(Date.now() / 1000), u.kind, u.ipHash, u.sinceSec, u.cap],
  });
  return r.rowsAffected === 1 && r.lastInsertRowid != null ? Number(r.lastInsertRowid) : null;
}

export async function finishVisualiserUse(id: number, ok: boolean): Promise<void> {
  const db = await ensureSchema();
  await db.execute({ sql: `UPDATE visualiser_uses SET ok = ? WHERE id = ?`, args: [ok ? 1 : 0, id] });
}

// ─── Own email engine (Resend) ───────────────────────────────────────

export async function isEmailSuppressed(email: string): Promise<boolean> {
  const db = await ensureSchema();
  const r = await db.execute({ sql: `SELECT 1 FROM email_suppressions WHERE email = ?`, args: [email.trim().toLowerCase()] });
  return r.rows.length > 0;
}

export async function suppressEmail(s: { email: string; reason: string; source: string; detail?: string | null }): Promise<void> {
  const db = await ensureSchema();
  await db.execute({
    sql: `INSERT OR IGNORE INTO email_suppressions (email, reason, source, detail, created_at) VALUES (?, ?, ?, ?, ?)`,
    args: [s.email.trim().toLowerCase(), s.reason, s.source, s.detail ?? null, Math.floor(Date.now() / 1000)],
  });
}

/** Suppressed addresses not yet pushed to Klaviyo (its call failed, or they came from the Resend webhook). */
export async function listSuppressionsNotInKlaviyo(limit: number): Promise<string[]> {
  const db = await ensureSchema();
  const r = await db.execute({ sql: `SELECT email FROM email_suppressions WHERE in_klaviyo = 0 ORDER BY created_at LIMIT ?`, args: [limit] });
  return r.rows.map((x) => String(rowToObj(x).email));
}

/** 1 = now in Klaviyo; 2 = Klaviyo refused this address for good (4xx), stop retrying it. */
export async function markSuppressionInKlaviyo(email: string, state: 1 | 2 = 1): Promise<void> {
  const db = await ensureSchema();
  await db.execute({ sql: `UPDATE email_suppressions SET in_klaviyo = ? WHERE email = ?`, args: [state, email.trim().toLowerCase()] });
}

/** A 'sending' row older than this was cut off mid-send (crash, timeout): it may be claimed again. */
export const EMAIL_SEND_STALE_S = 10 * 60;

/**
 * Claim the right to send the email `idemKey`. Returns the row id, or null when it was already sent or is being
 * sent by another run. A previous FAILED attempt, or one stuck in 'sending' for EMAIL_SEND_STALE_S, can be claimed
 * again (Resend's Idempotency-Key, kept 24 h, stops a real duplicate). The conditional upsert is one statement, so
 * two overlapping runs cannot both win.
 */
export async function reserveEmailSend(s: { idemKey: string; email: string; flow: string; kind: string }): Promise<number | null> {
  const db = await ensureSchema();
  const now = Math.floor(Date.now() / 1000);
  const r = await db.execute({
    sql: `INSERT INTO email_sends (idem_key, email, flow, kind, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'sending', ?, ?)
          ON CONFLICT(idem_key) DO UPDATE SET status = 'sending', error = NULL, updated_at = excluded.updated_at
          WHERE email_sends.status = 'failed' OR (email_sends.status = 'sending' AND email_sends.updated_at < ?)`,
    args: [s.idemKey, s.email.trim().toLowerCase(), s.flow, s.kind, now, now, now - EMAIL_SEND_STALE_S],
  });
  if (r.rowsAffected !== 1) return null;
  const row = await db.execute({ sql: `SELECT id FROM email_sends WHERE idem_key = ?`, args: [s.idemKey] });
  return row.rows.length ? Number(rowToObj(row.rows[0]).id) : null;
}

export async function finishEmailSend(id: number, r: { status: "sent" | "failed" | "skipped"; resendId?: string | null; error?: string | null }): Promise<void> {
  const db = await ensureSchema();
  await db.execute({
    sql: `UPDATE email_sends SET status = ?, resend_id = COALESCE(?, resend_id), error = ?, updated_at = ? WHERE id = ?`,
    args: [r.status, r.resendId ?? null, r.error ?? null, Math.floor(Date.now() / 1000), id],
  });
}

/** Emails counted against Resend's caps since `sinceSec` (everything claimed, except failed or skipped tries). */
export async function countEmailSendsSince(sinceSec: number): Promise<number> {
  const db = await ensureSchema();
  const r = await db.execute({ sql: `SELECT COUNT(*) AS n FROM email_sends WHERE created_at >= ? AND status NOT IN ('failed', 'skipped')`, args: [sinceSec] });
  return Number(rowToObj(r.rows[0]).n ?? 0);
}

/** Unix second of the last email that went out to this address (normalised key, any flow), or null. */
export async function lastEmailSentTo(emailKey: string): Promise<number | null> {
  const db = await ensureSchema();
  const r = await db.execute({ sql: `SELECT MAX(created_at) AS t FROM email_sends WHERE email = ? AND status NOT IN ('failed', 'skipped')`, args: [emailKey] });
  const t = Number(rowToObj(r.rows[0]).t);
  return Number.isFinite(t) && t > 0 ? t : null;
}

// ─── Email outbox (Resend daily cap) ───────────────────────────────

export interface OutboxRow { id: number; idemKey: string; priority: number; notBefore: number; expiresAt: number; payload: string; attempts: number }

/** Queue an email. False when the same idem_key is already queued (or was sent through the queue). */
export async function enqueueEmail(e: { idemKey: string; priority: number; notBefore: number; expiresAt: number; payload: string }): Promise<boolean> {
  const db = await ensureSchema();
  const now = Math.floor(Date.now() / 1000);
  const r = await db.execute({
    sql: `INSERT INTO email_outbox (idem_key, priority, not_before, expires_at, payload, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(idem_key) DO NOTHING`,
    args: [e.idemKey, e.priority, e.notBefore, e.expiresAt, e.payload, now, now],
  });
  return r.rowsAffected === 1;
}

/** Pending emails whose time has come, highest priority (lowest number) first, then oldest. */
export async function dueOutboxEmails(nowSec: number, limit: number): Promise<OutboxRow[]> {
  const db = await ensureSchema();
  const r = await db.execute({
    sql: `SELECT id, idem_key, priority, not_before, expires_at, payload, attempts FROM email_outbox WHERE status = 'pending' AND not_before <= ? ORDER BY priority, not_before, id LIMIT ?`,
    args: [nowSec, limit],
  });
  return r.rows.map((x) => {
    const o = rowToObj(x);
    return { id: Number(o.id), idemKey: String(o.idem_key), priority: Number(o.priority), notBefore: Number(o.not_before), expiresAt: Number(o.expires_at), payload: String(o.payload), attempts: Number(o.attempts) };
  });
}

/** Settle a queued email. "pending" = try again later (counts one attempt). */
export async function finishOutboxEmail(id: number, status: "pending" | "sent" | "skipped" | "failed" | "expired", error: string | null = null): Promise<void> {
  const db = await ensureSchema();
  await db.execute({
    sql: `UPDATE email_outbox SET status = ?, last_error = ?, attempts = attempts + CASE WHEN ? = 'pending' THEN 1 ELSE 0 END, updated_at = ? WHERE id = ?`,
    args: [status, error, status, Math.floor(Date.now() / 1000), id],
  });
}

/** Pending emails per priority (dashboard). */
export async function countPendingOutbox(): Promise<Record<string, number>> {
  const db = await ensureSchema();
  const r = await db.execute(`SELECT priority, COUNT(*) AS n FROM email_outbox WHERE status = 'pending' GROUP BY priority`);
  return Object.fromEntries(r.rows.map((x) => { const o = rowToObj(x); return [String(o.priority), Number(o.n)]; }));
}

// ─── Consent collected by our own forms ───────────────────────────

/** Record a ticked marketing box. An address that unsubscribed stays unsubscribed (only a human may undo that). */
export async function recordEmailConsent(c: { email: string; source: string; locale?: string | null }): Promise<void> {
  const db = await ensureSchema();
  const now = Math.floor(Date.now() / 1000);
  await db.execute({
    sql: `INSERT INTO email_consents (email, status, source, locale, created_at, updated_at) VALUES (?, 'subscribed', ?, ?, ?, ?)
          ON CONFLICT(email) DO UPDATE SET locale = COALESCE(excluded.locale, email_consents.locale), updated_at = excluded.updated_at`,
    args: [c.email.trim().toLowerCase(), c.source, c.locale ?? null, now, now],
  });
}

export async function markEmailConsentUnsubscribed(email: string): Promise<void> {
  const db = await ensureSchema();
  await db.execute({ sql: `UPDATE email_consents SET status = 'unsubscribed', updated_at = ? WHERE email = ?`, args: [Math.floor(Date.now() / 1000), email.trim().toLowerCase()] });
}

export async function getEmailConsent(email: string): Promise<{ status: string; source: string; locale: string | null } | null> {
  const db = await ensureSchema();
  const r = await db.execute({ sql: `SELECT status, source, locale FROM email_consents WHERE email = ?`, args: [email.trim().toLowerCase()] });
  if (!r.rows.length) return null;
  const o = rowToObj(r.rows[0]);
  return { status: String(o.status), source: String(o.source), locale: o.locale == null ? null : String(o.locale) };
}

/** Subscribed addresses not yet on the Shopify customer (only used while settings email_consent_to_shopify = "1"). */
export async function listConsentsNotInShopify(limit: number): Promise<Array<{ email: string; locale: string | null }>> {
  const db = await ensureSchema();
  const r = await db.execute({ sql: `SELECT email, locale FROM email_consents WHERE status = 'subscribed' AND in_shopify = 0 ORDER BY created_at LIMIT ?`, args: [limit] });
  return r.rows.map((x) => { const o = rowToObj(x); return { email: String(o.email), locale: o.locale == null ? null : String(o.locale) }; });
}

export async function markConsentInShopify(email: string, state: 1 | 2 = 1): Promise<void> {
  const db = await ensureSchema();
  await db.execute({ sql: `UPDATE email_consents SET in_shopify = ? WHERE email = ?`, args: [state, email.trim().toLowerCase()] });
}

/** Unsubscribes / bounces / complaints not yet pushed to the Shopify customer (so Shopify Email skips them too). */
export async function listSuppressionsNotInShopify(limit: number): Promise<string[]> {
  const db = await ensureSchema();
  const r = await db.execute({ sql: `SELECT email FROM email_suppressions WHERE in_shopify = 0 ORDER BY created_at LIMIT ?`, args: [limit] });
  return r.rows.map((x) => String(rowToObj(x).email));
}

export async function markSuppressionInShopify(email: string, state: 1 | 2 = 1): Promise<void> {
  const db = await ensureSchema();
  await db.execute({ sql: `UPDATE email_suppressions SET in_shopify = ? WHERE email = ?`, args: [state, email.trim().toLowerCase()] });
}

/** Wheel spins whose code emails our engine sends (email_via = 'resend', box ticked), created since `sinceSec`. */
export async function wheelSpinsForEngine(sinceSec: number): Promise<WheelSpinRow[]> {
  const db = await ensureSchema();
  const r = await db.execute({
    sql: `SELECT * FROM wheel_spins WHERE email_via = 'resend' AND consent = 1 AND code IS NOT NULL AND created_at >= ? ORDER BY created_at`,
    args: [sinceSec],
  });
  return r.rows.map((x) => rowToObj(x) as unknown as WheelSpinRow);
}

/** Who sends this spin's emails, and whether the box was ticked. */
export async function setWheelSpinEmailVia(emailKey: string, consent: boolean, via: "resend" | "klaviyo"): Promise<void> {
  const db = await ensureSchema();
  await db.execute({ sql: `UPDATE wheel_spins SET consent = ?, email_via = ? WHERE email_key = ?`, args: [consent ? 1 : 0, via, emailKey] });
}

/** Suppressed addresses per reason (unsubscribe, bounce, complaint). */
export async function countEmailSuppressions(): Promise<Record<string, number>> {
  const db = await ensureSchema();
  const r = await db.execute(`SELECT reason, COUNT(*) AS n FROM email_suppressions GROUP BY reason`);
  return Object.fromEntries(r.rows.map((x) => { const o = rowToObj(x); return [String(o.reason), Number(o.n)]; }));
}

/** Status of the email `idemKey` (null = never tried). */
export async function getEmailSendStatus(idemKey: string): Promise<string | null> {
  const db = await ensureSchema();
  const r = await db.execute({ sql: `SELECT status FROM email_sends WHERE idem_key = ?`, args: [idemKey] });
  return r.rows.length ? String(rowToObj(r.rows[0]).status) : null;
}

/** Webhooks arrive out of order (opened before delivered…): a status only ever moves forward. */
const EMAIL_STATUS_RANK: Record<string, number> = { sent: 1, delivery_delayed: 1, delivered: 2, opened: 3, clicked: 4, failed: 5, bounced: 5, complained: 6 };

export async function updateEmailSendStatus(resendId: string, status: string): Promise<boolean> {
  const db = await ensureSchema();
  const cur = await db.execute({ sql: `SELECT id, status FROM email_sends WHERE resend_id = ?`, args: [resendId] });
  if (!cur.rows.length) return false;
  const o = rowToObj(cur.rows[0]);
  if ((EMAIL_STATUS_RANK[status] ?? 0) <= (EMAIL_STATUS_RANK[String(o.status)] ?? 0)) return false;
  await db.execute({ sql: `UPDATE email_sends SET status = ?, updated_at = ? WHERE id = ?`, args: [status, Math.floor(Date.now() / 1000), Number(o.id)] });
  return true;
}

/** Sends per (flow, status) since `sinceSec`, for the dashboard. */
export async function getEmailSendStats(sinceSec: number): Promise<{ flow: string; status: string; n: number }[]> {
  const db = await ensureSchema();
  const r = await db.execute({ sql: `SELECT flow, status, COUNT(*) AS n FROM email_sends WHERE created_at >= ? GROUP BY flow, status ORDER BY flow, status`, args: [sinceSec] });
  return r.rows.map((x) => { const o = rowToObj(x); return { flow: String(o.flow), status: String(o.status), n: Number(o.n) }; });
}

// ─── Settings ────────────────────────────────────────────────────────

export async function getSetting(key: string): Promise<string | null> {
  const db = await ensureSchema();
  const result = await db.execute({ sql: `SELECT value FROM settings WHERE key = ?`, args: [key] });
  if (result.rows.length === 0) return null;
  return (rowToObj(result.rows[0]).value as string) ?? null;
}

export async function setSetting(key: string, value: string): Promise<void> {
  const db = await ensureSchema();
  const now = Math.floor(Date.now() / 1000);
  await db.execute({ sql: `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at`, args: [key, value, now] });
}

/**
 * Take the named lease (a settings row) when it is free or older than `ttlSec`. The UPDATE is a
 * single conditional statement, so two concurrent cron invocations can't both get it. Returns the
 * holder token, or null when someone else holds it.
 */
export async function acquireLease(key: string, ttlSec: number): Promise<string | null> {
  const db = await ensureSchema();
  const now = Math.floor(Date.now() / 1000);
  const token = `${now}-${Math.random().toString(36).slice(2)}`;
  await db.execute({ sql: `INSERT INTO settings (key, value, updated_at) VALUES (?, '', 0) ON CONFLICT(key) DO NOTHING`, args: [key] });
  const r = await db.execute({ sql: `UPDATE settings SET value = ?, updated_at = ? WHERE key = ? AND (value = '' OR updated_at < ?)`, args: [token, now, key, now - ttlSec] });
  return r.rowsAffected === 1 ? token : null;
}

export async function releaseLease(key: string, token: string): Promise<void> {
  const db = await ensureSchema();
  await db.execute({ sql: `UPDATE settings SET value = '' WHERE key = ? AND value = ?`, args: [key, token] });
}

/**
 * Minimal sku→price projection for the price-floor audit (price-audit.ts). Only priced rows;
 * `price` is the Aosom feed price used as the floor. Kept tiny (2 cols, ~11k rows) so the audit
 * doesn't pull heavy catalog columns.
 */
export async function getProductsForPriceAudit(): Promise<{ sku: string; price: number }[]> {
  const db = await ensureSchema();
  const result = await db.execute({ sql: `SELECT sku, price FROM products WHERE price > 0` });
  return result.rows.map((r) => {
    const o = rowToObj(r);
    return { sku: o.sku as string, price: Number(o.price) || 0 };
  });
}

/**
 * Imported products that have gone stale in the Aosom feed: present on Shopify
 * (`shopify_product_id` not null) but not seen in the CSV for `maxAgeDays` days. These are
 * likely discontinued at Aosom yet still live on the storefront. Consumed by the
 * stale-catalog cron, which drafts them.
 *
 * The `qty > 0` clause this query used to carry was removed on 2026-09-14. It was meant as
 * "only bother with the ones that can still oversell", but it excluded the single most
 * clear-cut case of a discontinued product: one that is BOTH sold out AND gone from the feed.
 * Those matched no other cleanup either — the removed-from-feed reconcile acts on the day a
 * SKU disappears, not retroactively — so they accumulated indefinitely: on 2026-09-14, 139 of
 * the 179 feed-absent products in the Meta catalog were invisible to this query for exactly
 * that reason, while the cron reported a steady, healthy-looking `stale=44`.
 *
 * A sold-out stale product is not an oversell risk, but it is still dead weight: it sits
 * `active` and published, occupies a slot in the Meta catalog, and shows up in on-site search
 * as a permanently unavailable result. Drafting it is the right outcome, and the caller's own
 * guards (coverage floor, per-run cap, `auto-drafted` tagging) decide what actually happens.
 */
export interface StaleImportedProduct {
  shopify_product_id: string;
  /** Every variant SKU of this Shopify product that we have a `products` row for. */
  skus: string[];
}

/**
 * Grouped by Shopify product, not by SKU row: a product is a candidate only when its
 * FRESHEST sibling SKU (`MAX(last_seen_at)`) is still older than the window. Until
 * 2026-09-30 this returned one row per SKU, so a single stale variant drafted the WHOLE
 * product even when a sibling was still fresh and in stock — the same multi-variant bug the
 * other feed-absence nets (removed-catalog, stock-reconcile) already guard against by
 * requiring every SKU to be gone. See stale-catalog.ts's `computeStaleDrafts`, which now
 * consumes one row per product.
 */
export async function getStaleImportedProducts(maxAgeDays = 30): Promise<StaleImportedProduct[]> {
  const db = await ensureSchema();
  const result = await db.execute({
    sql: `SELECT shopify_product_id, GROUP_CONCAT(sku, '|') AS skus, MAX(last_seen_at) AS freshest
          FROM products
          WHERE shopify_product_id IS NOT NULL AND shopify_product_id != ''
          GROUP BY shopify_product_id
          HAVING MAX(last_seen_at) < unixepoch() - 86400 * ?
          ORDER BY freshest ASC`,
    args: [maxAgeDays],
  });
  return result.rows.map((r) => {
    const o = rowToObj(r);
    return { shopify_product_id: String(o.shopify_product_id), skus: String(o.skus).split("|") };
  });
}

/**
 * Reconcile `products.shopify_product_id`/`shopify_handle` against Shopify's OWN current
 * variant list — the authoritative source, since a SKU normally lives on exactly one Shopify
 * product at a time. Fixes the gap left by `linkProductToShopify`'s best-effort, fire-and-forget
 * write right after import (`import-pipeline.ts`): a swallowed failure there left a product
 * permanently invisible to `getStaleImportedProducts` and the stock-check baseline, both of
 * which require this column (2026-09-30 investigation: 193 products affected, spread from
 * April through September, never self-healing). Called once at the start of every
 * stale-catalog run, which has ALREADY paginated every Shopify product — so this costs zero
 * extra Shopify API calls, only chunked Turso reads plus the targeted writes.
 *
 * Only writes SKUs whose row disagrees with Shopify (NULL, or linked to a different id —
 * e.g. the product was deleted and re-created since). Returns how many SKUs it corrected.
 */
export async function reconcileProductShopifyLinks(
  liveProducts: { shopifyId: string; handle: string | null; skus: string[] }[],
): Promise<number> {
  const db = await ensureSchema();
  const allSkus = liveProducts.flatMap((p) => p.skus.map((sku) => ({ sku, shopifyId: p.shopifyId, handle: p.handle })));
  if (allSkus.length === 0) return 0;

  const current = new Map<string, string | null>();
  for (let i = 0; i < allSkus.length; i += 500) {
    const chunk = allSkus.slice(i, i + 500).map((s) => s.sku);
    const result = await db.execute({
      sql: `SELECT sku, shopify_product_id FROM products WHERE sku IN (${chunk.map(() => "?").join(",")})`,
      args: chunk,
    });
    for (const r of result.rows) current.set(r.sku as string, (r.shopify_product_id as string | null) || null);
  }

  const fixes = allSkus.filter((s) => current.has(s.sku) && current.get(s.sku) !== s.shopifyId);
  if (fixes.length === 0) return 0;
  await db.batch(
    fixes.map((f) => ({
      sql: `UPDATE products SET shopify_product_id = ?, shopify_handle = ? WHERE sku = ?`,
      args: [f.shopifyId, f.handle, f.sku],
    })),
    "write",
  );
  return fixes.length;
}

export async function getAllSettings(): Promise<Record<string, string>> {
  const db = await ensureSchema();
  const result = await db.execute(`SELECT key, value FROM settings`);
  const settings: Record<string, string> = {};
  for (const row of result.rows) {
    const o = rowToObj(row);
    settings[o.key as string] = o.value as string;
  }
  return settings;
}

// ─── Trending Products ──────────────────────────────────────────────

export interface TrendingProduct {
  sku: string; name: string; price: number; image1: string;
  shopify_product_id: string | null; shopify_handle: string | null; units_moved: number; current_qty: number;
}

export async function getTrendingProducts(limit = 10): Promise<TrendingProduct[]> {
  const db = await ensureSchema();
  const result = await db.execute({
    sql: `SELECT ph.sku, p.name, p.price, p.image1, p.shopify_product_id, p.shopify_handle,
           p.qty AS current_qty,
           SUM(ph.old_qty - ph.new_qty) as units_moved
    FROM price_history ph JOIN products p ON ph.sku = p.sku
    WHERE ph.change_type = 'stock_change'
      AND ph.detected_at > cast(strftime('%s','now','-14 days') as integer)
      AND ph.old_qty > ph.new_qty
    GROUP BY ph.sku ORDER BY units_moved DESC LIMIT ?`,
    args: [limit],
  });
  return result.rows.map((row) => {
    const o = rowToObj(row);
    return {
      sku: (o.sku as string) || "",
      name: (o.name as string) || "",
      price: Number(o.price) || 0,
      image1: (o.image1 as string) || "",
      shopify_product_id: (o.shopify_product_id as string) || null,
      shopify_handle: (o.shopify_handle as string) || null,
      units_moved: Number(o.units_moved) || 0,
      current_qty: Number(o.current_qty) || 0,
    };
  });
}

// ─── GBP (Google Business Profile) trend candidates + posts ─────────

export interface GbpTrendCandidate {
  sku: string; name: string; price: number; image1: string; product_type: string;
  shopify_product_id: string | null; shopify_handle: string | null;
  velocity_score: number; price_drop_score: number; blended_score: number;
  /** 'stock' when velocity dominates, 'price' when the price drop dominates — informs which
   * angle (nouveauté/popularité vs rabais) the post generator should lead with. */
  signal_type: "stock" | "price";
}

/**
 * Candidates for the weekly GBP post, ranked by a blended trend score.
 *
 * Mirrors getTrendingProducts' velocity signal (SUM(old_qty-new_qty) over 14 days) and adds
 * the price_drop signal already used elsewhere (see the price_drop badge query) — the plan's
 * "vélocité + baisses de prix" trend score didn't actually combine the two before this; each
 * lived in its own separate query. Both are normalized to their own max (0-1) before blending
 * 50/50, so a handful-of-units velocity outlier can't drown out a real double-digit % price
 * drop, or vice versa.
 */
export async function getGbpTrendCandidates(limit = 15): Promise<GbpTrendCandidate[]> {
  const db = await ensureSchema();
  const windowStart = "cast(strftime('%s','now','-14 days') as integer)";

  const velocityResult = await db.execute({
    sql: `SELECT ph.sku, SUM(ph.old_qty - ph.new_qty) as units_moved
      FROM price_history ph
      WHERE ph.change_type = 'stock_change' AND ph.detected_at > ${windowStart} AND ph.old_qty > ph.new_qty
      GROUP BY ph.sku`,
    args: [],
  });
  const priceDropResult = await db.execute({
    sql: `SELECT ph.sku, MAX((ph.old_price - ph.new_price) / ph.old_price) as drop_pct
      FROM price_history ph
      WHERE ph.change_type = 'price_drop' AND ph.detected_at > ${windowStart}
        AND ph.old_price > 0 AND ph.new_price < ph.old_price
      GROUP BY ph.sku`,
    args: [],
  });

  const velocityBySku = new Map<string, number>();
  for (const row of velocityResult.rows) {
    const o = rowToObj(row);
    velocityBySku.set(o.sku as string, Number(o.units_moved) || 0);
  }
  const dropBySku = new Map<string, number>();
  for (const row of priceDropResult.rows) {
    const o = rowToObj(row);
    dropBySku.set(o.sku as string, Number(o.drop_pct) || 0);
  }

  const allSkus = new Set([...velocityBySku.keys(), ...dropBySku.keys()]);
  if (allSkus.size === 0) return [];

  const maxVelocity = Math.max(1, ...velocityBySku.values());
  const maxDrop = Math.max(0.0001, ...dropBySku.values());

  const skuList = [...allSkus];
  const placeholders = skuList.map(() => "?").join(",");
  const productsResult = await db.execute({
    sql: `SELECT sku, name, price, image1, product_type, shopify_product_id, shopify_handle
      FROM products WHERE sku IN (${placeholders}) AND shopify_product_id IS NOT NULL`,
    args: skuList,
  });

  const candidates: GbpTrendCandidate[] = [];
  for (const row of productsResult.rows) {
    const o = rowToObj(row);
    const sku = o.sku as string;
    const velocity = velocityBySku.get(sku) || 0;
    const drop = dropBySku.get(sku) || 0;
    const velocityNorm = velocity / maxVelocity;
    const dropNorm = drop / maxDrop;
    candidates.push({
      sku,
      name: (o.name as string) || "",
      price: Number(o.price) || 0,
      image1: (o.image1 as string) || "",
      product_type: (o.product_type as string) || "",
      shopify_product_id: (o.shopify_product_id as string) || null,
      shopify_handle: (o.shopify_handle as string) || null,
      velocity_score: velocity,
      price_drop_score: drop,
      blended_score: velocityNorm * 0.5 + dropNorm * 0.5,
      signal_type: dropNorm >= velocityNorm ? "price" : "stock",
    });
  }

  return candidates.sort((a, b) => b.blended_score - a.blended_score).slice(0, limit);
}

/** product_type of the last N published/approved GBP posts, most recent first — used to
 * steer weekly product selection away from repeating the same category back-to-back. */
export async function getRecentGbpCategories(limit = 2): Promise<string[]> {
  const db = await ensureSchema();
  const result = await db.execute({
    sql: `SELECT product_type FROM gbp_posts
      WHERE status IN ('published','approved') AND product_type IS NOT NULL AND product_type != ''
      ORDER BY created_at DESC LIMIT ?`,
    args: [limit],
  });
  return result.rows.map((row) => rowToObj(row).product_type as string);
}

export interface GbpPostInput {
  sku: string;
  productType: string;
  signalType: string;
  summaryFr: string;
  ctaUrl: string;
  imageUrl?: string;
  velocityScore: number;
  priceDropScore: number;
  judgeScore: number | null;
  judgeReasons: string | null;
  status: "pending_review" | "rejected" | "failed";
  errorMessage?: string;
}

export async function createGbpPost(input: GbpPostInput): Promise<number> {
  const db = await ensureSchema();
  const result = await db.execute({
    sql: `INSERT INTO gbp_posts
      (sku, product_type, signal_type, summary_fr, cta_url, image_url, velocity_score,
       price_drop_score, judge_score, judge_reasons, status, error_message)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [
      input.sku, input.productType, input.signalType, input.summaryFr, input.ctaUrl,
      input.imageUrl || null, input.velocityScore, input.priceDropScore,
      input.judgeScore, input.judgeReasons, input.status, input.errorMessage || null,
    ],
  });
  return Number(result.lastInsertRowid);
}

export interface GbpPostRow {
  id: number; sku: string; product_type: string; signal_type: string; summary_fr: string;
  cta_url: string; image_url: string | null; velocity_score: number; price_drop_score: number;
  judge_score: number | null; judge_reasons: string | null; status: string;
  gbp_post_name: string | null; error_message: string | null; created_at: number; published_at: number | null;
}

export async function getGbpPosts(status?: string, limit = 50): Promise<GbpPostRow[]> {
  const db = await ensureSchema();
  const result = status
    ? await db.execute({ sql: `SELECT * FROM gbp_posts WHERE status = ? ORDER BY created_at DESC LIMIT ?`, args: [status, limit] })
    : await db.execute({ sql: `SELECT * FROM gbp_posts ORDER BY created_at DESC LIMIT ?`, args: [limit] });
  return result.rows.map((row) => rowToObj(row) as unknown as GbpPostRow);
}

export async function getGbpPostById(id: number): Promise<GbpPostRow | null> {
  const db = await ensureSchema();
  const result = await db.execute({ sql: `SELECT * FROM gbp_posts WHERE id = ?`, args: [id] });
  if (result.rows.length === 0) return null;
  return rowToObj(result.rows[0]) as unknown as GbpPostRow;
}

export async function updateGbpPostStatus(
  id: number,
  status: "approved" | "published" | "rejected" | "failed",
  extra?: { gbpPostName?: string; errorMessage?: string },
): Promise<void> {
  const db = await ensureSchema();
  await db.execute({
    sql: `UPDATE gbp_posts SET status = ?, gbp_post_name = COALESCE(?, gbp_post_name),
      error_message = COALESCE(?, error_message),
      published_at = CASE WHEN ? = 'published' THEN strftime('%s','now') ELSE published_at END
      WHERE id = ?`,
    args: [status, extra?.gbpPostName || null, extra?.errorMessage || null, status, id],
  });
}

// ─── pSEO Subcategory Guides ──────────────────────────────────────────

export interface SubcategoryTrendStats {
  aosomCategory: string;
  shopifyCollectionId: string;
  shopifyCollectionTitle: string;
  inStockCount: number;
  minPrice: number;
  maxPrice: number;
  velocityScore: number;
  priceDropScore: number;
  blendedScore: number;
  topProducts: {
    sku: string; name: string; price: number; image1: string;
    shopify_product_id: string; shopify_handle: string; units_moved: number;
  }[];
}

/**
 * Trend stats aggregated per REAL, curated subcategory (collection_mappings rows with
 * collection_role='sub' — 28 as of 2026-09, each already verified against a real Shopify
 * collection, unlike the earlier SEO-articles lot which had to hand-fix guessed handles).
 * product_type is matched by PREFIX against aosom_category, since product_type carries
 * deeper leaf levels (e.g. "Patio & Garden > Lawn & Garden > Sheds" under the "Patio &
 * Garden > Lawn & Garden" sub mapping).
 *
 * Same blended velocity+price_drop scoring as getGbpTrendCandidates, just grouped at the
 * subcategory level instead of per-product, plus the real price range and in-stock count a
 * guide page needs. topProducts returns up to 3 real in-stock products for the comparison
 * section, ranked by units_moved (falls back to price desc when nothing moved recently —
 * still real products, never placeholders).
 */
export async function getSubcategoryTrendStats(): Promise<SubcategoryTrendStats[]> {
  const db = await ensureSchema();
  const subMappings = await db.execute(
    `SELECT aosom_category, shopify_collection_id, shopify_collection_title FROM collection_mappings WHERE collection_role = 'sub' ORDER BY aosom_category`,
  );

  const stats: SubcategoryTrendStats[] = [];
  for (const mappingRow of subMappings.rows) {
    const m = rowToObj(mappingRow);
    const aosomCategory = m.aosom_category as string;
    const productsResult = await db.execute({
      sql: `SELECT sku, name, price, image1, shopify_product_id, shopify_handle, qty
        FROM products WHERE product_type LIKE ? AND shopify_product_id IS NOT NULL AND qty > 0`,
      args: [`${aosomCategory}%`],
    });
    const s = await buildTrendStats(
      { aosomCategory, shopifyCollectionId: m.shopify_collection_id as string, shopifyCollectionTitle: m.shopify_collection_title as string },
      productsResult.rows.map((r) => rowToObj(r)),
    );
    if (s) stats.push(s);
  }

  return stats.sort((a, b) => b.blendedScore - a.blendedScore);
}

/**
 * Same trend stats, for an explicit set of Shopify product ids — the REAL membership of a
 * Shopify collection (see guide-collection-topics.ts). Only in-stock products that exist in
 * the catalog count. Returns null when none are in stock; inStockIds = the in-stock subset.
 */
export async function getTrendStatsForShopifyProductIds(
  meta: { aosomCategory: string; shopifyCollectionId: string; shopifyCollectionTitle: string },
  shopifyProductIds: string[],
): Promise<{ stats: SubcategoryTrendStats; inStockIds: string[] } | null> {
  const db = await ensureSchema();
  const rows: Record<string, unknown>[] = [];
  // Chunked: SQLite caps bound parameters per statement.
  for (let i = 0; i < shopifyProductIds.length; i += 400) {
    const chunk = shopifyProductIds.slice(i, i + 400);
    const res = await db.execute({
      sql: `SELECT sku, name, price, image1, shopify_product_id, shopify_handle, qty
        FROM products WHERE shopify_product_id IN (${chunk.map(() => "?").join(",")}) AND qty > 0`,
      args: chunk,
    });
    rows.push(...res.rows.map((r) => rowToObj(r)));
  }
  const stats = await buildTrendStats(meta, rows);
  return stats ? { stats, inStockIds: rows.map((o) => String(o.shopify_product_id)) } : null;
}

/** Shopify product ids of the in-stock catalog products whose product_type starts with a
 * category — used to measure overlap between a candidate collection and an existing guide. */
export async function getInStockShopifyIdsForCategory(aosomCategory: string): Promise<string[]> {
  const db = await ensureSchema();
  const res = await db.execute({
    sql: `SELECT shopify_product_id FROM products WHERE product_type LIKE ? AND shopify_product_id IS NOT NULL AND qty > 0`,
    args: [`${aosomCategory}%`],
  });
  return res.rows.map((r) => String(rowToObj(r).shopify_product_id));
}

/** Top-level product_type segments ("Home Furnishings", "Patio & Garden"…) — a collection
 * built on one of these is a whole store department, too broad for a buying guide. */
export async function getProductDepartments(): Promise<Set<string>> {
  const db = await ensureSchema();
  const res = await db.execute(`SELECT DISTINCT product_type FROM products WHERE product_type IS NOT NULL AND product_type != ''`);
  return new Set(res.rows.map((r) => String(rowToObj(r).product_type).split(" > ")[0].trim()));
}

async function buildTrendStats(
  meta: { aosomCategory: string; shopifyCollectionId: string; shopifyCollectionTitle: string },
  productRows: Record<string, unknown>[],
): Promise<SubcategoryTrendStats | null> {
  if (productRows.length === 0) return null; // no in-stock products → not a candidate at all
  const db = await ensureSchema();
  const windowStart = "cast(strftime('%s','now','-14 days') as integer)";

  const skus = productRows.map((o) => o.sku as string);
  const skuPlaceholders = skus.map(() => "?").join(",");

  const velocityResult = await db.execute({
    sql: `SELECT sku, SUM(old_qty - new_qty) as units_moved FROM price_history
      WHERE sku IN (${skuPlaceholders}) AND change_type = 'stock_change'
        AND detected_at > ${windowStart} AND old_qty > new_qty GROUP BY sku`,
    args: skus,
  });
  const priceDropResult = await db.execute({
    sql: `SELECT sku, MAX((old_price - new_price) / old_price) as drop_pct FROM price_history
      WHERE sku IN (${skuPlaceholders}) AND change_type = 'price_drop' AND detected_at > ${windowStart}
        AND old_price > 0 AND new_price < old_price GROUP BY sku`,
    args: skus,
  });

  const velocityBySku = new Map<string, number>();
  for (const row of velocityResult.rows) {
    const o = rowToObj(row);
    velocityBySku.set(o.sku as string, Number(o.units_moved) || 0);
  }
  const dropBySku = new Map<string, number>();
  for (const row of priceDropResult.rows) {
    const o = rowToObj(row);
    dropBySku.set(o.sku as string, Number(o.drop_pct) || 0);
  }

  let totalVelocity = 0;
  let maxDrop = 0;
  let minPrice = Infinity;
  let maxPrice = -Infinity;
  const products: SubcategoryTrendStats["topProducts"] = [];

  for (const o of productRows) {
    const sku = o.sku as string;
    const price = Number(o.price) || 0;
    if (price > 0) {
      minPrice = Math.min(minPrice, price);
      maxPrice = Math.max(maxPrice, price);
    }
    const velocity = velocityBySku.get(sku) || 0;
    totalVelocity += velocity;
    maxDrop = Math.max(maxDrop, dropBySku.get(sku) || 0);
    products.push({
      sku, name: (o.name as string) || "", price,
      image1: (o.image1 as string) || "",
      shopify_product_id: (o.shopify_product_id as string) || "",
      shopify_handle: (o.shopify_handle as string) || "",
      units_moved: velocity,
    });
  }

  products.sort((a, b) => b.units_moved - a.units_moved || b.price - a.price);

  return {
    aosomCategory: meta.aosomCategory,
    shopifyCollectionId: meta.shopifyCollectionId,
    shopifyCollectionTitle: meta.shopifyCollectionTitle,
    inStockCount: productRows.length,
    minPrice: minPrice === Infinity ? 0 : minPrice,
    maxPrice: maxPrice === -Infinity ? 0 : maxPrice,
    velocityScore: totalVelocity,
    priceDropScore: maxDrop,
    // Normalized against this subcategory's own scale isn't meaningful across only 28 rows
    // with wildly different volumes, so rank by a simple weighted sum instead — good enough
    // to pick a top-5 pilot, revisit if this graduates past the pilot stage.
    blendedScore: totalVelocity * 0.6 + maxDrop * 100 * 0.4,
    topProducts: products.slice(0, 3),
  };
}

export interface GuidePageInput {
  aosomCategory: string;
  shopifyCollectionId: string;
  shopifyCollectionTitle: string;
  status: "pending_review" | "skipped_empty";
  skipReason?: string;
  shopifyArticleId?: string;
  shopifyBlogId?: number;
  shopifyHandle?: string;
  title?: string;
  minPrice?: number;
  maxPrice?: number;
  inStockCount?: number;
  bodyHtml?: string;
  factCheckScore?: number;
  factCheckIssues?: string;
  qualityScore?: number;
  qualityReasons?: string;
  overallStatus?: string;
  /** Pre-retry snapshot — set only when the automatic revision pass ran (quality_score was
   * initially below RETRY_QUALITY_THRESHOLD). See guide-quality-pipeline.ts. */
  qualityScoreBeforeRetry?: number;
  factCheckScoreBeforeRetry?: number;
}

export async function createGuidePage(input: GuidePageInput): Promise<number> {
  const db = await ensureSchema();
  const result = await db.execute({
    sql: `INSERT INTO guide_pages
      (aosom_category, shopify_collection_id, shopify_collection_title, status, skip_reason,
       shopify_article_id, shopify_blog_id, shopify_handle, title, min_price, max_price, in_stock_count,
       body_html, fact_check_score, fact_check_issues, quality_score, quality_reasons, overall_status,
       quality_score_before_retry, fact_check_score_before_retry)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [
      input.aosomCategory, input.shopifyCollectionId, input.shopifyCollectionTitle,
      input.status, input.skipReason || null, input.shopifyArticleId || null,
      input.shopifyBlogId || null, input.shopifyHandle || null, input.title || null,
      input.minPrice ?? null, input.maxPrice ?? null, input.inStockCount ?? null,
      input.bodyHtml || null, input.factCheckScore ?? null, input.factCheckIssues || null,
      input.qualityScore ?? null, input.qualityReasons || null, input.overallStatus || null,
      input.qualityScoreBeforeRetry ?? null, input.factCheckScoreBeforeRetry ?? null,
    ],
  });
  return Number(result.lastInsertRowid);
}

export interface GuidePageRow {
  id: number; aosom_category: string; shopify_collection_id: string; shopify_collection_title: string;
  status: string; skip_reason: string | null; shopify_article_id: string | null;
  shopify_blog_id: number | null; shopify_handle: string | null; title: string | null;
  min_price: number | null; max_price: number | null; in_stock_count: number | null;
  body_html: string | null; fact_check_score: number | null; fact_check_issues: string | null;
  quality_score: number | null; quality_reasons: string | null; overall_status: string | null;
  quality_score_before_retry: number | null; fact_check_score_before_retry: number | null;
  /** SQLite datetime TEXT ('YYYY-MM-DD HH:MM:SS' UTC) of the guide's queued publish slot, or
   * null if not yet approved/scheduled. Mirrors the linked publication_queue row's
   * scheduled_at — see guide-scheduler.ts. */
  scheduled_publish_at: string | null;
  created_at: number;
}

export async function getGuidePages(): Promise<GuidePageRow[]> {
  const db = await ensureSchema();
  const result = await db.execute(`SELECT * FROM guide_pages ORDER BY created_at DESC`);
  return result.rows.map((row) => rowToObj(row) as unknown as GuidePageRow);
}

export async function getGuidePageByCategory(aosomCategory: string): Promise<GuidePageRow | null> {
  const db = await ensureSchema();
  const result = await db.execute({
    sql: `SELECT * FROM guide_pages WHERE aosom_category = ? ORDER BY created_at DESC LIMIT 1`,
    args: [aosomCategory],
  });
  if (result.rows.length === 0) return null;
  return rowToObj(result.rows[0]) as unknown as GuidePageRow;
}

export async function getGuidePageById(id: number): Promise<GuidePageRow | null> {
  const db = await ensureSchema();
  const result = await db.execute({ sql: `SELECT * FROM guide_pages WHERE id = ?`, args: [id] });
  if (result.rows.length === 0) return null;
  return rowToObj(result.rows[0]) as unknown as GuidePageRow;
}

export async function markGuidePagePublished(id: number): Promise<void> {
  const db = await ensureSchema();
  await db.execute({
    sql: `UPDATE guide_pages SET status = 'published', scheduled_publish_at = NULL WHERE id = ?`,
    args: [id],
  });
}

/** Records the queued publish slot on the guide row (does NOT change `status` — the guide
 * stays 'pending_review' until the queue publisher actually flips it to 'published'). Called
 * right after the matching publication_queue row is enqueued/rescheduled. */
export async function scheduleGuidePagePublish(id: number, scheduledAt: string): Promise<void> {
  const db = await ensureSchema();
  await db.execute({
    sql: `UPDATE guide_pages SET scheduled_publish_at = ? WHERE id = ?`,
    args: [scheduledAt, id],
  });
}

/** Clears a guide's scheduled slot (used when the operator cancels a pending schedule). */
export async function clearGuidePageSchedule(id: number): Promise<void> {
  const db = await ensureSchema();
  await db.execute({
    sql: `UPDATE guide_pages SET scheduled_publish_at = NULL WHERE id = ?`,
    args: [id],
  });
}

/** Backfill helper: sets body_html + the quality-pipeline verdict on an existing row (used to
 * retroactively populate guides created before these columns existed). */
export async function updateGuidePageVerdictAndBody(
  id: number,
  data: {
    bodyHtml: string;
    factCheckScore: number;
    factCheckIssues: string;
    qualityScore: number;
    qualityReasons: string;
    overallStatus: string;
  },
): Promise<void> {
  const db = await ensureSchema();
  await db.execute({
    sql: `UPDATE guide_pages SET body_html = ?, fact_check_score = ?, fact_check_issues = ?,
      quality_score = ?, quality_reasons = ?, overall_status = ? WHERE id = ?`,
    args: [data.bodyHtml, data.factCheckScore, data.factCheckIssues, data.qualityScore, data.qualityReasons, data.overallStatus, id],
  });
}

/** Retroactive-retry helper: same shape as updateGuidePageVerdictAndBody plus the pre-retry
 * scores, for applying the automatic revision pass to a guide that was already pending_review
 * before RETRY_QUALITY_THRESHOLD existed. */
export async function updateGuidePageRetryResult(
  id: number,
  data: {
    bodyHtml: string;
    factCheckScore: number;
    factCheckIssues: string;
    qualityScore: number;
    qualityReasons: string;
    overallStatus: string;
    qualityScoreBeforeRetry: number;
    factCheckScoreBeforeRetry: number;
  },
): Promise<void> {
  const db = await ensureSchema();
  await db.execute({
    sql: `UPDATE guide_pages SET body_html = ?, fact_check_score = ?, fact_check_issues = ?,
      quality_score = ?, quality_reasons = ?, overall_status = ?,
      quality_score_before_retry = ?, fact_check_score_before_retry = ? WHERE id = ?`,
    args: [
      data.bodyHtml, data.factCheckScore, data.factCheckIssues, data.qualityScore, data.qualityReasons,
      data.overallStatus, data.qualityScoreBeforeRetry, data.factCheckScoreBeforeRetry, id,
    ],
  });
}

// ─── Sync Runs ───────────────────────────────────────────────────────

export async function clearStaleLockIfNeeded(thresholdMinutes = 30): Promise<void> {
  const db = await ensureSchema();
  await db.execute({
    sql: `UPDATE sync_runs SET status = 'failed', completed_at = datetime('now'),
      error_messages = ?
    WHERE status = 'running'
      AND (strftime('%s','now') - strftime('%s', started_at)) > ?`,
    args: [
      JSON.stringify([`Stale lock cleared (timeout > ${thresholdMinutes} min)`]),
      thresholdMinutes * 60,
    ],
  });
}

export async function createSyncRun(): Promise<SyncRun> {
  const db = await ensureSchema();
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await db.execute({ sql: `INSERT INTO sync_runs (id, started_at, status) VALUES (?, ?, 'running')`, args: [id, now] });
  return { id, startedAt: now, completedAt: null, status: "running", totalProducts: 0, created: 0, updated: 0, archived: 0, errors: 0, errorMessages: [] };
}

export async function completeSyncRun(
  id: string,
  stats: { status: "completed" | "failed"; totalProducts: number; created: number; updated: number; archived: number; errors: number; errorMessages: string[] }
): Promise<void> {
  const db = await ensureSchema();
  const result = await db.execute({ sql: `UPDATE sync_runs SET completed_at=?, status=?, total_products=?, created=?, updated=?, archived=?, errors=?, error_messages=? WHERE id=? AND status='running'`, args: [new Date().toISOString(), stats.status, stats.totalProducts, stats.created, stats.updated, stats.archived, stats.errors, JSON.stringify(stats.errorMessages), id] });
  if ((result.rowsAffected ?? 0) === 0) {
    console.warn("[DB] completeSyncRun: no running row for id", id, "(already completed or id unknown)");
  }
}

export async function updateSyncRunTiming(id: string, timing: Record<string, number>): Promise<void> {
  try {
    const db = await ensureSchema();
    await db.execute({ sql: `UPDATE sync_runs SET timing_ms = ? WHERE id = ?`, args: [JSON.stringify(timing), id] });
  } catch (err) {
    // non-fatal — timing writes must not interrupt or mask sync errors
    console.warn("[DB] updateSyncRunTiming failed (non-fatal):", err instanceof Error ? err.message : String(err));
  }
}

export async function getSyncRuns(limit = 20): Promise<SyncRun[]> {
  const db = await ensureSchema();
  const result = await db.execute({ sql: `SELECT * FROM sync_runs ORDER BY started_at DESC LIMIT ?`, args: [limit] });
  return result.rows.map((r) => mapSyncRun(rowToObj(r)));
}

export async function getLatestSyncRun(): Promise<SyncRun | null> {
  const db = await ensureSchema();
  const result = await db.execute(`SELECT * FROM sync_runs ORDER BY started_at DESC LIMIT 1`);
  return result.rows.length > 0 ? mapSyncRun(rowToObj(result.rows[0])) : null;
}

// ─── Dashboard: cron + feed run tracking ─────────────────────────────────────

/** Record one cron invocation. status is "success" | "error". Never throws on its own
 * (callers wrap the real work; a failed write here must not mask the cron's own result). */
export async function recordCronRun(name: string, status: "success" | "error", detail?: string): Promise<void> {
  try {
    const db = await ensureSchema();
    await db.execute({
      sql: `INSERT INTO cron_runs (name, status, detail, ran_at) VALUES (?, ?, ?, ?)`,
      args: [name, status, detail ?? null, Math.floor(Date.now() / 1000)],
    });
  } catch (err) {
    console.error(`[cron_runs] failed to record run for ${name}:`, err);
  }
}

/** Record one feed fetch. Best-effort (never throws). */
export async function recordFeedSync(feedType: string, itemCount: number | null, status: "success" | "error", error?: string): Promise<void> {
  try {
    const db = await ensureSchema();
    await db.execute({
      sql: `INSERT INTO feed_syncs (feed_type, item_count, status, error, fetched_at) VALUES (?, ?, ?, ?, ?)`,
      args: [feedType, itemCount, status, error ?? null, Math.floor(Date.now() / 1000)],
    });
  } catch (err) {
    console.error(`[feed_syncs] failed to record fetch for ${feedType}:`, err);
  }
}

export interface CronRunSummary { name: string; status: string; detail: string | null; ranAt: number; }
export interface FeedSyncSummary {
  feedType: string;
  /** Epoch of the last SUCCESSFUL fetch; null if it has never succeeded. */
  lastSuccessAt: number | null;
  /** Item count of that last successful fetch. */
  itemCount: number | null;
  /** Status of the most recent attempt (any status): "success" | "error" | null (never run). */
  lastStatus: string | null;
}
export interface ErroredImportJob { id: string; groupKey: string; sku: string | null; error: string | null; updatedAt: string; }

/**
 * An import job a quality gate flagged (import-quality-gates.ts). `stage` and
 * `failures` are parsed from the job's `error` column, written as
 * `<pre|post>_publish_gate_failed:<comma-separated failure codes>`. `shopifyId` is
 * set only for `stage: "post"` — the product was created, then auto-unpublished by
 * the safety net; `stage: "pre"` jobs never reached Shopify at all.
 */
export interface NeedsReviewImportJob {
  id: string;
  groupKey: string;
  sku: string | null;
  stage: "pre" | "post" | "unknown";
  failures: string[];
  shopifyId: string | null;
  updatedAt: string;
}

export interface DashboardSummary {
  newProductsToday: number;
  draftsThisWeek: number;
  activePriceAlerts: number;
  crons: CronRunSummary[];
}

// ─── Dashboard metrics cache (in-memory, per-process, TTL) ──────────────
// The dashboard panels re-fire their COUNT/aggregate queries on every load/poll.
// A 5-minute TTL cache cuts repeated Turso row-reads for warm serverless instances
// (cache is per-instance and resets on cold start — acceptable; these panels tolerate
// minutes of staleness). Gated to production (Turso): local SQLite has no read quota,
// and bypassing in tests avoids cross-test contamination from a shared module cache.
const _metricsCache = new Map<string, { data: unknown; expires: number }>();
const METRICS_TTL_MS = 5 * 60 * 1000;

async function cachedMetric<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
  if (!process.env.TURSO_DATABASE_URL) return fn(); // no cache locally / in tests
  const hit = _metricsCache.get(key);
  if (hit && Date.now() < hit.expires) return hit.data as T;
  const data = await fn();
  _metricsCache.set(key, { data, expires: Date.now() + ttlMs });
  return data;
}

/** "Résumé du jour" DB metrics (Meta-Ads revenue is merged client-side from /api/ads/insights). */
export async function getDashboardSummary(): Promise<DashboardSummary> {
  return cachedMetric("dashboard_summary", METRICS_TTL_MS, _loadDashboardSummary);
}

async function _loadDashboardSummary(): Promise<DashboardSummary> {
  const db = await ensureSchema();
  const now = new Date();
  const todayStart = startOfUtcDayEpoch(now);
  const weekAgo = epochDaysAgo(now, 7);
  const [newProd, drafts, alerts, crons] = await Promise.all([
    // "new_product" is logged in price_history when a SKU is first seen (canonical import signal).
    db.execute({ sql: `SELECT COUNT(*) AS c FROM price_history WHERE change_type = 'new_product' AND detected_at >= ?`, args: [todayStart] }),
    db.execute({ sql: `SELECT COUNT(*) AS c FROM facebook_drafts WHERE created_at >= ?`, args: [weekAgo] }),
    db.execute({ sql: `SELECT COUNT(*) AS c FROM price_alerts WHERE confirmed = 1` }),
    // Latest run per cron (single-MAX bare-column rule picks status/detail from the newest row).
    db.execute({ sql: `SELECT name, status, detail, MAX(ran_at) AS ran_at FROM cron_runs GROUP BY name ORDER BY name ASC` }),
  ]);
  return {
    newProductsToday: Number(rowToObj(newProd.rows[0]).c) || 0,
    draftsThisWeek: Number(rowToObj(drafts.rows[0]).c) || 0,
    activePriceAlerts: Number(rowToObj(alerts.rows[0]).c) || 0,
    crons: crons.rows.map((r) => {
      const o = rowToObj(r);
      return { name: o.name as string, status: o.status as string, detail: (o.detail as string) ?? null, ranAt: Number(o.ran_at) || 0 };
    }),
  };
}

export interface PriceFloorAlert {
  belowFloorCount: number;
  total: number;
  /** Below-floor variants auto-corrected on Shopify in the last audit. */
  corrected: number;
  /** Below-floor variants whose correction failed (need manual attention). */
  failed: number;
  /** Below-floor variants deferred past the per-run cap (corrected on a later run). */
  deferred: number;
  auditedAt: number | null; // epoch seconds of the last audit, null if never run
  topItems: {
    sku: string;
    shopify_price: number;
    aosom_price: number;
    gap: number;
    corrected_price?: number;
    status?: "corrected" | "failed";
    error?: string;
  }[];
}

export interface DashboardAlerts {
  erroredImportJobs: ErroredImportJob[];
  /** Import jobs a quality gate (import-quality-gates.ts) flagged — pre or post publish. */
  needsReviewImportJobs: NeedsReviewImportJob[];
  staleDraftCount: number;
  feeds: FeedSyncSummary[];
  /** Last price-floor audit summary (from settings.price_audit_result). null if never run. */
  priceFloor: PriceFloorAlert | null;
}

/** "Alertes" DB metrics (Meta token expiry is added by the route via debug_token). */
export async function getDashboardAlerts(): Promise<DashboardAlerts> {
  return cachedMetric("dashboard_alerts", METRICS_TTL_MS, _loadDashboardAlerts);
}

async function _loadDashboardAlerts(): Promise<DashboardAlerts> {
  const db = await ensureSchema();
  const weekAgo = epochDaysAgo(new Date(), 7);
  const [errs, needsReview, stale, feeds, priceAudit] = await Promise.all([
    db.execute({ sql: `SELECT id, group_key, product_data, error, updated_at FROM import_jobs WHERE status = 'error' ORDER BY updated_at DESC LIMIT 20` }),
    db.execute({ sql: `SELECT id, group_key, product_data, error, shopify_id, updated_at FROM import_jobs WHERE status = 'needs_review' ORDER BY updated_at DESC LIMIT 20` }),
    db.execute({ sql: `SELECT COUNT(*) AS c FROM facebook_drafts WHERE status IN ('draft', 'pending') AND created_at < ?`, args: [weekAgo] }),
    // Per feed: time + count of the last SUCCESS, plus the status of the most recent
    // attempt (so a feed whose latest fetch errored is flagged even if an older success exists).
    db.execute({ sql: `SELECT f.feed_type AS feed_type,
        MAX(CASE WHEN f.status = 'success' THEN f.fetched_at END) AS last_success_at,
        (SELECT s.status FROM feed_syncs s WHERE s.feed_type = f.feed_type ORDER BY s.fetched_at DESC, s.id DESC LIMIT 1) AS last_status,
        (SELECT s.item_count FROM feed_syncs s WHERE s.feed_type = f.feed_type AND s.status = 'success' ORDER BY s.fetched_at DESC, s.id DESC LIMIT 1) AS item_count
      FROM feed_syncs f GROUP BY f.feed_type ORDER BY f.feed_type ASC` }),
    // Last price-floor audit summary (written by /api/health/price-audit). Cheap one-row read;
    // the expensive Shopify comparison runs in that endpoint, never on dashboard load.
    db.execute({ sql: `SELECT value FROM settings WHERE key = 'price_audit_result'` }),
  ]);
  const erroredImportJobs: ErroredImportJob[] = errs.rows.map((r) => {
    const o = rowToObj(r);
    let sku: string | null = null;
    try {
      const pd = JSON.parse((o.product_data as string) || "{}") as Record<string, unknown>;
      const variants = pd.variants as Array<{ sku?: string }> | undefined;
      sku = (pd.sku as string) || (pd.SKU as string) || (variants && variants[0]?.sku) || null;
    } catch { /* product_data not JSON — fall back to group_key */ }
    return { id: o.id as string, groupKey: o.group_key as string, sku, error: (o.error as string) ?? null, updatedAt: (o.updated_at as string) ?? "" };
  });
  const needsReviewImportJobs: NeedsReviewImportJob[] = needsReview.rows.map((r) => {
    const o = rowToObj(r);
    let sku: string | null = null;
    try {
      const pd = JSON.parse((o.product_data as string) || "{}") as Record<string, unknown>;
      const variants = pd.variants as Array<{ sku?: string }> | undefined;
      sku = (pd.sku as string) || (pd.SKU as string) || (variants && variants[0]?.sku) || null;
    } catch { /* product_data not JSON — fall back to group_key */ }
    // Format written by importToShopify: "<pre|post>_publish_gate_failed:code1,code2".
    const raw = (o.error as string) ?? "";
    const m = /^(pre|post)_publish_gate_failed:(.*)$/.exec(raw);
    const stage: NeedsReviewImportJob["stage"] = m ? (m[1] as "pre" | "post") : "unknown";
    const failures = m && m[2] ? m[2].split(",").filter(Boolean) : [];
    return {
      id: o.id as string,
      groupKey: o.group_key as string,
      sku,
      stage,
      failures,
      shopifyId: (o.shopify_id as string) || null,
      updatedAt: (o.updated_at as string) ?? "",
    };
  });
  let priceFloor: PriceFloorAlert | null = null;
  if (priceAudit.rows.length > 0) {
    try {
      const s = JSON.parse((rowToObj(priceAudit.rows[0]).value as string) || "{}") as Record<string, unknown>;
      priceFloor = {
        belowFloorCount: Number(s.belowFloor) || 0,
        total: Number(s.total) || 0,
        corrected: Number(s.corrected) || 0,
        failed: Number(s.failed) || 0,
        deferred: Number(s.deferred) || 0,
        auditedAt: s.auditedAt != null ? Number(s.auditedAt) : null,
        topItems: Array.isArray(s.topItems) ? (s.topItems as PriceFloorAlert["topItems"]) : [],
      };
    } catch { /* malformed setting — treat as no audit */ }
  }
  return {
    erroredImportJobs,
    needsReviewImportJobs,
    staleDraftCount: Number(rowToObj(stale.rows[0]).c) || 0,
    feeds: feeds.rows.map((r) => {
      const o = rowToObj(r);
      return {
        feedType: o.feed_type as string,
        lastSuccessAt: o.last_success_at != null ? Number(o.last_success_at) : null,
        itemCount: o.item_count != null ? Number(o.item_count) : null,
        lastStatus: (o.last_status as string) ?? null,
      };
    }),
    priceFloor,
  };
}

function mapSyncRun(row: Record<string, unknown>): SyncRun {
  return {
    id: row.id as string,
    startedAt: row.started_at as string,
    completedAt: (row.completed_at as string) || null,
    status: row.status as SyncRun["status"],
    totalProducts: (row.total_products as number) || 0,
    created: (row.created as number) || 0,
    updated: (row.updated as number) || 0,
    archived: (row.archived as number) || 0,
    errors: (row.errors as number) || 0,
    errorMessages: JSON.parse((row.error_messages as string) || "[]"),
    timingMs: (() => { try { return row.timing_ms ? JSON.parse(row.timing_ms as string) : undefined; } catch { return undefined; } })(),
  };
}

// ─── Sync Logs ───────────────────────────────────────────────────────

export async function addSyncLogsBatch(entries: Omit<SyncLogEntry, "id">[]): Promise<void> {
  const db = await ensureSchema();
  const stmts = entries.map((e) => ({
    sql: `INSERT INTO sync_logs (id, sync_run_id, timestamp, shopify_product_id, sku, action, field, old_value, new_value) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [crypto.randomUUID(), e.syncRunId, e.timestamp, e.shopifyProductId, e.sku, e.action, e.field, e.oldValue, e.newValue],
  }));
  // sync_logs rows are small (9 cols) — 100 is fine, not the sync bottleneck
  for (let i = 0; i < stmts.length; i += 100) {
    await db.batch(stmts.slice(i, i + 100), "write");
  }
}

/**
 * Why a price moved. Written to `sync_logs.field` so every correction says which layer
 * of the price protection produced it (see src/lib/price-protection.ts).
 *
 *  - `reconciliation` — the hourly Turso↔Shopify sweep found a gap and closed it.
 *  - `sync_retry`     — the daily sync's write-then-verify loop had to retry the write.
 *  - `hausse_20pct`   — an Aosom increase >20%; the price was NOT pushed and the product
 *                       was drafted for manual approval. Logged so the held change is
 *                       auditable rather than invisible.
 */
export type PriceCorrectionReason = "reconciliation" | "sync_retry" | "hausse_20pct";

/** The stable `sync_logs.action` value for every price-protection entry. */
export const PRICE_CORRECTION_ACTION = "price_correction";

export interface PriceCorrectionLog {
  sku: string;
  shopifyProductId: string | null;
  /** The price Shopify was showing before the correction. */
  oldPriceShopify: number;
  /** The price Turso says it should be (the Aosom feed price under PRICE_MARKUP = 0). */
  newPriceTurso: number;
  reason: PriceCorrectionReason;
}

/**
 * Which of these correction entries represent a genuine below-floor FIX — the price
 * moved UP because Shopify was under the Aosom floor. `hausse_20pct` is the opposite
 * shape (a supplier increase deliberately held back, LAYER 5), never an incident. Pure
 * so the filter is unit-testable without touching sync_logs or price_floor_incidents.
 */
export function filterFloorIncidents(entries: PriceCorrectionLog[]): PriceCorrectionLog[] {
  return entries.filter((e) => e.reason !== "hausse_20pct" && e.oldPriceShopify < e.newPriceTurso);
}

function sourceForCorrectionReason(reason: PriceCorrectionReason): PriceFloorIncidentSource {
  return reason === "reconciliation" ? "price_reconcile" : "sync_push";
}

/**
 * Persist price corrections to `sync_logs` — permanent, queryable traceability for every
 * price the protection layers touched.
 *
 * `sync_logs.sync_run_id` is NOT NULL, and a reconciliation is not a sync, so these rows
 * carry a SYNTHETIC id of the form `reconcile-<ISO timestamp>` instead of creating a row
 * in `sync_runs`. That keeps the sync-history page and `/api/health`'s `lastSync` showing
 * real catalog syncs rather than being flooded by hourly reconciles, while still grouping
 * every correction from one run under a single greppable key.
 *
 * Batched through addSyncLogsBatch, so a 300-correction run is 3 round trips, not 300.
 *
 * TASK 3: shared by both job1-sync.ts (Phase 2 push, reasons sync_retry/hausse_20pct)
 * and price-reconcile.ts (reason reconciliation) — the single choke point for both, so
 * the below-floor subset (filterFloorIncidents) only needs logging to
 * price_floor_incidents here, once, instead of at each caller.
 */
export async function recordPriceCorrections(
  runId: string,
  entries: PriceCorrectionLog[],
): Promise<number> {
  if (entries.length === 0) return 0;
  const timestamp = new Date().toISOString();
  await addSyncLogsBatch(
    entries.map((e) => ({
      syncRunId: runId,
      timestamp,
      shopifyProductId: e.shopifyProductId,
      sku: e.sku,
      action: PRICE_CORRECTION_ACTION,
      field: e.reason,
      oldValue: e.oldPriceShopify.toFixed(2),
      newValue: e.newPriceTurso.toFixed(2),
    })),
  );

  for (const e of filterFloorIncidents(entries)) {
    try {
      await recordPriceFloorIncident({
        sku: e.sku, oldPrice: e.oldPriceShopify, newPrice: e.newPriceTurso,
        source: sourceForCorrectionReason(e.reason),
      });
    } catch (err) {
      console.error(`[recordPriceCorrections] failed to record price_floor_incident for ${e.sku}:`, err);
    }
  }

  return entries.length;
}

/** Build the synthetic run id shared by every correction of one reconciliation pass. */
export function newReconcileRunId(now: Date = new Date()): string {
  return `reconcile-${now.toISOString()}`;
}

export async function getSyncLogs(syncRunId: string, limit = 500): Promise<SyncLogEntry[]> {
  const db = await ensureSchema();
  const result = await db.execute({ sql: `SELECT * FROM sync_logs WHERE sync_run_id = ? ORDER BY timestamp DESC LIMIT ?`, args: [syncRunId, limit] });
  return result.rows.map((r) => mapSyncLog(rowToObj(r)));
}

function mapSyncLog(row: Record<string, unknown>): SyncLogEntry {
  return {
    id: row.id as string,
    syncRunId: row.sync_run_id as string,
    timestamp: row.timestamp as string,
    shopifyProductId: (row.shopify_product_id as string) || null,
    sku: row.sku as string,
    action: row.action as SyncLogEntry["action"],
    field: row.field as ChangeType,
    oldValue: (row.old_value as string) || null,
    newValue: (row.new_value as string) || null,
  };
}

// ─── Image Compliance (pos-1) ────────────────────────────────────────

export interface ImageComplianceCandidate {
  sku: string;
  shopifyProductId: string;
  name: string;
}

/**
 * Products eligible for a pos-1 image-compliance check: live on Shopify
 * (shopify_product_id set) and never checked (image_checked_at IS NULL — the flag is
 * reset to NULL by refreshProducts whenever image1 changes). Deduped to ONE row per
 * Shopify product (variants share an id) and ordered newest-import-first so fresh
 * products are prioritized, per the auto-compliance spec.
 */
export async function getImageComplianceCandidates(limit: number): Promise<ImageComplianceCandidate[]> {
  const db = await ensureSchema();
  const result = await db.execute({
    sql: `SELECT shopify_product_id AS shopify_product_id,
                 MIN(sku) AS sku,
                 MAX(name) AS name,
                 MAX(created_at) AS created_at
          FROM products
          WHERE shopify_product_id IS NOT NULL AND shopify_product_id <> ''
            AND image_checked_at IS NULL
          GROUP BY shopify_product_id
          ORDER BY created_at DESC
          LIMIT ?`,
    args: [Math.max(0, Math.floor(limit))],
  });
  return result.rows.map((r) => {
    const o = rowToObj(r);
    return {
      sku: (o.sku as string) || "",
      shopifyProductId: String(o.shopify_product_id || ""),
      name: (o.name as string) || "",
    };
  });
}

/**
 * Stamp image_checked_at=now on every SKU row of the given Shopify products so they are
 * not re-classified until image1 changes again. No-op on an empty list.
 *
 * `signatures`, when given, also stamps image_gallery_signature — the verified pos-1
 * image's URL stem (imageUrlStem()) at check time. checkGalleryDrift() (image-compliance-
 * drift.ts) compares this against the LIVE Shopify pos-1 stem on a later pass and resets
 * both columns to NULL when they diverge, so a product whose gallery changed after being
 * checked falls back into the normal classification queue instead of staying silently
 * "checked" forever. A product without an entry in `signatures` keeps its prior signature
 * untouched (older callers that never learned this parameter).
 */
export async function markImageChecked(
  shopifyProductIds: string[],
  signatures?: Map<string, string>,
): Promise<void> {
  if (shopifyProductIds.length === 0) return;
  const db = await ensureSchema();
  const now = Math.floor(Date.now() / 1000);
  const stmts = shopifyProductIds.map((id) => {
    const sig = signatures?.get(id);
    return sig !== undefined
      ? {
          sql: `UPDATE products SET image_checked_at = ?, image_gallery_signature = ? WHERE shopify_product_id = ?`,
          args: [now, sig, id],
        }
      : { sql: `UPDATE products SET image_checked_at = ? WHERE shopify_product_id = ?`, args: [now, id] };
  });
  for (let i = 0; i < stmts.length; i += 100) {
    await db.batch(stmts.slice(i, i + 100), "write");
  }
}

/**
 * Reset image_checked_at + image_gallery_signature to NULL for the given Shopify products —
 * the counterpart to markImageChecked, used when checkGalleryDrift() finds the live pos-1
 * stem no longer matches what was last verified. No-op on an empty list.
 */
export async function resetImageChecked(shopifyProductIds: string[]): Promise<void> {
  if (shopifyProductIds.length === 0) return;
  const db = await ensureSchema();
  const stmts = shopifyProductIds.map((id) => ({
    sql: `UPDATE products SET image_checked_at = NULL, image_gallery_signature = NULL WHERE shopify_product_id = ?`,
    args: [id],
  }));
  for (let i = 0; i < stmts.length; i += 100) {
    await db.batch(stmts.slice(i, i + 100), "write");
  }
}

/**
 * Products already marked checked (image_checked_at NOT NULL), oldest-checked first — the
 * candidate pool for checkGalleryDrift(). Oldest first because a stale check is more likely
 * to have drifted, and it makes eventual coverage of the whole checked set fair over time.
 */
export async function getCheckedProductsForDriftScan(
  limit: number,
): Promise<Array<{ shopifyProductId: string; sku: string; signature: string | null }>> {
  const db = await ensureSchema();
  const result = await db.execute({
    sql: `SELECT shopify_product_id, MIN(sku) AS sku, MAX(image_gallery_signature) AS image_gallery_signature
          FROM products
          WHERE shopify_product_id IS NOT NULL AND shopify_product_id != '' AND image_checked_at IS NOT NULL
          GROUP BY shopify_product_id
          ORDER BY MIN(image_checked_at) ASC
          LIMIT ?`,
    args: [limit],
  });
  return result.rows.map((r) => {
    const o = rowToObj(r);
    return {
      shopifyProductId: String(o.shopify_product_id),
      sku: String(o.sku || ""),
      signature: (o.image_gallery_signature as string) || null,
    };
  });
}

/**
 * All live Shopify products, one row per Shopify product, with their Aosom feed image set
 * (image1..7). Used by the catalog-wide pos-1 audit, which needs the FEED images too — the
 * Shopify gallery is not always a superset (the feed rotates images after import).
 * `onlyUnchecked` restricts to products the compliance pass has never classified.
 */
export async function getPos1AuditProducts(opts: {
  onlyUnchecked?: boolean;
  limit?: number;
} = {}): Promise<Array<{ sku: string; shopifyProductId: string; name: string; feedImages: string[] }>> {
  const db = await ensureSchema();
  const where = ["shopify_product_id IS NOT NULL", "shopify_product_id <> ''"];
  if (opts.onlyUnchecked) where.push("image_checked_at IS NULL");
  const limitSql = opts.limit && opts.limit > 0 ? ` LIMIT ${Math.floor(opts.limit)}` : "";
  const result = await db.execute(
    `SELECT shopify_product_id, MIN(sku) AS sku, MAX(name) AS name, MAX(created_at) AS created_at,
            MAX(image1) AS image1, MAX(image2) AS image2, MAX(image3) AS image3, MAX(image4) AS image4,
            MAX(image5) AS image5, MAX(image6) AS image6, MAX(image7) AS image7
     FROM products
     WHERE ${where.join(" AND ")}
     GROUP BY shopify_product_id
     ORDER BY created_at DESC${limitSql}`,
  );
  return result.rows.map((r) => {
    const o = rowToObj(r);
    return {
      sku: (o.sku as string) || "",
      shopifyProductId: String(o.shopify_product_id || ""),
      name: (o.name as string) || "",
      feedImages: [o.image1, o.image2, o.image3, o.image4, o.image5, o.image6, o.image7]
        .map((v) => (typeof v === "string" ? v.trim() : ""))
        .filter(Boolean),
    };
  });
}

/**
 * Aosom feed images (image1..7) for a specific set of Shopify products, keyed by Shopify
 * product id. The daily guard needs the feed for at most ~20 candidates per run, so it asks
 * for exactly those rather than paying for the whole catalogue.
 */
export async function getFeedImagesForProducts(shopifyProductIds: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  const unique = [...new Set(shopifyProductIds.filter(Boolean))];
  if (unique.length === 0) return out;
  const db = await ensureSchema();
  for (let i = 0; i < unique.length; i += 100) {
    const chunk = unique.slice(i, i + 100);
    const result = await db.execute({
      sql: `SELECT shopify_product_id,
                   MAX(image1) AS image1, MAX(image2) AS image2, MAX(image3) AS image3,
                   MAX(image4) AS image4, MAX(image5) AS image5, MAX(image6) AS image6,
                   MAX(image7) AS image7
            FROM products
            WHERE shopify_product_id IN (${chunk.map(() => "?").join(",")})
            GROUP BY shopify_product_id`,
      args: chunk,
    });
    for (const r of result.rows) {
      const o = rowToObj(r);
      out.set(
        String(o.shopify_product_id),
        [o.image1, o.image2, o.image3, o.image4, o.image5, o.image6, o.image7]
          .map((v) => (typeof v === "string" ? v.trim() : ""))
          .filter(Boolean),
      );
    }
  }
  return out;
}

// ─── Vision classification cache ─────────────────────────────────────

export interface CachedImageVerdict {
  compliant: boolean;
  reason: string;
  /** Model self-reported confidence 0..1. Undefined for a row cached before this column
   *  existed — that is "unknown", never "low". */
  confidence?: number;
}

/** Look up cached verdicts for a batch of photo stems. Missing stems are simply absent. */
/** SKU → supplier-declared material (Aosom feed `material`), for the rich ad feeds. */
export async function getSupplierMaterials(): Promise<Map<string, string>> {
  const db = await ensureSchema();
  const result = await db.execute("SELECT sku, material FROM products WHERE material IS NOT NULL AND material <> ''");
  const out = new Map<string, string>();
  for (const r of result.rows) {
    const o = rowToObj(r);
    out.set(String(o.sku), String(o.material));
  }
  return out;
}

export async function getCachedImageVerdicts(stems: string[]): Promise<Map<string, CachedImageVerdict>> {
  const out = new Map<string, CachedImageVerdict>();
  const unique = [...new Set(stems.filter(Boolean))];
  if (unique.length === 0) return out;
  const db = await ensureSchema();
  for (let i = 0; i < unique.length; i += 200) {
    const chunk = unique.slice(i, i + 200);
    const result = await db.execute({
      sql: `SELECT url_stem, compliant, reason, confidence FROM image_classifications
            WHERE url_stem IN (${chunk.map(() => "?").join(",")})`,
      args: chunk,
    });
    for (const r of result.rows) {
      const o = rowToObj(r);
      out.set(String(o.url_stem), {
        compliant: Number(o.compliant) === 1,
        reason: (o.reason as string) || "",
        confidence: o.confidence === null || o.confidence === undefined ? undefined : Number(o.confidence),
      });
    }
  }
  return out;
}

/** Persist a photo verdict. Idempotent: re-classifying the same stem overwrites it. */
export async function putCachedImageVerdict(
  stem: string,
  verdict: CachedImageVerdict,
  meta: { model: string; sampleUrl: string },
): Promise<void> {
  if (!stem) return;
  const db = await ensureSchema();
  await db.execute({
    sql: `INSERT INTO image_classifications (url_stem, compliant, reason, model, sample_url, confidence)
          VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT(url_stem) DO UPDATE SET
            compliant=excluded.compliant, reason=excluded.reason,
            model=excluded.model, sample_url=excluded.sample_url,
            confidence=excluded.confidence,
            created_at=strftime('%s','now')`,
    args: [
      stem, verdict.compliant ? 1 : 0, verdict.reason.slice(0, 400),
      meta.model, meta.sampleUrl.slice(0, 500), verdict.confidence ?? null,
    ],
  });
}

// ─── Ad photo style cache (lifestyle vs studio) ──────────────────────

/** Look up cached photo styles for a batch of stems. Missing stems are simply absent. */
export async function getCachedImageStyles(stems: string[]): Promise<Map<string, AdImageStyle>> {
  const out = new Map<string, AdImageStyle>();
  const unique = [...new Set(stems.filter(Boolean))];
  if (unique.length === 0) return out;
  const db = await ensureSchema();
  for (let i = 0; i < unique.length; i += 200) {
    const chunk = unique.slice(i, i + 200);
    const result = await db.execute({
      sql: `SELECT url_stem, style FROM image_styles WHERE url_stem IN (${chunk.map(() => "?").join(",")})`,
      args: chunk,
    });
    for (const r of result.rows) {
      const o = rowToObj(r);
      if (o.style === "lifestyle" || o.style === "studio") out.set(String(o.url_stem), o.style);
    }
  }
  return out;
}

/** Persist photo styles. Idempotent: re-classifying a stem overwrites it. */
export async function putCachedImageStyles(rows: Array<{ stem: string; style: AdImageStyle; sampleUrl: string }>): Promise<void> {
  const valid = rows.filter((r) => r.stem);
  if (valid.length === 0) return;
  const db = await ensureSchema();
  for (let i = 0; i < valid.length; i += 100) {
    await db.batch(valid.slice(i, i + 100).map((r) => ({
      sql: `INSERT INTO image_styles (url_stem, style, sample_url) VALUES (?, ?, ?)
            ON CONFLICT(url_stem) DO UPDATE SET style=excluded.style, sample_url=excluded.sample_url,
              created_at=strftime('%s','now')`,
      args: [r.stem, r.style, r.sampleUrl.slice(0, 500)],
    })), "write");
  }
}

// ─── pos-1 image review queue ────────────────────────────────────────

export interface ImageReviewRow {
  id: number;
  shopifyProductId: string;
  sku: string;
  name: string;
  currentUrl: string;
  currentReason: string;
  proposedImageId: string | null;
  proposedUrl: string;
  proposedPosition: number | null;
  proposedReason: string;
  source: "shopify" | "feed";
  status: "pending" | "approved" | "rejected" | "applied" | "failed";
  error: string | null;
  createdAt: number;
}

function toImageReviewRow(o: Record<string, unknown>): ImageReviewRow {
  return {
    id: Number(o.id),
    shopifyProductId: String(o.shopify_product_id || ""),
    sku: (o.sku as string) || "",
    name: (o.name as string) || "",
    currentUrl: (o.current_url as string) || "",
    currentReason: (o.current_reason as string) || "",
    proposedImageId: o.proposed_image_id ? String(o.proposed_image_id) : null,
    proposedUrl: (o.proposed_url as string) || "",
    proposedPosition: o.proposed_position === null || o.proposed_position === undefined ? null : Number(o.proposed_position),
    proposedReason: (o.proposed_reason as string) || "",
    source: (o.source as "shopify" | "feed") || "shopify",
    status: (o.status as ImageReviewRow["status"]) || "pending",
    error: (o.error as string) || null,
    createdAt: Number(o.created_at || 0),
  };
}

/**
 * Queue (or refresh) ONE open pos-1 swap proposal for a product. The partial-unique index
 * keeps a single open row per product, so a re-audit updates the proposal in place instead
 * of stacking duplicates. Returns the row id.
 */
export async function upsertImageReview(input: {
  shopifyProductId: string;
  sku: string;
  name: string;
  currentUrl: string;
  currentReason: string;
  proposedImageId: string | null;
  proposedUrl: string;
  proposedPosition: number | null;
  proposedReason: string;
  source: "shopify" | "feed";
}): Promise<number> {
  const db = await ensureSchema();
  const existing = await db.execute({
    sql: `SELECT id FROM image_review_queue WHERE shopify_product_id = ? AND status IN ('pending','approved') LIMIT 1`,
    args: [input.shopifyProductId],
  });
  if (existing.rows.length > 0) {
    const id = Number(rowToObj(existing.rows[0]).id);
    await db.execute({
      sql: `UPDATE image_review_queue SET current_url=?, current_reason=?, proposed_image_id=?,
              proposed_url=?, proposed_position=?, proposed_reason=?, source=?, status='pending', error=NULL
            WHERE id = ?`,
      args: [input.currentUrl, input.currentReason.slice(0, 400), input.proposedImageId,
        input.proposedUrl, input.proposedPosition, input.proposedReason.slice(0, 400), input.source, id],
    });
    return id;
  }
  const result = await db.execute({
    sql: `INSERT INTO image_review_queue
            (shopify_product_id, sku, name, current_url, current_reason,
             proposed_image_id, proposed_url, proposed_position, proposed_reason, source)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [input.shopifyProductId, input.sku, input.name, input.currentUrl, input.currentReason.slice(0, 400),
      input.proposedImageId, input.proposedUrl, input.proposedPosition, input.proposedReason.slice(0, 400), input.source],
  });
  return Number(result.lastInsertRowid ?? 0);
}

/** List review rows, newest first. `status` omitted → pending only. */
export async function listImageReviews(status: ImageReviewRow["status"] | "all" = "pending", limit = 200): Promise<ImageReviewRow[]> {
  const db = await ensureSchema();
  const result = status === "all"
    ? await db.execute({ sql: `SELECT * FROM image_review_queue ORDER BY created_at DESC LIMIT ?`, args: [limit] })
    : await db.execute({ sql: `SELECT * FROM image_review_queue WHERE status = ? ORDER BY created_at DESC LIMIT ?`, args: [status, limit] });
  return result.rows.map((r) => toImageReviewRow(rowToObj(r)));
}

export async function getImageReview(id: number): Promise<ImageReviewRow | null> {
  const db = await ensureSchema();
  const result = await db.execute({ sql: `SELECT * FROM image_review_queue WHERE id = ?`, args: [id] });
  if (result.rows.length === 0) return null;
  return toImageReviewRow(rowToObj(result.rows[0]));
}

/** Move a review row to a decided state. `error` is only meaningful for 'failed'. */
export async function setImageReviewStatus(
  id: number,
  status: ImageReviewRow["status"],
  error?: string,
): Promise<void> {
  const db = await ensureSchema();
  await db.execute({
    sql: `UPDATE image_review_queue SET status = ?, error = ?, decided_at = strftime('%s','now') WHERE id = ?`,
    args: [status, error ? error.slice(0, 400) : null, id],
  });
}

/**
 * Record the Shopify image id a feed-only proposal got once it was ingested.
 *
 * Before the upload there is no id to store — the clean photo lived only in the Aosom feed.
 * Writing it back means the row now describes a plain reorder, so a re-run (or a human
 * re-opening the row) promotes the existing photo instead of uploading a second copy.
 */
export async function setImageReviewProposedImageId(id: number, imageId: string): Promise<void> {
  const db = await ensureSchema();
  await db.execute({
    sql: `UPDATE image_review_queue SET proposed_image_id = ? WHERE id = ?`,
    args: [imageId, id],
  });
}

/** Counts per status, for the dashboard badge. */
export async function countImageReviews(): Promise<Record<string, number>> {
  const db = await ensureSchema();
  const result = await db.execute(`SELECT status, COUNT(*) AS n FROM image_review_queue GROUP BY status`);
  const out: Record<string, number> = {};
  for (const r of result.rows) {
    const o = rowToObj(r);
    out[String(o.status)] = Number(o.n);
  }
  return out;
}

// ─── Import Jobs ─────────────────────────────────────────────────────

const IMPORT_JOB_COLUMNS = new Set([
  "status", "content", "shopify_id", "error", "product_data", "group_key",
]);

/**
 * Upsert an import job keyed by group_key, returning the row's ACTUAL id.
 *
 * The ON CONFLICT(group_key) branch keeps the pre-existing row's id, so the caller
 * MUST NOT assume the id it passed in was used — a stale row from an earlier failed
 * attempt keeps its old id and the passed-in id is discarded. Returning the real id
 * (via RETURNING) lets the caller address the row it actually owns; trusting the
 * passed-in id caused "Job <uuid> not found" on re-imports of a previously-failed group.
 *
 * The conflict branch ALSO clears shopify_id/content/error, not just status. Aosom's
 * PSIN groups every BTU/capacity + colour combination of a model under ONE group_key
 * (confirmed live 2026-10-02: 823-058V81BK/WT [8,000 BTU] and 823-058V83BK/WT [10,000
 * BTU] all share PSIN 256L5LETCAO00), but these combinations have historically been
 * imported to Shopify as SEPARATE products. Queuing a never-imported combination (83)
 * whose group_key was previously used by an already-imported sibling (81) used to
 * leave that sibling's shopify_id sitting on the row — status reset to 'pending', but
 * shopify_id still set. importToShopify's idempotency guard (`if (row.shopify_id)
 * return already_imported`) then short-circuited on that leftover value and never
 * called createShopifyProduct, so the new combination silently never got created —
 * forever "Not imported" on the catalog page with zero error anywhere.
 */
export async function upsertImportJob(job: { id: string; groupKey: string; productData: string; status: string; createdAt: string; updatedAt: string }): Promise<string> {
  const db = await ensureSchema();
  const result = await db.execute({
    sql: `INSERT INTO import_jobs (id, group_key, product_data, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(group_key) DO UPDATE SET product_data=excluded.product_data, status='pending', updated_at=excluded.updated_at, shopify_id=NULL, content=NULL, error=NULL
     RETURNING id`,
    args: [job.id, job.groupKey, job.productData, job.status, job.createdAt, job.updatedAt],
  });
  return (result.rows[0]?.id as string) ?? job.id;
}

export async function getImportJobs(): Promise<Record<string, unknown>[]> {
  const db = await ensureSchema();
  const result = await db.execute(`SELECT * FROM import_jobs ORDER BY created_at DESC`);
  return result.rows.map(rowToObj);
}

/**
 * Feed/stock/Shopify-link columns for a set of SKUs — what the import page needs to tell
 * "still sellable" from "gone from the Aosom feed". Chunked IN lists keep each statement
 * well under SQLite's bound-parameter limit and read only the requested rows.
 */
export async function getFeedRowsForSkus(
  skus: string[],
): Promise<{ sku: string; qty: number; lastSeenAt: number | null; shopifyProductId: string | null }[]> {
  const db = await ensureSchema();
  const unique = [...new Set(skus)];
  const out: { sku: string; qty: number; lastSeenAt: number | null; shopifyProductId: string | null }[] = [];
  for (let i = 0; i < unique.length; i += 500) {
    const chunk = unique.slice(i, i + 500);
    const result = await db.execute({
      sql: `SELECT sku, qty, last_seen_at, shopify_product_id FROM products WHERE sku IN (${chunk.map(() => "?").join(",")})`,
      args: chunk,
    });
    for (const r of result.rows) {
      out.push({
        sku: r.sku as string,
        qty: Number(r.qty) || 0,
        lastSeenAt: r.last_seen_at == null ? null : Number(r.last_seen_at),
        shopifyProductId: r.shopify_product_id ? String(r.shopify_product_id) : null,
      });
    }
  }
  return out;
}

/**
 * Feed/stock rows for a set of Shopify product ids, by CURRENT link
 * (`products.shopify_product_id`) rather than by a frozen SKU snapshot.
 *
 * Why this exists (2026-09-30 investigation): `getFeedRowsForSkus` looks up the exact SKU
 * string an import_jobs row recorded at import time. When Aosom later corrects that SKU's
 * colour/variant suffix (confirmed happening routinely — e.g. `84B-206BU` became
 * `84B-206BK`), the daily sync starts seeing the product under the NEW string while the OLD
 * one goes stale. The import page's classifier, reading only the frozen SKU, concluded the
 * product was "gone from the feed" for 10 products that were in fact selling normally under
 * their corrected SKU the whole time — a false positive, not a real discontinuation. Grouping
 * by the Shopify id instead picks up whatever SKU currently carries the link, renamed or not.
 * Returns one row per (shopifyProductId, sku) pair, bucketed by id.
 */
export async function getFeedRowsByShopifyIds(
  shopifyIds: string[],
): Promise<Map<string, { sku: string; qty: number; lastSeenAt: number | null }[]>> {
  const db = await ensureSchema();
  const unique = [...new Set(shopifyIds)].filter(Boolean);
  const out = new Map<string, { sku: string; qty: number; lastSeenAt: number | null }[]>();
  for (let i = 0; i < unique.length; i += 500) {
    const chunk = unique.slice(i, i + 500);
    const result = await db.execute({
      sql: `SELECT sku, qty, last_seen_at, shopify_product_id FROM products WHERE shopify_product_id IN (${chunk.map(() => "?").join(",")})`,
      args: chunk,
    });
    for (const r of result.rows) {
      const id = String(r.shopify_product_id);
      const arr = out.get(id) ?? [];
      arr.push({ sku: r.sku as string, qty: Number(r.qty) || 0, lastSeenAt: r.last_seen_at == null ? null : Number(r.last_seen_at) });
      out.set(id, arr);
    }
  }
  return out;
}

export async function getImportJob(jobId: string): Promise<Record<string, unknown> | null> {
  const db = await ensureSchema();
  const result = await db.execute({ sql: `SELECT * FROM import_jobs WHERE id = ?`, args: [jobId] });
  return result.rows.length > 0 ? rowToObj(result.rows[0]) : null;
}

export async function updateImportJob(jobId: string, fields: Record<string, unknown>): Promise<void> {
  const db = await ensureSchema();
  const sets: string[] = [];
  const args: InValue[] = [];
  for (const [key, value] of Object.entries(fields)) {
    if (!IMPORT_JOB_COLUMNS.has(key)) throw new Error(`Invalid column name: ${key}`);
    sets.push(`${key} = ?`);
    args.push(value as InValue);
  }
  if (sets.length === 0) return;
  sets.push(`updated_at = ?`);
  args.push(new Date().toISOString());
  args.push(jobId);
  await db.execute({ sql: `UPDATE import_jobs SET ${sets.join(", ")} WHERE id = ?`, args });
}

// ─── Video Jobs ──────────────────────────────────────────────────────

export type VideoEngine = "ffmpeg" | "kling" | "creatomate";
export type VideoContentType = "product" | "lifestyle" | "promo";
export type VideoLocale = "fr" | "en";
export type VideoStatus =
  | "pending"
  | "generating"
  | "ready"
  | "error"
  | "approved"
  | "rejected";

export interface VideoJob {
  id: number;
  engine: VideoEngine;
  content_type: VideoContentType;
  /** JSON-decoded array of SKUs (empty array when none were attached). */
  product_skus: string[];
  locale: VideoLocale;
  status: VideoStatus;
  video_url: string | null;
  video_path: string | null;
  error_message: string | null;
  created_at: number;
  updated_at: number;
}

function rowToVideoJob(row: Row): VideoJob {
  const o = rowToObj(row);
  let skus: string[] = [];
  try {
    const parsed = JSON.parse((o.product_skus as string) || "[]");
    if (Array.isArray(parsed)) skus = parsed.filter((s): s is string => typeof s === "string");
  } catch { /* product_skus not JSON — leave empty */ }
  return {
    id: Number(o.id),
    engine: o.engine as VideoEngine,
    content_type: o.content_type as VideoContentType,
    product_skus: skus,
    locale: o.locale as VideoLocale,
    status: o.status as VideoStatus,
    video_url: (o.video_url as string) ?? null,
    video_path: (o.video_path as string) ?? null,
    error_message: (o.error_message as string) ?? null,
    created_at: Number(o.created_at) || 0,
    updated_at: Number(o.updated_at) || 0,
  };
}

export async function createVideoJob(job: {
  engine: VideoEngine;
  contentType: VideoContentType;
  productSkus: string[];
  locale: VideoLocale;
}): Promise<VideoJob> {
  const db = await ensureSchema();
  const now = Math.floor(Date.now() / 1000);
  const result = await db.execute({
    sql: `INSERT INTO video_jobs (engine, content_type, product_skus, locale, status, created_at, updated_at)
          VALUES (?, ?, ?, ?, 'pending', ?, ?)`,
    args: [job.engine, job.contentType, JSON.stringify(job.productSkus), job.locale, now, now],
  });
  const created = await getVideoJob(Number(result.lastInsertRowid));
  if (!created) throw new Error("Failed to read back created video job");
  return created;
}

export async function getVideoJobs(opts: {
  status?: VideoStatus | VideoStatus[];
  page?: number;
  pageSize?: number;
} = {}): Promise<{ jobs: VideoJob[]; total: number }> {
  const db = await ensureSchema();
  const statuses = opts.status
    ? (Array.isArray(opts.status) ? opts.status : [opts.status])
    : [];
  const where = statuses.length > 0
    ? `WHERE status IN (${statuses.map(() => "?").join(", ")})`
    : "";
  const page = Math.max(1, opts.page || 1);
  const pageSize = Math.min(100, Math.max(1, opts.pageSize || 50));
  const offset = (page - 1) * pageSize;

  const [countResult, jobsResult] = await Promise.all([
    db.execute({ sql: `SELECT COUNT(*) AS c FROM video_jobs ${where}`, args: statuses }),
    db.execute({
      sql: `SELECT * FROM video_jobs ${where} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
      args: [...statuses, pageSize, offset],
    }),
  ]);

  return {
    jobs: jobsResult.rows.map(rowToVideoJob),
    total: Number(rowToObj(countResult.rows[0]).c) || 0,
  };
}

export async function getVideoJob(id: number): Promise<VideoJob | null> {
  const db = await ensureSchema();
  const result = await db.execute({ sql: `SELECT * FROM video_jobs WHERE id = ?`, args: [id] });
  return result.rows.length > 0 ? rowToVideoJob(result.rows[0]) : null;
}

const VIDEO_JOB_COLUMNS = new Set([
  "engine", "content_type", "product_skus", "locale", "status",
  "video_url", "video_path", "error_message",
]);

export async function updateVideoJob(id: number, fields: Record<string, unknown>): Promise<void> {
  const db = await ensureSchema();
  const sets: string[] = [];
  const args: InValue[] = [];
  for (const [key, value] of Object.entries(fields)) {
    if (!VIDEO_JOB_COLUMNS.has(key)) throw new Error(`Invalid column name: ${key}`);
    sets.push(`${key} = ?`);
    args.push(value as InValue);
  }
  if (sets.length === 0) return;
  sets.push(`updated_at = ?`);
  args.push(Math.floor(Date.now() / 1000));
  args.push(id);
  await db.execute({ sql: `UPDATE video_jobs SET ${sets.join(", ")} WHERE id = ?`, args });
}

export async function deleteVideoJob(id: number): Promise<boolean> {
  const db = await ensureSchema();
  const result = await db.execute({ sql: `DELETE FROM video_jobs WHERE id = ?`, args: [id] });
  return result.rowsAffected > 0;
}

// ─── Facebook Drafts ─────────────────────────────────────────────────

/** Per-channel publish state tracked inside facebook_drafts.channels (JSON). */
export interface ChannelState {
  status: "pending" | "published" | "error" | "skipped";
  publishedId?: string;
  publishedAt?: number;
  error?: string;
}

export interface FacebookDraft {
  id: number; sku: string; triggerType: string; language: string;
  postText: string;
  /** English caption for EN channels (Furnish Facebook, future Furnish IG). Optional for legacy drafts. */
  postTextEn: string | null;
  imagePath: string | null; imageUrl: string | null;
  /** Ordered public image URLs for multi-photo posts. Always ≥1 element when there is any image. */
  imageUrls: string[];
  /** Rendered Creatomate video URL (new_product drafts when Creatomate is configured). Publisher prefers it on Facebook. */
  videoUrl?: string | null;
  /** Vertical 9:16 Creatomate video URL for Instagram Reels. Publisher prefers it on Instagram. */
  reelsVideoUrl?: string | null;
  oldPrice: number | null; newPrice: number | null; status: string;
  scheduledAt: number | null; publishedAt: number | null;
  facebookPostId: string | null;
  /** Per-channel publish state. Keys are CHANNELS values (e.g. "fb_ameublo"). */
  channels: Record<string, ChannelState>;
  createdAt: number;
  /** FK to content_hooks — the hook that seeded this draft's caption. Null for legacy drafts. */
  hookId: number | null;
  approvedAt: number | null;
  reviewedBy: string | null;
  reviewNotes: string | null;
  /** Unsplash image + attribution. Populated for content_template drafts; null otherwise. */
  unsplashImageUrl: string | null;
  unsplashPhotographer: string | null;
  unsplashPhotographerUrl: string | null;
  /** "Sujet chaud" drafts: source headline / url / date, sensitive flags, expiry (see hot-topics/run.ts). */
  topicMeta?: Record<string, unknown> | null;
  productName?: string; productImage?: string;
}

// ─── Hook Pool DB functions (v0.1.20) ────────────────────────────────

export interface ContentTemplate {
  id: number;
  slug: string;
  content_type: "education" | "inspiration" | "engagement" | "seasonal";
  mode: "hook_seeded" | "generative_seeded";
  display_name_fr: string;
  display_name_en: string;
  prompt_pattern_fr: string;
  prompt_pattern_en: string;
  image_strategy: string;
  active: boolean;
  frequency_per_month: number;
  scopes: string[];
}

export async function getContentTemplates(options?: {
  content_type?: ContentTemplate["content_type"];
  active_only?: boolean;
}): Promise<ContentTemplate[]> {
  const db = await ensureSchema();
  let sql = `SELECT * FROM content_templates`;
  const args: InValue[] = [];
  const conditions: string[] = [];
  if (options?.active_only !== false) conditions.push(`active = 1`);
  if (options?.content_type) {
    conditions.push(`content_type = ?`);
    args.push(options.content_type);
  }
  if (conditions.length > 0) sql += ` WHERE ${conditions.join(" AND ")}`;
  sql += ` ORDER BY id`;
  const result = await db.execute({ sql, args });
  return result.rows.map((r) => {
    const row = rowToObj(r);
    return {
      id: Number(row.id),
      slug: String(row.slug),
      content_type: row.content_type as ContentTemplate["content_type"],
      mode: (String(row.mode ?? "hook_seeded")) as ContentTemplate["mode"],
      display_name_fr: String(row.display_name_fr),
      display_name_en: String(row.display_name_en),
      prompt_pattern_fr: String(row.prompt_pattern_fr),
      prompt_pattern_en: String(row.prompt_pattern_en),
      image_strategy: String(row.image_strategy),
      active: Number(row.active) === 1,
      frequency_per_month: Number(row.frequency_per_month),
      scopes: JSON.parse(String(row.scopes ?? "[]")) as string[],
    };
  });
}

export async function getContentTemplateBySlug(slug: string): Promise<ContentTemplate | null> {
  const db = await ensureSchema();
  const result = await db.execute({
    sql: `SELECT * FROM content_templates WHERE slug = ? LIMIT 1`,
    args: [slug],
  });
  if (result.rows.length === 0) return null;
  const row = rowToObj(result.rows[0]);
  return {
    id: Number(row.id),
    slug: String(row.slug),
    content_type: row.content_type as ContentTemplate["content_type"],
    mode: (String(row.mode ?? "hook_seeded")) as ContentTemplate["mode"],
    display_name_fr: String(row.display_name_fr),
    display_name_en: String(row.display_name_en),
    prompt_pattern_fr: String(row.prompt_pattern_fr),
    prompt_pattern_en: String(row.prompt_pattern_en),
    image_strategy: String(row.image_strategy),
    active: Number(row.active) === 1,
    frequency_per_month: Number(row.frequency_per_month),
    scopes: JSON.parse(String(row.scopes ?? "[]")) as string[],
  };
}

export interface ContentHook {
  id: number;
  categoryId: number;
  language: "FR" | "EN";
  text: string;
  productScopes: string[];
  mode: "pool" | "generative_seeded";
  usedCount: number;
  lastUsedAt: number | null;
}

export async function getRecentHookCategoryIds(limit = 5): Promise<number[]> {
  const db = await ensureSchema();
  const result = await db.execute({
    sql: `SELECT DISTINCT h.category_id FROM hook_usage_history u
          JOIN content_hooks h ON h.id = u.hook_id
          ORDER BY u.used_at DESC LIMIT ?`,
    args: [limit],
  });
  return result.rows.map((r) => Number(rowToObj(r).category_id));
}

/**
 * Hook IDs used within the last `days` days (from hook_usage_history).
 * Used to exclude recently-seeded hooks so the same hook does not appear in
 * multiple drafts within a short window.
 */
export async function getRecentlyUsedHookIds(days = 7): Promise<number[]> {
  const db = await ensureSchema();
  const result = await db.execute({
    sql: `SELECT DISTINCT hook_id FROM hook_usage_history
          WHERE used_at >= strftime('%s','now') - ? * 86400`,
    args: [days],
  });
  return result.rows.map((r) => Number(rowToObj(r).hook_id));
}

export async function selectCompatibleHooks(
  scope: string,
  language: "FR" | "EN",
  excludeCategoryIds: number[],
  excludeHookIds: number[] = []
): Promise<ContentHook[]> {
  const db = await ensureSchema();
  const universalPattern = `%"universal"%`;
  const scopePattern = `%"${scope}"%`;
  let sql = `SELECT * FROM content_hooks WHERE language = ? AND (product_scopes LIKE ? OR product_scopes LIKE ?)`;
  const args: InValue[] = [language, universalPattern, scopePattern];
  if (excludeCategoryIds.length > 0) {
    const placeholders = excludeCategoryIds.map(() => "?").join(", ");
    sql += ` AND category_id NOT IN (${placeholders})`;
    args.push(...excludeCategoryIds);
  }
  if (excludeHookIds.length > 0) {
    const placeholders = excludeHookIds.map(() => "?").join(", ");
    sql += ` AND id NOT IN (${placeholders})`;
    args.push(...excludeHookIds);
  }
  sql += ` ORDER BY used_count ASC, last_used_at ASC NULLS FIRST LIMIT 10`;
  const result = await db.execute({ sql, args });
  return result.rows.map((r) => {
    const o = rowToObj(r);
    let scopes: string[] = [];
    try { scopes = JSON.parse(o.product_scopes as string); } catch { scopes = ["universal"]; }
    return {
      id: Number(o.id),
      categoryId: Number(o.category_id),
      language: o.language as "FR" | "EN",
      text: o.text as string,
      productScopes: scopes,
      mode: (o.mode as "pool" | "generative_seeded") || "pool",
      usedCount: Number(o.used_count || 0),
      lastUsedAt: o.last_used_at != null ? Number(o.last_used_at) : null,
    };
  });
}

export async function recordHookUsage(hookId: number, draftId: number | null): Promise<void> {
  const db = await ensureSchema();
  await db.batch([
    {
      sql: `INSERT INTO hook_usage_history (hook_id, draft_id) VALUES (?, ?)`,
      args: [hookId, draftId],
    },
    {
      sql: `UPDATE content_hooks SET used_count = used_count + 1, last_used_at = strftime('%s','now') WHERE id = ?`,
      args: [hookId],
    },
  ], "write");
}

export async function seedHooksIfEmpty(): Promise<void> {
  const db = getDb();
  const countRow = await db.execute(`SELECT COUNT(*) as n FROM content_hooks`);
  const count = Number(rowToObj(countRow.rows[0]).n || 0);
  if (count > 0) return;

  // Import dynamically to keep bundle size down (seed only runs once per DB lifetime)
  const { HOOK_CATEGORIES, HOOKS_SEED } = await import("@/lib/seed/hooks-seed");

  await db.batch(
    HOOK_CATEGORIES.map((c) => ({
      sql: `INSERT OR IGNORE INTO content_hook_categories (id, name_fr, name_en, description) VALUES (?, ?, ?, ?)`,
      args: [c.id, c.name_fr, c.name_en, c.description],
    })),
    "write"
  );

  await db.batch(
    HOOKS_SEED.map((h) => ({
      sql: `INSERT OR IGNORE INTO content_hooks (category_id, language, text, product_scopes, mode) VALUES (?, ?, ?, ?, ?)`,
      args: [h.categoryId, h.language, h.text, JSON.stringify(h.productScopes), h.mode],
    })),
    "write"
  );
}

function parseTopicMeta(raw: unknown): Record<string, unknown> | null {
  if (typeof raw !== "string" || raw.length === 0) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function mapDraft(row: Record<string, unknown>): FacebookDraft {
  let channels: Record<string, ChannelState> = {};
  const raw = row.channels;
  if (typeof raw === "string" && raw.length > 0) {
    try {
      channels = JSON.parse(raw);
    } catch {
      channels = {};
    }
  }
  const imageUrl = (row.image_url as string) || null;
  let imageUrls: string[] = [];
  const rawUrls = row.image_urls;
  if (typeof rawUrls === "string" && rawUrls.length > 0) {
    try {
      const parsed = JSON.parse(rawUrls);
      if (Array.isArray(parsed)) imageUrls = parsed.filter((u): u is string => typeof u === "string" && u.length > 0);
    } catch {
      imageUrls = [];
    }
  }
  // Legacy drafts: fall back to single image_url so publish/render still works pre-backfill.
  if (imageUrls.length === 0 && imageUrl) imageUrls = [imageUrl];
  return {
    id: Number(row.id),
    sku: row.sku as string,
    triggerType: row.trigger_type as string,
    language: row.language as string,
    postText: row.post_text as string,
    postTextEn: (row.post_text_en as string) || null,
    imagePath: (row.image_path as string) || null,
    imageUrl,
    imageUrls,
    oldPrice: row.old_price != null ? Number(row.old_price) : null,
    newPrice: row.new_price != null ? Number(row.new_price) : null,
    status: row.status as string,
    scheduledAt: row.scheduled_at != null ? Number(row.scheduled_at) : null,
    publishedAt: row.published_at != null ? Number(row.published_at) : null,
    facebookPostId: (row.facebook_post_id as string) || null,
    channels,
    createdAt: Number(row.created_at),
    hookId: row.hook_id != null ? Number(row.hook_id) : null,
    approvedAt: row.approved_at != null ? Number(row.approved_at) : null,
    reviewedBy: (row.reviewed_by as string) || null,
    reviewNotes: (row.review_notes as string) || null,
    unsplashImageUrl: (row.unsplash_image_url as string) || null,
    topicMeta: parseTopicMeta(row.topic_meta),
    unsplashPhotographer: (row.unsplash_photographer as string) || null,
    unsplashPhotographerUrl: (row.unsplash_photographer_url as string) || null,
    videoUrl: (row.video_url as string) || null,
    reelsVideoUrl: (row.reels_video_url as string) || null,
    productName: (row.name as string) || undefined,
    productImage: (row.image1 as string) || undefined,
  };
}

/** True when some facebook_drafts row already carries this exact video URL. Used to
 * keep UGC-video reinjection (job-ugc-reinject.ts) from drafting the same customer
 * clip twice across runs. */
export async function isDraftVideoUrlUsed(videoUrl: string): Promise<boolean> {
  const db = await ensureSchema();
  const res = await db.execute({
    sql: `SELECT 1 FROM facebook_drafts WHERE video_url = ? LIMIT 1`,
    args: [videoUrl],
  });
  return res.rows.length > 0;
}

export async function createFacebookDraft(draft: {
  sku: string; triggerType: string; language: string; postText: string;
  postTextEn?: string | null;
  imagePath?: string | null;
  /** Public image URL (Aosom CDN). Kept for backward compat with legacy readers. Derived from imageUrls[0] if omitted. */
  imageUrl?: string | null;
  /** Ordered list of public image URLs (1–5). Used for multi-photo Facebook posts. */
  imageUrls?: string[];
  /** Rendered Creatomate video URL, when available. */
  videoUrl?: string | null;
  /** Vertical 9:16 Creatomate video URL for Instagram Reels, when available. */
  reelsVideoUrl?: string | null;
  oldPrice?: number | null; newPrice?: number | null;
  /** FK to content_hooks — which hook seeded this draft's caption. */
  hookId?: number | null;
  /** Unsplash image + attribution (content_template drafts have no product image of their own). */
  unsplashImageUrl?: string | null;
  unsplashPhotographer?: string | null;
  unsplashPhotographerUrl?: string | null;
  /** "Sujet chaud" audit blob (JSON-serialisable): source, flags, expiry. */
  topicMeta?: Record<string, unknown> | null;
}): Promise<number> {
  const db = await ensureSchema();
  const urls = (draft.imageUrls ?? []).filter((u) => typeof u === "string" && u.length > 0);
  const primary = draft.imageUrl ?? urls[0] ?? null;
  const urlsJson = urls.length > 0 ? JSON.stringify(urls) : null;
  const result = await db.execute({
    sql: `INSERT INTO facebook_drafts (sku, trigger_type, language, post_text, post_text_en, image_path, image_url, image_urls, video_url, reels_video_url, old_price, new_price, hook_id, unsplash_image_url, unsplash_photographer, unsplash_photographer_url, topic_meta) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [draft.sku, draft.triggerType, draft.language, draft.postText, draft.postTextEn ?? null, draft.imagePath || null, primary, urlsJson, draft.videoUrl ?? null, draft.reelsVideoUrl ?? null, draft.oldPrice ?? null, draft.newPrice ?? null, draft.hookId ?? null, draft.unsplashImageUrl ?? null, draft.unsplashPhotographer ?? null, draft.unsplashPhotographerUrl ?? null, draft.topicMeta ? JSON.stringify(draft.topicMeta) : null],
  });
  return Number(result.lastInsertRowid);
}

/**
 * Merge a single channel's state into the JSON column atomically.
 * Uses SQLite's json_set so parallel publishes to different channels don't clobber each other.
 * channelKey is restricted to a-z/0-9/_ to keep the JSON path safe for SQL interpolation.
 */
export async function setDraftChannelState(id: number, channelKey: string, state: ChannelState): Promise<void> {
  if (!/^[a-z0-9_]+$/.test(channelKey)) {
    throw new Error(`Invalid channelKey: ${channelKey}`);
  }
  const db = await ensureSchema();
  // json_set(COALESCE(channels, '{}'), '$.fb_ameublo', json(?)) mutates just the one key in-place.
  // This is a single UPDATE so it races cleanly under concurrent writes to different channels.
  await db.execute({
    sql: `UPDATE facebook_drafts SET channels = json_set(COALESCE(channels, '{}'), ?, json(?)) WHERE id = ?`,
    args: [`$.${channelKey}`, JSON.stringify(state), id],
  });
}

export async function getFacebookDrafts(filters?: { status?: string; limit?: number }): Promise<FacebookDraft[]> {
  const db = await ensureSchema();
  // Editorial posts (content_template) carry a placeholder sku (the FK needs a products row) —
  // never join it: it labelled every editorial card "Classic Adirondack Chair" with its photo.
  let sql = `SELECT fd.*, p.name, p.image1 FROM facebook_drafts fd LEFT JOIN products p ON fd.sku = p.sku AND fd.trigger_type NOT IN ('content_template', 'hot_topic')`;
  const args: InValue[] = [];
  if (filters?.status) { sql += ` WHERE fd.status = ?`; args.push(filters.status); }
  sql += ` ORDER BY fd.created_at DESC`;
  if (filters?.limit) { sql += ` LIMIT ?`; args.push(filters.limit); }
  const result = await db.execute({ sql, args });
  return result.rows.map((r) => mapDraft(rowToObj(r)));
}

export async function getFacebookDraft(id: number): Promise<FacebookDraft | null> {
  const db = await ensureSchema();
  const result = await db.execute({
    sql: `SELECT fd.*, p.name, p.image1 FROM facebook_drafts fd LEFT JOIN products p ON fd.sku = p.sku AND fd.trigger_type NOT IN ('content_template', 'hot_topic') WHERE fd.id = ?`,
    args: [id],
  });
  return result.rows.length > 0 ? mapDraft(rowToObj(result.rows[0])) : null;
}

export async function updateFacebookDraft(id: number, fields: Record<string, unknown>): Promise<void> {
  const db = await ensureSchema();
  const allowed = new Set(["post_text", "post_text_en", "image_path", "image_url", "image_urls", "status", "scheduled_at", "published_at", "facebook_post_id", "channels", "publish_error"]);
  const sets: string[] = [];
  const args: InValue[] = [];
  for (const [key, value] of Object.entries(fields)) {
    if (!allowed.has(key)) throw new Error(`Invalid column: ${key}`);
    sets.push(`${key} = ?`);
    args.push(value as InValue);
  }
  if (sets.length === 0) return;
  args.push(id);
  await db.execute({ sql: `UPDATE facebook_drafts SET ${sets.join(", ")} WHERE id = ?`, args });
  // A rejected draft no longer holds its fiche's repost cooldown (/api/social "reject").
  if (fields.status === "rejected") {
    const sku = await draftSku(id);
    if (sku) await recomputeProductCooldown([sku]);
  }
}

async function draftSku(id: number): Promise<string | null> {
  const db = await ensureSchema();
  const r = await db.execute({ sql: `SELECT sku FROM facebook_drafts WHERE id = ?`, args: [id] });
  return r.rows.length ? String(rowToObj(r.rows[0]).sku) : null;
}

export async function deleteFacebookDraft(id: number): Promise<void> {
  const db = await ensureSchema();
  const sku = await draftSku(id);
  await db.execute({ sql: `DELETE FROM facebook_drafts WHERE id = ?`, args: [id] });
  if (sku) await recomputeProductCooldown([sku]); // a deleted draft releases its cooldown too
}

// ─── Publication Queue ───────────────────────────────────────────────
//
// Unified scheduling queue (social posts / Shopify drafts / blog articles).
// Unlike facebook_drafts (unix-seconds integers), all timestamps here are
// SQLite datetime() TEXT — 'YYYY-MM-DD HH:MM:SS' UTC — so the `<=` slot scan in
// getNextPending compares lexicographically against datetime('now'). Producers
// MUST store slots in that exact format (see toSqliteUtc in draft-scheduler).

export type QueueContentType =
  | "social" | "draft" | "blog" | "video" | "sequential_ad"
  // Content-scale chantier (Étape 3-5): extended demand-gen and assembly
  // batches reuse the exact sequential_ad approve/schedule/list pattern below, generalized
  // to any content_type instead of duplicated per type.
  | "demand_gen_ext" | "assembly"
  // pSEO guide deferred publish — see guide-scheduler.ts.
  | "guide";
export type QueuePlatform = "facebook" | "instagram" | "both" | "shopify_blog" | "shopify_guide";
export type QueueStatus = "pending" | "publishing" | "published" | "failed" | "cancelled" | "draft";

export interface PublicationQueueItem {
  id: number;
  contentType: QueueContentType;
  contentId: string;
  platform: QueuePlatform;
  payload: string; // JSON-stringified content
  scheduledAt: string; // SQLite datetime TEXT (UTC)
  status: QueueStatus;
  error: string | null;
  createdAt: string;
  publishedAt: string | null;
  /** Parsed JSON metadata (sequential_ad: {style, campaign}); null for legacy rows. */
  metadata: Record<string, unknown> | null;
}

function mapQueueItem(o: Record<string, unknown>): PublicationQueueItem {
  return {
    id: Number(o.id),
    contentType: o.content_type as QueueContentType,
    contentId: String(o.content_id),
    platform: o.platform as QueuePlatform,
    payload: String(o.payload),
    scheduledAt: String(o.scheduled_at),
    status: o.status as QueueStatus,
    error: (o.error as string) || null,
    createdAt: String(o.created_at),
    publishedAt: (o.published_at as string) || null,
    metadata: parseJsonObject(o.metadata),
  };
}

/** Parse a JSON-object DB column into a record, or null on empty/invalid/non-object. */
function parseJsonObject(v: unknown): Record<string, unknown> | null {
  if (typeof v !== "string" || v.trim() === "") return null;
  try {
    const parsed = JSON.parse(v);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** Thrown when a slot is already taken on a platform (partial-unique-index violation). */
export class QueueSlotTakenError extends Error {
  constructor(platform: string, scheduledAt: string) {
    super(`Slot ${scheduledAt} already taken on platform '${platform}'`);
    this.name = "QueueSlotTakenError";
  }
}

/**
 * Queue a single item for publishing at `scheduledAt` (SQLite datetime TEXT, UTC).
 * Rejects a malformed `scheduledAt` up front: the due-check in getNextPending is a
 * lexicographic compare, so a non-'YYYY-MM-DD HH:MM:SS' value would silently never be due.
 * Surfaces the partial-unique-index conflict as QueueSlotTakenError so callers can react
 * (e.g. recompute the next free slot) instead of seeing a raw SQLite error.
 */
export async function addToQueue(item: {
  contentType: QueueContentType;
  contentId: string;
  platform: QueuePlatform;
  payload: string;
  scheduledAt: string;
  /** Initial status. Default 'pending'. 'draft' = awaits approval (not slot-reserving). */
  status?: QueueStatus;
  /** Optional JSON metadata (sequential_ad: {style, campaign}); stored in the metadata column. */
  metadata?: Record<string, unknown>;
}): Promise<number> {
  if (!isSqliteUtc(item.scheduledAt)) {
    throw new Error(`addToQueue: scheduledAt must be 'YYYY-MM-DD HH:MM:SS' (got '${item.scheduledAt}')`);
  }
  const db = await ensureSchema();
  const status = item.status ?? "pending";
  try {
    const result = await db.execute({
      sql: `INSERT INTO publication_queue (content_type, content_id, platform, payload, scheduled_at, status, metadata)
            VALUES (?, ?, ?, ?, ?, ?, ?)`,
      args: [item.contentType, item.contentId, item.platform, item.payload, item.scheduledAt, status, item.metadata ? JSON.stringify(item.metadata) : null],
    });
    return Number(result.lastInsertRowid);
  } catch (err) {
    if (err instanceof Error && /UNIQUE constraint failed/i.test(err.message)) {
      throw new QueueSlotTakenError(item.platform, item.scheduledAt);
    }
    throw err;
  }
}

/**
 * Due pending items (scheduled_at at/before now), oldest slot first. The consumer
 * cron drains this, calling markPublished / markFailed per item. Served by
 * idx_publication_queue_status_scheduled.
 */
export async function getNextPending(limit = 10): Promise<PublicationQueueItem[]> {
  const db = await ensureSchema();
  const result = await db.execute({
    sql: `SELECT * FROM publication_queue
          WHERE status = 'pending' AND scheduled_at <= datetime('now')
          ORDER BY scheduled_at ASC
          LIMIT ?`,
    args: [limit],
  });
  return result.rows.map((r) => mapQueueItem(rowToObj(r)));
}

/**
 * Atomically claim a pending item for publishing (pending → publishing). Returns true if
 * this caller won the claim (rowsAffected === 1), false if another cron instance already
 * took it. The consumer cron MUST claim before publishing so Vercel's overlapping cron
 * instances never double-publish the same item.
 */
/**
 * The publisher route's `maxDuration` (src/app/api/cron/publisher/route.ts:52), in seconds.
 * Vercel SIGKILLs the function at this point, so nothing can still be publishing past it —
 * which is exactly what makes reclaimStrandedPublishing safe. Keep the two in step.
 */
export const PUBLISHER_MAX_DURATION_SECONDS = 300;

export async function claimQueueItem(id: number): Promise<boolean> {
  const db = await ensureSchema();
  const result = await db.execute({
    // Stamp claimed_at in the SAME statement as the status flip: the reaper's whole safety
    // argument is that a row in 'publishing' always carries the moment it was claimed.
    sql: `UPDATE publication_queue SET status = 'publishing', claimed_at = strftime('%s','now') WHERE id = ? AND status = 'pending'`,
    args: [id],
  });
  return (result.rowsAffected ?? 0) === 1;
}

/**
 * Return rows stranded in 'publishing' to 'pending' so the next drain retries them.
 *
 * A row is stranded when the function that claimed it died between the claim and
 * markPublished/markFailed — Vercel SIGKILL at maxDuration, an instance recycle, an
 * uncaught throw. `getNextPending` only selects 'pending', so nothing ever picked these up
 * again: an approved post silently never went out, with no error anywhere.
 *
 * ⚠️ `staleSeconds` MUST exceed the publisher route's maxDuration (300s). That is the whole
 * safety argument: a function cannot still be publishing after 300s because Vercel has
 * killed it, so anything claimed longer ago than that is provably dead. Set it below 300
 * and the reaper can flip a row that is still being published back to 'pending', the next
 * run claims it, and the shopper-facing result is the same post twice on Facebook.
 *
 * Rows with a NULL claimed_at are left alone — they predate the column, and the migration
 * stamps them so they age into eligibility instead of being reaped next to a live publish.
 */
export async function reclaimStrandedPublishing(staleSeconds: number): Promise<number> {
  if (!Number.isFinite(staleSeconds) || staleSeconds < PUBLISHER_MAX_DURATION_SECONDS) {
    throw new Error(
      `reclaimStrandedPublishing: staleSeconds must be >= ${PUBLISHER_MAX_DURATION_SECONDS} ` +
        `(the publisher route's maxDuration) or an in-flight publish can be resurrected — got ${staleSeconds}`,
    );
  }
  const db = await ensureSchema();
  const result = await db.execute({
    sql: `UPDATE publication_queue
            SET status = 'pending', claimed_at = NULL
          WHERE status = 'publishing'
            AND claimed_at IS NOT NULL
            AND (strftime('%s','now') - claimed_at) > ?`,
    args: [Math.floor(staleSeconds)],
  });
  return Number(result.rowsAffected ?? 0);
}

export async function markPublished(id: number): Promise<void> {
  const db = await ensureSchema();
  await db.execute({
    sql: `UPDATE publication_queue SET status = 'published', published_at = datetime('now'), error = NULL WHERE id = ?`,
    args: [id],
  });
}

export async function markFailed(id: number, error: string): Promise<void> {
  const db = await ensureSchema();
  await db.execute({
    sql: `UPDATE publication_queue SET status = 'failed', error = ? WHERE id = ?`,
    args: [error, id],
  });
}

/** All pending items (regardless of due time), oldest slot first — for the dashboard. */
export async function getPendingQueue(): Promise<PublicationQueueItem[]> {
  const db = await ensureSchema();
  const result = await db.execute(
    `SELECT * FROM publication_queue WHERE status = 'pending' ORDER BY scheduled_at ASC`,
  );
  return result.rows.map((r) => mapQueueItem(rowToObj(r)));
}

/**
 * Slot timestamps (SQLite datetime TEXT) already taken on `platform` by an active
 * (pending, publishing, or published) queue item — the same predicate as the partial
 * unique index, so the next-free-slot search and the integrity backstop agree. Failed/
 * cancelled items free their slot.
 */
export async function getOccupiedQueueSlots(
  platform: string,
  contentType?: QueueContentType,
): Promise<string[]> {
  const db = await ensureSchema();
  // `contentType` scopes occupancy to one queue (independent slot pools per content_type):
  // pass 'video' and only video rows count, so Reels never get crowded out by social posts.
  // Omit it for the legacy shared view (counts every content_type on the platform).
  // The status set stays pending/publishing/published — a published slot is still taken.
  const result = await db.execute({
    sql: `SELECT scheduled_at FROM publication_queue
          WHERE platform = ? AND status IN ('pending', 'publishing', 'published')
            AND (? IS NULL OR content_type = ?)`,
    args: [platform, contentType ?? null, contentType ?? null],
  });
  return result.rows.map((r) => String(rowToObj(r).scheduled_at));
}

/**
 * Cancel a content item's still-pending queue rows (pending → cancelled), freeing their
 * slots for rebooking. 'publishing'/'published' rows are left untouched (already in flight
 * or done). Used when an operator re-schedules (cancel-then-enqueue) or unschedules a draft.
 * Returns the number of rows cancelled.
 */
export async function cancelPendingQueueItems(
  contentType: QueueContentType,
  contentId: string,
): Promise<number> {
  const db = await ensureSchema();
  const result = await db.execute({
    sql: `UPDATE publication_queue SET status = 'cancelled' WHERE content_type = ? AND content_id = ? AND status = 'pending'`,
    args: [contentType, contentId],
  });
  return result.rowsAffected ?? 0;
}

/** A single queue row by id, or null. */
export async function getQueueItemById(id: number): Promise<PublicationQueueItem | null> {
  const db = await ensureSchema();
  const result = await db.execute({
    sql: `SELECT * FROM publication_queue WHERE id = ?`,
    args: [id],
  });
  return result.rows.length > 0 ? mapQueueItem(rowToObj(result.rows[0])) : null;
}

/**
 * Video queue rows (content_type='video'), newest first — drives the /videos
 * approval list. Includes every status so the operator sees drafts, scheduled
 * (pending), published, and failed items.
 */
export async function getVideoQueueItems(limit = 50): Promise<PublicationQueueItem[]> {
  const db = await ensureSchema();
  // Exclude 'cancelled' (re-generation cancels prior rows) so dead rows don't
  // consume the LIMIT budget and push live drafts/scheduled items off the list.
  const result = await db.execute({
    sql: `SELECT * FROM publication_queue
          WHERE content_type = 'video' AND status != 'cancelled'
          ORDER BY created_at DESC, id DESC LIMIT ?`,
    args: [limit],
  });
  return result.rows.map((r) => mapQueueItem(rowToObj(r)));
}

/**
 * Batch-fetch every non-cancelled `publication_queue` row for a set of content ids within
 * one content_type, keyed by content_id, for the caller to reduce with `summarizeQueueRows`.
 * One `IN (...)` query per 100 ids — the draft-list page needs up to a few hundred, and this
 * keeps it at a handful of round-trips instead of one query per draft.
 */
export async function getQueueRowsForContent(
  contentType: QueueContentType,
  contentIds: string[],
): Promise<Map<string, PublicationQueueItem[]>> {
  const out = new Map<string, PublicationQueueItem[]>();
  const unique = [...new Set(contentIds.filter(Boolean))];
  if (unique.length === 0) return out;
  const db = await ensureSchema();
  for (let i = 0; i < unique.length; i += 100) {
    const chunk = unique.slice(i, i + 100);
    const result = await db.execute({
      sql: `SELECT * FROM publication_queue
            WHERE content_type = ? AND status != 'cancelled'
              AND content_id IN (${chunk.map(() => "?").join(",")})`,
      args: [contentType, ...chunk],
    });
    for (const r of result.rows) {
      const item = mapQueueItem(rowToObj(r));
      const list = out.get(item.contentId);
      if (list) list.push(item);
      else out.set(item.contentId, [item]);
    }
  }
  return out;
}

/**
 * Approve a video draft: flip status draft → pending at `scheduledAt`, reserving
 * the slot. Only acts on a row that is currently a 'draft' video (idempotent /
 * safe against double-approve). Surfaces the partial-unique-index conflict as
 * QueueSlotTakenError so the caller can recompute a free slot and retry. Returns
 * true if this call flipped the row, false if it was not an eligible draft.
 */
export async function approveVideoDraft(id: number, scheduledAt: string): Promise<boolean> {
  if (!isSqliteUtc(scheduledAt)) {
    throw new Error(`approveVideoDraft: scheduledAt must be 'YYYY-MM-DD HH:MM:SS' (got '${scheduledAt}')`);
  }
  const db = await ensureSchema();
  try {
    const result = await db.execute({
      sql: `UPDATE publication_queue SET status = 'pending', scheduled_at = ?
            WHERE id = ? AND status = 'draft' AND content_type = 'video'`,
      args: [scheduledAt, id],
    });
    return (result.rowsAffected ?? 0) === 1;
  } catch (err) {
    if (err instanceof Error && /UNIQUE constraint failed/i.test(err.message)) {
      throw new QueueSlotTakenError("video", scheduledAt);
    }
    throw err;
  }
}

/**
 * Cancel a video draft (draft → cancelled). Only acts on a 'draft' video row.
 * Returns true if a row was cancelled.
 */
export async function cancelVideoDraft(id: number): Promise<boolean> {
  const db = await ensureSchema();
  const result = await db.execute({
    sql: `UPDATE publication_queue SET status = 'cancelled'
          WHERE id = ? AND status = 'draft' AND content_type = 'video'`,
    args: [id],
  });
  return (result.rowsAffected ?? 0) === 1;
}

// ─── Sequential-ad queue (content_type='sequential_ad') ──────────────
// Same draft→pending→published lifecycle as 'video', drained by the same
// publisher; drives the /sequential-ads dashboard. metadata carries {style, campaign}.

/** Sequential-ad queue rows, newest first (excludes cancelled). Drives /sequential-ads. */
/**
 * Sequential-ad rows for the /sequential-ads approval list, newest first.
 *
 * `campaign` filters in SQL rather than in the browser. That distinction is the whole point:
 * the list was capped at 50 while 134 non-cancelled rows existed, so filtering client-side
 * over an already-truncated page showed 18 of automne-2026's 29 ads and hid patio-ete-2026,
 * halloween-2026 and noel-2026 entirely — including 8 Christmas drafts an operator still has
 * to approve. A filtered request is capped far higher (CAMPAIGN_CAP) so picking a campaign
 * shows all of it; the cap only exists so one runaway campaign cannot select unbounded rows.
 */
const SEQUENTIAL_AD_CAMPAIGN_CAP = 500;

export async function getSequentialAdQueueItems(
  limit = 200,
  campaign?: string | null,
): Promise<PublicationQueueItem[]> {
  const db = await ensureSchema();
  const filtered = !!campaign && campaign !== "all";
  const result = await db.execute({
    sql: `SELECT * FROM publication_queue
          WHERE content_type = 'sequential_ad' AND status != 'cancelled'
            AND COALESCE(json_extract(metadata, '$.source'), '') != 'ameublo_studio'
            AND (? IS NULL OR json_extract(metadata, '$.campaign') = ?)
          ORDER BY created_at DESC, id DESC LIMIT ?`,
    args: [
      filtered ? campaign : null,
      filtered ? campaign : null,
      filtered ? SEQUENTIAL_AD_CAMPAIGN_CAP : limit,
    ],
  });
  return result.rows.map((r) => mapQueueItem(rowToObj(r)));
}

/**
 * Every campaign that has at least one non-cancelled sequential ad, newest activity first.
 *
 * Deliberately independent of the row page above: the dropdown has to list campaigns the
 * capped page never returns, otherwise an operator cannot select the very campaigns the cap
 * is hiding from them.
 */
export async function getSequentialAdCampaigns(): Promise<string[]> {
  const db = await ensureSchema();
  const result = await db.execute(
    `SELECT json_extract(metadata, '$.campaign') AS campaign, MAX(created_at) AS last_seen
     FROM publication_queue
     WHERE content_type = 'sequential_ad' AND status != 'cancelled'
            AND COALESCE(json_extract(metadata, '$.source'), '') != 'ameublo_studio'
       AND json_extract(metadata, '$.campaign') IS NOT NULL
     GROUP BY campaign
     ORDER BY last_seen DESC`,
  );
  return result.rows.map((r) => String(rowToObj(r).campaign)).filter(Boolean);
}

/** Total non-cancelled sequential ads, for the "showing N of M" notice. */
export async function countSequentialAdQueueItems(campaign?: string | null): Promise<number> {
  const db = await ensureSchema();
  const filtered = !!campaign && campaign !== "all";
  const result = await db.execute({
    sql: `SELECT COUNT(*) AS n FROM publication_queue
          WHERE content_type = 'sequential_ad' AND status != 'cancelled'
            AND COALESCE(json_extract(metadata, '$.source'), '') != 'ameublo_studio'
            AND (? IS NULL OR json_extract(metadata, '$.campaign') = ?)`,
    args: [filtered ? campaign : null, filtered ? campaign : null],
  });
  return Number(rowToObj(result.rows[0]).n ?? 0);
}

/**
 * Approve a sequential-ad draft: flip draft → pending at `scheduledAt` (reserves the slot).
 * Only acts on a 'draft' sequential_ad row (idempotent). Surfaces a slot collision as
 * QueueSlotTakenError so the caller can retry the next free slot. Mirrors approveVideoDraft.
 */
export async function approveSequentialAdDraft(id: number, scheduledAt: string): Promise<boolean> {
  if (!isSqliteUtc(scheduledAt)) {
    throw new Error(`approveSequentialAdDraft: scheduledAt must be 'YYYY-MM-DD HH:MM:SS' (got '${scheduledAt}')`);
  }
  const db = await ensureSchema();
  try {
    const result = await db.execute({
      sql: `UPDATE publication_queue SET status = 'pending', scheduled_at = ?
            WHERE id = ? AND status = 'draft' AND content_type = 'sequential_ad'`,
      args: [scheduledAt, id],
    });
    return (result.rowsAffected ?? 0) === 1;
  } catch (err) {
    if (err instanceof Error && /UNIQUE constraint failed/i.test(err.message)) {
      throw new QueueSlotTakenError("sequential_ad", scheduledAt);
    }
    throw err;
  }
}

/**
 * Price guard (sequential-ad-price.ts): flag a sequential ad whose burned price is stale.
 * Puts it back to 'draft' (from 'draft', 'pending' or a claimed 'publishing') so it can never
 * go out with the wrong price, records the reason in `error`, and sets
 * metadata.needsRerender so scripts/rerender-stale-sequential-ads.mts picks it up.
 */
export async function flagSequentialAdForRerender(id: number, reason: string): Promise<boolean> {
  const db = await ensureSchema();
  const result = await db.execute({
    sql: `UPDATE publication_queue
          SET status = 'draft', claimed_at = NULL, error = ?,
              metadata = json_set(COALESCE(metadata, '{}'), '$.needsRerender', json('true'))
          WHERE id = ? AND content_type = 'sequential_ad' AND status IN ('draft', 'pending', 'publishing')`,
    args: [reason, id],
  });
  return (result.rowsAffected ?? 0) === 1;
}

/** Cancel a sequential-ad draft (draft → cancelled). Only acts on a 'draft' sequential_ad row. */
export async function cancelSequentialAdDraft(id: number): Promise<boolean> {
  const db = await ensureSchema();
  const result = await db.execute({
    sql: `UPDATE publication_queue SET status = 'cancelled'
          WHERE id = ? AND status = 'draft' AND content_type = 'sequential_ad'`,
    args: [id],
  });
  return (result.rowsAffected ?? 0) === 1;
}

/**
 * Set a sequential ad's publication slot from the dashboard's date picker.
 *
 * Accepts a row that is still a `draft` OR already `pending`, and lands it `pending` at
 * `scheduledAt` either way — one call serves both "approve at a time I choose" and "move an
 * already-scheduled ad". Deliberately refuses `publishing` / `published` / `failed` /
 * `cancelled`: rescheduling an item the publisher has already claimed would either
 * double-publish it or resurrect a terminal row.
 *
 * Slot collisions surface as QueueSlotTakenError (the partial-unique index on
 * (platform, content_type, scheduled_at)) so the caller can tell the operator their chosen
 * minute is taken instead of silently moving the ad somewhere else — an explicit time picked
 * by a human must never be quietly overridden.
 */
export async function rescheduleSequentialAd(id: number, scheduledAt: string): Promise<boolean> {
  if (!isSqliteUtc(scheduledAt)) {
    throw new Error(`rescheduleSequentialAd: scheduledAt must be 'YYYY-MM-DD HH:MM:SS' (got '${scheduledAt}')`);
  }
  const db = await ensureSchema();
  try {
    const result = await db.execute({
      sql: `UPDATE publication_queue SET status = 'pending', scheduled_at = ?
            WHERE id = ? AND content_type = 'sequential_ad' AND status IN ('draft', 'pending')`,
      args: [scheduledAt, id],
    });
    return (result.rowsAffected ?? 0) === 1;
  } catch (err) {
    if (err instanceof Error && /UNIQUE constraint failed/i.test(err.message)) {
      throw new QueueSlotTakenError("sequential_ad", scheduledAt);
    }
    throw err;
  }
}

// ─── Generic content-batch queue (demand_gen_ext / assembly) ──────────
//
// Same shape as the sequential_ad functions just above (approve/cancel/reschedule/list/
// count), generalized over `contentType` instead of duplicated 3x. Content-scale chantier
// (Étape 3-5): the three new batch formats reuse this instead of a bespoke mechanism.

/** Content-batch queue rows (any of the 3 new content types), newest first. */
export async function getContentBatchQueueItems(
  contentType: QueueContentType,
  limit = 200,
): Promise<PublicationQueueItem[]> {
  const db = await ensureSchema();
  const result = await db.execute({
    sql: `SELECT * FROM publication_queue
          WHERE content_type = ? AND status != 'cancelled'
          ORDER BY created_at DESC, id DESC LIMIT ?`,
    args: [contentType, limit],
  });
  return result.rows.map((r) => mapQueueItem(rowToObj(r)));
}

/** Total non-cancelled rows for one content-batch type, for a "N items" count in the UI. */
export async function countContentBatchQueueItems(contentType: QueueContentType): Promise<number> {
  const db = await ensureSchema();
  const result = await db.execute({
    sql: `SELECT COUNT(*) AS n FROM publication_queue WHERE content_type = ? AND status != 'cancelled'`,
    args: [contentType],
  });
  return Number(rowToObj(result.rows[0]).n ?? 0);
}

/**
 * The nearest-`limit` upcoming scheduled (status='pending') rows across all 3 content-batch
 * video formats, soonest first — drives /content-formats' "prochains créneaux" calendar
 * strip. Draft rows are deliberately excluded: their `scheduled_at` is a placeholder from
 * generation time, not a real reserved slot, so showing them on a calendar would be
 * misleading (see content-batch-approval.ts's header for why).
 */
export async function getUpcomingContentBatchItems(limit = 30): Promise<PublicationQueueItem[]> {
  const db = await ensureSchema();
  const result = await db.execute({
    sql: `SELECT * FROM publication_queue
          WHERE content_type IN ('demand_gen_ext', 'assembly') AND status = 'pending'
          ORDER BY scheduled_at ASC LIMIT ?`,
    args: [limit],
  });
  return result.rows.map((r) => mapQueueItem(rowToObj(r)));
}

/**
 * Approve a content-batch draft: flip draft → pending at `scheduledAt` (reserves the
 * slot). Only acts on a 'draft' row of the given content_type (idempotent). Surfaces a
 * slot collision as QueueSlotTakenError. Mirrors approveSequentialAdDraft.
 */
export async function approveContentBatchDraft(
  id: number,
  contentType: QueueContentType,
  scheduledAt: string,
): Promise<boolean> {
  if (!isSqliteUtc(scheduledAt)) {
    throw new Error(`approveContentBatchDraft: scheduledAt must be 'YYYY-MM-DD HH:MM:SS' (got '${scheduledAt}')`);
  }
  const db = await ensureSchema();
  try {
    const result = await db.execute({
      sql: `UPDATE publication_queue SET status = 'pending', scheduled_at = ?
            WHERE id = ? AND status = 'draft' AND content_type = ?`,
      args: [scheduledAt, id, contentType],
    });
    return (result.rowsAffected ?? 0) === 1;
  } catch (err) {
    if (err instanceof Error && /UNIQUE constraint failed/i.test(err.message)) {
      throw new QueueSlotTakenError(contentType, scheduledAt);
    }
    throw err;
  }
}

/** Cancel a content-batch draft (draft → cancelled). Mirrors cancelSequentialAdDraft. */
export async function cancelContentBatchDraft(id: number, contentType: QueueContentType): Promise<boolean> {
  const db = await ensureSchema();
  const result = await db.execute({
    sql: `UPDATE publication_queue SET status = 'cancelled'
          WHERE id = ? AND status = 'draft' AND content_type = ?`,
    args: [id, contentType],
  });
  return (result.rowsAffected ?? 0) === 1;
}

/**
 * Set a content-batch item's publication slot from the dashboard's date picker. Accepts
 * 'draft' or already-'pending' and lands it 'pending' at `scheduledAt` either way — serves
 * both "approve at a time I choose" and "move an already-scheduled item". Mirrors
 * rescheduleSequentialAd; refuses publishing/published/failed/cancelled for the same reason.
 */
export async function rescheduleContentBatchDraft(
  id: number,
  contentType: QueueContentType,
  scheduledAt: string,
): Promise<boolean> {
  if (!isSqliteUtc(scheduledAt)) {
    throw new Error(`rescheduleContentBatchDraft: scheduledAt must be 'YYYY-MM-DD HH:MM:SS' (got '${scheduledAt}')`);
  }
  const db = await ensureSchema();
  try {
    const result = await db.execute({
      sql: `UPDATE publication_queue SET status = 'pending', scheduled_at = ?
            WHERE id = ? AND content_type = ? AND status IN ('draft', 'pending')`,
      args: [scheduledAt, id, contentType],
    });
    return (result.rowsAffected ?? 0) === 1;
  } catch (err) {
    if (err instanceof Error && /UNIQUE constraint failed/i.test(err.message)) {
      throw new QueueSlotTakenError(contentType, scheduledAt);
    }
    throw err;
  }
}

// ─── Demand Gen video assets ─────────────────────────────────────────

export interface DemandGenAsset {
  id: number;
  sku: string;
  shopifyProductId: string | null;
  titleFr: string | null;
  ratio: string;
  durationSec: number;
  blobPath: string;
  blobUrl: string;
  bytes: number | null;
  metaVideoId: string | null;
  metaStatus: string | null;
  youtubeVideoId: string | null;
  youtubeStatus: string | null;
  createdAt: number;
  updatedAt: number;
}

function mapDemandGenAsset(o: Record<string, unknown>): DemandGenAsset {
  return {
    id: Number(o.id),
    sku: String(o.sku),
    shopifyProductId: (o.shopify_product_id as string) || null,
    titleFr: (o.title_fr as string) || null,
    ratio: String(o.ratio),
    durationSec: Number(o.duration_sec),
    blobPath: String(o.blob_path),
    blobUrl: String(o.blob_url),
    bytes: o.bytes == null ? null : Number(o.bytes),
    metaVideoId: (o.meta_video_id as string) || null,
    metaStatus: (o.meta_status as string) || null,
    youtubeVideoId: (o.youtube_video_id as string) || null,
    youtubeStatus: (o.youtube_status as string) || null,
    createdAt: Number(o.created_at),
    updatedAt: Number(o.updated_at),
  };
}

/**
 * All Demand Gen video assets (one row per sku/ratio/duration), ordered for the
 * dashboard table. Read-only; the table is populated by scripts/load-demand-gen-db.mjs
 * and the Meta/YouTube ad-push jobs. meta_video_id / youtube_video_id stay null until
 * the asset is uploaded to that platform.
 */
export async function getDemandGenAssets(): Promise<DemandGenAsset[]> {
  const db = await ensureSchema();
  const result = await db.execute(
    `SELECT * FROM video_demand_gen ORDER BY sku ASC, ratio ASC, duration_sec ASC`,
  );
  return result.rows.map((r) => mapDemandGenAsset(rowToObj(r)));
}

// ─── Auto-post daily counter ─────────────────────────────────────────

function todayKey(): string {
  // YYYY-MM-DD in UTC
  return new Date().toISOString().slice(0, 10);
}

export async function getAutopostCountToday(): Promise<number> {
  const db = await ensureSchema();
  const r = await db.execute({ sql: `SELECT count FROM social_autopost_counter WHERE day = ?`, args: [todayKey()] });
  if (r.rows.length === 0) return 0;
  return Number(rowToObj(r.rows[0]).count || 0);
}

export async function incrementAutopostCountToday(): Promise<number> {
  const db = await ensureSchema();
  const day = todayKey();
  await db.execute({
    sql: `INSERT INTO social_autopost_counter (day, count) VALUES (?, 1)
          ON CONFLICT(day) DO UPDATE SET count = count + 1`,
    args: [day],
  });
  const r = await db.execute({ sql: `SELECT count FROM social_autopost_counter WHERE day = ?`, args: [day] });
  return Number(rowToObj(r.rows[0]).count || 0);
}

// ─── Blog auto-publish: weekly cap ───────────────────────────────────

/**
 * Atomically reserve one publish slot for `week` if the count is below `cap`.
 * Returns true if a slot was reserved (caller may publish), false if the cap is reached.
 * The conditional upsert makes "check < cap AND increment" a single statement, so two
 * concurrent runs can't both slip past the cap. Release the slot if the publish then
 * fails (see releaseBlogPublishSlot).
 */
export async function reserveBlogPublishSlot(week: string, cap: number): Promise<boolean> {
  if (cap < 1) return false; // cap 0 → never auto-publish (the INSERT path would bypass the WHERE)
  const db = await ensureSchema();
  const r = await db.execute({
    sql: `INSERT INTO blog_publish_counter (week, count) VALUES (?, 1)
          ON CONFLICT(week) DO UPDATE SET count = count + 1 WHERE count < ?
          RETURNING count`,
    args: [week, cap],
  });
  // INSERT (new week) or a satisfied conditional UPDATE returns a row; an at-cap conflict
  // updates nothing and returns no row.
  return r.rows.length > 0;
}

/**
 * Count one operator-initiated publish against the week's tally WITHOUT gating on the cap.
 * A person clicking Publier on /blog should never be blocked by an automation cap — but the
 * publish still has to consume a slot, otherwise the cron auto-publishes its full quota on
 * top of it and the week blows past `blog_schedule.posts_per_week`.
 */
export async function countBlogPublishSlot(week: string): Promise<void> {
  const db = await ensureSchema();
  await db.execute({
    sql: `INSERT INTO blog_publish_counter (week, count) VALUES (?, 1)
          ON CONFLICT(week) DO UPDATE SET count = count + 1`,
    args: [week],
  });
}

/** Give back a slot reserved via reserveBlogPublishSlot when the publish ultimately failed. */
export async function releaseBlogPublishSlot(week: string): Promise<void> {
  const db = await ensureSchema();
  await db.execute({
    sql: `UPDATE blog_publish_counter SET count = MAX(0, count - 1) WHERE week = ?`,
    args: [week],
  });
}

// ─── Blog posts (generation log) ────────────────────────────────────

export type BlogPostStatus = "draft" | "approved" | "published" | "failed";
export type BlogPostLang = "fr" | "en";

export const BLOG_POST_STATUSES: readonly BlogPostStatus[] = [
  "draft", "approved", "published", "failed",
] as const;

export interface BlogPostRow {
  id: number;
  title: string;
  lang: BlogPostLang;
  status: BlogPostStatus;
  shopify_article_id: string | null;
  approved_at: number | null;
  published_at: number | null;
  created_at: number;
}

export interface RecordBlogPostInput {
  title: string;
  lang: BlogPostLang;
  status: BlogPostStatus;
  /** Absent for 'failed' rows — no Shopify article exists yet. */
  shopifyArticleId?: string | null;
}

const BLOG_POST_COLUMNS =
  "id, title, lang, status, shopify_article_id, approved_at, published_at, created_at";

function rowToBlogPost(row: Row): BlogPostRow {
  const o = rowToObj(row);
  return {
    id: Number(o.id),
    title: String(o.title),
    lang: o.lang === "en" ? "en" : "fr",
    status: o.status as BlogPostStatus,
    shopify_article_id: o.shopify_article_id == null ? null : String(o.shopify_article_id),
    approved_at: o.approved_at == null ? null : Number(o.approved_at),
    published_at: o.published_at == null ? null : Number(o.published_at),
    created_at: Number(o.created_at) || 0,
  };
}

/**
 * Log one generated article. Best-effort and never throws: the article already exists in
 * Shopify by the time this runs, so a telemetry write failure must not turn a successful
 * generation into an error (same posture as recordCronRun). Returns the new row id, or
 * null when the write failed.
 */
export async function recordBlogPost(input: RecordBlogPostInput): Promise<number | null> {
  try {
    const db = await ensureSchema();
    const now = Math.floor(Date.now() / 1000);
    const r = await db.execute({
      sql: `INSERT INTO blog_posts (title, lang, status, shopify_article_id, published_at, created_at)
            VALUES (?, ?, ?, ?, ?, ?) RETURNING id`,
      args: [
        input.title.slice(0, 300),
        input.lang,
        input.status,
        input.shopifyArticleId ?? null,
        // An article recorded as already 'published' came straight from the auto-publish
        // gate, so its live-since stamp is now; every other status starts unstamped.
        input.status === "published" ? now : null,
        now,
      ],
    });
    return r.rows.length > 0 ? Number(rowToObj(r.rows[0]).id) : null;
  } catch (err) {
    console.error("[blog_posts] failed to record post:", err);
    return null;
  }
}

/** Newest-first article log for the /blog dashboard, optionally filtered by lang/status. */
export async function listBlogPosts(
  limit = 50,
  filters: { lang?: BlogPostLang; status?: BlogPostStatus } = {},
): Promise<BlogPostRow[]> {
  const db = await ensureSchema();
  const safeLimit = Math.max(1, Math.min(500, Math.floor(limit)));
  const where: string[] = [];
  const args: InValue[] = [];
  if (filters.lang) {
    where.push("lang = ?");
    args.push(filters.lang);
  }
  if (filters.status) {
    where.push("status = ?");
    args.push(filters.status);
  }
  const r = await db.execute({
    sql: `SELECT ${BLOG_POST_COLUMNS} FROM blog_posts
          ${where.length > 0 ? `WHERE ${where.join(" AND ")}` : ""}
          ORDER BY created_at DESC, id DESC LIMIT ?`,
    args: [...args, safeLimit],
  });
  return r.rows.map(rowToBlogPost);
}

/**
 * Articles (any status except 'failed') logged since `sinceUnix` (unix seconds). Used by the
 * blog cron to refuse a second generation in a run slot that already produced articles.
 */
export async function countBlogPostsSince(sinceUnix: number): Promise<number> {
  const db = await ensureSchema();
  const r = await db.execute({
    sql: `SELECT COUNT(*) AS c FROM blog_posts WHERE status != 'failed' AND created_at >= ?`,
    args: [Math.floor(sinceUnix)],
  });
  return r.rows.length > 0 ? Number(rowToObj(r.rows[0]).c) || 0 : 0;
}

/** Per-status row counts across the WHOLE table (not just the current page/filter). */
export async function countBlogPostsByStatus(): Promise<Record<BlogPostStatus, number>> {
  const db = await ensureSchema();
  const r = await db.execute(`SELECT status, COUNT(*) AS c FROM blog_posts GROUP BY status`);
  const counts: Record<BlogPostStatus, number> = {
    draft: 0, approved: 0, published: 0, failed: 0,
  };
  for (const row of r.rows) {
    const o = rowToObj(row);
    const status = String(o.status) as BlogPostStatus;
    if (status in counts) counts[status] = Number(o.c) || 0;
  }
  return counts;
}

// ─── Morning report (read-only counts) ───────────────────────────────
// One function per report section so a failing query only blanks its own section.

/** /guides awaiting approval = pending_review and not yet scheduled (same rule as the UI). */
export async function countGuidesAwaitingApproval(attentionLimit = 5): Promise<{
  pending: number;
  ready: number;
  attention: number;
  attentionTitles: string[];
}> {
  const db = await ensureSchema();
  const [counts, titles] = await Promise.all([
    db.execute(
      `SELECT COUNT(*) AS pending,
              SUM(CASE WHEN overall_status = 'ready' THEN 1 ELSE 0 END) AS ready,
              SUM(CASE WHEN overall_status = 'attention' THEN 1 ELSE 0 END) AS attention
         FROM guide_pages WHERE status = 'pending_review' AND scheduled_publish_at IS NULL`,
    ),
    db.execute({
      sql: `SELECT title FROM guide_pages
             WHERE status = 'pending_review' AND scheduled_publish_at IS NULL AND overall_status = 'attention'
             ORDER BY created_at DESC LIMIT ?`,
      args: [attentionLimit],
    }),
  ]);
  const o = rowToObj(counts.rows[0]);
  return {
    pending: Number(o.pending) || 0,
    ready: Number(o.ready) || 0,
    attention: Number(o.attention) || 0,
    attentionTitles: titles.rows.map((r) => String(rowToObj(r).title)),
  };
}

/** /content-formats videos: drafts awaiting approval + approved ones due within `horizonDays`. */
export async function countContentFormatVideos(horizonDays: number): Promise<{ pendingApproval: number; scheduledSoon: number }> {
  const db = await ensureSchema();
  const r = await db.execute({
    sql: `SELECT SUM(CASE WHEN status = 'draft' THEN 1 ELSE 0 END) AS drafts,
                 SUM(CASE WHEN status = 'pending' AND scheduled_at >= datetime('now')
                           AND scheduled_at < datetime('now', ?) THEN 1 ELSE 0 END) AS soon
            FROM publication_queue
           WHERE content_type IN ('demand_gen_ext', 'assembly')`,
    args: [`+${horizonDays} days`],
  });
  const o = rowToObj(r.rows[0]);
  return { pendingApproval: Number(o.drafts) || 0, scheduledSoon: Number(o.soon) || 0 };
}

/** Counts behind the dashboard's alert panels (price floor, images, imports, catalog, bell). */
export async function countMorningReportAlerts(): Promise<{
  priceBelowFloor: number;
  priceFloorIncidents24h: number;
  imagesPendingReview: number;
  importErrors: number;
  catalogIssues: number;
  unreadNotifications: number;
  /** Queue rows in 'failed' that were due in the last 3 days OR are still ahead — the ones nobody has looked at (found 2026-10-06: 16 batch Reels sat 'failed' for weeks, re-slotted but never reset). */
  failedPublications: number;
  /** Problems found by the last 06:15 publish check (publish-check.ts, setting `publish_check_last`): missed, stuck or partly failed posts of the 24 h before it. */
  publishCheckProblems: number;
  /** Reels the last price-guard run took out of the queue because a burned-in rabais no longer matches Shopify (setting `reel_price_guard_last`). */
  reelPriceGuardBlocked: number;
}> {
  const db = await ensureSchema();
  const dayAgo = Math.floor(Date.now() / 1000) - 86400;
  const [audit, incidents, images, imports, catalog, notif, failedQueue, publishCheck, reelGuard] = await Promise.all([
    db.execute(`SELECT value FROM settings WHERE key = 'price_audit_result'`),
    db.execute({ sql: `SELECT COUNT(*) AS c FROM price_floor_incidents WHERE detected_at >= ?`, args: [dayAgo] }),
    db.execute(`SELECT COUNT(*) AS c FROM image_review_queue WHERE status = 'pending'`),
    db.execute(`SELECT COUNT(*) AS c FROM import_jobs WHERE status = 'error'`),
    db.execute(`SELECT value FROM settings WHERE key = 'catalog_consistency_audit'`),
    db.execute(`SELECT COUNT(*) AS c FROM notifications WHERE read = 0`),
    db.execute(`SELECT COUNT(*) AS c FROM publication_queue WHERE status = 'failed' AND scheduled_at >= datetime('now', '-3 days')`),
    db.execute(`SELECT value FROM settings WHERE key = 'publish_check_last'`),
    db.execute(`SELECT value FROM settings WHERE key = 'reel_price_guard_last'`),
  ]);
  const c = (res: { rows: Row[] }) => Number(rowToObj(res.rows[0]).c) || 0;
  const json = (res: { rows: Row[] }): Record<string, unknown> | null => {
    const raw = res.rows[0] ? rowToObj(res.rows[0]).value : null;
    try {
      return raw ? (JSON.parse(String(raw)) as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  };
  const issues = json(catalog)?.issues;
  return {
    // price-audit persists `belowFloor` (see persistPriceAudit / _loadDashboardAlerts);
    // `belowFloorCount` is only the dashboard's mapped field name and never exists in the row.
    priceBelowFloor: Number(json(audit)?.belowFloor) || 0,
    priceFloorIncidents24h: c(incidents),
    imagesPendingReview: c(images),
    importErrors: c(imports),
    catalogIssues: Array.isArray(issues) ? issues.length : 0,
    unreadNotifications: c(notif),
    failedPublications: c(failedQueue),
    publishCheckProblems: Array.isArray(json(publishCheck)?.problems) ? (json(publishCheck)!.problems as unknown[]).length : 0,
    reelPriceGuardBlocked: Array.isArray(json(reelGuard)?.blocked) ? (json(reelGuard)!.blocked as unknown[]).length : 0,
  };
}

// ─── Reel measurement ───────────────────────────────────────────────

/** Remember which Facebook / Instagram posts a published queue row became (best-effort, written by the publisher). */
export async function recordQueuePostIds(queueId: number, ids: { fb?: string; ig?: string }): Promise<void> {
  if (!ids.fb && !ids.ig) return;
  const db = await ensureSchema();
  await db.execute({
    sql: `INSERT INTO queue_post_ids (queue_id, fb_post_id, ig_post_id) VALUES (?, ?, ?)
          ON CONFLICT(queue_id) DO UPDATE SET
            fb_post_id = COALESCE(excluded.fb_post_id, fb_post_id),
            ig_post_id = COALESCE(excluded.ig_post_id, ig_post_id),
            recorded_at = datetime('now')`,
    args: [queueId, ids.fb ?? null, ids.ig ?? null],
  });
}

export interface ReelToMeasure {
  queueId: number;
  fbPostId: string;
  brand: "ameublo" | "furnish";
  publishedAt: string | null;
}

/** Published Reels with a known Facebook id, published within the last `days` days — what the insights cron measures. */
export async function listReelsToMeasure(days: number): Promise<ReelToMeasure[]> {
  const db = await ensureSchema();
  const r = await db.execute({
    sql: `SELECT q.id, q.payload, q.published_at, p.fb_post_id
            FROM publication_queue q JOIN queue_post_ids p ON p.queue_id = q.id
           WHERE q.status = 'published' AND p.fb_post_id IS NOT NULL
             AND q.published_at >= datetime('now', ?)
           ORDER BY q.published_at DESC`,
    args: [`-${Math.max(1, Math.floor(days))} days`],
  });
  const out: ReelToMeasure[] = [];
  for (const row of r.rows) {
    const o = rowToObj(row);
    let brand: string | undefined;
    try {
      brand = (JSON.parse(String(o.payload)) as { brand?: string }).brand;
    } catch {
      /* unreadable payload: skip below */
    }
    if (brand !== "ameublo" && brand !== "furnish") continue;
    out.push({ queueId: Number(o.id), fbPostId: String(o.fb_post_id), brand, publishedAt: o.published_at ? String(o.published_at) : null });
  }
  return out;
}

export interface ReelMetrics {
  plays: number | null;
  initialPlays: number | null;
  avgWatchMs: number | null;
  totalWatchMs: number | null;
  socialActions: number | null;
}

/** One snapshot per (queue row, platform, UTC day): re-running the same day overwrites it. */
export async function saveReelInsight(queueId: number, platform: "facebook" | "instagram", postId: string, m: ReelMetrics): Promise<void> {
  const db = await ensureSchema();
  await db.execute({
    sql: `INSERT INTO reel_insights (queue_id, platform, post_id, day, plays, initial_plays, avg_watch_ms, total_watch_ms, social_actions)
          VALUES (?, ?, ?, date('now'), ?, ?, ?, ?, ?)
          ON CONFLICT(queue_id, platform, day) DO UPDATE SET
            post_id = excluded.post_id, plays = excluded.plays, initial_plays = excluded.initial_plays,
            avg_watch_ms = excluded.avg_watch_ms, total_watch_ms = excluded.total_watch_ms,
            social_actions = excluded.social_actions, collected_at = datetime('now')`,
    args: [queueId, platform, postId, m.plays, m.initialPlays, m.avgWatchMs, m.totalWatchMs, m.socialActions],
  });
}

export interface ReelResultRow {
  queueId: number;
  contentType: string;
  /** Studio style (vitrine, vote, …) for Studio videos, else the batch content type. */
  style: string;
  lang: "fr" | "en";
  label: string | null;
  studioVideoId: number | null;
  scheduledAt: string;
  publishedAt: string | null;
  plays: number | null;
  avgWatchMs: number | null;
  totalWatchMs: number | null;
  socialActions: number | null;
  /** UTC date of the snapshot these numbers come from. */
  measuredOn: string;
  /** Hours between publication and the snapshot: a Reel measured at 3 h has not had time to collect what one measured at 3 weeks has. */
  ageHours: number;
}

/** The latest Facebook snapshot of every Reel published in the last `days` days, with what kind of video it was. */
export async function getReelResultRows(days: number): Promise<ReelResultRow[]> {
  const db = await ensureSchema();
  const r = await db.execute({
    sql: `SELECT q.id, q.content_type, q.payload, q.metadata, q.scheduled_at, q.published_at,
                 i.plays, i.avg_watch_ms, i.total_watch_ms, i.social_actions, i.day, i.collected_at,
                 v.id AS video_id, v.label AS video_label
            FROM publication_queue q
            JOIN reel_insights i ON i.queue_id = q.id AND i.platform = 'facebook'
             AND i.day = (SELECT MAX(day) FROM reel_insights WHERE queue_id = q.id AND platform = 'facebook')
            LEFT JOIN ameublo_test_videos v ON v.queue_id = q.id
           WHERE q.status = 'published' AND q.published_at >= datetime('now', ?)
           ORDER BY q.published_at DESC`,
    args: [`-${Math.max(1, Math.floor(days))} days`],
  });
  const out: ReelResultRow[] = [];
  for (const row of r.rows) {
    const o = rowToObj(row);
    let brand: string | undefined;
    let meta: Record<string, unknown> = {};
    try {
      brand = (JSON.parse(String(o.payload)) as { brand?: string }).brand;
    } catch {
      /* fall through */
    }
    try {
      meta = o.metadata ? (JSON.parse(String(o.metadata)) as Record<string, unknown>) : {};
    } catch {
      /* fall through */
    }
    const num = (v: unknown) => (v == null ? null : Number(v));
    out.push({
      queueId: Number(o.id),
      contentType: String(o.content_type),
      style: typeof meta.style === "string" && meta.style ? meta.style : String(o.content_type),
      lang: brand === "furnish" ? "en" : "fr",
      label: o.video_label ? String(o.video_label) : null,
      studioVideoId: o.video_id != null ? Number(o.video_id) : null,
      scheduledAt: String(o.scheduled_at),
      publishedAt: o.published_at ? String(o.published_at) : null,
      plays: num(o.plays),
      avgWatchMs: num(o.avg_watch_ms),
      totalWatchMs: num(o.total_watch_ms),
      socialActions: num(o.social_actions),
      measuredOn: String(o.day),
      ageHours: Math.max(0, (Date.parse(`${String(o.collected_at).replace(" ", "T")}Z`) - Date.parse(`${String(o.published_at).replace(" ", "T")}Z`)) / 3_600_000) || 0,
    });
  }
  return out;
}

/** Raw inputs for the guard verdicts (guard-status.ts): each daily guard's persisted result
 *  (settings JSON, parsed; null when never run or malformed), the latest cron_runs row per guard
 *  cron, and the image review queue. One cheap read — the guards themselves never run here. */
export interface GuardInputs {
  priceAudit: Record<string, unknown> | null;
  catalogAudit: Record<string, unknown> | null;
  feedAudit: Record<string, unknown> | null;
  leadAudit: Record<string, unknown> | null;
  siteHealth: Record<string, unknown> | null;
  lastRuns: Record<string, { status: string; ranAt: number; detail: string | null }>;
  imagesPending: number;
  imagesOldestPendingAt: number | null;
}

export const GUARD_CRON_NAMES = ["price-audit", "catalog-consistency", "feed-integrity", "lead-photo-audit", "site-health"] as const;

export async function loadGuardInputs(): Promise<GuardInputs> {
  const db = await ensureSchema();
  const [settings, runs, images] = await Promise.all([
    db.execute(
      `SELECT key, value FROM settings WHERE key IN ('price_audit_result', 'catalog_consistency_audit', 'feed_integrity_audit', 'lead_photo_audit', 'site_health_audit')`,
    ),
    db.execute({
      sql: `SELECT r.name, r.status, r.ran_at, r.detail FROM cron_runs r
            JOIN (SELECT name, MAX(id) AS id FROM cron_runs WHERE name IN (${GUARD_CRON_NAMES.map(() => "?").join(", ")}) GROUP BY name) last
              ON last.id = r.id`,
      args: [...GUARD_CRON_NAMES],
    }),
    db.execute(`SELECT COUNT(*) AS c, MIN(created_at) AS oldest FROM image_review_queue WHERE status = 'pending'`),
  ]);
  const byKey = new Map(settings.rows.map((r) => { const o = rowToObj(r); return [o.key as string, o.value as string]; }));
  const parse = (key: string): Record<string, unknown> | null => {
    const raw = byKey.get(key);
    if (!raw) return null;
    try { const v = JSON.parse(raw); return v && typeof v === "object" ? (v as Record<string, unknown>) : null; } catch { return null; }
  };
  const lastRuns: GuardInputs["lastRuns"] = {};
  for (const r of runs.rows) {
    const o = rowToObj(r);
    lastRuns[o.name as string] = { status: o.status as string, ranAt: Number(o.ran_at) || 0, detail: (o.detail as string) ?? null };
  }
  const img = rowToObj(images.rows[0]);
  return {
    priceAudit: parse("price_audit_result"),
    catalogAudit: parse("catalog_consistency_audit"),
    feedAudit: parse("feed_integrity_audit"),
    leadAudit: parse("lead_photo_audit"),
    siteHealth: parse("site_health_audit"),
    lastRuns,
    imagesPending: Number(img.c) || 0,
    imagesOldestPendingAt: img.oldest != null ? Number(img.oldest) : null,
  };
}

/**
 * Studio Reels reserve per language, for the morning report: approved Reels still waiting to publish
 * (and when the last one goes out), plus the videos ready to approve. "Ready" mirrors the Studio's
 * "Nouveau": nothing queued (a cancelled/failed row doesn't count), not rejected, QA not flagged.
 */
export async function countReelsStock(): Promise<{
  fr: { scheduled: number; lastScheduledAt: string | null; ready: number };
  en: { scheduled: number; lastScheduledAt: string | null; ready: number };
}> {
  const db = await ensureSchema();
  const [queued, ready] = await Promise.all([
    db.execute(
      `SELECT json_extract(metadata, '$.lang') AS lang, COUNT(*) AS n, MAX(scheduled_at) AS last
         FROM publication_queue
        WHERE content_type = 'sequential_ad' AND status IN ('pending', 'publishing')
          AND json_extract(metadata, '$.source') = 'ameublo_studio'
        GROUP BY 1`,
    ),
    db.execute(
      `SELECT v.lang AS lang, COUNT(*) AS n
         FROM ameublo_test_videos v LEFT JOIN publication_queue q ON q.id = v.queue_id
        WHERE v.lang IN ('fr', 'en') AND v.style IS NOT NULL AND TRIM(COALESCE(v.caption, '')) <> ''
          AND (v.verdict IS NULL OR v.verdict <> 'bad')
          AND (v.qa_verdict IS NULL OR v.qa_verdict NOT IN ('fail', 'review'))
          AND (q.id IS NULL OR q.status NOT IN ('pending', 'publishing', 'published', 'draft'))
        GROUP BY 1`,
    ),
  ]);
  const pick = (res: { rows: Row[] }, lang: string) => res.rows.map(rowToObj).find((r) => r.lang === lang);
  const one = (lang: "fr" | "en") => {
    const q = pick(queued, lang);
    const r = pick(ready, lang);
    return { scheduled: Number(q?.n) || 0, lastScheduledAt: q?.last ? String(q.last) : null, ready: Number(r?.n) || 0 };
  };
  return { fr: one("fr"), en: one("en") };
}

/** Items that only move once Mat acts (approve / push / review). Counts only. A 'reviewing'
 *  import that already has a shopify_id is live (push returns already_imported) — not counted. */
export async function countAwaitingOperator(): Promise<{
  sequentialAds: number;
  importsToPush: number;
  importsNeedsReview: number;
  socialDrafts: number;
  blogDrafts: number;
}> {
  const db = await ensureSchema();
  const [seq, imports, social, blog] = await Promise.all([
    db.execute(`SELECT COUNT(*) AS c FROM publication_queue WHERE content_type = 'sequential_ad' AND status = 'draft'`),
    db.execute(
      `SELECT SUM(CASE WHEN status = 'reviewing' AND (shopify_id IS NULL OR shopify_id = '') THEN 1 ELSE 0 END) AS push,
              SUM(CASE WHEN status = 'needs_review' THEN 1 ELSE 0 END) AS review
         FROM import_jobs`,
    ),
    db.execute(`SELECT COUNT(*) AS c FROM facebook_drafts WHERE status = 'draft'`),
    db.execute(`SELECT COUNT(*) AS c FROM blog_posts WHERE status = 'draft'`),
  ]);
  const c = (res: { rows: Row[] }) => Number(rowToObj(res.rows[0]).c) || 0;
  const im = rowToObj(imports.rows[0]);
  return {
    sequentialAds: c(seq),
    importsToPush: Number(im.push) || 0,
    importsNeedsReview: Number(im.review) || 0,
    socialDrafts: c(social),
    blogDrafts: c(blog),
  };
}

export async function getBlogPost(id: number): Promise<BlogPostRow | null> {
  const db = await ensureSchema();
  const r = await db.execute({
    sql: `SELECT ${BLOG_POST_COLUMNS} FROM blog_posts WHERE id = ?`,
    args: [id],
  });
  return r.rows.length > 0 ? rowToBlogPost(r.rows[0]) : null;
}

/**
 * draft → approved. The `status = 'draft'` guard lives in the WHERE clause so two
 * concurrent approvals can't both "win": the loser gets false and the route answers 409.
 */
export async function approveBlogPost(id: number): Promise<boolean> {
  const db = await ensureSchema();
  const r = await db.execute({
    sql: `UPDATE blog_posts SET status = 'approved', approved_at = ?
          WHERE id = ? AND status = 'draft'`,
    args: [Math.floor(Date.now() / 1000), id],
  });
  return r.rowsAffected > 0;
}

/**
 * approved → published. Called only AFTER Shopify accepted the publish, so a false return
 * means someone else already flipped the row (the Shopify publish itself is idempotent).
 */
export async function markBlogPostPublished(id: number): Promise<boolean> {
  const db = await ensureSchema();
  const r = await db.execute({
    sql: `UPDATE blog_posts SET status = 'published', published_at = ?
          WHERE id = ? AND status = 'approved'`,
    args: [Math.floor(Date.now() / 1000), id],
  });
  return r.rowsAffected > 0;
}

/** Delete one dashboard row. The Shopify article (if any) is left untouched. */
export async function deleteBlogPost(id: number): Promise<boolean> {
  const db = await ensureSchema();
  const r = await db.execute({ sql: `DELETE FROM blog_posts WHERE id = ?`, args: [id] });
  return r.rowsAffected > 0;
}

export async function getLastPostDate(sku: string): Promise<number | null> {
  const db = await ensureSchema();
  const result = await db.execute({
    sql: `SELECT MAX(published_at) as last FROM facebook_drafts WHERE sku = ? AND status = 'published'`,
    args: [sku],
  });
  if (result.rows.length === 0) return null;
  const val = rowToObj(result.rows[0]).last;
  return val != null ? Number(val) : null;
}

/**
 * Return up to `limit` randomly-ordered eligible highlight products. Eligible =
 * imported (shopify_product_id set), in stock (qty > 0), and not reposted within
 * `minDaysBetween`. The caller filters these by an out-of-band signal that isn't in
 * the catalog DB — the Shopify `lifestyle-verified` tag — and posts the first match,
 * so we hand back a small random batch instead of a single pick. Two-step pattern
 * (cheap SKU scan → point lookups) avoids the 60-82s full-table ORDER BY RANDOM()
 * that 504s the social cron.
 */
export async function getEligibleHighlightCandidates(
  minDaysBetween: number,
  limit: number,
  /**
   * Optional category filter from the "Generate Highlights" dropdown. Pass the
   * `predicate`/`args` of a SocialCategory (src/lib/social-categories.ts). The predicate is
   * a constant string from that module's own table — never operator input, so inlining it is
   * safe; anything variable still travels as a bound arg.
   */
  filter?: { predicate: string; args: (string | number)[] } | null,
  /**
   * Shopify product ids that can actually be posted (lifestyle-verified). When given, the
   * draw happens among those only, so a thin category no longer loses its few postable
   * products in a blind random sample. null/undefined = no restriction (the old behavior).
   */
  allowedProductIds?: Set<string> | null,
): Promise<Record<string, unknown>[]> {
  const skus = await eligibleHighlightSkus(minDaysBetween, filter, allowedProductIds);
  if (skus.length === 0) return [];
  const db = await ensureSchema();

  // Fisher-Yates shuffle, then take the first `limit`.
  for (let i = skus.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [skus[i], skus[j]] = [skus[j], skus[i]];
  }
  const pick = skus.slice(0, Math.max(1, limit));

  // Single IN() lookup; re-validates qty/shopify_product_id against a sync race.
  const placeholders = pick.map(() => "?").join(", ");
  const rowsRes = await db.execute({
    sql: `SELECT * FROM products WHERE sku IN (${placeholders}) AND shopify_product_id IS NOT NULL AND qty > 0`,
    args: pick,
  });
  // Reorder to the shuffled `pick` order: SQLite returns IN() rows in rowid order,
  // so without this the caller (which posts the first verified candidate) would
  // deterministically favor low-rowid products, defeating the random highlight.
  const bySku = new Map(rowsRes.rows.map((r) => { const o = rowToObj(r); return [o.sku as string, o]; }));
  return pick
    .map((s) => bySku.get(s))
    .filter((o): o is Record<string, unknown> => o !== undefined);
}

/** SKUs eligible for a stock highlight (imported, in stock, outside the repost window,
 *  matching the category filter), optionally restricted to postable Shopify products. */
async function eligibleHighlightSkus(
  minDaysBetween: number,
  filter?: { predicate: string; args: (string | number)[] } | null,
  allowedProductIds?: Set<string> | null,
): Promise<string[]> {
  const db = await ensureSchema();
  const cutoff = Math.floor(Date.now() / 1000) - minDaysBetween * 86400;
  const extra = filter?.predicate ? ` AND (${filter.predicate})` : "";
  const res = await db.execute({
    sql: `SELECT sku, shopify_product_id FROM products
          WHERE shopify_product_id IS NOT NULL AND qty > 0
            AND (last_posted_at IS NULL OR last_posted_at < ?)${extra}`,
    args: [cutoff, ...(filter?.args ?? [])],
  });
  const rows = res.rows.map((r) => r as unknown as Record<string, unknown>);
  return rows
    .filter((r) => !allowedProductIds || allowedProductIds.has(String(r.shopify_product_id)))
    .map((r) => r.sku as string);
}

export const TREND_SELECTION_TRIAL_UNTIL_KEY = "trend_selection_trial_until";

/**
 * Pure decision, exported for direct unit testing (no DB access needed): is the
 * trend-aware stock-highlight selection trial (2026-09-18, Part B Task 8) still
 * active? `trialUntilIso` is the raw `trend_selection_trial_until` settings value
 * (or null when unset). Fail-safe: anything unparseable or absent reads as "trial
 * not active" — the caller then falls back to the untouched pre-trial random
 * behavior, never to a trend-dependent one by accident.
 */
export function isTrendSelectionTrialActive(trialUntilIso: string | null, nowMs: number = Date.now()): boolean {
  if (!trialUntilIso) return false;
  const untilMs = Date.parse(trialUntilIso);
  return Number.isFinite(untilMs) && nowMs < untilMs;
}

/**
 * Trend-aware variant of `getEligibleHighlightCandidates`, gated by the trial window
 * above. While the trial is active, SKUs the weekly `trend_scores` recompute ranked
 * highest are placed first (still requiring the same eligibility filters — qty,
 * imported, cooldown, optional category); the rest of the eligible pool fills out
 * `limit` in random order exactly as before, so a day with no trending-eligible match
 * still returns a full candidate list. Once the trial expires (and nobody has pushed
 * `trend_selection_trial_until` forward), this delegates straight to
 * `getEligibleHighlightCandidates` — the exact pre-trial code path, unmodified.
 */
export async function getEligibleHighlightCandidatesTrendAware(
  minDaysBetween: number,
  limit: number,
  filter?: { predicate: string; args: (string | number)[] } | null,
  allowedProductIds?: Set<string> | null,
): Promise<Record<string, unknown>[]> {
  const trialUntil = await getSetting(TREND_SELECTION_TRIAL_UNTIL_KEY);
  if (!isTrendSelectionTrialActive(trialUntil)) {
    return getEligibleHighlightCandidates(minDaysBetween, limit, filter, allowedProductIds);
  }

  const db = await ensureSchema();
  // Restricting to postable products here also stops unverified trending SKUs from
  // taking the head of every sample (4 of Bureau's 15 slots, 2026-10-01).
  const eligibleSkus = new Set(await eligibleHighlightSkus(minDaysBetween, filter, allowedProductIds));
  if (eligibleSkus.size === 0) return [];

  const trending = await getTopTrendScores("product", 30);
  const trendingEligible = trending.map((t) => t.entityId).filter((sku) => eligibleSkus.has(sku));

  const rest = [...eligibleSkus].filter((sku) => !trendingEligible.includes(sku));
  // Fisher-Yates shuffle the non-trending remainder — same algorithm as the base fn,
  // so the fallback portion of the list is exactly as random as it always was.
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }

  const pick = [...trendingEligible, ...rest].slice(0, Math.max(1, limit));
  if (pick.length === 0) return [];

  const placeholders = pick.map(() => "?").join(", ");
  const rowsRes = await db.execute({
    sql: `SELECT * FROM products WHERE sku IN (${placeholders}) AND shopify_product_id IS NOT NULL AND qty > 0`,
    args: pick,
  });
  const bySku = new Map(rowsRes.rows.map((r) => { const o = rowToObj(r); return [o.sku as string, o]; }));
  return pick
    .map((s) => bySku.get(s))
    .filter((o): o is Record<string, unknown> => o !== undefined);
}

/** Start the repost cooldown for the whole Shopify fiche, not just this SKU. Every selector
 *  (highlights, new-product/price-drop sweep, UGC reinject) filters on last_posted_at per SKU,
 *  so marking only the chosen colour let the same fiche come back via its other colours —
 *  up to 4 posts in 30 days on 4-colour fiches. A SKU with no Shopify product marks itself. */
// The cooldown of a fiche = its most recent LIVE product draft (anything not rejected:
// draft, approved, queued, published). Shared by the targeted and the global recompute.
const LIVE_POST_AT = `(SELECT MAX(fd.created_at) FROM facebook_drafts fd JOIN products p2 ON p2.sku = fd.sku
    WHERE fd.status != 'rejected' AND fd.trigger_type NOT IN ('content_template', 'hot_topic')
      AND (p2.sku = products.sku
           OR (products.shopify_product_id IS NOT NULL AND p2.shopify_product_id = products.shopify_product_id)))`;

/** Release the repost cooldown a rejected / expired / deleted draft was holding. The cooldown
 *  starts when a draft is CREATED (so pending drafts block re-picks), but a draft that never
 *  goes out must not keep its fiche locked for 30 days — the 12 rejected Halloween highlights
 *  froze the whole Halloween pool in the middle of the season (2026-09-25). Recomputes
 *  last_posted_at for every SKU of the given SKUs' fiches from their remaining live drafts
 *  (NULL when none is left). */
export async function recomputeProductCooldown(skus: string[]): Promise<void> {
  const list = [...new Set(skus.filter(Boolean))];
  if (list.length === 0) return;
  const db = await ensureSchema();
  const ph = list.map(() => "?").join(",");
  await db.execute({
    sql: `UPDATE products SET last_posted_at = ${LIVE_POST_AT}
          WHERE sku IN (${ph})
             OR shopify_product_id IN (SELECT shopify_product_id FROM products WHERE sku IN (${ph}) AND shopify_product_id IS NOT NULL)`,
    args: [...list, ...list],
  });
}

/** One-shot catch-up: recompute every cooldown from live drafts (run once after deploying the
 *  release-on-reject rule, so drafts rejected before it stop blocking). Returns rows changed. */
export async function recomputeAllProductCooldowns(): Promise<number> {
  const db = await ensureSchema();
  const res = await db.execute(
    `UPDATE products SET last_posted_at = ${LIVE_POST_AT}
     WHERE last_posted_at IS NOT NULL AND last_posted_at IS NOT ${LIVE_POST_AT}`,
  );
  return res.rowsAffected;
}

/** Earliest epoch-seconds at which a product of this pool leaves the cooldown, or null when
 *  none is cooling (the pool is empty for another reason, e.g. nothing imported / in stock). */
export async function nextHighlightAvailableAt(
  minDaysBetween: number,
  filter?: { predicate: string; args: (string | number)[] } | null,
): Promise<number | null> {
  const db = await ensureSchema();
  const cutoff = Math.floor(Date.now() / 1000) - minDaysBetween * 86400;
  const extra = filter?.predicate ? ` AND (${filter.predicate})` : "";
  const r = await db.execute({
    sql: `SELECT MIN(last_posted_at) AS t FROM products
          WHERE shopify_product_id IS NOT NULL AND qty > 0 AND last_posted_at >= ?${extra}`,
    args: [cutoff, ...(filter?.args ?? [])],
  });
  const t = rowToObj(r.rows[0]).t;
  return t == null ? null : Number(t) + minDaysBetween * 86400;
}

/** In-stock imported products with their product_type and repost state. The social
 *  sub-category picker (/api/social/targets) aggregates these into a tree of postable counts. */
export async function getSocialTargetRows(): Promise<
  { productType: string; shopifyProductId: string; lastPostedAt: number | null }[]
> {
  const db = await ensureSchema();
  const res = await db.execute(
    `SELECT product_type, shopify_product_id, last_posted_at FROM products
     WHERE shopify_product_id IS NOT NULL AND qty > 0
       AND product_type IS NOT NULL AND TRIM(product_type) != ''`,
  );
  return res.rows.map((r) => {
    const o = rowToObj(r);
    return {
      productType: String(o.product_type).trim(),
      shopifyProductId: String(o.shopify_product_id),
      lastPostedAt: o.last_posted_at == null ? null : Number(o.last_posted_at),
    };
  });
}

export async function markProductPosted(sku: string): Promise<void> {
  const db = await ensureSchema();
  await db.execute({
    sql: `UPDATE products SET last_posted_at = strftime('%s','now')
          WHERE sku = ?
             OR shopify_product_id = (SELECT shopify_product_id FROM products WHERE sku = ? AND shopify_product_id IS NOT NULL)`,
    args: [sku, sku],
  });
}

export interface PendingSocialCandidate {
  sku: string;
  kind: "new_product" | "price_drop";
  oldPrice: number | null;
  newPrice: number | null;
}

/**
 * Candidates for the daily social sweep, prioritised: recently-imported products
 * first, then recent significant price drops. Both are filtered to in-stock, live
 * (shopify_product_id NOT NULL) products NOT posted within `minDaysBetween` days.
 *
 * The `lifestyle-verified` gate is a runtime Shopify tag lookup (in the job4
 * triggers), not a DB column, so this only returns a small prioritised sample per
 * kind for the caller to iterate — it recovers the import/price-drop events the
 * per-event triggers dropped when the product wasn't lifestyle-verified yet.
 */
export async function getPendingSocialCandidates(
  minDaysBetween: number,
  dropThresholdPct: number,
  windowDays: number,
  perKindLimit: number,
): Promise<PendingSocialCandidate[]> {
  const db = await ensureSchema();
  const now = Math.floor(Date.now() / 1000);
  const repostCutoff = now - minDaysBetween * 86400;
  const windowCutoff = now - windowDays * 86400;
  // import_jobs.updated_at is an ISO-8601 string; compare against an ISO cutoff
  // (lexicographic order matches chronological order for ISO-8601).
  const importIsoCutoff = new Date((now - windowDays * 86400) * 1000).toISOString();

  // Priority 1: products imported to Shopify within the window, in stock, not yet
  // posted. We join import_jobs on the Shopify product id — products.created_at only
  // tracks first appearance in the Aosom feed (insert-only), NOT the Shopify import,
  // so a product curated from an old feed entry would otherwise never be swept.
  const importsRes = await db.execute({
    sql: `SELECT p.sku AS sku, MAX(ij.updated_at) AS imported_at
          FROM products p
          JOIN import_jobs ij ON ij.shopify_id = p.shopify_product_id
          WHERE ij.status = 'done' AND ij.updated_at > ?
            AND p.shopify_product_id IS NOT NULL AND p.qty > 0
            AND (p.last_posted_at IS NULL OR p.last_posted_at < ?)
          GROUP BY p.sku
          ORDER BY imported_at DESC
          LIMIT ?`,
    args: [importIsoCutoff, repostCutoff, perKindLimit],
  });

  // Priority 2: recent >= threshold% price drops, not yet posted. One row per sku
  // (the latest drop — with MAX(detected_at), SQLite returns that row's bare columns).
  const dropsRes = await db.execute({
    sql: `SELECT ph.sku AS sku, ph.old_price AS old_price, ph.new_price AS new_price, MAX(ph.detected_at) AS latest
          FROM price_history ph
          JOIN products p ON p.sku = ph.sku
          WHERE ph.change_type = 'price_drop'
            AND ph.new_price < ph.old_price
            AND (ph.old_price - ph.new_price) * 100.0 / ph.old_price >= ?
            AND ph.detected_at > ?
            AND p.shopify_product_id IS NOT NULL AND p.qty > 0
            AND (p.last_posted_at IS NULL OR p.last_posted_at < ?)
          GROUP BY ph.sku
          ORDER BY latest DESC
          LIMIT ?`,
    args: [dropThresholdPct, windowCutoff, repostCutoff, perKindLimit],
  });

  const seen = new Set<string>();
  const out: PendingSocialCandidate[] = [];
  for (const r of importsRes.rows) {
    const sku = (r as unknown as Record<string, unknown>).sku as string;
    if (seen.has(sku)) continue;
    seen.add(sku);
    out.push({ sku, kind: "new_product", oldPrice: null, newPrice: null });
  }
  for (const r of dropsRes.rows) {
    const o = r as unknown as Record<string, unknown>;
    const sku = o.sku as string;
    if (seen.has(sku)) continue; // already queued as a fresh import — post it as new_product
    seen.add(sku);
    out.push({ sku, kind: "price_drop", oldPrice: Number(o.old_price), newPrice: Number(o.new_price) });
  }
  return out;
}

// ─── Phase 2 helpers ─────────────────────────────────────────────────

/**
 * Read all products from the DB and return them as AosomProduct objects.
 * Used by Phase 2 (runShopifyPush) to avoid re-fetching the full CSV.
 * Fields not stored in the DB (psin, dimensions, brand, etc.) are set to
 * safe defaults — they are not needed for diff computation.
 */
export async function getAllProductsAsAosom(): Promise<AosomProduct[]> {
  const db = await ensureSchema();
  const result = await db.execute({
    sql: `SELECT sku, name, price, qty, color, size, product_type,
            image1, image2, image3, image4, image5, image6, image7,
            video, description, short_description, material, gtin,
            weight, out_of_stock_expected, estimated_arrival
     FROM products
     WHERE last_seen_at >= strftime('%s', date('now'))`,
    args: [],
  });
  return result.rows.map((r) => {
    const o = rowToObj(r);
    const images = [o.image1, o.image2, o.image3, o.image4, o.image5, o.image6, o.image7]
      .filter((u): u is string => typeof u === "string" && u.length > 0);
    return {
      sku: String(o.sku ?? ""),
      name: String(o.name ?? ""),
      price: Number(o.price ?? 0),
      qty: Number(o.qty ?? 0),
      color: String(o.color ?? ""),
      size: String(o.size ?? ""),
      productType: String(o.product_type ?? ""),
      images,
      video: String(o.video ?? ""),
      description: String(o.description ?? ""),
      shortDescription: String(o.short_description ?? ""),
      material: String(o.material ?? ""),
      gtin: String(o.gtin ?? ""),
      weight: Number(o.weight ?? 0),
      estimatedArrival: String(o.estimated_arrival ?? ""),
      outOfStockExpected: String(o.out_of_stock_expected ?? ""),
      // Fields not stored in DB — safe defaults (not used for diff computation)
      dimensions: { length: 0, width: 0, height: 0 },
      brand: "",
      category: "",
      psin: "",
      sin: "",
      pdf: "",
      packageNum: "",
      boxSize: "",
      boxWeight: "",
    } satisfies AosomProduct;
  });
}

// ─── Phase 2 checkpoint (cross-cron progress tracking) ───────────────

export interface ShopifyPushCheckpoint {
  date: string;
  processedGroupKeys: string[];
  totalDiffs: number;
  totalUpdates: number;
  totalArchived: number;
  totalErrors: number;
  done: boolean;
}

export function isValidCheckpoint(v: unknown): v is ShopifyPushCheckpoint {
  if (!v || typeof v !== "object") return false;
  const c = v as Record<string, unknown>;
  return (
    typeof c.date === "string" &&
    Array.isArray(c.processedGroupKeys) &&
    typeof c.totalDiffs === "number" &&
    typeof c.totalUpdates === "number" &&
    typeof c.totalArchived === "number" &&
    typeof c.totalErrors === "number" &&
    typeof c.done === "boolean"
  );
}

export async function getShopifyPushCheckpoint(): Promise<ShopifyPushCheckpoint | null> {
  const raw = await getSetting("shopify_push_checkpoint");
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isValidCheckpoint(parsed)) {
      console.warn("[DB] checkpoint corrupted, discarding:", raw.slice(0, 100));
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

// ─── CSV Blob Cache ────────────────────────────────────────────────────────────

export interface CsvBlobCache {
  blob_url: string;
  blob_key: string;
  csv_size_bytes: number;
  fetched_at: string;
  upload_duration_ms: number;
  download_duration_ms: number;
}

export async function getCachedBlobUrl(): Promise<CsvBlobCache | null> {
  const db = getDb();
  await initSchema();
  const { rows } = await db.execute({
    sql: `SELECT blob_url, blob_key, csv_size_bytes, fetched_at,
                 upload_duration_ms, download_duration_ms
          FROM csv_blob_cache WHERE id = 1`,
    args: [],
  });
  if (!rows[0]) return null;
  const r = rows[0] as unknown as Record<string, unknown>;
  return {
    blob_url: String(r.blob_url),
    blob_key: String(r.blob_key),
    csv_size_bytes: Number(r.csv_size_bytes),
    fetched_at: String(r.fetched_at),
    upload_duration_ms: Number(r.upload_duration_ms),
    download_duration_ms: Number(r.download_duration_ms),
  };
}

export async function upsertBlobCache(cache: Omit<CsvBlobCache, "fetched_at">): Promise<void> {
  const db = getDb();
  await initSchema();
  await db.execute({
    sql: `INSERT INTO csv_blob_cache
          (id, blob_url, blob_key, csv_size_bytes, upload_duration_ms, download_duration_ms)
          VALUES (1, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            blob_url = excluded.blob_url,
            blob_key = excluded.blob_key,
            csv_size_bytes = excluded.csv_size_bytes,
            upload_duration_ms = excluded.upload_duration_ms,
            download_duration_ms = excluded.download_duration_ms,
            fetched_at = datetime('now')`,
    args: [cache.blob_url, cache.blob_key, cache.csv_size_bytes, cache.upload_duration_ms, cache.download_duration_ms],
  });
}

/** Returns true if the cache is older than max_age_hours (default 12h). */
export function isCacheStale(fetched_at: string, max_age_hours = 12): boolean {
  const tsNormalized = fetched_at.replace(" ", "T") + (fetched_at.endsWith("Z") ? "" : "Z");
  const ageMs = Date.now() - new Date(tsNormalized).getTime();
  return ageMs > max_age_hours * 3600 * 1000;
}

export async function saveShopifyPushCheckpoint(cp: ShopifyPushCheckpoint): Promise<void> {
  await setSetting("shopify_push_checkpoint", JSON.stringify(cp));
}

// ─── Price reconcile rotation checkpoint (LAYER 2) ──────────────────────────────
//
// The hourly /api/cron/price-reconcile used to fetch the ENTIRE Shopify catalog in
// one paginated loop every run — reliable at ~3000 variants, but a single Shopify
// rate-limit mid-fetch throws away the WHOLE run's coverage for that hour (observed
// 2026-09-22 01:00 UTC), and it only gets more fragile as the catalog grows. This
// checkpoint lets the route process one page (250 variants) per invocation instead,
// resuming from where the last run left off via Shopify's page_info cursor, and
// wrapping to a fresh sweep when it reaches the end. See price-reconcile/route.ts.

export interface PriceReconcileCheckpoint {
  /** Shopify page_info cursor for the NEXT page to fetch; null = start of a sweep. */
  pageInfo: string | null;
  /** Increments each time a sweep completes (page_info exhausts back to null). */
  sweepNumber: number;
  sweepStartedAt: number; // epoch seconds
  pagesThisSweep: number;
  variantsScannedThisSweep: number;
  driftThisSweep: number;
  correctedThisSweep: number;
  lastSweepCompletedAt: number | null; // epoch seconds, null until the first sweep finishes
}

export function isValidPriceReconcileCheckpoint(v: unknown): v is PriceReconcileCheckpoint {
  if (!v || typeof v !== "object") return false;
  const c = v as Record<string, unknown>;
  return (
    (c.pageInfo === null || typeof c.pageInfo === "string") &&
    typeof c.sweepNumber === "number" &&
    typeof c.sweepStartedAt === "number" &&
    typeof c.pagesThisSweep === "number" &&
    typeof c.variantsScannedThisSweep === "number" &&
    typeof c.driftThisSweep === "number" &&
    typeof c.correctedThisSweep === "number" &&
    (c.lastSweepCompletedAt === null || typeof c.lastSweepCompletedAt === "number")
  );
}

export async function getPriceReconcileCheckpoint(): Promise<PriceReconcileCheckpoint | null> {
  const raw = await getSetting("price_reconcile_checkpoint");
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isValidPriceReconcileCheckpoint(parsed)) {
      console.warn("[DB] price_reconcile_checkpoint corrupted, discarding:", raw.slice(0, 100));
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function savePriceReconcileCheckpoint(cp: PriceReconcileCheckpoint): Promise<void> {
  await setSetting("price_reconcile_checkpoint", JSON.stringify(cp));
}

// ─── Phase 1 chunked checkpoint ────────────────────────────────────────────────

export interface Phase1Checkpoint {
  date: string;
  blobUrl: string;
  totalChunks: number;
  chunksProcessed: number;
  refreshDone: boolean;
  finalized: boolean;
  totalProducts: number;
  priceUpdates: number;
  stockChanges: number;
  newProducts: number;
}

function isValidPhase1Checkpoint(v: unknown): v is Phase1Checkpoint {
  if (!v || typeof v !== "object") return false;
  const c = v as Record<string, unknown>;
  return (
    typeof c.date === "string" &&
    typeof c.blobUrl === "string" &&
    typeof c.totalChunks === "number" &&
    typeof c.chunksProcessed === "number" &&
    typeof c.refreshDone === "boolean" &&
    typeof c.finalized === "boolean" &&
    typeof c.totalProducts === "number" &&
    typeof c.priceUpdates === "number" &&
    typeof c.stockChanges === "number" &&
    typeof c.newProducts === "number"
  );
}

export async function getPhase1Checkpoint(): Promise<Phase1Checkpoint | null> {
  const raw = await getSetting("phase1_checkpoint");
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isValidPhase1Checkpoint(parsed)) {
      console.warn("[DB] phase1_checkpoint corrupted, discarding:", raw.slice(0, 100));
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function savePhase1Checkpoint(cp: Phase1Checkpoint): Promise<void> {
  await setSetting("phase1_checkpoint", JSON.stringify(cp));
}

/** Placeholder sku for editorial (content_template) drafts, which have no product but must
 *  satisfy facebook_drafts.sku NOT NULL + FK. It is meaningless: every draft read joins
 *  products only for non-editorial drafts, and the publisher never uses its image. */
/** Count drafts of one trigger type created since `sinceSec` (unix s), ignoring rejected ones. Used by
 *  the hot-topic weekly cap — a rejected/expired draft frees its slot so a fresh topic can replace it. */
export async function countFacebookDraftsSince(triggerType: string, sinceSec: number): Promise<number> {
  const db = await ensureSchema();
  const res = await db.execute({
    sql: `SELECT COUNT(*) AS n FROM facebook_drafts WHERE trigger_type = ? AND status != 'rejected' AND created_at >= ?`,
    args: [triggerType, sinceSec],
  });
  return Number(rowToObj(res.rows[0]).n ?? 0);
}

export async function getAnyProductSku(): Promise<string | null> {
  const db = await ensureSchema();
  const result = await db.execute(`SELECT sku FROM products LIMIT 1`);
  if (result.rows.length === 0) return null;
  return String(rowToObj(result.rows[0]).sku);
}

// ─── Drafts Review ───────────────────────────────────────────────────────────

export interface DraftFilters {
  statuses?: string[];    // default: all non-published
  // 'content_template' | 'new_product' | 'stock_highlight' (exact trigger_type),
  // or the group 'products' (= new_product + stock_highlight), or undefined = all.
  triggerType?: string;
  hook?: "with" | "without" | "all";
  since?: number;         // unix timestamp
  until?: number;         // unix timestamp
  page?: number;
  pageSize?: number;
}

// Product-type drafts (auto-generated from the catalog) vs content_template
// drafts (curated editorial content). The drafts UI groups the two product
// triggers under one "Produits" filter.
export const PRODUCT_TRIGGER_TYPES = ["new_product", "stock_highlight"] as const;

/**
 * Build the trigger_type WHERE fragment for a drafts query.
 * - undefined / "" / "all" → null (no filter)
 * - "products"            → trigger_type IN (new_product, stock_highlight)
 * - any other value       → exact trigger_type = ?
 * Returns null when no filter should be applied.
 */
export function triggerTypeClause(
  triggerType: string | undefined | null,
): { sql: string; args: string[] } | null {
  if (!triggerType || triggerType === "all") return null;
  if (triggerType === "products") {
    return {
      sql: `fd.trigger_type IN (${PRODUCT_TRIGGER_TYPES.map(() => "?").join(", ")})`,
      args: [...PRODUCT_TRIGGER_TYPES],
    };
  }
  return { sql: `fd.trigger_type = ?`, args: [triggerType] };
}

export interface DraftsPage {
  items: FacebookDraft[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
}

export async function getDraftsForReview(filters: DraftFilters = {}): Promise<DraftsPage> {
  const db = await ensureSchema();
  const {
    statuses,
    triggerType,
    hook = "all",
    since,
    until,
    page = 1,
    pageSize = 20,
  } = filters;

  const where: string[] = [];
  const args: InValue[] = [];

  if (statuses && statuses.length > 0) {
    where.push(`fd.status IN (${statuses.map(() => "?").join(",")})`);
    args.push(...statuses);
  } else {
    where.push(`fd.status != 'published'`);
  }

  const trig = triggerTypeClause(triggerType);
  if (trig) {
    where.push(trig.sql);
    args.push(...trig.args);
  }
  if (hook === "with") {
    where.push(`fd.hook_id IS NOT NULL`);
  } else if (hook === "without") {
    where.push(`fd.hook_id IS NULL`);
  }
  if (since != null) {
    where.push(`fd.created_at >= ?`);
    args.push(since);
  }
  if (until != null) {
    where.push(`fd.created_at <= ?`);
    args.push(until);
  }

  const whereClause = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
  const offset = (page - 1) * pageSize;

  const [countRes, rowsRes] = await Promise.all([
    db.execute({ sql: `SELECT COUNT(*) as n FROM facebook_drafts fd ${whereClause}`, args }),
    db.execute({
      sql: `SELECT fd.*, p.name, p.image1 FROM facebook_drafts fd
            LEFT JOIN products p ON fd.sku = p.sku AND fd.trigger_type NOT IN ('content_template', 'hot_topic')
            ${whereClause}
            ORDER BY fd.created_at DESC
            LIMIT ? OFFSET ?`,
      args: [...args, pageSize, offset],
    }),
  ]);

  const total = Number(rowToObj(countRes.rows[0]).n);
  const items = rowsRes.rows.map((r) => mapDraft(rowToObj(r)));

  return { items, total, page, pageSize, hasMore: offset + items.length < total };
}

export async function approveDraftDb(id: number, reviewedBy = "admin"): Promise<void> {
  const db = await ensureSchema();
  await db.execute({
    sql: `UPDATE facebook_drafts SET status = 'approved', approved_at = strftime('%s','now'), reviewed_by = ? WHERE id = ?`,
    args: [reviewedBy, id],
  });
}

export async function rejectDraftDb(id: number, notes: string, reviewedBy = "admin"): Promise<void> {
  const db = await ensureSchema();
  await db.execute({
    sql: `UPDATE facebook_drafts SET status = 'rejected', approved_at = strftime('%s','now'), reviewed_by = ?, review_notes = ? WHERE id = ?`,
    args: [reviewedBy, notes, id],
  });
  const sku = await draftSku(id);
  if (sku) await recomputeProductCooldown([sku]); // rejected → releases the fiche's cooldown
}

/**
 * TTL cleanup: auto-reject still-unapproved `new_product` drafts older than `maxAgeDays`.
 * A "new product" announcement loses relevance after ~a week, and the publication queue
 * can't drain the backlog (generation outpaces publishing), so stale ones are rejected —
 * kept for audit (status='rejected', reviewed_by='auto-ttl'), never published. Only touches
 * status='draft' rows, so an approved/queued draft is never affected. Returns rows expired.
 */
export async function expireStaleNewProductDrafts(maxAgeDays = 7): Promise<number> {
  return expireStaleDrafts({ new_product: maxAgeDays });
}

/** Auto-reject unapproved drafts older than their trigger's TTL (days). Only status='draft'
 *  is touched — an approved/queued draft is never affected. Before 2026-09-25 only new_product
 *  expired, so editorial and stock-highlight drafts piled up forever on /social. */
export async function expireStaleDrafts(ttlDaysByTrigger: Record<string, number>): Promise<number> {
  const db = await ensureSchema();
  let total = 0;
  const released: string[] = [];
  for (const [trigger, days] of Object.entries(ttlDaysByTrigger)) {
    const doomed = await db.execute({
      sql: `SELECT sku FROM facebook_drafts WHERE status = 'draft' AND trigger_type = ? AND created_at < unixepoch() - 86400 * ?`,
      args: [trigger, days],
    });
    released.push(...doomed.rows.map((r) => String(rowToObj(r).sku)));
    const res = await db.execute({
      sql: `UPDATE facebook_drafts
            SET status = 'rejected', approved_at = strftime('%s','now'), reviewed_by = 'auto-ttl', review_notes = ?
            WHERE status = 'draft' AND trigger_type = ?
              AND created_at < unixepoch() - 86400 * ?`,
      args: [`Auto-expiré: ${trigger} >${days}j`, trigger, days],
    });
    total += res.rowsAffected;
  }
  // Expired drafts never went out: release the cooldown they were holding.
  await recomputeProductCooldown(released);
  return total;
}

// ─── Trend scores (weekly composite — see lib/trend-score.ts) ─────────

export type TrendEntityType = "product" | "collection";

export interface TrendScoreRow {
  entityType: TrendEntityType;
  entityId: string;
  score: number;
  computedAt: number;
  /** Parsed `metadata` JSON, or null when absent/corrupt. */
  metadata: Record<string, unknown> | null;
}

export interface TrendScoreWrite {
  entityType: TrendEntityType;
  entityId: string;
  score: number;
  metadata?: Record<string, unknown>;
}

/**
 * Replace the stored scores for the given entity types, atomically-ish: rows of
 * those types are deleted and the new set written in one batch, so a reader
 * never sees a half-recomputed ranking. Only the types present in `rows` are
 * touched — passing products alone leaves collection scores intact.
 */
export async function replaceTrendScores(
  rows: TrendScoreWrite[],
  computedAt: number = Math.floor(Date.now() / 1000),
): Promise<number> {
  const db = await ensureSchema();
  const types = [...new Set(rows.map((r) => r.entityType))];
  if (types.length === 0) return 0;

  const statements: { sql: string; args: (string | number)[] }[] = types.map((t) => ({
    sql: `DELETE FROM trend_scores WHERE entity_type = ?`,
    args: [t],
  }));
  for (const r of rows) {
    statements.push({
      sql: `INSERT INTO trend_scores (entity_type, entity_id, score, computed_at, metadata)
            VALUES (?, ?, ?, ?, ?)`,
      args: [r.entityType, r.entityId, r.score, computedAt, JSON.stringify(r.metadata ?? {})],
    });
  }
  await db.batch(statements, "write");
  return rows.length;
}

/** Top `limit` scores of one entity type, best first. Served by idx_trend_scores_rank. */
export async function getTopTrendScores(
  entityType: TrendEntityType,
  limit = 20,
): Promise<TrendScoreRow[]> {
  const db = await ensureSchema();
  const res = await db.execute({
    sql: `SELECT entity_type, entity_id, score, computed_at, metadata
          FROM trend_scores WHERE entity_type = ? ORDER BY score DESC LIMIT ?`,
    args: [entityType, limit],
  });
  return res.rows.map((row) => {
    const o = rowToObj(row);
    let metadata: Record<string, unknown> | null = null;
    try {
      metadata = o.metadata ? (JSON.parse(String(o.metadata)) as Record<string, unknown>) : null;
    } catch {
      metadata = null;
    }
    return {
      entityType: String(o.entity_type) as TrendEntityType,
      entityId: String(o.entity_id),
      score: Number(o.score) || 0,
      computedAt: Number(o.computed_at) || 0,
      metadata,
    };
  });
}

/** Unix seconds of the most recent trend-score write, or null when never run. */
export async function getTrendScoresComputedAt(): Promise<number | null> {
  const db = await ensureSchema();
  const res = await db.execute(`SELECT MAX(computed_at) AS at FROM trend_scores`);
  const at = Number(rowToObj(res.rows[0]).at);
  return Number.isFinite(at) && at > 0 ? at : null;
}

/**
 * Shopify product ids that belong to the Costway supplier catalogue (imported Costway products).
 *
 * Every Aosom job that sweeps the WHOLE Shopify catalogue compares it against the Aosom feed, and
 * a Costway product is by definition not in that feed. Unscoped it would be drafted (diff archive,
 * removed-catalog, stale-catalog), have its price rewritten (price-reconcile / price-audit), or
 * have inventory tracking switched on and zeroed (inventory-sweep). Those jobs filter these ids out.
 *
 * Fail-CLOSED on purpose: a DB error throws instead of returning an empty set, because an empty
 * set would silently put Costway products back inside the Aosom jobs' blast radius.
 */
export async function getCostwayShopifyProductIds(): Promise<Set<string>> {
  const db = await ensureSchema();
  const res = await db.execute(
    `SELECT DISTINCT shopify_product_id AS id FROM costway_products
      WHERE shopify_product_id IS NOT NULL AND TRIM(shopify_product_id) != ''`,
  );
  return new Set(res.rows.map((r) => String((r as unknown as Record<string, unknown>).id)));
}

// ─── Studio Ameublo (mascot test videos, review only) ────────────────────────

export type AmeubloLang = "fr" | "en";
export type AmeubloQa = "pass" | "fail" | "review";

export interface AmeubloTestVideo {
  id: number;
  series: string;
  sku: string | null;
  campaign: string | null;
  label: string | null;
  video_url: string;
  source_queue_id: number | null;
  verdict: "ok" | "bad" | null;
  note: string | null;
  created_at: string;
  style: string | null;
  lang: AmeubloLang | null;
  caption: string | null;
  skus: string[];
  /** sku → price burned into the frame (for the price guard at approval/publish). */
  prices: Record<string, number>;
  music: string | null;
  queue_id: number | null;
  /** Live state of the linked publication_queue row (null while not approved). */
  queue_status: string | null;
  queue_scheduled_at: string | null;
  qa_verdict: AmeubloQa | null;
  qa_notes: string | null;
}

export async function insertAmeubloTestVideo(v: {
  series: string;
  sku?: string | null;
  campaign?: string | null;
  label?: string | null;
  videoUrl: string;
  sourceQueueId?: number | null;
  style?: string | null;
  lang?: AmeubloLang | null;
  caption?: string | null;
  skus?: string[];
  prices?: Record<string, number>;
  music?: string | null;
}): Promise<number> {
  const db = await ensureSchema();
  const r = await db.execute({
    sql: `INSERT INTO ameublo_test_videos
            (series, sku, campaign, label, video_url, source_queue_id, style, lang, caption, skus, prices, music)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [
      v.series, v.sku ?? null, v.campaign ?? null, v.label ?? null, v.videoUrl, v.sourceQueueId ?? null,
      v.style ?? null, v.lang ?? null, v.caption ?? null,
      v.skus ? JSON.stringify(v.skus) : null, v.prices ? JSON.stringify(v.prices) : null, v.music ?? null,
    ],
  });
  return Number(r.lastInsertRowid);
}

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== "string" || !raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapAmeubloVideo(o: Record<string, unknown>): AmeubloTestVideo {
  return {
    id: Number(o.id),
    series: String(o.series),
    sku: o.sku == null ? null : String(o.sku),
    campaign: o.campaign == null ? null : String(o.campaign),
    label: o.label == null ? null : String(o.label),
    video_url: String(o.video_url),
    source_queue_id: o.source_queue_id == null ? null : Number(o.source_queue_id),
    verdict: o.verdict === "ok" || o.verdict === "bad" ? o.verdict : null,
    note: o.note == null ? null : String(o.note),
    created_at: String(o.created_at),
    style: o.style == null ? null : String(o.style),
    lang: o.lang === "fr" || o.lang === "en" ? o.lang : null,
    caption: o.caption == null ? null : String(o.caption),
    skus: parseJson<string[]>(o.skus, []),
    prices: parseJson<Record<string, number>>(o.prices, {}),
    music: o.music == null ? null : String(o.music),
    queue_id: o.queue_id == null ? null : Number(o.queue_id),
    queue_status: o.q_status == null ? null : String(o.q_status),
    queue_scheduled_at: o.q_scheduled_at == null ? null : String(o.q_scheduled_at),
    qa_verdict: o.qa_verdict === "pass" || o.qa_verdict === "fail" || o.qa_verdict === "review" ? o.qa_verdict : null,
    qa_notes: o.qa_notes == null ? null : String(o.qa_notes),
  };
}

const AMEUBLO_SELECT = `SELECT v.*, q.status AS q_status, q.scheduled_at AS q_scheduled_at
  FROM ameublo_test_videos v LEFT JOIN publication_queue q ON q.id = v.queue_id`;

export async function listAmeubloTestVideos(): Promise<AmeubloTestVideo[]> {
  const db = await ensureSchema();
  const r = await db.execute(`${AMEUBLO_SELECT} ORDER BY v.created_at DESC, v.id ASC`);
  return r.rows.map((row) => mapAmeubloVideo(rowToObj(row)));
}

/** Catalogue product_type per SKU (Studio category filter). SKUs unknown to the catalogue are absent from the map. */
export async function productTypesBySku(skus: string[]): Promise<Map<string, string>> {
  const db = await ensureSchema();
  const out = new Map<string, string>();
  const list = [...new Set(skus.filter(Boolean))];
  for (let i = 0; i < list.length; i += 200) {
    const part = list.slice(i, i + 200);
    const r = await db.execute({
      sql: `SELECT sku, product_type FROM products WHERE sku IN (${part.map(() => "?").join(",")})`,
      args: part,
    });
    for (const row of r.rows) {
      const o = rowToObj(row);
      if (o.product_type != null) out.set(String(o.sku), String(o.product_type));
    }
  }
  return out;
}

export async function getAmeubloTestVideo(id: number): Promise<AmeubloTestVideo | null> {
  const db = await ensureSchema();
  const r = await db.execute({ sql: `${AMEUBLO_SELECT} WHERE v.id = ?`, args: [id] });
  return r.rows.length ? mapAmeubloVideo(rowToObj(r.rows[0])) : null;
}

/**
 * The other-language version of a video: same series, style and SKU set, opposite language.
 * Twins are rendered together, so the closest id wins; already scheduled/published or "bad" ones are skipped.
 */
export async function findAmeubloTwin(v: AmeubloTestVideo): Promise<AmeubloTestVideo | null> {
  if (!v.lang || !v.style) return null;
  const db = await ensureSchema();
  const r = await db.execute({
    sql: `${AMEUBLO_SELECT} WHERE v.series = ? AND v.style = ? AND v.lang = ? AND v.id <> ?`,
    args: [v.series, v.style, v.lang === "fr" ? "en" : "fr", v.id],
  });
  const key = [...v.skus].sort().join(",");
  const candidates = r.rows
    .map((row) => mapAmeubloVideo(rowToObj(row)))
    .filter((c) => [...c.skus].sort().join(",") === key && c.verdict !== "bad")
    .filter((c) => !(c.queue_id != null && c.queue_status && ["pending", "publishing", "published"].includes(c.queue_status)))
    .sort((a, b) => Math.abs(a.id - v.id) - Math.abs(b.id - v.id));
  return candidates[0] ?? null;
}

/** Operator's verdict on a test video. `verdict: null` clears it. Returns false when the id is unknown. */
export async function setAmeubloTestVerdict(id: number, verdict: "ok" | "bad" | null, note?: string | null): Promise<boolean> {
  const db = await ensureSchema();
  const r = await db.execute({
    sql: `UPDATE ameublo_test_videos SET verdict = ?, note = COALESCE(?, note) WHERE id = ?`,
    args: [verdict, note === undefined ? null : note, id],
  });
  return r.rowsAffected > 0;
}

/** Record the reviewer agent's verdict (pass / fail / review = needs a human look). */
export async function setAmeubloQa(id: number, verdict: AmeubloQa | null, notes: string | null): Promise<boolean> {
  const db = await ensureSchema();
  const r = await db.execute({
    sql: `UPDATE ameublo_test_videos SET qa_verdict = ?, qa_notes = ? WHERE id = ?`,
    args: [verdict, notes, id],
  });
  return r.rowsAffected > 0;
}

/** Edit the caption of a video that is not yet on the schedule. */
export async function setAmeubloCaption(id: number, caption: string): Promise<boolean> {
  const db = await ensureSchema();
  const r = await db.execute({
    sql: `UPDATE ameublo_test_videos SET caption = ? WHERE id = ?`,
    args: [caption, id],
  });
  return r.rowsAffected > 0;
}

/** Link (or unlink with null) a video to its publication_queue row. */
export async function setAmeubloQueueId(id: number, queueId: number | null): Promise<boolean> {
  const db = await ensureSchema();
  const r = await db.execute({
    sql: `UPDATE ameublo_test_videos SET queue_id = ? WHERE id = ?`,
    args: [queueId, id],
  });
  return r.rowsAffected > 0;
}

/**
 * Slots already taken by Studio Ameublo Reels (sequential_ad rows tagged source='ameublo_studio').
 * Scoped by source so the per-day cap of the mascot grid is independent of the sequential ads.
 */
export async function getOccupiedAmeubloSlots(lang?: AmeubloLang, grid?: "reaction" | "main"): Promise<string[]> {
  const db = await ensureSchema();
  const r = await db.execute({
    sql: `SELECT scheduled_at FROM publication_queue
          WHERE content_type = 'sequential_ad' AND status IN ('pending', 'publishing', 'published')
            AND json_extract(metadata, '$.source') = 'ameublo_studio'
            AND (? IS NULL OR json_extract(metadata, '$.lang') = ?)
            AND (? IS NULL
                 OR (? = 'reaction' AND json_extract(metadata, '$.style') = 'reaction')
                 OR (? = 'main' AND COALESCE(json_extract(metadata, '$.style'), '') <> 'reaction'))`,
    args: [lang ?? null, lang ?? null, grid ?? null, grid ?? null, grid ?? null],
  });
  return r.rows.map((row) => String(rowToObj(row).scheduled_at));
}

// ─── MCP access keys ────────────────────────────────────────────────

export interface McpKeyRow { id: number; name: string; key_hint: string; scope: string; created_at: number; last_used_at: number | null; revoked_at: number | null }

export async function createMcpKey(name: string, keyHash: string, keyHint: string, scope = "read"): Promise<number> {
  const db = await ensureSchema();
  const r = await db.execute({
    sql: `INSERT INTO mcp_keys (name, key_hash, key_hint, scope, created_at) VALUES (?, ?, ?, ?, ?)`,
    args: [name, keyHash, keyHint, scope, Math.floor(Date.now() / 1000)],
  });
  return Number(r.lastInsertRowid);
}

/** Id + scope of a live key (no last_used stamp) — used by the OAuth consent page to check the pasted key. */
export async function findActiveMcpKey(keyHash: string): Promise<{ id: number; scope: string } | null> {
  const db = await ensureSchema();
  const r = await db.execute({ sql: `SELECT id, scope FROM mcp_keys WHERE key_hash = ? AND revoked_at IS NULL`, args: [keyHash] });
  if (!r.rows[0]) return null;
  const o = rowToObj(r.rows[0]);
  return { id: Number(o.id), scope: String(o.scope ?? "read") };
}

export async function listMcpKeys(): Promise<McpKeyRow[]> {
  const db = await ensureSchema();
  const r = await db.execute(`SELECT id, name, key_hint, scope, created_at, last_used_at, revoked_at FROM mcp_keys ORDER BY id DESC LIMIT 100`);
  return r.rows.map((row) => {
    const o = rowToObj(row);
    return {
      id: Number(o.id), name: String(o.name), key_hint: String(o.key_hint), scope: String(o.scope ?? "read"), created_at: Number(o.created_at),
      last_used_at: o.last_used_at == null ? null : Number(o.last_used_at),
      revoked_at: o.revoked_at == null ? null : Number(o.revoked_at),
    };
  });
}

export async function revokeMcpKey(id: number): Promise<boolean> {
  const db = await ensureSchema();
  const now = Math.floor(Date.now() / 1000);
  const r = await db.execute({ sql: `UPDATE mcp_keys SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL`, args: [now, id] });
  if (r.rowsAffected === 0) return false;
  // The connections this key authorized (OAuth) die with it.
  await db.execute({ sql: `DELETE FROM oauth_tokens WHERE grant_id IN (SELECT id FROM oauth_grants WHERE key_id = ?)`, args: [id] });
  await db.execute({ sql: `UPDATE oauth_grants SET revoked_at = ? WHERE key_id = ? AND revoked_at IS NULL`, args: [now, id] });
  return true;
}

/**
 * The scope string of a non-revoked key, or null when `keyHash` is unknown/revoked. Stamps last_used_at at most once every
 * 10 minutes per key so a chatty client does not turn every tool call into a write.
 */
export async function verifyMcpKey(keyHash: string): Promise<string | null> {
  const db = await ensureSchema();
  const r = await db.execute({ sql: `SELECT id, scope, last_used_at FROM mcp_keys WHERE key_hash = ? AND revoked_at IS NULL`, args: [keyHash] });
  if (!r.rows[0]) return null;
  const o = rowToObj(r.rows[0]);
  const now = Math.floor(Date.now() / 1000);
  if (o.last_used_at == null || now - Number(o.last_used_at) > 600) {
    await db.execute({ sql: `UPDATE mcp_keys SET last_used_at = ? WHERE id = ?`, args: [now, Number(o.id)] });
  }
  return String(o.scope ?? "read");
}

// ─── OAuth (MCP) ────────────────────────────────────────────────────

const nowSec = () => Math.floor(Date.now() / 1000);

export interface OAuthClientRow { client_id: string; client_name: string; redirect_uris: string[] }

export async function registerOAuthClient(clientId: string, name: string, redirectUris: string[]): Promise<void> {
  const db = await ensureSchema();
  await db.execute({
    sql: `INSERT INTO oauth_clients (client_id, client_name, redirect_uris, created_at) VALUES (?, ?, ?, ?)`,
    args: [clientId, name, JSON.stringify(redirectUris), nowSec()],
  });
}

export async function getOAuthClient(clientId: string): Promise<OAuthClientRow | null> {
  const db = await ensureSchema();
  const r = await db.execute({ sql: `SELECT client_id, client_name, redirect_uris FROM oauth_clients WHERE client_id = ?`, args: [clientId] });
  if (!r.rows[0]) return null;
  const o = rowToObj(r.rows[0]);
  return { client_id: String(o.client_id), client_name: String(o.client_name), redirect_uris: JSON.parse(String(o.redirect_uris)) as string[] };
}

/** One approved connection (grant) + its single-use authorization code. */
export async function createOAuthGrantWithCode(a: {
  clientId: string; clientName: string; redirectUri: string; codeChallenge: string; codeHash: string; ttlSec: number; scope: string; keyId?: number | null;
}): Promise<number> {
  const db = await ensureSchema();
  const g = await db.execute({
    sql: `INSERT INTO oauth_grants (client_id, client_name, scope, key_id, created_at) VALUES (?, ?, ?, ?, ?)`,
    args: [a.clientId, a.clientName, a.scope, a.keyId ?? null, nowSec()],
  });
  const grantId = Number(g.lastInsertRowid);
  await db.execute({
    sql: `INSERT INTO oauth_codes (code_hash, grant_id, client_id, redirect_uri, code_challenge, expires_at) VALUES (?, ?, ?, ?, ?, ?)`,
    args: [a.codeHash, grantId, a.clientId, a.redirectUri, a.codeChallenge, nowSec() + a.ttlSec],
  });
  return grantId;
}

export interface OAuthCodeRow { grant_id: number; client_id: string; redirect_uri: string; code_challenge: string }

/** Atomically consume a code: returns it once, only while unexpired and its grant is not revoked. */
export async function consumeOAuthCode(codeHash: string): Promise<OAuthCodeRow | null> {
  const db = await ensureSchema();
  const upd = await db.execute({
    sql: `UPDATE oauth_codes SET used_at = ? WHERE code_hash = ? AND used_at IS NULL AND expires_at > ?`,
    args: [nowSec(), codeHash, nowSec()],
  });
  if (upd.rowsAffected === 0) return null;
  const r = await db.execute({
    sql: `SELECT c.grant_id, c.client_id, c.redirect_uri, c.code_challenge FROM oauth_codes c
           JOIN oauth_grants g ON g.id = c.grant_id WHERE c.code_hash = ? AND g.revoked_at IS NULL`,
    args: [codeHash],
  });
  if (!r.rows[0]) return null;
  const o = rowToObj(r.rows[0]);
  return { grant_id: Number(o.grant_id), client_id: String(o.client_id), redirect_uri: String(o.redirect_uri), code_challenge: String(o.code_challenge) };
}

export async function storeOAuthTokens(grantId: number, access: { hash: string; ttlSec: number }, refresh: { hash: string; ttlSec: number }): Promise<void> {
  const db = await ensureSchema();
  await db.batch([
    { sql: `INSERT INTO oauth_tokens (token_hash, grant_id, kind, expires_at) VALUES (?, ?, 'access', ?)`, args: [access.hash, grantId, nowSec() + access.ttlSec] },
    { sql: `INSERT INTO oauth_tokens (token_hash, grant_id, kind, expires_at) VALUES (?, ?, 'refresh', ?)`, args: [refresh.hash, grantId, nowSec() + refresh.ttlSec] },
  ], "write");
}

/** Single-use refresh token (rotated on every refresh). Returns the grant id when valid. */
export async function consumeOAuthRefresh(tokenHash: string): Promise<{ grant_id: number; client_id: string } | null> {
  const db = await ensureSchema();
  const r = await db.execute({
    sql: `SELECT t.grant_id, g.client_id FROM oauth_tokens t JOIN oauth_grants g ON g.id = t.grant_id
           WHERE t.token_hash = ? AND t.kind = 'refresh' AND t.expires_at > ? AND g.revoked_at IS NULL`,
    args: [tokenHash, nowSec()],
  });
  if (!r.rows[0]) return null;
  const del = await db.execute({ sql: `DELETE FROM oauth_tokens WHERE token_hash = ?`, args: [tokenHash] });
  if (del.rowsAffected === 0) return null; // lost a race with a parallel refresh
  const o = rowToObj(r.rows[0]);
  return { grant_id: Number(o.grant_id), client_id: String(o.client_id) };
}

/** Scope string of a live access token of a non-revoked grant, else null (last_used_at stamped ≤ every 10 min). */
export async function verifyOAuthAccess(tokenHash: string): Promise<string | null> {
  const db = await ensureSchema();
  const r = await db.execute({
    sql: `SELECT g.id, g.scope, g.last_used_at FROM oauth_tokens t JOIN oauth_grants g ON g.id = t.grant_id
           WHERE t.token_hash = ? AND t.kind = 'access' AND t.expires_at > ? AND g.revoked_at IS NULL`,
    args: [tokenHash, nowSec()],
  });
  if (!r.rows[0]) return null;
  const o = rowToObj(r.rows[0]);
  if (o.last_used_at == null || nowSec() - Number(o.last_used_at) > 600) {
    await db.execute({ sql: `UPDATE oauth_grants SET last_used_at = ? WHERE id = ?`, args: [nowSec(), Number(o.id)] });
  }
  return String(o.scope ?? "read");
}

export interface OAuthGrantRow { id: number; client_name: string; scope: string; created_at: number; last_used_at: number | null }

export async function listOAuthGrants(): Promise<OAuthGrantRow[]> {
  const db = await ensureSchema();
  const r = await db.execute(`SELECT id, client_name, scope, created_at, last_used_at FROM oauth_grants WHERE revoked_at IS NULL ORDER BY id DESC LIMIT 100`);
  return r.rows.map((row) => {
    const o = rowToObj(row);
    return { id: Number(o.id), client_name: String(o.client_name), scope: String(o.scope ?? "read"), created_at: Number(o.created_at), last_used_at: o.last_used_at == null ? null : Number(o.last_used_at) };
  });
}

export async function revokeOAuthGrant(id: number): Promise<boolean> {
  const db = await ensureSchema();
  const r = await db.execute({ sql: `UPDATE oauth_grants SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL`, args: [nowSec(), id] });
  if (r.rowsAffected === 0) return false;
  await db.execute({ sql: `DELETE FROM oauth_tokens WHERE grant_id = ?`, args: [id] });
  return true;
}
