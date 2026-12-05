# Changelog

All notable changes to Aosom Sync will be documented in this file.

## [0.5.107.88] - 2026-12-05

### Fixed

- **Instagram photo posts refused at random** (`instagram-client.ts`): Meta fails to fetch a good Shopify image
  (`error_subcode` 2207052, shown as "Only photo or video can be accepted as media type"); 32 of 118 Ameublo photo posts
  since 10-19 lost their Instagram copy. Container creation now tries other spellings of the same photo (storefront
  domain, then resized to 1440 / 1080 px), at most 8 new tries per post. Only that refusal is retried, never
  `media_publish`. Measured with unpublished containers on 20 previously refused photos: all accepted (18 on the first
  try, 2 on the second).

### Added

- **UTM tags on the storefront links of our customer emails** (`email/link-tags.ts`, applied in `buildEmail`):
  `utm_source=courriel&utm_medium=email&utm_campaign=<flow>`, so email clicks stop counting as "direct". Existing query
  strings are kept byte for byte; unsubscribe, app, third-party links and internal reports are untouched. The welcome
  wheel treats `utm_medium=email` visitors as email visitors (no auto-open), as it already did for Klaviyo links.

## [0.5.107.87] - 2026-12-02

### Fixed
- Meta catalogue feed: `g:sale_price` only when the crossed price is at least 10 % above the price (same `saleSplit` rule as the storefront and the Google feed). 7 variants with a 3-9 % crossed price were advertised on Meta as a sale that the product page does not show.

## [0.5.107.86] - 2026-12-01

### Changed

- **Google / Bing feeds: our own previous price instead of nothing** (`feeds/external-compare-at.ts`): when the crossed price
  shown is an Aosom/competitor reference (A/C), the Merchant Center feed now sends OUR own previous price as the regular
  price if we really charged it (own sell-price history only) for >= 14 days within the last 90 and it is >= 10 % above
  today (stricter than the
  storefront`s 1-day setting, to protect the Merchant Center account); otherwise no "was" price, as before. Prod dry run
  2026-12-01: +31 sale annotations (131 -> 140).

## [0.5.107.85] - 2026-12-01

### Fixed

- **compare-at sync timed out at 300 s** when it had a full batch to write (the A/C reference load: 300 writes at ~1 s
  each plus the variant listing). `maxDuration` raised to 800 (Vercel Pro); a timed-out run had still applied ~270
  idempotent writes.

## [0.5.107.84] - 2026-12-01

### Changed

- **Weekly deals skip summer products in winter** (`deal-tags.ts` `isOffSeasonForWeek`): from Nov 1 to the end of February
  (Toronto date) the `aubaine-semaine` pick leaves out patio, garden, shade, camping, outdoor play, lawn games and bikes
  (first live pick included raised garden beds); sheds, outdoor storage, fire pits, car shelters, snow/ice gear and
  heaters stay eligible.

## [0.5.107.83] - 2026-12-01

### Changed

- **Homepage "Tendances" carousel: % badge reserved for real deals** once `deal_tags_mode` is `live` (deal-tags.ts):
  only products tagged `liquidation` / `aubaine-semaine` keep the % badge there (any >= 10 % crossed price keeps its
  grey struck reference); before that nothing
  changes. `ProductFields.dealTagged` added (selectors/shopify-product.ts).

## [0.5.107.82] - 2026-12-01

### Fixed

- **deal-tags listed 0 products in production:** the Products REST endpoint has no `status=any` (it returns an empty list);
  omitting the status filter already returns every status. The truncation guard caught it (no write happened).

## [0.5.107.81] - 2026-12-01

### Added

- **Deal tags: a real deal stays rare** (`deal-tags.ts`, `deal-tags-db.ts`, `GET /api/cron/deal-tags` daily 11:15 UTC,
  `settings.deal_tags_mode` off|dry|live, default off). With the Aosom regular price as crossed price (A/C) almost every
  product shows a "Prix régulier"; the red badge and the Liquidation collection move to two tags this job manages (and
  only these two): `liquidation` = OUR OWN price dropped >= 20 % (measured on our price history, not on the crossed
  price shown) and `aubaine-semaine` = 40 picks every Monday (Toronto), rotated week to week (active, lifestyle-verified,
  > 40 in stock, deepest discounts, max 5 per sub-category). Removals first, 250 writes per run, a truncated product
  listing writes nothing. Dry run on prod 2026-12-01: 43 liquidation + 40 weekly picks = ~83 products.
- Third managed tag `presque-epuise` (1-40 units left to sell): 61 % of variants are not inventory-tracked in Shopify,
  so their quantity comes from the supplier feed with the site safety buffer (`stockBufferQty`).
- Writes are atomic GraphQL `tagsAdd` / `tagsRemove` of the managed tags only (no full tag-list rewrite, so a tag another
  job adds meanwhile cannot be lost); every product status is listed so a drafted product loses its tags; writes stop
  after 600 s (maxDuration 800); week picks are written right after removals.
- The Pinterest liquidation feed only switches to the tags once `deal_tags_mode` is `live` (until then it keeps the
  20 % markdown rule).
- The Pinterest "Liquidation" RSS feed follows the deal tags (feed items now carry `dealTagged`).

## [0.5.107.80] - 2026-12-01

### Added

- **External crossed-price references (A/C) that never expire** (`compare-at.ts`, new table `compare_at_references`,
  `compare-at-references-db.ts`): on Mat's lawyer's advice the crossed price may also be the Aosom regular price seen on
  aosom.ca (A) or, failing that, a competitor's crossed price for the same SKU (C). One row per (SKU, source, price) keeps
  the first observation (date, URL, proof) and the last time it was seen; nothing deletes or lowers it. The daily
  compare-at sync shows the highest of our own history and A/C, RAISES a lower crossed price to it (including one a price
  writer replaced with the last price), never lowers it, and only hides it while our price is at or above the reference
  (it comes back by itself). Guards on C: never above A, ignored (never trimmed) when it implies more than 50 % off; a C
  already shown that the guards now refuse is replaced by the best allowed reference or cleared. Each set records its
  basis (history / aosom_regular / competitor). Under the 300-writes cap, clears and fixes run before first-time sets.
- **Merchant Center feeds stay on our own prices** (`feeds/external-compare-at.ts`): the Google (FR/EN) and Bing feeds
  drop a "was" price that is an A/C reference (Google's price policy only accepts a price we charged), so only the
  storefront and the Meta/Pinterest feeds show those discounts.

### Notes

- Once an A/C crossed price is on Shopify, the sell-price sync's existing `discountCap` keeps any future markup at least
  10 % under it (the profit floor still wins). No collector is wired yet: nothing changes until references are stored.

## [0.5.107.79] - 2026-11-30

### Added

- **Daily es + pa translation upkeep** (`GET /api/cron/locale-translate`, 12:40 UTC, `?apply=1` in the schedule, dry-run
  otherwise): imports and FR edits never registered Spanish/Punjabi translations, so /es and /pa on furnishdirect.ca fell
  behind (336 live products with no es/pa title on 2026-11-30). Fills every missing or outdated es/pa field of articles,
  pages, collections and active products updated in the last 3 days (Gemini strong tier, capped 160 strings per locale
  per run, a value whose HTML changed or that names a supplier is never registered), and writes the product Q&A
  `custom.faq_es` / `custom.faq_pa` from `custom.faq_en` (25 products per run). The live theme already shows them.
- **`GET /api/cron/bing-add-site`** (operator-triggered, Bearer CRON_SECRET): adds furnishdirect.ca to Bing Webmaster
  (`step=add` returns the msvalidate.01 meta tag, `step=verify`, `step=status`), so the daily bing-submit pass stops
  failing with NotAuthorized for that domain.

## [0.5.107.78] - 2026-11-29

### Added

- **`GET /api/cron/gsc-add-site`** (operator-triggered, Bearer CRON_SECRET, not scheduled): adds furnishdirect.ca to
  Google Search Console under the app's service account, with no one's Google login. `?step=token` gets the META
  verification tag (it goes in the theme <head>, only on that host), `?step=verify` verifies the site, adds it to Search
  Console and submits its sitemap (`owner=<email>` also makes a Google account a verified owner), `?step=status`
  lists the service account's sites. `gsc-client` gains `getScopedAccessToken`; the daily import keeps its read-only token.

## [0.5.107.77] - 2026-11-29

### Added

- **`<g:material>` in the Google and Bing feeds**, from the supplier's own declared material (Turso `products.material`),
  translated by a dictionary in `src/lib/feeds/material.ts` (French feeds in French, EN feed in English). All-or-nothing
  per product: one unknown part ⇒ no material (an omitted attribute beats a half-translated claim); max 3 materials.
  Coverage measured on live data: 5,834 of 6,125 SKUs (95 %). Before, no item carried a material and Merchant Center
  flagged « missing details » (423 kitchen cabinets). A Shopify material metafield, if ever defined, still wins.
  A Turso failure leaves the feed without material instead of failing it.

## [0.5.107.76] - 2026-11-29

### Added

- **Pinterest RSS auto-publishing — free Pins without the Pinterest API app** (still waiting for Pinterest's approval).
  `GET /api/feeds/pinterest-rss/{theme}` serves one RSS feed per board: `liquidation` (≥ 20 % under the crossed
  price), `maison` (salon/chambre/cuisine/déco), `rangement`, `enfants`, `animaux` — 5 = Pinterest's auto-publish limit.
  Each feed shows a moving daily window of 8 products (one per product, in stock, lifestyle photo first), so Pinterest
  creates ~40 new Pins/day (cap 200) and covers every product over the weeks. Pins never state a price (a Pin outlives
  it) and drop the variant suffix from the title; links carry `utm_source=pinterest&utm_medium=organic&utm_campaign=rss-<theme>`.
  Christmas items are pinned Oct 1 → Dec 15 only, Halloween never. Each fetch is logged in `feed_syncs`
  (`pinterest_rss_<theme>`). Setup (Pinterest side, once): Settings → Bulk create Pins → Auto-publish → one feed URL per board.

## [0.5.107.75] - 2026-11-28

### Fixed

- **Email audit before the switch to free email (Resend domain verified 2026-11-28).** No email can go out twice for the same trigger (idempotency key in `email_sends`, the outbox and Resend; the relays and the engine read each other's bookkeeping; only the internal « Rapport matinal » Klaviyo flow is live, every other native Klaviyo flow is manual/draft). What was wrong, and is fixed:
  - **Returns copy was out of date** in every flow email and in the Klaviyo relays' text fixes: « frais de 10 % + étiquette » → « 15 % du prix + livraison d'origine + étiquette » (policy for orders from 2026-11-26).
  - **Two chains crossing could stack reminders** (a wheel winner who also abandons a checkout got roue-2 and checkout reminder #2 within the hour). Follow-up reminders (relance-2, roue-2, roue-3, bienvenue-2) now wait until the address had no email from us for 4 h (`FOLLOW_UP_SPACING_H`), retried inside their grace window; the first email of each chain and the price-drop alert are never held back.
  - **Back-in-stock email showed the raw English supplier title**; it now shows the French storefront title (Shopify), and drops the unsupported « Les quantités peuvent partir vite ».
  - **Price-drop email (Resend) had a French footer on English emails**; the footer now follows the email's language.
  - The English cart and checkout reminders said « Ameublo Direct »; the EN brand is « Furnish Direct ».
  - **Our own Klaviyo housekeeping suppression no longer blocks emails we send ourselves.** The 2026-11-13 clean-up (and
    `klaviyo-headroom --apply`) suppressed profiles with reason `USER_SUPPRESSED` to stay under the free plan's 250 —
    40 of them are Shopify email subscribers. Through Resend that reason no longer blocks (engine consent, cart
    reminder, referral launch `--via resend`: eligible 222 → 263); unsubscribes, bounces and complaints still do, and our
    own unsubscribes are re-checked in Turso before every marketing email.
  - The cart reminder's « checkout reminder sent in the last 72 h » rule now also sees the engine's reminder #1
    (with `email_provider` = resend, relance-paiement no longer records it).
  - Price-alert confirmation, back-in-stock confirmation and price-drop emails show the French storefront title, not
    the raw English supplier title; the confirmation links' fallback host is `outils.ameublodirect.ca`, never the
    vercel.app name.
  - `dispatchEvent` answers `ok: false` when an email's data is incomplete, so the waitlist / price alerts keep the item
    instead of stamping it notified.
  - A wheel spin whose Turso row cannot be written (Resend mode) falls back to the Klaviyo event, which the engine also
    reads, instead of never getting its 3 code emails.

## [0.5.107.74] - 2026-11-28

### Changed

- **The email footer's mailing address is optional.** Mat's lawyer (2026-11-28): as a dropshipping business with no premises, Ameublo Direct is not required to print a postal address. `configProblems` no longer blocks the Resend engine when `email_mailing_address` is empty, the footer then shows the sender name + unsubscribe link only (no dangling « · »), the dashboard accepts an empty value, and the preview no longer prints a placeholder. docs/EMAIL-GRATUIT.md and CLAUDE.md updated.

## [0.5.107.73] - 2026-11-27

### Added

- **Free email: one switch `settings.email_provider` (default `klaviyo` = nothing changes).** Mat chose the free route over a paid Klaviyo plan (free Klaviyo blocks every send above 250 active profiles; 252 on 2026-11-27). `resend` sends EVERY automatic email through the Resend engine of #648: the flows (wheel 1-3, welcome, checkout reminders, price drop) via `/api/cron/email-flows` with every group taken over at once; the 15 $ checkout reminder #2 and the cart reminder via Resend from their own crons; the morning report, publication alert, price-alert / back-in-stock confirmations and alerts and the referral credit via the new `dispatchEvent()` (same call as `trackEvent`, templates in `src/lib/email/direct.ts`). flow-relay stands down entirely. `test` keeps Klaviyo for customers and mails the Resend version to the test addresses only. A non-klaviyo provider with any configuration problem behaves as `klaviyo`. Dashboard: « Qui envoie tous les courriels » buttons + 24 h / 30 d quota line.
- **Resend free-plan cap with priorities and a queue.** `sendEmail` checks the cap before claiming an email (`email_daily_cap` 95, `email_monthly_cap` 2900): tier 0 transactional + wheel codes + referral credit may use 100 %, 1 cart/checkout 90 %, 2 reviews 75 %, 3 other marketing 60 %. Flow emails over the cap are retried next run; direct emails wait in the new `email_outbox` table, drained by email-flows highest priority first, with an expiry. Same idem key in `email_sends`, the queue and Resend: never twice.
- **New profiles stay out of Klaviyo with `resend`.** `/api/roue` always records the ticked box in the new `email_consents` table and `wheel_spins.consent/email_via`; with `resend` it writes nothing to Klaviyo and the engine reads the spin from Turso (orders matched by email). Price-alert / waitlist skip `identifyProfile`. Unsubscribes also update `email_consents` and, once the provider left `klaviyo`, the Shopify customer's email consent (`email_suppressions.in_shopify`), so Shopify Email campaigns skip them. Pushing the wheel's consent to Shopify is opt-in (`email_consent_to_shopify` = "1").
- **Referral without Klaviyo.** `scripts/referral-launch.mts --via resend --per-day N` queues courriel 1 (unique codes per customer) one slice per day under the cap (refused unless the provider is `resend`); the credits cron's courriel 2 goes through `dispatchEvent` with one idem key per credit code. `--via klaviyo` (default) unchanged.
- **`scripts/klaviyo-headroom.mts`** — dry run by default: active Klaviyo profiles that are neither buyers nor subscribers (Klaviyo or Shopify), older than 14 days, with no cart/checkout/wheel event in 7 days; `--apply` SUPPRESSES them (reversible, `--undo <backup>`, never deletes). Also counts the Shopify subscribers suppressed in Klaviyo. Dry run 2026-11-27: 252 active, 21 to suppress → 231; 41 Shopify subscribers suppressed (40 on 2026-11-13).
- **`docs/EMAIL-GRATUIT.md`** — Mat's guide in plain French: Resend account, the exact DNS records for ameublodirect.ca (DNS at Shopify Domains: Tucows + Google Cloud name servers), Vercel variables, switch order (dry → test → resend), a Boxing Day campaign in Shopify Email with an authenticated sending domain, rollback.

### Changed

- CLAUDE.md: the wheel is rendered again on the live theme since 2026-11-27 (phone/tablet: opens by itself only on the home page; phone: tab hidden on collection pages too); every Meta ad paused since 2026-11-27.

## [0.5.107.72] - 2026-11-27

### Added

- **Programme de parrainage (OFF by default, approved design « variante A »).** Unique Shopify discount codes, never store credit (it stacks and escapes the margin guard). Per customer: `MERCI10-XXXXXX` 10 $ dès 100 $ (1 use, 60 days) and `AMI-XXXXXX` 10 $ dès 100 $ for a friend (10 uses, once per customer, 90 days); every code is a fixed amount once per order with a 100 $ minimum (the margin guard reads exactly 10 %) and combines with shipping discounts only. Hourly cron `/api/cron/referral-credits` (in-process) reads the last 72 h of orders carrying an `AMI-` code, decides each order ONCE (table `referral_uses`, reserved under a claim before any code exists), and when the friend's order is paid, a first order, and not from the referrer (normalised email, phone, shipping address vs stored hashes and the referrer's live Shopify addresses), gives the referrer a new `MERCI10-` code (max 5) and fires the Klaviyo event `Parrainage — crédit` (never names the friend). A friend refunded before the credit is used → the credit is deactivated and its slot freed. Mode `settings.referral_mode` = off | dry | live (default off), `?mode=` per call. Launch script `scripts/referral-launch.mts` (dry run by default; `--apply` creates the codes, writes `referrals`, sets the Klaviyo `parrainage` profile property and FR/EN list membership without changing consent). Email templates `docs/klaviyo/parrainage-merci.html` and `parrainage-credit.html` (FR + EN « Furnish Direct »). New tables `referrals`, `referral_uses`.

## [0.5.107.71] - 2026-11-24

### Changed

- **"Sujet chaud" v2 — the card now NAMES the subject, and the code checks it (still OFF by default, approval always).** Reviewed by five agents (strategy, Québec audience, risk, data sources, business). Cards used to be vague ("Gros coup du CH!"); now: (1) the model must return a `subject` that is in the headline AND on the card, and every number and mid-sentence proper noun must come from the source; an NHL score is stated by the code itself; (2) two-block card — a smaller FACT line that names the subject, then the big question; (3) two kinds of post alternating week by week: **news** (Journal de Montréal hockey/sports/spectacles, La Presse hockey/sports/arts — only dated items ≤ 30–48 h old — plus the NHL API: last Canadiens score and next game) and **calendar** (pre-written bank: pneus d'hiver, Vendredi fou, sapin, réveillon, Boxing Day, Jour de l'An, Saint-Valentin, changements d'heure, fêtes des mères/pères, 1er juillet, Halloween, thermostat — no LLM); Google Trends is now only a popularity marker; (4) blocklist in two tiers (hard + "à vérifier" soft words such as blessure/suspension/rumeur → draft flagged ⚠, never inside the post), plural/feminine forms covered, more words, harmless idioms ("mort de rire") allowed, extended engagement-bait and supplier-name checks; (5) the draft keeps its source (`facebook_drafts.topic_meta`: headline, url, date, flags, expiry) and `/drafts` shows it where you approve; (6) the publisher refuses a stale topic: `notAfter` travels into `publication_queue` and is re-checked with the hard blocklist at publish time (queue and direct "Publier"). New category "maison". Docs: `docs/HOT-TOPICS.md`.

## [0.5.107.70] - 2026-11-23

### Added

- **"Sujet chaud" Facebook posts (OFF by default, human approval always).** A twice-weekly cron (`/api/cron/hot-topics`, Tue + Thu 11:00 UTC) collects what Québec is talking about (Google Trends QC, La Presse Sports, Journal de Montréal Sports — free public RSS), drops anything near politics, religion, war, tragedy, crime, health or a recall (deterministic blocklist, before AND after the model), asks the strong LLM tier for one light, divisive question in tutoiement, renders a red "carte" PNG (sharp + DM Sans Bold, no AI image) and stores ONE `facebook_drafts` row with `trigger_type=hot_topic`, status `draft`. It goes through the normal approve → `publication_queue` → publisher path; nothing is approved, scheduled or published automatically. Settings: `hot_topics_mode` (off | dry | live, default off), `hot_topics_weekly_cap` (default 2); `?dry=1` forces a no-write preview; `hot_topics_last_run` keeps the audit trail. Draft TTL is 2 days (a hot topic goes stale). Treated as editorial everywhere `content_template` is (no product-JOIN fallback photo). `scripts/hot-topics-preview.mts` previews the real feeds + model and writes the card PNGs without touching the DB. Docs: `docs/HOT-TOPICS.md`.

## [0.5.107.69] - 2026-11-24

### Added

- **A drafted product now redirects instead of 404ing.** A DRAFT product page answers 404, and our crons draft products every day (sold out, gone from the feed, stale-catalog, out of season) while their URLs keep Google rankings, ChatGPT citations and ad/internal links: on 2026-11-24, 70 drafted products were still landing 877 Canadian sessions / 30 days on a 404. `updateShopifyProduct` now creates, right after a successful status→draft (or archived) PUT, a 301 URL redirect `/products/<handle>` → the most specific collection the product belongs to (smallest non-promo collection with ≥ 4 ACTIVE products, checked to render 200 on the storefront), else a storefront search on its title (`src/lib/draft-redirect.ts`). Never overrides an existing redirect, skips `needs-review` and internal products, never throws, bounded to 10 inline attempts per 10 min per instance and 6 s per attempt so a mass-draft cron cannot be stalled (`DRAFT_REDIRECT_INLINE=0` disables it). Safety net: cron `/api/cron/draft-redirects?apply=1` at 10:50 and 22:50 UTC (dry-run without `apply`, 150 creations and ~650 s per run, also covers ARCHIVED products) catches drafts made in the Admin or elsewhere. No cleanup is needed when a product comes back: Shopify only applies a redirect when the path 404s (verified live — an active product with a redirect still renders 200).

## [0.5.107.68] - 2026-11-23

### Fixed

- **Costway stock job (`costway-stock`), hardening after review of #701.** (1) It now covers every imported Costway variant that is not archived, not only `import_status = 'active'` (only `costway-publish.mts` sets that value, so a product published another way would never have been synced). (2) A variant is re-opened (0 → N) only if THIS job closed it (`settings.costway_stock_closed` = the variants whose Costway target was 0 at the previous run): a variant customers sold down to 0 while Costway still shows units is no longer re-opened before Mat has ordered them. (3) Each write is re-checked against a fresh Shopify read (chunks of 50) just before it, so a sale that landed since planning is never overwritten upward (`staleSkipped` in the result). (4) An untracked variant gets tracking switched on and its target written whether or not it is sold out. (5) `maxDuration` 300 → 800 s. (6) One alert per kind per day instead of one per run; `?force=1` bypasses the mass-zero breaker for one call.

## [0.5.107.67] - 2026-11-23

### Fixed

- **A Costway colour sold out at Costway stayed buyable on the site (order #1155).** `costway-sync` only refreshes our own table, a variant's Shopify quantity was set once at import and never moved, `inventory-sweep` skips Costway products on purpose, and `sold-out-hide` only drafts a product when EVERY variant is unsellable. A sold-out colour of a product that still had another colour in stock therefore kept selling (a blue dehumidifier Costway had marked out of stock for days). New per-variant job `costway-stock` (`src/lib/costway/stock-sync.ts`, cron `/api/cron/costway-stock` at 16:30 and 22:30 UTC): target is 0 when Costway says out of stock, removed, or under 3 units, else the quantity capped at 50. Closing a variant is always written; a variant is re-opened only from 0 (restock), never topped back up after a sale; an untracked variant gets tracking switched on before 0 is written. Guards: no run on a costway-sync older than 30 h, mass-zero breaker (more than max(150, 40 %) of the sellable variants at once), 250 writes per run, post-write canary. Mode `settings.costway_stock_mode` = off | dry | live, default dry. First dry-run on prod: 79 variants of 62 products to close.

## [0.5.107.66] - 2026-11-21

### Added

- **Offre de remerciement on the Thank you page (V1, OFF by default).** Right after payment the page shows one product that goes with the purchase (and one alternative of another type) with a 5 % or 10 % discount valid 30 minutes. The button opens a new, separate order at checkout with the code applied and Shop Pay selected. Pieces: pure rules (`src/lib/post-purchase/offer-rules.ts`: category map, same-type guard, seasons, price cap max(50 %, 50 $), colour family, per-variant tier that keeps ≥ max(8 $, 8 %) after the discount and card fees), a daily catalogue cron `/api/cron/merci-catalog` (table `merci_candidates`, also deletes expired MERCI codes), `POST /api/merci/offer` (session-token JWT, Admin re-read of the order, table `post_purchase_offers` so the 30-min expiry is fixed once), and the checkout UI extension under `shopify-app/`. Settings `merci_offer_enabled` (default OFF) and `merci_offer_test_emails`; env `SHOPIFY_MERCI_APP_SECRET`, `SHOPIFY_MERCI_APP_CLIENT_ID`. Deploy steps in CLAUDE.md.
  Hardened after an independent review before any deploy: candidates are re-checked LIVE at offer time (Shopify price/status/publication, today's cost and stock, tier recomputed) so the shown price is the checkout price; the caller must own the order (confirmation number, token customer); no offer on orders paid with a MERCI code; same-type/same-kind guards apply to title targets too; electric fireplaces/heaters never offered; Christmas items stop Dec 15; the code is a fixed amount once per order (1 article) bounded at the tier; reservation claim token so a superseded request cannot overwrite the expiry; variant photo and colour in the title; `?dry=1` writes no cron row; the block calls outils.ameublodirect.ca. Second pass: no fireplace unit/heater can pass (accessories and all 20 live firewood racks do); the request path never downloads the Aosom feed (stock from Turso by SKU, catalogue cost; catalogue rebuilt at 10:45 and 18:15 UTC), 6 s timeout per call and 20 s answer deadline (fail closed); sibling variant fallback; code minimum = amount / 10 % so a price drop does not void a 5 % code; [merci] log lines for every 401/403/202/500 cause.

## [0.5.107.65] - 2026-11-18

### Removed

- **Klaviyo review request.** Customers got two review requests about 10 days after purchase: Judge.me's own email (stars clickable in the email, the source of the store's verified reviews) and the Klaviyo flow relayed by `flow-relay`. The relayed one only linked to `/pages/avis-clients`, which has no write-review form. Mat decided on 2026-11-18 that review requests come from Judge.me only. The relay step `review` is now marked `retired` and never sent, and the email engine drops its `avis` copy too. The step stays in the code so its history and tests remain readable.

## [0.5.107.64] - 2026-11-16

### Added

- **First visit vs return, counted by us.** Shopify cannot tell whether a visitor who did not buy is new or returning. The storefront pixel script now keeps a random id and a visit counter in localStorage. A new visit starts after 30 min without a page view. The script sends one beacon per visit to `POST /api/pixel/visit`, plus one when that visit adds to the cart and one when it heads to checkout. The visit number also rides on the cart as the hidden attribute `_lc_v`, so orders carry it. Rows go to the new table `visitor_sessions`; the report is `GET /api/dashboard/visitors?days=30&country=CA`, split by site. No PII: the id is random and stored hashed, no IP is kept, and only the referrer host and the landing path are stored. Bots, the theme editor and visitors who refused analytics are skipped. The Meta pixel, the CAPI relay and the existing cart attributes are unchanged, verified on the live storefront. Kill switch: setting `visit_tracking` = "0".

## [0.5.107.63] - 2026-11-13

### Fixed

- **The importer no longer writes supplier names.** `custom.brand_fr` is now always "Ameublo Direct" for Aosom imports too. It used to fall back to the supplier brand (e.g. "Aosom"), while Costway imports and the existing products, cleaned up on 2026-10-23, already used the store brand. `opts.extraTags` is filtered for supplier names as well, since tag filter URLs and `/products/x.json` expose them. Originally PR #651 (v0.5.107.50), rebased onto main.

## [0.5.107.62] - 2026-11-13

### Fixed

- **Price alerts can finally be confirmed.** Signing up for a price alert tracks a Klaviyo "Price Alert Confirmation" event carrying the double opt-in link, but no Klaviyo flow ever existed for that event, so the confirmation email never went out. As of 2026-11-13, 0 of 54 alerts were confirmed and no price-drop email could ever be sent. Each signup still created a Klaviyo profile, which helped fill the free plan. flow-relay now has a `price-alert-confirm` step: the metric is `Ymt2yf` and the template is `UG3wCQ` (source in `docs/klaviyo/price-alert-confirm.html`, FR/EN). It sends the confirmation through a one-recipient campaign at the next run (within 15 min), up to 20 h after signup, since the link expires at 24 h. The step has no flow of its own, so only the "Klaviyo flows work again" guard stops it.

## [0.5.107.61] - 2026-11-13

### Added

- **Abandoned checkout of 250 $ or more: a second reminder with a unique 15 $ code (OFF until `relance2_enabled` = "1").** Mat 2026-11-13: "un 15 $ sur le 250 et plus, si les gens n'achètent pas". The relance-paiement cron now also emails, 20 to 40 h after an unpaid checkout whose subtotal before tax is 250 $ or more, a single-use Shopify code (`discountCodeBasicCreate`): 15 $ off the order, minimum 250 $, 1 use, once per customer, valid 48 h, not combinable with product or order discounts (the automatic 10 % on the 2nd item does not stack), free shipping still applies. Same guards as the existing reminders: only after reminder #1 really went out for that checkout, never after an order, one per person per 30 days. It replaces the generic reminder #2 for those checkouts: while the switch is on, flow-relay's `checkout-2` leaves checkouts of 250 $ or more to it, and a checkout that already got the generic one never gets the code. The code is stored per checkout before the email goes out and reused on any retry, so a checkout never gets two codes or two emails. `?dryRun=1` shows who would get it and the exact mutation payload, and creates nothing. The subtotal comes from Shopify's `subtotal_price` or the line prices minus discounts, never Klaviyo's `$value`, which includes tax. A cart that already has a discount (the automatic 10 % on the 2nd item, or any code) gets the generic reminder #2, not the code (Mat's call). The generic reminder only stands aside while the code email may still go out: every final skip of the code email (cooldown, too old, has a discount, Shopify error, expiring code) records the checkout as settled, so the generic one falls back within its own 24–48 h window, and it also falls back when `relance_paiement_enabled` = "0". The email shows only the exact expiry ("valide jusqu'au …, heure de l'Est"), since a reused code may have less than 48 h left. Our email engine (`relayView`) also counts a checkout that got the code email as done for its own reminder #2.

## [0.5.107.60] - 2026-11-12

### Added

- **Costway products get their size for the fit checker and the new "Dimensions" line.** 361 live Costway products had no `custom.lc_dims`: the daily fit-dims job only read the Aosom feed, and the French description we generate drops the measurements. The job now reads the supplier description kept in `costway_products.body_html` (`extractSupplierSize`): only a triple labelled as the item's size ("Overall Dimension: 94.5” x 32.5” x 32.5” (L x W x H)"), never a parcel, drawer, mirror or pot size; inches unless marked cm/mm. It only fills products with no value and drops a size the product page contradicts. 288 products were written by hand on 2026-11-12 after a dry run (the new function gives the same 288 values, plus one); the next run adds the rest as Costway descriptions allow.

### Changed

- **Meta's fbevents.js loads after the page, not during it.** On a mid-range phone it cost ~450 ms of main-thread work while the hero image loaded (Grokbot audit, Lighthouse mobile 45). The `fbq` stub still queues every call immediately; the SDK now loads on the first interaction or 1.5 s after the load event. PageView is also relayed to the Conversions API with the same `event_id` (`/api/capi/event` accepts PageView, with no product data), so a visitor who leaves before the SDK arrives is still counted, and Meta de-duplicates the pair. The first cart-attribute sync waits for the SDK's load event (8 s at most) so `_fbp` exists.
- **`/api/trending` and `/api/ugc-videos` are cached 5 minutes by the browser** (`max-age=300`), on top of the CDN cache.

## [0.5.107.59] - 2026-11-10

### Changed

- **A crossed price already shown is kept while it stays above the price, even under 10 %.** After the .88 price rise, 72 live variants showed a crossed price with a discount under 10 %; the daily compare-at sync would have cleared them. Mat's rule: showing a discount is always good. The 10 % threshold now only gates setting a NEW crossed price; the sync clears a crossed price only when it is at or below the price.

## [0.5.107.58] - 2026-11-09

### Changed

- **Aosom products are priced at our estimate of Aosom's current price, ending in .88.** The Aosom feed has carried no public price since 2026-10-15, so the rule sold at a price frozen in mid-October while Aosom kept raising our cost: on 2026-11-09 an order lost money and 337 live variants sat under cost after a mid-day cost rise. Eight real aosom.ca prices that day sat at 1.07–1.19 × our cost (wholesale + delivery), median 1.15, the same median as the frozen public price over today's cost across 7,935 feed SKUs. The sell price is now `cost × 1.15` ending in .88 (Mat's signature), dropped to the .88 under a round number it barely passes (301.88 → 299.88). It never goes under the frozen Aosom price or the profit floor (which now ends in .88 too); without a known cost the frozen price is kept. Existing .99 prices move to their .88 on the next run, however small the change. Dry run on prod: 4,490 of 5,739 prices change (median +1 %, none above +10 %, 92 cuts of a few cents).

## [0.5.107.57] - 2026-11-08

### Fixed

- **Server Purchase events now carry Meta's click ids.** The orders/paid webhook sent email, phone and address but `fbp`/`fbc` at 0 %, so Meta could only link a sale to an ad by matching the customer's details. The ScriptTag now copies the `_fbp`/`_fbc` cookies into hidden cart attributes, which reach the order as `note_attributes`: as hidden inputs on a form post to `/cart/add` (the only route for "buy now", which skips the cart), otherwise through `/cart/update.js` on a cart that has items. When a checkout skipped both, the `fbclid` in `order.landing_site` is the fallback, unless it runs into Shopify's 255-character cap: 28 of the last 50 such ids were cut off. Values are shape-checked and the fbclid is never rewritten. Same `event_id`, so deduplication does not change.

## [0.5.107.56] - 2026-11-05

### Fixed

- **Products drafted by sold-out-hide now leave the ad feeds within ~10 minutes, not up to 24 h.** The feeds read Shopify through a Data Cache kept 24 h (`lib/feeds/source.ts`, tag `feeds`) and the job never busted it, so a drafted product stayed in the Meta/Google feeds and ads could point to a 404 page. After a LIVE run that changed at least one product's visibility (drafted, or reactivated/republished), the job now busts the `feeds` tag and every feed route, exactly like `POST /api/revalidate` (new shared helper `src/lib/feeds/revalidate.ts`, used by both). Never on dry/off runs, tag-only runs or runs where every write was skipped/failed; a revalidation failure is logged and does not fail the run. Result gains `statusChanges` and `feedsRevalidated`. The shared feed list now also covers `google-en` and `meta-xml-en`, which `POST /api/revalidate` was missing (a test pins the list to the route directories).

## [0.5.107.55] - 2026-11-04

### Added

- **Sold-out and out-of-season products are taken off sale, and come back by themselves** (`src/lib/sold-out-hide.ts`, cron `/api/cron/sold-out-hide` at 10:20 / 16:20 / 22:20 UTC, script `scripts/sold-out-hide.mts`). Mat: « retire les produits en rupture dont l'Halloween ». A product is set to DRAFT (hidden from every sales channel, URL/photos/reviews/publications kept) when every variant is sold out (Aosom: `stockBufferQty(fresh CSV qty) = 0`; Costway: `in_stock = 0` or < 3 units), tagged `auto-drafted` — the stock-check marker, so its existing restock path also brings it back. Halloween products (`product_type` contains the word « Halloween », never the tags — a Christmas tree carries the tag) are drafted outside Sep 1 → Nov 1 (store-local, `settings.seasonal_windows`) even when in stock, tagged `hors-saison` without `auto-drafted` so stock-check cannot revive them; this job reactivates them (status active + published) at the season start if in stock. `hors-saison` is only ever added by this job to a product it drafted itself (ACTIVE → DRAFT) or to an `auto-drafted` draft: an operator's draft is never marked, so never published at a season start. Keep one live out of season with `exclude-stale`. Never touches: an `exclude-stale` product, one in an open unfulfilled order (fail-closed on an API error), one entirely absent from the feed (left to removed-catalog's rename guard), a `needs-review` import, an operator's own draft. Guards: `assertFeedComplete`, a mass-hide breaker (max(200, 10 % of active)), 150 writes/run at 2/s, each write re-reads and re-plans the product. Mode `settings.sold_out_hide_mode` off/dry/live (default live); `?mode=dry`.
- First run on 2026-11-04: 55 sold-out products drafted (51 Aosom, 4 Costway), 2 in-stock Halloween products drafted (they come back on 2027-09-01 if in stock). The first run had also tagged 34 Halloween products that were ALREADY draft (origin unknown) `hors-saison`; that was reverted the same day (their tags restored exactly, they stay draft and will not be revived). Rollback records: `aosom-sync-backups/soldout-2026-11-05*.json`, `soldout-2026-11-05-restore-34.json`.

### Changed

- publish-reconcile never republishes a `hors-saison` draft; the ad feeds (and the feed-integrity audit) skip out-of-season products as a second barrier, reading the same `settings.seasonal_windows` as the job.

## [0.5.107.54] - 2026-11-01

### Changed

- **La semaine Ameublo follows the Black Friday / Christmas calendar** (Toronto dates, 2026 only — next year's dates must be set on purpose in `semaine/formats.ts` `SEASON`). Nov 6–26 (early Black Friday): the morning post is `baisses` Monday to Friday, Saturday/Sunday keep `astuce`/`coeur` for variety. Nov 27–30 (Black Friday weekend + Cyber Monday): `baisses` every morning. `baisses` still only shows a real Shopify compare-at ≥ 10 %, and looks 80 products deep during the sale (instead of 30) so the cooldown does not starve it. Nov 1–Dec 15: Christmas categories (both `Holiday & Seasonal > Christmas…` forms) join the afternoon `vedette` (tried first every other day in November, every day in December) and the Sunday `coeur`. Captions get a code-owned seasonal line + hashtags — FR « Vendredi fou en avance » #vendredifou, #vendredifou on Black Friday, #cyberlundi on Cyber Monday, #noel Dec 1–15; EN #blackfriday / #cybermonday / #christmas. The model's text is unchanged (still no %, $ or #).
- **Semaine cooldown is per Shopify product, not per SKU.** Colour variants (831-823 WT/BK, 831-651, 839-846, 839-308) came back within 3–7 days of each other. The 21-day cooldown now also holds every posted SKU's `shopify_product_id` (resolved through `products`, so it covers past posts too), and one post never carries two colours of the same product.
- **06:15 publish check covers the last 24 h, every content type.** It flags `failed` rows, rows stuck in `publishing` > 30 min, rows still `pending` > 15 min past their slot, and `published` rows whose error shows a platform failed (e.g. the Ameublo Instagram half) — ignoring the known "INSTAGRAM_FURNISH_ACCOUNT_ID not configured" noise. `publish_check_last` keeps its shape plus `windowHours`, `failedCount`, `stuckCount`, `overdueCount`, `partialCount`, `byType`, `priceGuardBlocked`. The morning report's « Alertes » now counts the last check's problems and the Reels the price guard removed.

### Fixed

- **Halloween / Noël social categories matched 0 products.** Aosom moved the seasonal branch from `Home Furnishings > Holiday & Seasonal > …` to top-level `Holiday & Seasonal > …`; both forms are matched (Noël: 185 live products on 2026-11-01, 104 discounted).
- **Christmas posts were tagged #chambre #deco.** A bare `Holiday → bedroom_decor` hook rule caught the new top-level path before the seasonal rule. Holiday & Seasonal now maps to `seasonal_decor`, and a Christmas product gets Christmas hashtags only (no #halloween), a Halloween one Halloween hashtags only.
- **Instagram "Only photo or video can be accepted as media type"** (5 of 14 Ameublo semaine posts, #1630 #1642 #1658 #1676 #1682; Facebook went out). cdn.shopify.com serves WebP under the same `.jpg` URL to any client that accepts WebP (`Vary: Accept`), and Instagram only ingests JPEG. Instagram photo and carousel containers now get `format=pjpg`, which pins JPEG and returns the original bytes unchanged. Other hosts are untouched.

### Added

- **Reel price guard** (`/api/cron/reel-price-guard`, 12:00 and 20:00 UTC, `?dryRun=1`). For every `pending` sequential_ad Reel due in the next 36 h whose `metadata.badges` lists `{sku, pct}`, re-reads the variant on Shopify (read-only) and checks it is active, available and that round((1 − price/compareAt) × 100) still equals the rabais burned into the video. A mismatch moves the row to `draft` with `price-guard: <details>` (not published, slot freed); a failed Shopify read never blocks. Result in settings `reel_price_guard_last`, surfaced by the publish check and the morning report.

## [0.5.107.53] - 2026-10-31

### Fixed

- **Cart-abandon email relay sent nothing for a week.** A checkout reminder (relance-paiement) blocked the cart email for 7 days, while relance-paiement itself only waits 72 h. On 2026-10-31 the only two shoppers who added to cart without ordering had each had a checkout reminder 2–5.5 days earlier, so every real cart was skipped. That block is now 72 h (`RELANCE_COOLDOWN_H`). The relay's own 7-day repeat cooldown is unchanged.

## [0.5.107.52] - 2026-10-30

### Changed

- **Meta feeds: lifestyle photos only.** Mat: « Assure-toi que toutes nos pubs Meta soient des photos lifestyle. TOUJOURS. » The Meta feeds (`/api/feeds/meta`, `meta-xml`, `meta-xml-en`) now swap a studio `image_link` (the variant's own packshot or the hero) for the product's verified lifestyle photo, keep only lifestyle photos as `additional_image_link`, and label each item `g:custom_label_4` = `lifestyle` / `studio` so the ad product sets can exclude products with no lifestyle photo at all. Google, Bing, Pinterest and Reddit feeds are unchanged. Audit of the live Meta feed (2026-10-30): 3,306 of 5,609 items showed a studio photo; 2,631 of them have a lifestyle photo in their gallery, 675 have none.
- The Meta feeds now answer 500 (Meta keeps its current catalog) when fewer than 90 % of product photos are classified, instead of labelling most of the catalog `studio`.

### Added

- **`image_styles` cache + `/api/cron/image-styles` (every 4 h).** Classifies every product photo as lifestyle or studio from pixels only (zero tokens, no Shopify writes): studio = outer 10 % frame mostly near-white OR at least two near-white corners. The corner test fixes the border-only heuristic, which called ~40 % of sampled packshots "lifestyle" when the product touched the frame edge (visual check: 38/40 lifestyle correct, 16/16 reclassified photos really studio). Only uncached photos are downloaded.

## [0.5.107.51] - 2026-10-30

### Added

- **Google feeds: `product_highlight` + `product_detail` for AI Mode / Gemini.** The Google FR and EN feeds (and Bing) now carry up to 6 highlights per product, taken verbatim from the description's « Caractéristiques » bullets (supplier names and shipping promos scrubbed, « Assemblage requis » stubs dropped, 150-char cap, omitted below Google's minimum of 2), plus the assembled width / depth / height in cm as `product_detail` rows, read from the fit checker's `custom.lc_dims` metafield (omitted when missing — never guessed). Live dry run 2026-10-30: 5,609 offers, 5,609 with highlights, 4,734 with dimensions, 0 supplier names. Meta, Pinterest and Reddit feeds are unchanged (`rich` option, off by default).
- **Bing / Microsoft Shopping feed** now also emits `condition`, `google_product_category`, `item_group_id`, `color`, `size`, `material` and `mpn`, ready for Microsoft Merchant Center. Price stays the single current price (no sale split).

## [0.5.107.49] - 2026-10-23

### Added

- **Morning report: new « Boutique (Shopify) » section** (`src/lib/shop-analytics.ts`), right after the guards and before Meta. Mat, after granting the token the reports/orders scopes: « intégrer au rapport du matin ». Shows yesterday's orders and sales with the origin of each order (Meta ad / search / direct / email / AI assistant, read from the order's customer journey), yesterday's visits and funnel (cart → checkout → purchase), the last 7 days vs the previous 7 (visits, orders, sales, conversion), the checkout→purchase rate, the traffic sources with their conversion, and the Meta spend of the 7 days against the orders Shopify itself attributes to a Meta ad (cost per order). Visits/sales come from ShopifyQL (`shopifyqlQuery`), orders from the Admin GraphQL API; read-only. A failure in this section (e.g. a missing scope) marks only that section « indisponible » and the rest of the report still goes out; a Meta failure only blanks the Meta line. The order window is enforced in code because Shopify's order search was seen to ignore the upper `created_at` bound.

## [0.5.107.48] - 2026-10-22

### Added

- **Abandoned-cart email relay (`/api/cron/cart-relay`), OFF by default.** Mat: « Prépare … le relais pour le courriel de panier abandonné ». Shoppers who added to cart with an identified email, never started a checkout nor ordered, and whose last add is 3 h to 48 h old get one one-recipient Klaviyo campaign with their items (title, image, price from the event, product link), FR or EN, free shipping across Canada, no discount or code, localized unsubscribe link. Consent is checked per profile (can receive marketing, not unsubscribed, no suppression); 7-day cooldown per profile shared with `relance-paiement` (checkout abandoners are never double-mailed); 25 per run and 60 per 24 h. Gate: settings `cart_relay_enabled` = `"1"` (the other relays run unless `"0"`; this one is the reverse), `?dryRun=1` always available. Reuses the relays' campaign plumbing and lease; `Wcjr3F` stays a draft. `esc` / `money` of `relance-paiement.ts` are now exported for reuse.

## [0.5.107.47] - 2026-10-22

### Added

- **Own email engine on Resend — foundation, OFF.** Mat finds Klaviyo too expensive and wants full control of the text through an API. `src/lib/email/` adds the Resend transport, a single `sendEmail` exit door (master switch `email_engine_mode` off/test/live, test allow-list, suppression list, never the same email twice via `email_sends` + Resend Idempotency-Key), the CASL footer (sender, mailing address from `email_mailing_address`, signed unsubscribe link) and Gmail/Yahoo one-click `List-Unsubscribe` headers. New public routes `/api/email/unsubscribe` (GET asks, POST unsubscribes, also suppresses in Klaviyo) and `/api/email/webhook` (Svix-signed; hard bounces and spam complaints are suppressed).
- **The 9 flow emails as code, FR + EN** (`src/lib/email/templates.ts`: abandoned checkout 1–2, welcome 1–2, wheel 1–3, review request, price drop), copy ported from the Klaviyo templates; links only to our domains, event text escaped.
- **Hand-over from the Klaviyo relays, group by group** (`src/lib/email/flows.ts`, cron `/api/cron/email-flows` at 4/19/34/49): same timing and guards as the relays, Klaviyo consent checked, `email_engine_takeover` tells the relays which groups to skip once the engine is live; switching back copies what the engine sent into the relays' state. With the default settings (off) the relays behave exactly as before.
- **Dashboard panel "Courriels automatiques (Resend)"**: switch off/test/live (live asks for confirmation and is refused while setup is missing), mailing address, test list, FR/EN preview of every email, per-group hand-over, 30-day results. See `docs/EMAIL-ENGINE.md`.

## [0.5.107.46] - 2026-10-21

### Fixed

- **Ad feeds showed the wrong photo on 22 offers (morning report « Flux publicitaires »).** `isSpecImageUrl` matched the Aosom spec-shot suffixes `-b0`..`-f0` anywhere in the URL, and the `_<uuid>` Shopify adds to a re-uploaded file produces them by chance (`…-c01aff82e81c.jpg`). Good photos were dropped as « spec images »: 12 offers showed another colour, 10 showed photo 2 instead of photo 1. The ad feeds now remove the uuid suffix before the keyword match (`isSpecImageUrl(url, { ignoreShopifyUuid: true })`); they also apply the vision classifier's verdict, which keeps out the ~150 overlay shots the keyword filter had hidden by chance. The social/slideshow selectors have no vision filter, so they keep the old behaviour. Live re-check against all 3925 products: 0 image mismatches (was 22).
- **French checkout reminder said « Unsubscribe ».** The link now reads « Se désabonner » (EN keeps « Unsubscribe »); templates key bumped to `relance_paiement_templates_v2` so the next run creates the new templates.

## [0.5.107.45] - 2026-10-20

### Added

- **Daily fit-checker sizes sync (`/api/cron/fit-dims`, 21:15 UTC).** Mat: "Assure-toi que les produits futurs vont avoir les dimensions." New imports already get `custom.lc_dims` at creation; this pass writes it for every product whose Aosom sizes are missing or changed (jobs queued before the feed carried units, other creation paths, feed corrections), only changed values, ≤ 500 per run, same page-size guard. Logic moved to `src/lib/fit-dims-sync.ts`; `scripts/backfill-fit-dims.mts` is now a thin operator wrapper. The one-time backfill ran on 2026-10-20: 3106 products written, 0 failed; a re-run finds 0 to write.
## [0.5.107.44] - 2026-10-20

### Added

- **"Bientôt" teasers that measure demand before paying for AI (Mat: "fais le code, ne l'active pas").** A "Voyez-le chez vous · Bientôt" pill sits on the main product photo and opens a sheet explaining the coming feature and asking "Est-ce que ça vous aiderait à choisir ?"; the Ameublo assistant gets a persistent "Décorer ma pièce à partir d'une photo · Bientôt" button. Unique-visitor funnel (view → click → yes/no → launch-notice email) per feature and entry point in `teaser_events` / `teaser_signups` (consent wording stored, one launch notice only), shown on the dashboard ("Fonctions « bientôt »"). Bots, headless renderers, the theme editor and visitors who refused analytics are not counted.
- **The two AI tools themselves, built but OFF.** `POST /api/visualiser` places the product in the shopper's room photo (Gemini 3.1 Flash Image) and `POST /api/decorateur` reads the room and lets the assistant pick live products; both answer 503 until settings `visualiser_enabled` / `decorateur_enabled` = "1". Own token pools (`visualiser`, `decorateur`, on the usage dashboard), atomic per-IP daily caps (3 / 5), product photos restricted to the product's own images, photos never stored.
## [0.5.107.43] - 2026-10-20

### Added

- **"Est-ce que ça va entrer chez moi ?" fit checker (product pages).** Every Aosom product can now carry its real assembled size and shipping-box sizes per variant, in cm, in the `custom.lc_dims` metafield (`src/lib/fit-dims.ts`). The feed's Length/Width/Height now name their unit ("47.80 in", "10.00 ft", "120.00 cm"); the raw strings are kept (`dimensionsRaw`) because the parsed numbers dropped it. New imports get the metafield at creation; `scripts/backfill-fit-dims.mts` fills existing products (dry-run by default). A product whose page states a different size gets nothing, so the checker never contradicts the page (audit: 1405 of 1459 pages agree). The theme snippet `lc-fit` (inside the first PDP question) compares the shopper's space and narrowest doorway with the product and its boxes, in inches or cm, with a top view to scale.
## [0.5.107.42] - 2026-10-19

### Changed

- **Roue de bienvenue — legal and clarity pass.** Email-marketing consent is now optional to play (CASL forbids making it a condition): without it nothing is sent to Klaviyo and the visitor keeps the code on screen and in the cart. The wheel closes on its printed end date, 31 janvier 2027 (`ROUE_ENDS_AT`, GET and POST answer as switched off afterwards). The theme snippet is redesigned so the wheel reads as a wheel of fortune at a glance, with one task per step and the short contest rules under the form.

## [0.5.107.41] - 2026-10-19

### Added

- **Roue de bienvenue — server side.** `POST /api/roue` (public, Origin allowlist, per-IP limits, kill switch `settings.roue_enabled="0"`) draws the prize on the server, keeps one spin per normalized email (table `wheel_spins`), creates a unique single-use Shopify code valid 72 h (fixed $ off a minimum subtotal, never more than 10 % of that minimum so the profit floor and the margin guard hold; combines with shipping only), records the email-marketing consent the visitor ticked in Klaviyo and fires the event "Roue gagnée" that drives the 3-email code flow. Prizes: 15 $ dès 150 $ (45 %), 25/250 (30 %), 40/400 (17 %), 60/600 (7 %), 100/1000 (1 %). Nothing on the storefront calls it until the theme snippet `lc-roue` is published.

## [0.5.107.40] - 2026-10-17

### Fixed

- **English links and video overlays no longer use furnishdirect.ca.** That domain is not registered (NXDOMAIN at the .ca registry), so every English link to it led nowhere: 56 Furnish posts published in the last 30 days carried one. The Ameublo caption generator, the "La semaine Ameublo" captions and the three video renderers (slideshow, remix, Top 5 countdown) now use `ameublodirect.ca/en`, the English locale of the same store. The 37 Furnish posts already in the publication queue were rewritten the same way in the database. The CORS allow-lists keep furnishdirect.ca for the day the domain is connected.

## [0.5.107.39] - 2026-10-16

### Added

- **Daily site health check ("Santé du site" in the dashboard Alertes panel).** `/api/cron/site-health` runs at 10:30 UTC and never writes to Shopify or Klaviyo. It opens every collection and page in both languages, 20 products a day in rotation and every internal link of the two homepages (about 270 pages, 30 s), and turns red on a broken page or link, a Liquid error, a page without a Google description or without exactly one H1. It also reads every live Klaviyo flow email and checks that each promo code in it is an active Shopify discount: on 2026-10-16 it caught the Welcome email still giving BIENVENUE10, expired since 2026-10-02. The summary lists the shoppers' real searches of the last 7 days that return no product (replayed against the store search) and a 7-day funnel from Klaviyo (checkouts started → orders, 25 → 12 on the first run); store visitors and add-to-cart clicks join it once `UMAMI_API_KEY` is set.

## [0.5.107.38] - 2026-10-16

### Changed

- **"Les plus demandés cette semaine" will include what our own customers buy.** The homepage list ranked products by how fast the supplier's stock drops (all resellers combined) and by price drops. It now also counts units sold on our store over the last 30 days, with a weight that grows with order volume: nothing below 5 paid orders, then up to 35 % of the score at 40 orders. It needs the Shopify read_orders permission on the app token; until that is granted the list ranks exactly as before.

## [0.5.107.37] - 2026-10-16

### Changed

- **Homepage customer videos are served from our own storage.** The "Déballé chez nos clients" reel used to play each video straight from the supplier's servers, which put the supplier's name in the page's network requests and would have left the reel blank if the supplier moved the files. The videos are now copied to our public Vercel Blob store (script `scripts/mirror-ugc-videos.mjs`, 55 copied on 2026-10-16) and the reel picks copied videos first; a video not copied yet still plays from its original address.
## [0.5.107.36] - 2026-10-16

### Fixed

- **Product SEO titles no longer stop mid-phrase.** The Google title of a product was "<name> | Livraison gratuite — Ameublo Direct"; the long suffix left about 28 characters for the name inside the 65-character budget, so 350 of 2,269 active products showed titles like "Tables de chevet avec | …" or "Bureau d'ordinateur 3 | …". New titles end with just the store name ("| Ameublo Direct", "| Furnish Direct" in English), which leaves 48 characters for the name, and a shortened name never ends on a word like "de", "avec", "pour", "with", a bare number or a dash ("2-en-1" stays whole). Titles written by the AI get the same treatment, and one whose name part dangles is rebuilt from the product title. Live products are repaired with `scripts/fix-seo-titles.mts` (dry run by default; `--apply` writes): the dry run of 2026-10-16 finds 912 titles to rewrite (306 cut mid-phrase, 654 shared word-for-word with another product, 3 under 12 characters).

## [0.5.107.35] - 2026-10-15

### Fixed

- **Product-page "Complétez la pièce" cards no longer show 0,00 $.** During the 2026-10-15 feed outage the block cached 145 suggestions with a price of 0, and every card used the Aosom catalogue price rather than the price shown on the product page. Cards (on product pages and in the shopping assistant) now carry the live Shopify price, a card with no real price is dropped, and the cache key is versioned so every old suggestion is recomputed and a cached card at 0 $ counts as a miss.

## [0.5.107.34] - 2026-10-15

### Changed

- **Clear pricing rules for new imports.** A product is now imported only when its Aosom price is known (>= 30 $), our cost is known (wholesale + delivery from the feed), and at the price the sell-price rule will give it (about 20 % margin, a dollar under the competitor) the margin on cost is at least 12 %; thinner products would not survive payment fees and the return cost. Among eligible products the more profitable ones come first. The product is created AT its rule price, not at the Aosom price to be raised a day later (pricing mode live). A feed that carries fewer than 1,000 costs does not block imports (the margin rules switch off). The auto-import cron detail now shows how many products were eligible and how many the rules left out.

## [0.5.107.33] - 2026-10-15

### Changed

- **Sell prices now aim for about 20 % margin on our cost.** The feed carries our cost since 2026-10-15 (wholesale price + delivery). Without a competitor price, a product is priced so that it earns 20 % on that cost (never below the last known Aosom price, at most +15 %, outdoor +7 %); with a competitor price the rule is unchanged (a dollar under them, they always win over the margin target). Simulation on 3,333 products: average margin 18.0 % -> 20.2 %, products under 10 % margin 128 -> 33, none above the competitor. Costs come from the feed at run time; if the feed is unreachable the tiered markup applies. Rollout is the usual 500 changes a day.

## [0.5.107.32] - 2026-10-15

### Fixed

- **The Aosom feed lost its public price column.** On 2026-10-15 the feed replaced `Price` by `2B Product Price` (the wholesale price, 25-40 % lower than the price Aosom publishes, written like "41.36 CAD"). The 06:00 sync read every price as 0, wrote 0 over every stored price and logged 8,017 fake price drops. Effects: the daily auto-import found no product with a price (0 candidates, it had 1,890 on 10-08), and the compare-at sync skipped variants as "drift". Rows with no feed price now keep the last known price (never the wholesale price: we must not display below what Aosom publishes), the feed price is parsed even when written with a currency, and the sync logs an alert when the feed has no public price. One-off repair: `scripts/repair-feed-zero-prices.mjs` (dry run by default) restores the 8,017 prices from the history rows.
- **Compare-at follows our own price.** The "Ancien prix" sync expected Shopify to show the Aosom price, so every marked-up variant looked like a drift and was skipped. It now expects the sell price and takes the reference from our own sell-price history (Aosom steps up to our first sell price, then ours), so a markup is never shown as a price the customer once paid.

## [0.5.107.31] - 2026-10-15

### Fixed

- **Sell-price fixes no longer queue behind new work.** The per-run cap (500) was filled by products with no sell price yet, so the corrections that restore a discount (a price above its discount cap) waited behind about 2,500 of them: the number of crossed prices stayed at 109 instead of coming back to 126. Plan order is now: under the Aosom floor, then decreases, then products with no price, then the largest raises.

## [0.5.107.30] - 2026-10-15

### Fixed

- **The markup cap also protects the crossed price actually shown on the storefront.** The cap added in 0.5.107.29 only saw discounts that satisfy the compare-at reference rule (held 14+ days in the last 90). Older crossed prices set by the previous writer do not always, so on the first live run the number of variants showing a crossed price went from 126 to 109. The sell-price sync now also reads the live crossed price of every variant and keeps the price at least 10 % under it (`discountCap`); a price already above the cap is lowered at once. An incomplete Shopify listing aborts the run (no change). The live listing is imported lazily to avoid an import cycle with the Shopify client.

## [0.5.107.29] - 2026-10-15

### Fixed

- **The markup no longer eats a real discount.** A product with a real reference price (a 10 %+ drop it really made, see compare-at.ts) now has its sell price capped so it stays at least 10 % under that reference. Seen on the first live run: the 2 first products raised by the rule fell under 10 % and left the Liquidation collection. A price already raised above the cap is lowered at once; the Aosom floor still wins. `loadCompareAtSources` moved to `price-history-db.ts` (shared by the compare-at and sell-price syncs, and it avoids an import cycle with the Shopify client).

## [0.5.107.28] - 2026-10-15

### Added

- **Sell-price rule wired in (off by default).** `products.sell_price` (new column) holds our computed selling price per SKU; new daily cron `/api/cron/sell-price-sync` (08:15 UTC) fills it from `sell-price-rule.ts` (never below Aosom, a dollar under the competitor, tiers 7/7/6/5/3 % otherwise). Controlled by `settings.pricing_mode` = off | dry | live (default off) and `pricing_max_changes_per_run` (default 500, rolls a large change out over several days). `pricing.ts#effectiveSellPrice` is the single reader: the stored price when sane (>= the Aosom price, <= 1.5x), else the Aosom price, so with the mode off every path behaves exactly as before. Read by the Phase 1 and Phase 2 diff (`computeDiffs` takes the map), the post-sync sample, the hourly `price-reconcile` (it used to expect the plain Aosom price and would have reverted any markup) and product creation. Stability: a lower price is followed at once, a higher one only for a gain of at least max(2 $, 2 %). New tables `competitor_prices` (cached snapshot, refetched after 20 h, a stale one is kept up to 7 days) and `sell_price_history` (our own price history, for the compare-at sync once the markup is live).

### Changed

- **`updateShopifyVariantPrice` no longer clears the crossed price on a price increase or a small step.** It only sets it for a drop of 10 % or more and otherwise leaves it alone, so the markup rollout cannot wipe a real discount. Invalid crossed prices are cleared by the compare-at sync. Two tests updated accordingly.

## [0.5.107.27] - 2026-10-14

### Added

- **Compare-at ("Ancien prix") sync.** New daily cron `/api/cron/compare-at-sync` (10:30 UTC) derives the struck-through price from `price_history` instead of from the last price write: shown when the current price is 10 % or more below the highest price the product held for 14+ days within the last 90 days, cleared when it stops being true, never overwriting an already-valid one. Fixes the two ways a real drop went unshown: a slide in small steps (each step under 10 %, 35 of 67 missing cases) and a price re-written later or a path that never set it (32 of 67). Controlled by `settings.compare_at_mode` = off | dry | live (default off). Dry run on 2026-10-14: 3,994 variants read, 68 to add (median 12 %, p90 19 %), 1 invalid to clear (8 % discount), 83 already valid kept. `fetchShopifyVariantsPage` now also returns `compareAtPrice`; new `setVariantCompareAt` writes only that field. Limit: `price_history` is the Aosom price history, which equals ours while the sell-price markup is off.

## [0.5.107.26] - 2026-10-14

### Added

- **Sell-price rule (not wired yet, no price changes).** `sell-price-rule.ts`: never below Aosom, a dollar under the competitor's public price (capped at +15 % over Aosom), tiered markup (7/7/6/5/3 % under 100 / 200 / 400 / 800 / above, none on patio/outdoor) when no competitor price exists, prices end .99. `competitor-prices.ts` reads their public catalogue and returns nothing rather than a partial map. `scripts/pricing-dry-run.mts` simulates the rule over every Shopify-linked product (read-only). Dry run on 2026-10-14: 3,975 products, 76 % repriced, median +5.7 %, weighted +4.9 %, strictly cheaper than the competitor on 1,944 of 2,391 comparable products, margin 14.4 % to 19.2 % (cost = feed B2B price + shipping).

## [0.5.107.25] - 2026-10-14

### Fixed

- **Auto-import no longer paused itself every day after ~10 products.** The safety pause (40% held) was judged over only 10 products, so 6 published + 4 held tripped it on 2026-10-09..14 and the cron imported ~6/day instead of 100. Three changes: the pause now needs a sample of 30; products held only because their supplier photos are unusable (`gallery_too_few_clean_photos`, `no_clean_primary_photo`) stay parked for review but no longer feed the pause rule (counted apart in `photoHeld`; vision-model failures still pause); and the photo check no longer treats a brand printed on the product itself (PawHut, Soozier, HOMCOM…) as a supplier logo. Only a logo or name added over the photo, or "Aosom" anywhere, drops a photo. Checked on the 3 products held on 2026-10-14: before, 1 to 4 photos kept; after, 7 of 7.

## [0.5.107.24] - 2026-10-10

### Fixed

- **Meta carousel / extra images no longer ship unverified photos.** The feed guard only removed images the classifier had flagged bad, so every never-classified photo went out as an
  additional image: 2,048 secondary images were live, and a 300-image check found 67 % of them carried text, dimension drawings or marketing overlays (the already-classified ones: 0 %).
  Additional images (`additional_image_link`, i.e. what the Meta dynamic-ads carousel cycles through, plus Google/Pinterest extras) now require a positive "compliant" verdict (fail-closed).
  If the hero image was never verified and a verified one exists, that one becomes the hero. A classifier lookup failure withholds extras and still ships the hero.
- **Daily gallery classification.** New `gallery-classification.ts`, run in the daily sync after the pos-1 guard: judges (Gemini, same strict no-text/no-dimensions prompt) every never-classified
  photo of every active, published product, capped at 600 calls and 150 s per run, so a new product's secondary photos either reach the carousel or are flagged and dropped.
  Backlog of ~2,200 photos classified by hand with `scripts/classify-gallery-images.mts` (catalogue now 100 % judged).

## [0.5.107.23] - 2026-10-08

### Added

- **Bing URL submission.** Bing knew ~50 of 3,000+ pages and ChatGPT / Copilot search lean on its index. New daily cron `/api/cron/bing-submit` (11:00 UTC) reads the storefront
  sitemaps and sends the URLs Bing has not seen, or that changed since (sitemap `lastmod`), through the Webmaster URL Submission API, newest first, within the daily
  quota Bing reports (100/day on a new site, so the backlog drains over a few weeks). Sent URLs are tracked in `bing_submitted`. Needs `BING_WEBMASTER_API_KEY`; without it the run is a no-op.

## [0.5.107.22] - 2026-10-08

### Changed

- **Auto-import judge: tolerance for rounding.** The layer 2 judge prompt now ignores unit-conversion differences caused only by rounding (under 1 cm, 0.5 kg or 2 %), plain
  rephrasings and filler adjectives, and only reports what changes what the customer believes they are buying. Real inventions, wrong titles and wrong products are still held.

## [0.5.107.21] - 2026-10-08

### Fixed

- **Auto-import: false positive on "30 kg (66 lb)".** Layer 1's `english_units_in_french_copy` rule rejected the house style (metric value followed by its imperial
  equivalent in parentheses), so 4 of the first 5 live products went to review and the failure-rate pause stopped the day. Imperial equivalents right after a metric
  value are now ignored by that rule; a bare "71 inches" or "66 lb" is still flagged.

## [0.5.107.20] - 2026-10-08

### Added

- **Search Console health check.** After each good `/api/cron/gsc-sync`, `checkGscHealth` flags what a 200 from Google cannot: the property still has no data
  4 days after the first successful connection, or the newest imported day is more than 4 days behind. The run is then recorded as an `error` in `cron_runs`
  (dashboard "Résumé du jour"); "no data yet" inside the 4-day grace window is reported as pending, not an error. The result is stored in `gsc_health_last`
  and shown as a banner on the SEO page.

## [0.5.107.19] - 2026-10-08

### Added

- **Google Search Console connection.** Service-account auth (RS256 JWT via node:crypto, read-only scope, no OAuth refresh token to expire) in `src/lib/gsc-client.ts`;
  daily import into `gsc_page_daily` / `gsc_query_daily` (`src/lib/gsc-sync.ts`, cron `/api/cron/gsc-sync` 12:30 UTC, `?backfill=N` up to 480 days); new **SEO (Google)** page
  with clicks, impressions, CTR and position vs the previous period, by section (guides, blog, products, collections), top pages and queries, and blog/guide pages seen but never clicked.
  Needs `GSC_SERVICE_ACCOUNT_JSON` + `GSC_SITE_URL`; until set, the cron is a no-op and the page shows setup steps.

## [0.5.107.18] - 2026-10-08

### Added

- **Blog quality control** (`src/lib/blog-quality.ts`), the review blogs never had — guides get a fact check and a human, blogs only got one generic 0-100 score that
  let "Chez Aosom Canada", price ranges and invented statistics ("selon Statistique Canada, près d'un travailleur sur trois…") onto the live site.
  The auto-publish gate now runs, after the score and before the season/cap checks: (1) deterministic rules — supplier/internal names (incl. "Aosom"), prices and SKUs,
  bare percentages and unsourced "studies show" claims, 3–10 H2, 550–2,500 words, no H1 in the body, no inline scripts (FAQ JSON-LD allowed), links only to our domains
  and Unsplash photo credits, language, title and meta length, near-duplicate title; then (2) a claims check by the strong model that lists every contestable statement
  and fails on statistics, studies, health/safety, legal, price and guarantee claims (fail-closed). A failing article stays a Shopify draft with the reasons in
  `publishReason`; it is never auto-published. The generator prompt now forbids price ranges, statistics/studies and external links, and its one corrective retry
  names any forbidden content it finds. The judge prompt no longer calls the store "Aosom Canada".
- `scripts/blog-quality-audit.mts` — audit (default, read-only) and repair (`--apply`) of the editorial blogs already online: store-name swap, H1 demotion and a minimal
  model rewrite for prices/percentages/study claims, accepted only if it re-passes the rules and keeps ≥ 90 % of the words; structurally poor articles are
  unpublished (never deleted). Full article bodies are saved to `scripts/blog-reports/` (git-ignored) before any write.

## [0.5.107.17] - 2026-10-08

### Added

- **"Automatisations" page** (`/automations`, admin only, sidebar → Admin): one place to stop — and watch — everything that runs by itself, with a per-job switch and
  a "Tout arrêter / Tout reprendre" button. Every switch is a `settings` row read on the next cron tick, so a pause is immediate and nothing queued is deleted.
  - **Importation automatique**: mode selector (Arrêté / Simulation / Pilote / En direct) + stop/resume (resume restores the previous mode), today's imports vs cap,
    toys, products "à revoir" and errors over 24 h with the reasons, tokens used on the `import` pool, last cron run.
  - **Publications automatiques** (`publisher_paused`): while paused the publisher cron drains nothing (rows stay `pending`, logged as "EN PAUSE" in `cron_runs`), the
    price-drop autopost (`maybeAutopostPriceDrop`) does not publish and the blog cron still generates its articles but does not flip them live. Shows pending, overdue,
    failed (3 d), next slot and last publication. The 06:15 publish check skips (and reports "en pause (voulu)") instead of raising a false alarm.
  - **La semaine Ameublo**: the existing `semaine_enabled` kill switch, with the number of queued photos and its last run.
- `GET /api/automations` (status) and `POST /api/automations` `{ key: auto_import|publisher|semaine|all, enabled, mode? }` — session + admin required, last change recorded
  in `settings.automation_last_change`. The manual `POST /api/cron/publisher` trigger is unchanged (an operator action).

## [0.5.107.16] - 2026-10-08

### Added

- **Automatic daily catalogue import** (`src/lib/auto-import/`, cron `/api/cron/auto-import`, every 10 min 07:00–20:50 UTC). **Ships OFF**:
  `settings.auto_import_mode` = `off` (default) | `dry` (records the plan, writes nothing) | `pilot` (≤10 DRAFTS tagged `auto-import-pilot`, for review)
  | `live`. `settings.auto_import_daily_cap` (default 100). Imports are paced across the window (a tick takes ≤3 groups), counters live in
  `settings.auto_import_state` (Montréal day), a lock prevents overlapping ticks, and a feed with < 6,000 SKUs is refused.
  Selection (`policy.ts`): every new arrival first, then toys up to 60/day, then Maison 35 / Animaux 28 / Sports 18 / Bureau 10 / autres 9 %;
  only groups with a variant ≥ 10 in stock, ≥ 3 photos, price ≥ 30 $; patio only if a winter/Christmas item; Christmas and winter items first in season;
  licensed third-party names (Mercedes-Benz, Disney, LEGO…) are left for a human.
- **Three verification layers** (`verify.ts`), all passed before a product is visible: (1) deterministic rules on the copy — required fields, template leftovers,
  English units, prices, unsafe/unbalanced HTML, supplier brands, and every measurement in the copy must be explainable by the supplier data (unit-converted);
  (2) an independent judge model re-reads the copy against the supplier data (fail-closed, and must also find the French title sensible) and a vision model examines
  the first 6 gallery photos in one call: photos with a supplier logo, watermark or no product are DROPPED, then the position-1 photo is chosen — a clean lifestyle
  scene when one exists, otherwise the first photo without burned-in text — and the corrected order is saved before anything is created (fails only if < 3 usable
  photos remain); titles are checked deterministically (no store/supplier/third-party/company-like name, no repeated words, not truncated or malformed, 25–110 chars);
  colour swatches must be able to change the photo (every colour owns a photo in the gallery, not all the same one) and, after creation, every colour variant must
  carry its own image id on Shopify; (3) the product is created as a DRAFT, what Shopify stored is compared with what was meant (variants, price ≥ supplier, inventory
  not tracked, images), it is activated, and the public page is fetched (title, price, image, no supplier name). Any failure parks the job as `needs_review` with the reasons
  and, after creation, unpublishes + tags the product.
- **Dedicated `import` LLM pool** (`LLM_IMPORT_DAILY_BUDGET`, default 3,000,000 tokens/day) with `withBudgetPool()`, so the automatic import can no longer exhaust the shared
  `batch` pool (the 2026-10-07 incident: every manual import failed with an opaque "Content generation failed") and vice versa. Shown on the usage dashboard.
- `importToShopify(jobId, overrides, { status })` can create a product as a draft; `fetchShopifyProductSummary()` reads back what Shopify stored.

## [0.5.107.15] - 2026-10-07

### Added

- **Mascot guard.** The Ameublo mascot (sofa with a witch hat) is off the air: every Ameublo Studio render burns it into the frame except the
  faceless real-footage `emotion` style. `approvalBlocker` now refuses those videos even with `force`, and `publishQueueItem` throws
  `mascot_blocked` instead of posting one that got into the queue anyway (a mascot Reel went out on the 06:00 slot the morning after the decision).
  `MASCOT_VIDEOS_ALLOWED` in `mascot-guard.ts` is the single switch, changed only through a reviewed PR; a row can opt out with `metadata.mascotFree`.
- **06:15 publish check** (`/api/cron/publish-check`, registered at 10:15 and 11:15 UTC like the morning report, only the run where Montréal reads 06:xx executes).
  Read-only: flags every slot due in the last 3 hours that is still `pending` / `publishing` / `failed`, and any scheduled mascot row. A problem is
  recorded as an `error` run in `cron_runs` (dashboard "Résumé du jour", MCP `recent_cron_runs`), kept in `settings.publish_check_last`, and sent as a
  best-effort Klaviyo "Alerte publication" event. Klaviyo delivery to the owner is not reliable (see 0.5.107.14), so `cron_runs` is the source of truth.

## [0.5.107.14] - 2026-10-07

### Added

- **The morning report no longer depends on Klaviyo to be reachable.** The 06:00 job now stores the finished report in `settings.morning_report_last`
  (date, subject, plain text, unavailable sections, build time) BEFORE it tries the email, so a silent or failing email never makes the report vanish.
  Klaviyo had accepted the event every day since Sep 26 while no email ever reached the inbox (flow live, 0 recipients, profile never subscribed), so
  "sent" proved nothing.
- **New MCP tool `morning_report`** (scope `read`, one SELECT on that settings key, no Meta call): returns the latest report as plain text with its date,
  age in hours and any unavailable section. Ask Claude for "le rapport du matin" from claude.ai / desktop / mobile, or let a scheduled agent fetch it and
  deliver it anywhere. Reconnect the AMEUBLO connector once for the new tool to appear.

## [0.5.107.13] - 2026-10-07

### Fixed

- **Instagram photo / carousel posts were published without waiting for Instagram to say the image was ready**, and the Facebook+Instagram
  publish only logged an Instagram failure to the console (the item stayed "published"). Over the last 9 days 22 of 40 photo posts never appeared
  on the Ameublo Instagram account (all images are square 2000x2000, so the format is not the cause) and nobody could see why. Now: the photo,
  each carousel child and the carousel itself are polled until FINISHED (an ERROR status is reported with Instagram's own reason; 30 s limit),
  `media_publish` is retried up to 3 times when Meta says the media is not ready yet (never on a permission or policy refusal), and a post that went
  out on one channel only keeps its reason in `publication_queue.error` and raises a "Publication partielle" notification
  (`queue-partial-error.ts`). The real cause, if it is not readiness, will now be readable from the next failures.

## [0.5.107.12] - 2026-10-07

### Added

- **Photo posts are now measured and tagged.** Every storefront link in a photo / album post (`content_type=social`) is UTM-tagged at publish
  time, like the Reels: `utm_source=facebook|instagram&utm_medium=photo&utm_campaign=<La semaine Ameublo format, else "social">&utm_content=q<queue id>`
  (only ameublodirect.ca / furnishdirect.ca links; an already-tagged link is left alone), so Umami can tell which post brought a visit.
- A daily cron, `/api/cron/photo-insights` (09:35 UTC, after reel-insights and before the 06:00 Montreal report), reads each photo post's
  views, reach, reactions, comments and shares (Facebook) and views / reach / likes / saves (Instagram) for the last 14 days into
  `photo_insights` (created lazily; one snapshot per post per platform per day). A retired Meta metric never costs the snapshot; the post's own
  counters carry the engagement. Instagram insights need the `instagram_manage_insights` permission: a refusal is noted once per run, not
  counted as a failure on every post.
- Morning report: new **"Résultats des photos (Facebook)"** section — totals, Instagram views when readable, and the best La semaine Ameublo
  format (only photos older than 48 h are compared, at least 5 per format).

### Fixed

- A single-platform photo post (every Furnish Direct one) never returned its Facebook post id to the publisher, so nothing could be measured for it;
  it now goes through the same path as a Reel and the id is recorded.

## [0.5.107.11] - 2026-10-07

### Added

- **"La semaine Ameublo": fully automated photo posts, 2 a day per brand (Facebook + Instagram), off by default.** Two crons,
  `/api/cron/semaine?slot=morning` (13:00 UTC, for the 10:00 Toronto slot) and `?slot=afternoon` (18:00 UTC, for 15:00), build one
  post each and put it in `publication_queue` (the existing publisher posts it, with its retries and failed-item alert). Morning =
  a format per weekday: new arrivals (Mon), price drops (Tue), a complete room (Wed), A or B (Thu), most popular (Fri), a measuring
  tip (Sat), a favourite (Sun); afternoon = one featured product with its link. Multi-product posts go out as a Facebook album /
  Instagram carousel of the raw Shopify photos (no renderer; the shelved carousel module stays shelved).
- **Every number a customer sees is written by code from live data, never by the model.** Each product must pass a live gate
  (Shopify active, in stock, real storefront price, a verified lifestyle photo; new arrivals and price drops may use the clean
  primary photo, since fresh imports are never verified yet). The model writes only the hook: price, rabais (only a real Shopify
  compare-at of 10 % or more), link, free shipping and hashtags are appended by code. The text is validated (no price, link or
  hashtag, no invented number, no delivery talk, no fake urgency, no supplier name, right language, ends with a question) and
  re-read by a judge call; two rejected tries re-pick other products, then fall back to another format, then the slot is skipped
  with a notification. Out-of-season products (patio, sandbox, pool…) are excluded from October to April; SKUs rest for 21 days.
- **Kill switch:** the setting `semaine_enabled` must be `"1"` (anything else queues nothing). `?dryRun=1` previews a post without
  queueing or writing anything (also `scripts/semaine-preview.mts`). One row per day and slot in `semaine_posts` (created lazily)
  makes the cron idempotent and holds the history used for the cooldown and, later, for measurement.

## [0.5.107.10] - 2026-10-06

### Added

- **Reel measurement.** The publisher now records which Facebook / Instagram post each published row became
  (`queue_post_ids`, best-effort: a failure to record never fails a live post). A daily cron, `/api/cron/reel-insights` (09:30 UTC,
  before the morning report), reads each Reel's plays, watch time and social actions from the Graph API (page token we already
  hold, no new permission) into `reel_insights`, one snapshot per Reel per day. A Meta metric that gets retired never costs the
  whole snapshot. Studio Ameublo has a new **Résultats** tab (`GET /api/ameublo/insights`): by kind of video, page and time slot,
  with the sample size beside every number; **only Reels older than 48 h are compared** (a young Reel has not collected what an old
  one has) and groups under 5 Reels are flagged. The morning report gets a "Résultats des Reels" section.
- **UTM tags on every storefront link in a Reel caption**, applied at publish time (so videos approved long ago are tagged and the
  stored caption stays clean): `utm_source=facebook|instagram&utm_medium=reel&utm_campaign=<style>&utm_content=v<studio id>|q<queue id>`.
  Only ameublodirect.ca / furnishdirect.ca links; an already-tagged link is left alone. Umami can now tell which video brought a visit.
- Morning report: **"Publications en échec"** alert — failed queue rows due in the last 3 days or still ahead (16 batch Reels sat
  `failed` for weeks without anyone knowing).
- Studio: the Hormozi styles (aventure, budget, vote, mesure) and batch types (assembly, demand_gen_ext…) show their names instead of the raw key.
- Scripts: `backfill-reel-post-ids.mts` (attach Facebook ids to Reels published before this change, by publication time — dry run by
  default) and `requeue-failed-batch-reels.mts` (see below).

### Fixed

- **Batch Reels (assembly / demand_gen_ext) went out with NO link.** Their caption prompt says "le lien est sous la vidéo", but a Reel
  has no link field (`link` is only used for text-only Facebook posts). The product page is now appended to the caption.
- **16 batch Reels were stuck `failed`** ("payload.caption is required", the bug fixed on 2026-10-01): they had failed on their original
  slots and were later re-timed without being reset to `pending`. `requeue-failed-batch-reels.mts` puts back the ones that are safe
  (video reachable, Shopify product active, no stale seasonal content, no price burned in the title); 13 were re-queued, 3 Halloween ones
  scheduled after Halloween are left for a human decision.

## [0.5.107.8] - 2026-10-05

### Added

- **Pinterest: OAuth with automatic token refresh** (`src/lib/pinterest-auth.ts`). Authorize URL, code exchange, refresh
  (continuous refresh: 30-day access token, 60-day refresh token renewed on every use), a token store in the `settings`
  table (sandbox and production under separate keys) and `resolvePinterestCredentials()`. Concurrent callers share one
  refresh. Errors never echo the app secret, the code or a token.
- **Pinterest: video Pins** (`PinterestClient.createVideoPin`): register media, upload the MP4 to the pre-signed URL, wait for
  Pinterest to process it, create the Pin (cover image required, 100 MB cap, bounded polling). `studioVideoToPin()` turns a
  Studio Ameublo video into a Pin that links to the product page (FR `ameublodirect.ca`, EN `furnishdirect.ca`) and refuses,
  with a reason, a video that has no product page or cover.
- **Pinterest sandbox**: `PINTEREST_ENV=sandbox` / `credentials.sandbox` points the client at `api-sandbox.pinterest.com`
  (what an app on Trial access can use).
- Scripts: `scripts/pinterest-oauth.mts` (url / exchange / whoami / refresh) and `scripts/pinterest-video-pin.mts` (dry run by
  default; `--apply [--sandbox]`). `docs/PINTEREST-SETUP.md` rewritten: access tiers, env vars, the Trial → Standard
  screen-recording checklist and the remaining gaps.

Ships **dormant**: nothing in `src/app` imports it and the publisher queue is untouched (adding a `pinterest` platform needs a
`publication_queue` table rebuild, deferred until the app is approved).

## [0.5.107.7] - 2026-10-05

### Added

- **Studio Ameublo: "Plan de la semaine".** New tab that proposes the next 7 days of Reels from the
  videos nobody approved yet (3 per page per day: 07:45 / 12:15 / 19:45 FR, EN +5 min, plus a 06:00
  slot reserved for the seasonal campaign while it runs). Remove what you do not want (it is replaced
  by the next video in stock), then "Approuver la semaine" books every entry on its exact slot.
  `GET/POST /api/ameublo/week-plan` (admin-only; the POST only accepts grid slots) and
  `approveAmeubloVideoAt` (same blockers and price guard as the normal approval; a taken slot is
  reported, never shifted). Planner: `src/lib/ameublo-week-plan.ts` (pure, unit-tested).

- **Morning report: "Réserve de Reels (Studio)".** Per page (Ameublo FR / Furnish EN): days of approved Reels still
  ahead, how many are scheduled and how many are ready to approve. Under 7 days it turns red, flags the subject
  ("🟠 réserve de Reels basse") and points to "Plan de la semaine" — approval is manual, so the queue used to run
  dry silently. `countReelsStock()` (read-only) + `reelsRunwayDays()`.

### Changed

- **Publisher cron: hourly → every 5 minutes** (`vercel.json`). Slots went out at the next full hour
  (07:45 → 08:00, an EN 06:05 → 07:00); they now go out within 5 minutes of their time. Overlapping
  runs stay safe (atomic claim + the stranded-row reaper); `cron_runs` gets ~288 rows/day (pruned at 30 days).
- Studio Ameublo header text now states the real grid.

## [0.5.107.6] - 2026-10-04

### Added

- **Catalog page: "Importés" filter.** Mirrors the existing "Non importés" toggle — filters
  to products that already have a `shopify_product_id` (`imported` param on
  `GET /api/catalog`, `buildCatalogWhere`'s new `imported` condition). The two toggles are
  mutually exclusive in the UI (selecting one clears the other) so they can't silently
  cancel each other into zero results.

## [0.5.107.5] - 2026-10-04

**Studio Ameublo: Halloween series + category / sub-category filters.** 59 Halloween videos (FR + EN, QA-passed, none approved) are in the Studio as "Nouveau", series "Halloween 2026". The Studio can now be filtered by what is on screen.

### Added

- `--pool halloween` in `scripts/ameublo-batch.mts`: curated FR/EN on-screen titles, FR/EN subject-match guard, no-break-space glue so "PI"/"FT"/"CM" never wraps alone. Halloween tips, product family and VALUE copy (inflatables, animated, hanging) in the scenes/copy/i18n modules.
- Category chips (Halloween, Animaux, Salon, Cuisine, Chambre, Bureau, Rangement, ...) with counts, and a sub-category row (Gonflables / Animés / Suspendus, Chats / Chiens, Tabourets de bar, ...). Derived from the catalogue `product_type` of the SKUs on screen (`src/lib/ameublo-categories.ts`), never from the `campaign` tag (417 of 493 videos carry "maison-2026" whatever they show). Multi-product videos take the most common category.
- `GET /api/ameublo/videos` annotates each video with `category`, `category_label`, `sub_category`; `productTypesBySku` in `database.ts`.

### Changed

- Picking a category clears the series filter (the auto "latest series" filter would otherwise hide the other themes); category counts ignore the series filter.

## [0.5.107.4] - 2026-10-04

**Studio Ameublo: clear feedback after "Approuver et planifier".** Nothing showed that the click had worked and the button stayed clickable. The success banner sat at the top of the page (out of view while scrolling the grid), the busy lock was released before the list reload finished (so the card stayed a clickable "Nouveau" during the reload), and the card then simply disappeared from the default "Nouveau" filter.

### Fixed

- The card switches immediately to "Planifié · date" with the "Retirer de l'horaire" button, and stays visible under the current filter until the filters change.
- The confirmation/error banner is sticky at the top of the viewport.
- Button reads "Planification…" while busy; a second click is ignored (ref guard) instead of racing the first.
- Same treatment for "Retirer de l'horaire".

## [0.5.107.3] - 2026-10-04

**Studio Ameublo: generator quality pass.** A QA review of the v2 series flagged 63 of 119 videos (ambiguous title, wrong room, people in a photo, non-comparable pairs). The generator now refuses those cases at planning time, and the flagged rows get their own "Écartée (QA)" status instead of sitting in the default view.

### Changed

- Titles: `cleanTitle` cuts only at a clause boundary, keeps "lot de N", capitalises, refuses leftover English/French words, and returns nothing rather than a half-sentence. Titles that name a colour are skipped (the group photo may show another one).
- Photos: vitrine and "devine le prix" use the white-background shot plus the human-validated lifestyle photo (Shopify tag `lifestyle-verified`); the unreliable per-photo classifier note is no longer trusted for extra photos.
- A/B and Top 3 choose a comparable combination (same class, same unit, honest price spread) from a per-category pool instead of burning products on failed tries; more classes (wall, filing, corner, L-shaped, rolling).
- "La pièce en 4 articles": room-specific bans and four distinct roles per room (no islands or pantries in a dining nook, no second storage unit in an office or bedroom).
- Tips: armchairs, recliners and pet sofas get their own advice instead of the sofa one. New `bain` family. Vitrine caption no longer says "Elle va bien dans ton salon".
- `ameublo-batch.mts`: `--need`, `--skip-series`, `--preview` staging and `--release` (uploads only videos that passed the visual review, marked `qa_verdict='pass'`).

### Added

- Studio status "Écartée (QA)" for rows with a `fail` / `review` verdict. `tests/ameublo-title.test.ts`.

## [0.5.107.2] - 2026-10-04

**Studio Ameublo: 4 Reels a day per page (was 2).** The mascot content is free to render, so the grid is widened. Nothing is published until the operator approves videos.

### Changed

- `DEFAULT_AMEUBLO_SCHEDULE`: 8 slots a day (07:45, 09:45, 12:15, 14:30, 16:15, 18:30, 20:15, 21:45), cap 8. French (Ameublo Direct) takes the 1st/3rd/5th/7th, English (Furnish Direct) the 2nd/4th/6th/8th, so each page gets 4 a day on distinct hourly publisher runs. No `ameublo_schedule` setting is stored in prod, so the default applies on deploy.
- `parseAmeubloSchedule` accepts a `max_per_day` up to 12 (the shared normalizer capped every grid at 5).

## [0.5.107.1] - 2026-10-04

**Studio Ameublo: remove the music picker and open on the latest series.** The music is chosen and used, so the "Choisis tes musiques" list is dead weight.

### Removed

- The "🎵 Choisis tes musiques" section of `/ameublo`, its `GET`/`PATCH /api/ameublo/music` route, `ameublo-music-catalog.ts` and its test. The six picks stay hard-coded in `scripts/ameublo-batch.mts`; the `ameublo_music_picks` setting is no longer read.

### Changed

- `/ameublo` opens filtered on the most recent series, so the 217 older renders (Série 1 and the previous batch, old music) no longer crowd the page. They stay reachable through the "Série" filter.

## [0.5.107.0] - 2026-10-04

**Studio Ameublo: bilingual video series (FR Ameublo / EN Furni), approval and auto-scheduling.** Mat disliked the "constance" series and asked for a fresh set in every style, in both languages, built from his music picks, that he can approve in one click and that schedules itself.

### Added

- **Seven free (sharp + ffmpeg, no AI) styles**, each generated in French for Ameublo Direct and in English for Furnish Direct (mascot "Furni"): vitrine, astuce, devine le prix, tu prends lequel, top 3, la pièce en 4 articles, réaction (UGC clip).
  - `scripts/ameublo-batch.mts` plans and renders a resumable series (`--plan`, then `--render`), one contact sheet per video for review.
  - Music comes only from Mat's picks (5, 30, 59, 60, 75; 49 is reserved for Noël).
  - Essential text, prices and CTA stay out of the bottom third (Meta Reels safe zone); titles are cut at a word boundary with no dangling connector (`tidyTitle`).
- **One-click approval** (`src/lib/ameublo-approval.ts`): approving a Studio video enqueues it in `publication_queue` on the next free slot of its language's share of the mascot grid (FR 07:45 and 18:30, EN 12:15 and 20:45, America/Toronto, max 4 per day). The hourly publisher does the rest. The price guard runs at approval and at publish time. Approval is only ever an operator action.
- **Captions** per language (`ameublo-caption.ts`) and **language layer** (`ameublo-i18n.ts`): CAD formats (`84,99 $` vs `$84.99`), English titles stripped of supplier names.
- **Reviewer verdicts** (`qa_verdict` / `qa_notes` columns) shown in `/ameublo`, recorded with `scripts/ameublo-qa-apply.mts` (dry-run unless `--apply`). The page groups videos by style and language.

### Fixed

- `rerender-stale-sequential-ads.mts` no longer touches Studio videos.

## [0.5.106.0] - 2026-10-04

**Studio Ameublo: Série 2 of music** (Mat picked #5, #30 and #49 and asked for more of the same family, but upbeat and joyful, plus some electro or soft hip-hop).

### Added

- 65 more royalty-free tracks in `/ameublo` (numbers 55–119) in five new "Série 2" groups: chillhop / jazz enjoué, house / nu-disco joyeux, Noël enjoué, électro joyeux, hip-hop doux.
  - Same licences as Série 1 (Pixabay Content License, Mixkit Free License). Pixabay tracks badged "Content ID Registered" or "AI generated" are excluded (checked 2026-10-03).
  - ⭐ marks eight new favourites. Each description ends with the track's duration.
  - Moods come from the sites' titles and tags, not from listening, so a listen is still needed.
- Mat's earlier ❤️ picks (5, 30, 49) are kept.

## [0.5.105.1] - 2026-10-04

A batch of newly-imported outdoor storage boxes came out with no physical dimensions in the
description at all, and inconsistent capacity units (litres, gallons, or both mixed together)
— a shopper has no reliable way to judge the size from text alone. Root cause: the content
generator never looked at `product.dimensions` (real L×W×H data Aosom provides), and nothing
constrained the capacity unit.

### Fixed

- **Dimensions now reach the prompt and are enforced in the copy** (`content-generator.ts`).
  `inferDimensionsCm` converts the primary variant's dimensions to cm — Aosom's feed is NOT
  unit-consistent row to row (some rows report inches, others already cm, no unit column),
  so this uses a calibrated heuristic (max axis >120 ⇒ already cm, else inches × 2.54),
  validated against 5 real catalog rows including 3 cross-checked against their own stated
  gallon capacity. When dimensions are available, `collectCopyIssues` now requires BOTH
  descriptions to actually state them — missing dimensions trigger the existing one-shot
  same-tier corrective retry (same mechanism already used for missing accents/tags).
- **Capacity is litres-only.** The system prompt now forbids "gallon"/"gal" anywhere in the
  output (convert at 1 US gal = 3.785 L), and `collectCopyIssues` flags any leftover mention
  the same way.
- When no dimensions are available from the supplier, the model is explicitly told not to
  invent or estimate them.

Only affects content generated from here on — the storage-box batch imported 2026-10-03 (the
one that surfaced this) still needs its 6 listings regenerated by hand if that's wanted.

## [0.5.105.0] - 2026-10-03

**Studio Ameublo: pick the background music** (Mat: the stock tracks sound "trop commercial BS"; "mets ça dans Aosom-sync… une façon simple et rapide pour moi de te dire ceux que j'aime").

### Added

- "🎵 Choisis tes musiques" at the top of `/ameublo`: 54 royalty-free tracks in 7 mood groups (lo-fi, jazz/bossa, funk 70s, nu-disco, playful pizzicato/marimba, acoustic/autumn, Noël).
  - Each track plays inline.
  - ❤️ saves a pick at once, and a free-text comment saves when the field loses focus.
  - ⭐ marks Claude's ten favourites; ⚠ flags over-used tracks or AI-heavy artists.
- `ameublo-music-catalog.ts` holds the candidates; `GET`/`PATCH /api/ameublo/music` reads and writes the picks in the `ameublo_music_picks` setting.
- Licensing: Pixabay Content License or Mixkit Free License only. Both are free for paid ads with no attribution. Tracks badged "Content ID Registered" or "AI generated" are excluded.

### Changed

- CSP `media-src` now allows `cdn.pixabay.com` and `assets.mixkit.co`, so the previews can play.

## [0.5.104.1] - 2026-10-03

Dashboard sidebar was a single flat list of 19 links with no grouping — regrouped into 4
labeled sections, and 7 of those links collapsed into 2 (video pages) without losing any
page.

### Changed

- **Sidebar grouped into Catalogue / Vidéo / Contenu / Admin** (`components/sidebar.tsx`),
  each with a small uppercase section label. 19 flat links → ~13 visible rows.
- **5 video-producing pages share one sidebar row** ("Vidéos"): /videos,
  /demand-gen-videos, /sequential-ads, /content-formats, /ameublo. Each page still has its
  own route (own layout, own logic — nothing merged) but now renders a shared
  `SectionTabs` bar (`components/section-tabs.tsx`) at the top linking to the other 4, so
  they read as one section with tabs instead of 5 separate sidebar entries. The "Vidéos"
  sidebar row stays highlighted on any of the 5 routes.
- **Social Media + Drafts share one row** the same way (`Générer` / `Réviser` tabs) — two
  steps of one workflow. Drafts deliberately stayed its own route: it's outside the
  reviewer role's allowlist (`AUTH.REVIEWER_ALLOWED_PREFIXES`), and merging the URL would
  have silently exposed it to the Meta-review seeded account.
- **Collections moved under Settings** as a 4th tab (`settings/CollectionsTab.tsx`) — it's
  an occasional config task (Aosom category → Shopify collection mapping), not a daily
  workflow page, so it no longer needs its own sidebar entry. `/collections` now redirects
  to `/settings`.

### Fixed

- Sidebar's own "active row" check used a bare `pathname.startsWith(item.href)`, which
  could in principle also light up an unrelated route sharing the same prefix (e.g. a
  future `/social-x` would have highlighted "Social Media"). Now requires an exact match
  or a `/`-bounded prefix.

### Added

- **La pièce en 4 articles** (Mat: "il fait aussi la pièce en quatre articles"). "TON SALON COMPLET EN 4 ARTICLES": each product lands big with its "+ price", then drops into a 2×2 grid while a running subtotal counts up. The exact total slams in at the end with free shipping.
  - `roomTotal` keeps the total equal to the sum of the real prices, to the cent.
  - Samples in Studio Ameublo: a salon at 594,96 $ (#35) and a bureau (#36).

## [0.5.103.0] - 2026-10-03

**Ameublo styles, round 2** (Mat's review: Réaction loved but needs varied Hormozi-style copy, Vitrine too slow and the desk wasn't visible, Intro/Outro dropped, find more formats).

### Added

- `ameublo-copy.ts`: hand-written Hormozi-style lines, picked deterministically per SKU and varied across a series. Each video gets a hook ("ATTENDS DE VOIR LE PRIX", "ARRÊTE DE SCROLLER"…), a value line for its product family, a price teaser and a call to action.
  - Honest clickbait only: no "le moins cher", no fake scarcity, no invented discount.
- Three new formats, picked from research on 2024–2026 short-form formats:
  - **Devine le prix**: two prices on screen and a 3-2-1 countdown over quick cuts, then the real price is revealed. The decoy is presented as a guess, never as a former price.
  - **Tu prends lequel ?**: A versus B side by side, a spotlight alternating between them while Ameublo points, then "ÉCRIS A OU B EN COMMENTAIRE".
  - **Top 3**: "3 TROUVAILLES SOUS 120 $", counting down #3, #2, #1. The cap is the next $10 above the dearest product, so it is always true.
- `popWords` kinetic text, a white flash on hard cuts, a price slam, and a punch-in on every photo cut.

### Changed

- **Réaction**: five beats (hook → value → teaser → price slam → CTA) instead of two fixed lines.
- **Vitrine**: 8.5 s instead of 12 s, a cut every 0.9 s, kinetic hook text, price at 4.8 s.
- **Astuce**: 9 s instead of 13 s; the tip arrives line by line.
- Photos: the white-background shot (`image1`, the whole piece) comes first. Other gallery photos are kept only when the vision audit marked them clean (`image_classifications.compliant = 1`); Aosom galleries mix in English marketing text and dimension diagrams.

### Removed

- The Intro / Outro style (Mat: "on l'enlève complètement"), with its samples in Studio Ameublo.

## [0.5.102.0] - 2026-10-03

**Four more free Ameublo video styles, for Mat to approve or reject** (Mat: "peux-tu me créer d'autres style de vidéos gratuit? J'approuverai ou désapprouverai"). No AI call; review only.

### Added

- `video-engines/ameublo-scenes.ts`: full-frame scenes starring Ameublo. Each style describes what is on screen at time t; `renderScene` composites the layers with sharp and pipes raw RGBA frames into ffmpeg over a background and an optional clip.
  - **Réaction**: a customer clip in a framed card, Ameublo reacting under it ("OH ! REGARDEZ ÇA" → "J'ADORE !"), then the price tag.
  - **Vitrine**: three product photos slide in on a card, Ameublo presents them, the price tag drops in.
  - **Astuce d'Ameublo**: he thinks, shares a practical tip for the product family (hand-written list, no claims), then suggests the product.
  - **Intro / Outro**: wraps an existing ad with a 1.6 s "Ameublo vous présente…" card and a 2.4 s "À bientôt !" card.
- `ameublo-sprite.ts`: wide eyes, body tilt and thought dots.
- `scripts/ameublo-style-samples.mts`: two samples per style into Studio Ameublo (series "Style : …"). `--stills DIR` for a layout check without rendering.

### Fixed

- Scene text goes through sharp's Pango renderer with the bundled DM Sans file. librsvg's SVG `<text>` fell back to a serif font on Windows.

## [0.5.101.0] - 2026-10-03

**Studio Ameublo: a dashboard section to review mascot test videos** (Mat: "fait une série de vidéo test pour voir la constance… une section dans Aosom-Sync pour voir"). Review only: nothing here is ever published.

### Added

- `/ameublo` (sidebar "Studio Ameublo"): the test videos grouped by series, each one playable. 👍 "Constant" / 👎 "À revoir" per video, an optional comment, and a running count per series. Reviewers are read-only.
- `GET`/`PATCH /api/ameublo/videos`, and the table `ameublo_test_videos`. Nothing reads this table into `publication_queue`.
- `scripts/ameublo-test-series.mts`: takes a spread of sequential-ad drafts across campaigns and lays the free "Ameublo présente" overlay on them.
  - It reads where the ad's copy sits (the darker gradient band) and puts Ameublo in the other half.
  - It uploads each result to Blob and records it for review. The source drafts are untouched.
  - Dry-run by default.

### Data

- "Série 1 — constance": 10 test videos across Noël, animaux, automne, enfants and maison. Cost: 0 $ (no AI call).

## [0.5.100.0] - 2026-10-03

**"Ameublo présente": the mascot in our videos, for free** (Mat: "Allons-y avec A"). Opt-in, off by default; no video was rendered or published.

### Added

- `ameublo-sprite.ts`: Ameublo as a parametric SVG. A pose is a few numbers (eyes, mouth, gaze, both arms, hop, squash), so every frame comes from the same vector drawing and he stays on-model with no AI call.
  - The `ameubloPoseAt` choreography: pops up from below, waves hello, points at a speech bubble with the arm on the bubble's side, then waves goodbye with two hops. He breathes and blinks throughout.
  - Seasonal accessories by campaign: Quebec tuque (hiver), Santa hat (noël), maple leaf (automne), witch hat (halloween).
  - Five in-character bubble lines, picked per SKU.
- `video-engines/ameublo-overlay.ts`: rasterises the frames with sharp and lays them over a clip with ffmpeg, together with the bubble (DM Sans `drawtext`). Placement goes in the half of the frame the ad copy is not in: top corner by default, bottom corner above the brand bar when the copy moved up. Cost per video: 0 $.
- `render-sequential-ads.mts --ameublo` applies the overlay after the normal render.

## [0.5.99.1] - 2026-10-02

### Fixed

- `render-sequential-ads.mts`: Turso writes and Blob uploads retry on transient network errors (`withRetry`). Every write of the first stale-price re-render failed with "socket hang up": the minutes-long synchronous ffmpeg renders leave the pooled keep-alive sockets to be closed by Turso.
- Video copy kept dropping French elision apostrophes (`normalizeLine` stripped every `'`), so "L'ENTRAÎNEMENT" was burned in as "LENTRAÎNEMENT". An apostrophe between letters is now kept as a typographic ’ (DM Sans renders it).

## [0.5.99.0] - 2026-10-02

**Sequential ads never go out with a stale price** (Mat: "Vérif + re-rendu"). The renderer runs on the operator's PC (ffmpeg, music, source clips), so the site can't re-render at approval time on its own. It guards instead.

### Added

- `sequential-ad-price.ts`: the renderer records the price burned into the frame (`metadata.renderedPrice`, written by `render-sequential-ads.mts` on insert and on `--replace`).
  - **Approval** refuses an ad whose price changed since the render: "Prix changé depuis le rendu : 79,99 $ → 84,99 $" (HTTP 409). It flags the ad `needsRerender`.
  - **Publisher** re-checks right before posting. On a change, the ad goes back to `draft`, flagged, with a dashboard notification, instead of being published or marked failed (`SequentialAdPriceChangedError`, `flagSequentialAdForRerender`).
- `scripts/rerender-stale-sequential-ads.mts`: lists every flagged or price-drifted draft, grouped by creative and campaign, and re-renders each group in place with today's price (`--skus … --replace`, same id, slot and status; clears the flag). Dry-run by default. `SEQ_ASSETS_ROOT` points at the main clone's music and clips.
- `/sequential-ads` shows "💲 Prix à re-rendre — <reason>" on flagged ads.

### Data

- The 61 seasonal drafts were backfilled with the price that had been burned in at render time, reconstructed from `price_history`. 43 were stale.

## [0.5.98.0] - 2026-10-02

Catalogue clean-up approved by Mat (points 3, 6a–6d) and the guardrails that keep it clean.

### Added

- **Sizes arrive in French at import** (`size-names.ts`, `toFrenchSize`): "Large" → "Grand", "Set of 4" → "Lot de 4", "3-Drawer" → "3 tiroirs", "6FT" → "6 pi"… The Aosom wording is registered as the EN translation (`registerOptionEnTranslations(productId, sizeEn)`). Words only — inch marks, metric units and decimals are left as Aosom wrote them.
- **Daily category guard** (`category-guard.ts`, `GET /api/cron/category-guard`, 10:00 UTC): read-only, it raises a dashboard notification when an active product sits in no storefront-menu collection, or an import mapping points at a deleted collection.

### Fixed (data, applied to production the same day)

- 332 English size values on 264 products translated to French, with EN translations registered. The Christmas tree "6ft" / "6 pi" duplicate was merged.
- The 9 "duplicate colour" products got correct, distinct French colours: Noir / Noir et blanc, Blanc / Blanc marbre, Vert / Vert pâle, Vert / Vert — lot de 2, plus EN translations. 65 ghost option values (used by no variant) were deleted across 30 products.
- Swatches added for Camouflage, Couleurs pâles, Couleurs foncées and Carbonisé (theme `main-product.liquid`).
- "Meubles & Déco › Salle de bain" grew from 25 to 48 products: Aosom had moved bathroom cabinets from "Bedding & Bath" to "Bathroom Furniture", and the smart rule only knew the old branch.
- 2 import mappings to the deleted "Autres" collection were removed. Those products remain reachable through "Bricolage & Outils" and their other menu sections.
- 56 summer patio sequential-ad drafts cancelled.

## [0.5.97.0] - 2026-10-02

Ameublo spends fewer tokens for the same answers, and its limit messages speak in its own voice.

### Changed

- **First-question answer cache** (`assistant-answer-cache.ts`, table `assistant_answer_cache`, 1 h TTL): the quick-question chips and any identical opening question (no history) are served from the answer computed in the last hour, at 0 tokens and instantly. It still counts as a message for the hourly quota and the visitor's day. Flagged, empty or "no match" answers are never replayed.
- **Leaner context re-sent on every step**:
  - system prompt condensed from 9.1k to 4.9k characters, same rules;
  - search rows carry the leaf category, a capped name, and colour/stock only when informative (`compactRow`);
  - product descriptions are cut to 900 chars, spec lines first (`specFirst`).
- Measured on the same questions as earlier that day:
  - delivery 6.2k → 4.3k tokens;
  - coffee table 16k → 11k;
  - living room in a budget 13–29k → 10.9k;
  - returns ~4.7k → 4.4k.
- **Limit messages in Ameublo's voice**: light, a little funny, still professional ("Ouf, ça fait beaucoup de questions d'affilée ! Laissez-moi regonfler mes coussins…", "Je fais une petite sieste dans mon coin 💤…"). The abuse block stays neutral. Every hand-off now also gives the store phone (`contactPhone`, `ASSISTANT_CONTACT_PHONE`, default 514-292-7788).

## [0.5.96.2] - 2026-10-02

Investigated "I queued a never-imported product but it's still showing Not imported on the
catalog page, no error anywhere" — a real bug, distinct from the already-fixed 2026-09-18 one.

### Fixed

- **`upsertImportJob`'s ON CONFLICT(group_key) branch left a stale `shopify_id` on the row.**
  Aosom's PSIN groups every BTU/capacity + colour combination of a model under ONE group_key
  (confirmed live: 823-058V81BK/WT [8,000 BTU] and 823-058V83BK/WT [10,000 BTU] share PSIN
  `256L5LETCAO00`), but these combinations have historically been imported to Shopify as
  SEPARATE products. Queuing a never-imported combination whose group_key was previously used
  by an already-imported sibling reset `status` to `'pending'` but left the sibling's
  `shopify_id` in place. `importToShopify`'s idempotency guard (`if (row.shopify_id) return
  already_imported`) then silently refused to ever call `createShopifyProduct` for the new
  combination — no error, no Shopify product, forever "Not imported" on the catalog page.
  The conflict branch now also clears `shopify_id`/`content`/`error` (`database.ts`,
  `upsertImportJob`). `tests/database-import-job-upsert.test.ts` reproduces it against the
  real schema in an in-memory libsql DB and fails without the fix.

**Ameublo the mascot** replaces the chat bubble (theme draft only, not published).

### Added

- A little gold armchair character drawn as inline SVG with CSS animations — idle breathing + blinking, a wave (once per visit after 4 s, and when the chat opens), a thinking pose while the assistant answers, a happy hop when the answer lands. Animations are off for `prefers-reduced-motion`.
- The floating button is the mascot itself with its "Demandez à Ameublo" pill (desktop bottom-right, Messenger moved up above it; mobile bottom-left); the same drawing sits in the chat header.
- `docs/brand/` — `ameublo-mascot.svg` (standalone, for posts / videos), `ameublo-poses.html` (the four animated poses with the site CSS), `AMEUBLO.md` (palette, SVG rig, how to render frames for videos).
- Uploaded to draft theme 162992816233 "DRAFT — Assistant Ameublo 2026-10-02"; verified on desktop and mobile previews. Live theme untouched.

## [0.5.96.1] - 2026-10-02

**Ameublo the mascot** replaces the chat bubble (theme draft only, not published).

### Added

- A little gold armchair character drawn as inline SVG with CSS animations — idle breathing + blinking, a wave (once per visit after 4 s, and when the chat opens), a thinking pose while the assistant answers, a happy hop when the answer lands. Animations are off for `prefers-reduced-motion`.
- The floating button is the mascot itself with its "Demandez à Ameublo" pill (desktop bottom-right, Messenger moved up above it; mobile bottom-left); the same drawing sits in the chat header.
- `docs/brand/` — `ameublo-mascot.svg` (standalone, for posts / videos), `ameublo-poses.html` (the four animated poses with the site CSS), `AMEUBLO.md` (palette, SVG rig, how to render frames for videos).
- Uploaded to draft theme 162992816233 "DRAFT — Assistant Ameublo 2026-10-02"; verified on desktop and mobile previews. Live theme untouched.

## [0.5.96.0] - 2026-10-02

Ameublo becomes a real in-store advisor: product facts, room-in-a-budget, decor and seasonal advice, with a personality — and still nothing outside the home and the store.

### Added

- **`get_product_details` tool** (`product-details.ts`): reads the live Shopify page of a product the shopper was shown (FR description, or the `custom.body_html_en` metafield on the EN site; options, variants and prices), cached 30 min. Ameublo now answers "will it fit on my 9 ft wall?", assembly, materials, capacity, and compares two products — never stating a spec the page doesn't give.
- **Room in a total budget**: all pieces searched in parallel in one turn, one product per piece, and the exact total of the cards shown appended server-side (`roomTotalLine`). The model's own sums were wrong on 2 of 3 live tests.
- **Advice**: general decor / layout know-how (rug sizes, table clearance, stool heights, small condos) and Québec seasonal care (wintering patio furniture, car shelters for snow, materials care). Product pages always win over general advice.
- **Personality**: warm Québec salesperson, "vous", light humour, ≤ 1 emoji, remembers what the shopper said, brief small talk then back to the home, honest "I'm the store's virtual assistant", one next-step suggestion.
- **Limits**: no opinions on competitors / politics / religion / news, never asks for personal data, never discusses its own workings, never invents; unknown → info@ameublodirect.ca or the store phone (`ASSISTANT_CONTACT_PHONE`, default 514-292-7788).
- Widget (draft theme 162992816233, unpublished): greeting mentions fit checks and decor tips; chip "Meubler un salon pour 1 500 $".

### Changed

- Search results are live-checked (ACTIVE + published) BEFORE the model sees them, over-fetching ×2: picked-then-dropped drafts had left "table basse avec rangement" with 0 cards and room totals that no longer matched the cards.
- `MAX_STEPS` 4 → 5; `SEARCH_LIMIT` 12 → 8 (rows are re-sent on every later step).
- Per-visitor daily cap 30k → 60k tokens: advisor answers measured 6–29k tokens (simple policy question ~6k, "will it fit" ~11–17k, room in a budget ~13–29k).

## [0.5.95.0] - 2026-10-02

The storefront assistant becomes **Ameublo** (FR) / **Furni** (EN): a store advisor that answers policy questions from the live site, with per-visitor limits and automatic abuse blocking.

### Added

- **Persona** (`assistantName`, env `ASSISTANT_NAME_FR` / `ASSISTANT_NAME_EN`) and a rewritten system prompt with hard rules: products only from the catalog, policies only from `get_store_info`, no invented discounts/delays/refunds, no order access (hand-off to info@), no supplier names, plain text, decline off-topic, no guessing for cases the policy doesn't name.
- **`get_store_info` tool** (`store-knowledge.ts`): delivery, returns, warranty, financing, terms, FAQ and contact read live from the Shopify pages + policies (cached 1 h), split into sections and ranked per question; answers cite the page URL. `MAX_STEPS` 3 → 4.
- **Abuse guard** (`assistant-guard.ts`): per-visitor daily token cap (30k ≈ 10 conversations), abuse score (jailbreak phrasings, oversized/pasted payloads, verbatim repeats, the model's own `flag`), automatic block 24 h → 7 days on repeat. IPs stored as salted hashes only (Law 25). New tables `assistant_ip_daily`, `assistant_blocklist`; new shopper copy `daily_quota` / `blocked`.
- **Dashboard** `/assistant-guard` ("Assistant (Ameublo)"): active blocks with Unblock, today's heaviest visitors, block history.
- **Theme widget** (`shopify-theme/snippets/lc-assistant-widget.liquid`, uploaded to draft theme 162992816233, not published): avatar + name, greeting, quick-question chips, bare https URLs rendered as links (text nodes only, never innerHTML).

### Fixed

- A pure information answer (no product picks) is no longer replaced by the "no products found" line.
- Markdown in replies is stripped server-side (the widget renders textContent).

## [0.5.94.9] - 2026-10-02

"Complétez la pièce" (product page block) no longer uses the LLM.

### Fixed

- **The block drained the assistant pool.** It ran the full assistant tool loop (~5k tokens) on every product-page view of an uncached product, fired automatically on page load — measured ~50 distinct product pages/hour (crawler-like), which emptied the shared `assistant` pool every day and left the shopper chat "temporarily unavailable" most of the day for at least two weeks.
- `runComplementary` is now plain catalogue logic (`getComplementaryCandidates`): same room first (taxonomy path, 2 levels), widening to the top level; never the viewed category (3 levels) nor a leaf containing its head noun; same safety filters as the chat cross-sell tool + the live/FR-title check; one card per category, rotated per product. 0 tokens, ~250 ms instead of 3–7 s. The cards no longer carry a sentence (it was the only thing the model wrote).

## [0.5.94.8] - 2026-10-02

Hotfix for the Gemini assistant (v0.5.94.7), seen live in production right after deploy: "foyer extérieur" returned a kayak and a planter with no reasons.

### Fixed

- The last of the 3 model steps is sent WITHOUT tools (and told to answer now), so Gemini must give the final JSON instead of searching until the loop ends on the salvage reply.
- Catalog search relaxation tries the phrase minus one word before single words: "outdoor fire pit" now falls back to "fire pit", not to "outdoor".

## [0.5.94.7] - 2026-10-02

The storefront assistant and the video-batch frame QC now run on Gemini 3.5 Flash-Lite (operator decision after a cost review, no Claude fallback).

### Changed

- **Assistant** (`/api/assistant` → `runAssistant`): Haiku 4.5 → Gemini 3.5 Flash-Lite via the new budget-gated `gemini-client.ts` (function calling, thought signatures round-tripped verbatim). Same response contract (`data.reply` + `data.products`), same `assistant` budget pool. ~0.52 $/MTok blended vs 1.40 on Haiku — the biggest LLM line (~15.5M tokens / 30 days).
- **Video QC** (`demand-gen-clean-window.ts`, `video-scene-selector.ts`): Sonnet 4.6 → Gemini 3.5 Flash-Lite, ~0.43 $/MTok vs 3.72. The sequential-ad scene scorer now also bills the `video` pool (it was on `batch`).
- Config: `CLAUDE.MODEL_ASSISTANT` / `MODEL_VIDEO_QC` replaced by `GEMINI.MODEL_ASSISTANT` / `MODEL_VIDEO_QC` (env overrides `GEMINI_ASSISTANT_MODEL` / `GEMINI_VIDEO_QC_MODEL`). Usage dashboard prices them at Google list price.

### Fixed

- **Assistant catalog search returned nothing for natural queries.** `productType` is a prefix of the full taxonomy path ("Sofas" never matched), `color` is an exact ENGLISH match ("Gris" matched nothing) and a multi-word search needed every word in the name ("grey sofa" → 0, "sofa" → 29). The tool now ranks by category/colour instead of filtering, translates FR colours, and relaxes a phrase to its words. The prompt also tells the model the catalog is indexed in English (Gemini searched "foyer" verbatim).

## [0.5.94.6] - 2026-10-02

Manual review of the first real Gemini classification pilot (50 photos) found the one gap the
strict overlay prompt missed: zoom-medallion/callout-circle graphics added in post-production
(e.g. a circled close-up of a hinge with a line pointing to it) were passing as compliant
whenever they carried no literal text, even though a textless callout is the same kind of
post-production graphic as the arrows/bubbles the prompt already caught.

### Changed

- `STRICT_OVERLAY_PROMPT` (`vision-classifier.ts`, shared by both the daily pos-1 guard and
  the gallery gap-filler) now explicitly flags zoom circles/detail medallions/connecting
  lines as non-compliant even without text — not just text-bearing overlays. A plain close-up
  with no added graphic is still compliant; only the added montage element trips it.
- Re-ran the full gallery backlog (10,590 Gemini-side verdicts total, including the ~770
  already cached under the narrower prompt, which were explicitly re-classified rather than
  bulk-deleted) — catalog is now 100% classified (14,020/14,020 photos). 7,377 of the
  Gemini-classified photos are flagged non-compliant under the widened rule.

## [0.5.94.5] - 2026-10-02

Social highlights: the "Bureau & Télétravail can't generate" bug is fixed, and the operator can now target precise sub-categories (e.g. autumn outdoor: fire pits, sheds, gazebos) and save them as themes.

### Fixed

- **Highlights drew blind.** The generator sampled 15 random eligible SKUs and only then checked which had a validated lifestyle photo. Bureau had 17 verified fiches out of 108, and the trend trial pinned 4 unverified trending SKUs at the head of every sample, so a draft missed ~5% of the time and more with every post. The draw is now restricted up front to lifestyle-verified products (`lifestyle-verified-set.ts`: one paged GraphQL search, cached 10 min; falls back to the old draw if Shopify can't answer). Verified live: 0 misses over 20 draws for Bureau, Rangement and Halloween.
- An empty result now distinguishes "the products with a photo all have a recent post" from "every product is in the cooldown", and the messages no longer tell the operator to retry a draw that is no longer random.

### Added

- **Ciblage précis** panel on /social: the real Aosom `product_type` tree (275 branches) with, per branch, in-stock fiches and how many are postable now (verified photo + outside the repost window). Tick branches → "Générer 3 brouillons".
- **Saved themes** (`settings.social_themes`): name a selection, regenerate it in one click, edit or delete it. One theme can be the daily cron's preference (`settings.social_auto_theme`) instead of the seasonal default, with the same soft fallback to the whole catalog.
- `GET/POST /api/social/targets`. Targets only choose WHICH products drafts are generated for — nothing approves, schedules or publishes.

## [0.5.94.4] - 2026-10-01

Switched the gallery classifier (v0.5.94.3) from Vercel AI Gateway to Google's Gemini API directly — cheaper at our volume (Google's own free tier applies; the Gateway doesn't offer one for this model) and one less billing relationship for a ~1-2 $ one-off job.

### Changed

- `classifyProductImageGemini` (`vision-classifier.ts`) now calls `generativelanguage.googleapis.com` directly (the Interactions API, `GEMINI_API_KEY`) instead of Vercel AI Gateway. Same validated `STRICT_OVERLAY_PROMPT`, same `ImageClassification` contract, same `image_classifications` cache — nothing downstream changes.
- Model is `gemini-3.5-flash-lite`, not `gemini-2.5-flash-lite`: confirmed live that the 2.5 model is retired for any key created on a Google Cloud project ("no longer available to new users").
- `scripts/classify-gallery-images.mts`: real requests-per-second pacing (not just a concurrency pool), and `--limit` now defaults to a 50-photo pilot instead of the whole backlog — this is the project's first-ever call to this API, so the first run is capped and reviewable by default; raise `--limit` explicitly once it looks right.

### Known blocker (not resolved here)

The Google Cloud project behind the operator's new key returns `402 — Your prepayment credits are depleted` on every call, confirmed 3 times live against production (including through the real script's `--apply` path, which failed safely: 0 cached, 3 clean error logs, nothing corrupted). The $5 prepay the operator believed they'd added has not taken effect as of this release — needs to be re-checked at https://ai.studio/projects for the project tied to this key (205730193449) before any real classification can run.

## [0.5.94.3] - 2026-10-01

Found that a vision classifier already runs daily and already knows which product photos carry a marketing/measurement overlay — it just never protected the ad feeds, only the storefront's featured photo. Wired it in for free, and added a cheaper model for the part it never reaches.

### Added

- **Gemini-based gallery classifier** (`classifyProductImageGemini`, `vision-classifier.ts`) — the same validated marketing-overlay prompt already used for the daily pos-1 guard, routed through Vercel AI Gateway to Gemini 2.5 Flash-Lite instead of Claude. Writes into the SAME `image_classifications` cache, so a Gemini verdict and a Claude verdict are interchangeable to every reader.
- `scripts/classify-gallery-images.mts` — dry-run by default, `--apply --limit=N` to classify N photos for real. Measured live: of the catalog's 14,029 distinct photos, only 24.5% are classified at all — position 1 is 96.5% covered by the existing daily guard, but positions 2+ (everything an ad feed's `additional_image_link` serves) are only 15.9% covered. ~10,600 photos still need a verdict; at Gemini pricing that's roughly 0.40 $, versus ~18 $ on Claude's existing pool for the same backlog.
- Needs `AI_GATEWAY_API_KEY` (same gap already noted for Studio's AI retouch) — not set yet; the script aborts with a clear message under `--apply` until an operator adds a key + Gateway credit in Vercel.

### Fixed

- **Ad feeds (Google/Meta/Bing/Reddit/Pinterest) now consult the existing vision-classification cache** — `shopifyToFeedItems` excludes any image the classifier already flagged as carrying a marketing/measurement overlay (`image_classifications`, matched by Aosom hash stem so a resized/re-ingested copy of the same photo still matches). This is immediate and free: 1,897 already-known-bad photos currently reachable by the feed are excluded the moment this ships, no new classification needed.

## [0.5.94.2] - 2026-10-01

Found a real gap in the Google/Meta/Bing/Reddit/Pinterest ad feed's images, and fixed the part that is actually fixable by filename. Full fix needs a visual check — see the limitation noted below, not yet built.

### Fixed

- **Ad feeds could serve a spec/infographic/assembly-diagram image** — `shopifyToFeedItems` mirrored a product's ENTIRE Shopify gallery into `image_link`/`additional_image_link` with no content filtering, while an identical keyword filter (`isSpecImageUrl`, `selectors/shopify-product.ts`) already existed for social/slideshow content but was never wired into the feed. Confirmed live on the Meta catalog: a parasol's carousel card could show an assembly-instruction diagram. Now filtered the same way the social pipeline already is, with a safe fallback to the unfiltered gallery if an entire product's images were ever all flagged.
- **Known limitation, not fixed here**: this keyword filter matches almost nothing in the CURRENT catalog, because Shopify renames every uploaded file to an opaque hash on ingest and sets no alt text — there is no filename/alt/dimension signal left to tell a diagram from a real photo. Confirmed empirically against the live feed (0/2612 items flagged). Catching this for real needs a visual (vision-model) classification pass over each product's full gallery, the same technique already used at import time for the position-1 photo only (`enforceCleanPrimaryImage`) — not yet built; would need to run across ~2600 products' galleries.

## [0.5.94.1] - 2026-09-30

Investigated the 10 products the "Problèmes" tab (0.5.94.0) flagged as live on Shopify but gone from the Aosom feed. All 10 turned out to be a false positive in that same new tab, not real discontinuations: Aosom had corrected each SKU's colour/variant suffix after we imported it (e.g. `84B-206BU` became `84B-206BK`), and the classifier compared against the SKU frozen at import time instead of whichever SKU currently carries the Shopify link. Separately, found and fixed a real (smaller) gap in the 30-day stale-catalog cron.

### Fixed

- **Import page "Problèmes" tab — renamed-SKU false positive** — `classifyAllImportJobs` now looks up feed freshness by the job's resolved Shopify product id (`getFeedRowsByShopifyIds`, new), not by the SKU frozen in `import_jobs.product_data` at import time. Confirmed on production: the "problem" bucket drops from 14 to 4, the 4 remaining being genuine deleted-product cases already handled by the existing cleanup script.
- **`stale-catalog` judged staleness per SKU, not per product** — a single stale sibling variant could draft the whole product even while another sibling was still fresh and in stock, and briefly reactivate/re-draft it daily once stock-check saw the live sibling. `getStaleImportedProducts` now groups by `shopify_product_id` and requires every sibling SKU to be past the window.
- **`stale-catalog` now self-heals `products.shopify_product_id`** — a new `reconcileProductShopifyLinks` runs at the start of every daily run (zero extra Shopify calls — it reuses the same paginated fetch), using Shopify's own current variant list as the source of truth. Production dry run: 13 SKUs whose link pointed at a deleted/recreated product, now self-correcting daily instead of staying wrong indefinitely.
- `scripts/repair-orphaned-shopify-links.mts` — one-off, dry-run by default, for the same reconciliation against the current production backlog.

## [0.5.94.0] - 2026-09-30

The import page now shows where each product really is: live or hidden on Shopify, still in stock at Aosom or not, and why. The queue status alone said "pending" for 91 products that were all already on Shopify.

### Added

- **Real state on the import page** — every line shows two badges (Shopify: en ligne / masqué / archivé / supprimé / pas créé; Aosom: en stock / rupture / retiré du flux) and a one-line reason. The stat cards became filter tabs: À importer, En ligne, Masqués mais en stock, Masqués (normal), Problèmes. The list renders 100 rows at a time.
- `GET /api/import/state` — classifies every job from import_jobs + the `products` feed rows + one GraphQL pass over Shopify products (which includes archived ones, so a missing id really means deleted). Rules in `src/lib/import-job-state.ts`.
- `scripts/cleanup-import-jobs.mts` — one-off, dry-run by default: moves unfinished jobs whose product already exists on Shopify to `done`, relinks jobs whose product was deleted and re-created, and sends jobs with nothing left on Shopify back to `pending`. Never touches Shopify or `needs_review` jobs.

### Fixed

- **Generate / Push buttons no longer target products already on Shopify** — a "pending" or "reviewing" job whose product exists is skipped by the bulk run and shows no Generate/Push button, so it cannot burn an LLM call or risk a duplicate.

## [0.5.93.1] - 2026-09-30

The catalog "Nouveaux produits Aosom" sort works again. It returned a server error instead of the list.

### Fixed

- **Catalog sort "Nouveaux produits Aosom"** — every request failed with `ambiguous column name: sku`.
  The ORDER BY used a bare `sku` while the query LEFT JOINs `last_price`, which also has a
  `sku`. Columns are now qualified (`f.created_at DESC, f.sku ASC`). New test
  `tests/database-catalog-sorts.test.ts` runs every sort option against the real `getProducts`
  query; the old test copied the SQL without the join and could not catch this.

## [0.5.93.0] - 2026-09-27

Mat now builds before/after videos himself on a new "Studio Avant/Après" page: he picks the
product, the two images, the music and the transition, with optional AI retouching of photos.

### Added

- **Studio Avant/Après** (`/studio`, admin only) — a semi-automatic before/after video builder:
  1. **Top 50** Aosom best sellers (units that left Aosom's stock over 7/14/30 days, one row per
     product, colour variants summed), with category, search and "already has a video" filters.
     This is Aosom's market, not our own Shopify sales (`read_orders` isn't granted).
  2. **Image picker** — the full Shopify gallery (`cdn.shopify.com`) plus Mat's own uploads (style
     D: a real "before" photo) and AI retouches. Mat clicks an AVANT image and an APRÈS image; each
     is framed whole over a blurred copy or full-bleed cropped.
  3. **Music** from a Blob library (`studio/music/`, seeded from `src/audio` by
     `scripts/studio-seed-music.mjs`; Mat can upload tracks), with preview and a start offset.
  4. **8 transitions**, led by the **curseur comparatif** (a wipe with a moving divider line),
     plus fondu, balayage, glissement, rideau, cercle, zoom and pixelisation.
  5. **Formats 9:16 and 4:5**, 6/10/15 s, FR or EN, optional title, price, gold CTA pill and
     AVANT/APRÈS labels.
  - **Rendering** — rendered on Vercel (`POST /api/studio/render`, ffmpeg-static, run in `after()`,
    status polled at `/api/studio/render/:id`). Output goes to the public Blob store.
  - **After rendering** — Mat either sends the video to the queue as a `before_after` **draft**
    (approved in /content-formats like the batch drafts) or downloads the MP4 for Meta ads.
  - **Design** — reuses the validated before_after v3 look: Ken Burns, grade, navy brand bar with
    the logo.
- **AI retouch** (`POST /api/studio/retouch`) through Vercel AI Gateway, with a **Qualité /
  Économique** selector per retouch:
  - **Qualité:** `google/gemini-3.1-flash-image`, ~0.07 $ per image, #1 on the blind Image Editing
    Arena (Sept. 2026). Override with `STUDIO_AI_IMAGE_MODEL`.
  - **Économique:** `google/gemini-3.1-flash-lite-image`, ~0.03 $ per image. Override with
    `STUDIO_AI_IMAGE_MODEL_ECONOMY`.
  - DeepSeek was evaluated and rejected. Its hosted API is text-only, and its image model (Janus-Pro)
    is self-hosted open weights without real photo editing.
  - **Presets:** nettoyer (remove logos and text), mettre en scène (place the product in a room),
    pièce vide (remove the product to create the "before" of style C), améliorer, ambiance
    saisonnière, and a free French instruction.
  - **Guardrail:** every prompt requires the product itself to stay identical.
  - **Where results go:** they land in the product's Studio gallery tagged "IA" and never touch the
    Shopify product.
  - **Daily cap:** `STUDIO_AI_DAILY_CAP` (default 40).
  - **Requires** `AI_GATEWAY_API_KEY` in Vercel. Without it the page says the feature is off.
- Tables `studio_images` and `studio_renders`. CSP `connect-src` now allows `https://vercel.com`,
  so the page can upload photos and music straight to Blob.

## [0.5.92.26] - 2026-09-27

The Costway catalogue (second supplier) now lives in aosom-sync, fully separate from Aosom, and is not sent to Shopify.

### Added

- **Costway catalogue, separate from Aosom** — new table `costway_products` (one row per variant;
  `item_no` groups a product's colours), filled from the Costway dropship feed (`COSTWAY_FEED_URL`,
  default `cdn.costway.com/media/feed/CA-Costway-Shopify.csv`, ~100 MB, ~22.5k variants and ~12k
  products). Nothing in the Aosom sync, stock, stale or publish jobs reads it, and nothing here
  writes to Shopify. Importing Costway products, and their pricing rules, is a later step.
- **Tolerant feed parser** (`src/lib/costway/feed.ts`) — Costway never quotes fields and strips
  commas from values, so raw `"` characters (inch marks, HTML attributes) break standard CSV parsers
  ("illegal quoting", merged rows). The parser splits each line on commas and skips, and counts, any
  line with the wrong field count. Stock comes from Costway's `1=In Stock|0=OOS` flag, as their
  dropship instructions require. The `Price Drop` column (the advertised-price floor) and Costway's
  tags are stored for later.
- **Daily sync** — cron `GET /api/cron/costway-sync` at **16:00 UTC (12:00 Montreal)**, after the
  feed's ~14:50 UTC refresh. A full row is rewritten only when its text or images changed; stock and
  price changes use a light update. SKUs that leave the feed are flagged `removed_at`, never
  deleted. A feed under 5,000 rows, or under 70% of the last good sync, is rejected as truncated.
  `?dryRun=1` computes the diff without writing.
- **"Catalogue Costway" dashboard page** (`/costway`) — browse by product, with search, category,
  Costway tag, stock and price filters. It shows the Costway price, the compare-at price and the
  `Price Drop` floor. A "Synchroniser maintenant" button (`POST /api/costway/sync`) runs the first
  load.

## [0.5.92.25] - 2026-09-25

Mat now gets an automatic morning report by email, every day at 06:00 Montreal time.

### Added

- **Automatic morning report by email** — new read-only cron `GET /api/cron/morning-report`
  sends a short digest every day at **06:00 Montreal time, all year** (registered at 10:00 and
  11:00 UTC; only the run where Montreal reads 06:xx sends, at most once a day). Sections:
  yesterday's active **Meta campaigns** (spend vs budget, impressions, clicks, attributed
  purchases, learning status), **pSEO guides** awaiting approval (ready vs attention),
  **/content-formats videos** (awaiting approval, scheduled in the next 3 days), dashboard
  **alerts**, and counts of **actions waiting on Mat** (sequential ads, imports, social drafts,
  blog drafts). Sent as the Klaviyo event `Rapport matinal` to `MORNING_REPORT_EMAIL`; a
  Klaviyo flow renders it. A failing source (e.g. Meta down) is marked "Section indisponible"
  and the email still goes out. It never approves or publishes anything. `?dryRun=1`
  previews, `?force=1` resends. Setup: `docs/MORNING-REPORT.md`.

## [0.5.92.24] - 2026-09-25

Paid Google Shopping and Meta catalog ads now show and open the exact variant they advertise.

### Fixed

- **Product feeds: per-variant photo and `?variant=` deep link** — every feed item is one
  variant (`g:id` = SKU), but each carried the product's first image and a bare
  `/products/{handle}` link, so a variant offer such as the silver mini fridge
  (`800-128V81BK`, "Argent") advertised the black hero photo and landed on the default
  variant. `shopifyToFeedItems` now uses the variant's own assigned photo
  (`variant.image_id`) as `image_link`, falling back to the product's main photo only when
  the variant has none, and appends `?variant={id}` to the link of multi-variant products.
  One shared mapper, so the fix covers every channel feed: Google, Meta (CSV + XML),
  Pinterest (FR + EN), Bing and Reddit. Single-variant items are unchanged — verified
  byte-identical (838/838) against the live catalog; the 1,681 multi-variant items differ
  only in link and image.

## [0.5.92.23] - 2026-09-24

Guide approval no longer publishes instantly, and a published guide is now discoverable from
the storefront instead of only by direct URL.

### Added

- **Deferred-publish scheduling for pSEO guides** — "Approuver" on `/guides` now books the
  guide onto the next free slot of a dedicated `guide_schedule` grid (default: Tuesday +
  Friday 10:00 America/Toronto, 1/day) instead of calling `publishBlogArticle` immediately.
  The guide stays `pending_review` with `scheduled_publish_at` set until the existing hourly
  `/api/cron/publisher` drains the slot for real — reuses the same `publication_queue`
  mechanism already used for video/social (`content_type='guide'`, `platform='shopify_guide'`),
  so no new cron was needed.
- **`PATCH`/`DELETE /api/guides/:id/schedule`** — lets an operator move a scheduled guide to a
  different time, or cancel its schedule entirely (reverts to unscheduled `pending_review`).
- **Collection "Guide d'achat" link** — once a guide is genuinely published (never before),
  its Shopify collection gets a `custom.guide_url` metafield, and the collection page shows a
  "Guide d'achat" link pointing to it. Gated to non-EN locales (guides are an FR-only pilot).

### Fixed

- **`publication_queue` migration data-loss bug** — two earlier CHECK-rebuild migrations
  (`+sequential_ad`, `+demand_gen_ext/before_after/assembly`) didn't carry the `claimed_at`
  column through their copy, silently dropping it on a brand-new database. No effect on prod
  (those migrations are long-since no-ops there), but now fixed at the source.

## [0.5.92.22] - 2026-09-24

Quality safety net for the pSEO guide pipeline, plus a data-hygiene fix that unblocks 9
subcategories from ever getting a guide.

### Added

- **Automatic targeted retry for low-quality guides** — any guide whose `quality_score` lands
  below `RETRY_QUALITY_THRESHOLD` (70) now triggers one automatic regeneration pass before
  being shown to the reviewer: Claude gets the original structured copy plus the judge's exact
  complaints and is told to fix only what's flagged, not rewrite from scratch. Both the
  before/after quality and fact-check scores are stored (`guide_pages.quality_score_before_retry`
  / `fact_check_score_before_retry`) and surfaced in the `/guides` review UI when the retry
  still doesn't clear the bar, so a reviewer can tell "tried and failed" apart from "never
  tried." Also applied retroactively to every already-pending low-score guide — "Patio Shade"
  went 62 → 92 quality (92 → 95 fact-check).

### Fixed

- **9 stale `collection_mappings` rows** pointed at deleted Shopify collection ids (404s),
  permanently blocking guide generation for Patio Furniture, Patio Swings & Hammocks, Sun
  Loungers, Home Décor, Wedding & Events Tents, Bathroom Furniture, Raised Garden Beds, Exercise
  Equipment, and Bikes & Scooters. Re-resolved each against a live collection (7/9 via an exact
  `type`-rule match on the `aosom_category` path) and cleared the stale `skipped_empty`
  `guide_pages` rows blocking re-generation.

## [0.5.92.21] - 2026-09-24

Weekly automation for the Phase 1 pSEO subcategory guide pipeline (generation → fact-check →
quality/tone judge → real product images → JSON-LD), plus the Google Business Profile weekly-
post pipeline built alongside it — both gated behind manual approval in the new `/guides`
review dashboard, nothing publishes automatically.

### Added

- **`/api/cron/guide-batch`** — weekly cron (Wed 17:30 UTC) generating up to 4 new pSEO guides
  among the subcategories not yet covered by `guide_pages`, through the full validated
  pipeline. **Stops doing work automatically** once every real subcategory
  (`collection_mappings`, role='sub') has a `guide_pages` row — becomes a single cheap DB read
  with zero Claude/Shopify calls, and fires a one-time "coverage complete" dashboard
  notification (guarded so it never repeats weekly after).
- **`/guides` dashboard page** — full review interface for every generated guide: read the
  complete text in-app (not just a Shopify link), real fact-check/quality verdict badges, and
  "Approuver et publier" (the only code path that can make a guide go live).
- Google Business Profile weekly-post pipeline (`gbp-post-generator.ts`, `gbp-client.ts`,
  `gbp-publish.ts`, `/api/cron/gbp-post`) — same generation → judge → manual-approval pattern,
  with an explicit `confirmFirstPost` gate on the very first real GBP post regardless of the
  `GBP_AUTO_PUBLISH` flag.

### Fixed

- **Cron slot collision** — `gbp-post` was scheduled at Monday 16:00 UTC, the same slot as the
  daily `stock-check` cron. Moved to 17:00.
- **Shopify article handle collisions** — several distinct subcategories in
  `collection_mappings` share one real Shopify collection (e.g. "Fire Pits", "Lawn & Garden"
  and "Patio Shade" all roll up to "Mobiliers extérieurs et jardins"), which collided on the
  same generated handle. Now retries once with the subcategory's own leaf segment appended,
  deterministic and never guessed.

### Changed

- Every Claude call in the new guide/GBP pipelines now routes through `budgetedCreate`
  (`CLAUDE.MODEL_BATCH`, `batch` pool) instead of a raw `client.messages.create` on
  `CLAUDE.MODEL` — integrating with the LLM cost-optimization guardrails added since this work
  started, enforced repo-wide by `tests/llm-cost-optimization.test.ts`.

## [0.5.92.20] - 2026-09-22

A dedicated `video` token-budget pool, isolated from the shared `batch` pool that imports,
blog and social captions also draw from — same split that solved this for catalogue vision
audits (`maintenance` pool, 2026-09-11), now applied to video-batch production, which had
been draining `batch` fast enough in one session to risk starving same-day content generation.

### Added

- **`video` pool** (`daily_llm_budget`) covering demand-gen-ext, before_after and assembly
  video QC — capped at **400,000 tokens/day** by default (`LLM_VIDEO_DAILY_BUDGET`), sized
  from the actual publication schedule (Demand-Gen 3x/week, Assembly daily, Avant/Après
  paused) with a 25% production margin and the measured 42% QC yield / 36,712 tokens-per-
  attempt real cost. Real spend at that production rate: **~5.94 $/mois** (~1.37 $/semaine),
  measured at 94% input share on Sonnet 4.6 — about 3.25× smaller a ceiling than the shared
  `batch` cap it used to draw from.
- Wired into all 3 video-batch scripts (`demand-gen-clean-window.ts` — covers demand-gen-ext
  and before_after's post-render verify — plus `batch-before-after.mts`'s gallery
  classification; `batch-assembly.mts` makes no LLM calls today, left with a routing comment
  for if that changes).
- **Full dashboard visibility from day one** — pool card AND the 7-day trend chart. The
  `maintenance` pool shipped without trend-chart visibility and that gap went unnoticed for a
  while; `video` does not repeat it.

## [0.5.92.19] - 2026-09-22

Closes the 3 remaining gaps behind the `842-375V00CG` incident (imported 2026-08-20,
sold below the Aosom floor for 32 days): a write path that skipped verification, an
all-or-nothing hourly catalog fetch, and no durable record of when this happens.

### Fixed

- **3 unverified price-write paths** — `createShopifyProduct` (import), `price-audit.ts`
  (`/api/health/price-audit`, still on the daily cron), and `scripts/force-push-shopify.ts`
  (manual ops script) all trusted a 200 from Shopify's PUT/POST as proof the price actually
  persisted. All 3 now read back what Shopify stored and correct any mismatch via
  `writePriceVerified` — the same write-then-verify machinery `job1-sync.ts`'s daily push and
  `/api/cron/price-reconcile`'s hourly sweep have used since v0.5.77.0.

### Added

- **`price-reconcile` rotation** (`PriceReconcileCheckpoint`) — the hourly cron used to
  re-fetch the entire Shopify catalog every run; a single rate-limit mid-fetch threw away
  that whole hour's coverage. It now processes one Shopify page (250 variants) per run,
  resuming from a persisted `page_info` cursor, same checkpoint pattern as
  `shopify_push_checkpoint`/`phase1_checkpoint`. A full sweep of the current catalog
  completes in roughly 12-32 hours (one page/hour) — well inside "at least once a week" —
  and posts a dashboard notification when a sweep completes.
- **`price_floor_incidents` table** — a single, durable log (not purged) of every below-floor
  price detected and corrected, across all 5 write paths, with SKU, old/new price, source,
  and detection time. Surfaced via `GET /api/price-floor-incidents` and a new dashboard panel
  directly under "Alertes", so "how often does this happen, since when" has a real answer
  instead of a manual cross-reference of `price_history` and `sync_logs`.

## [0.5.92.18] - 2026-09-22

Dedicated recurring publish schedules for the 3 content-scale-chantier video formats
(`demand_gen_ext`, `before_after`, `assembly`), replacing the previous "approve → now+24h,
retry an hour later on collision" default with the same real-grid mechanism already used for
social posts, Reels and sequential ads.

### Added

- **3 new recurring grids** (`PublicationSchedule` shape, `src/lib/config.ts`): Demand-Gen
  élargi Mon/Wed/Fri 09:15 (1/day), Avant-Après Tue/Thu 13:00+13:30 + Sat 11:00 (2/day),
  Assembly daily 17:00 (1/day). Times deliberately distinct from `publication_schedule` and
  `video_schedule`'s existing anchors (09:00/10:00/12:00/18:00) so a real collision on the
  shared `(platform, scheduled_at)` slot stays rare rather than designed-in. Cadence sized to
  each format's backlog at launch (demand_gen_ext 4, before_after 10, assembly 9). Stored as
  settings (`demand_gen_ext_schedule` / `before_after_schedule` / `assembly_schedule`,
  `PublicationSchedule`-shaped, editable via the generic `/api/settings` route) — each falls
  back to its own default independently (`parseContentBatchSchedule`, not a shared default).
- **`approveOneContentBatchDraft`** (`content-batch-approval.ts`) — approving a draft with no
  explicit time now auto-assigns the next free slot on ITS format's grid (`getNextAvailableSlot`
  scoped by `contentType`), retrying up to 6 times past a slot lost to `QueueSlotTakenError` —
  mirrors `approveOneSequentialAd`. Manual replanning (an operator-chosen date/time) is
  untouched — approval never publishes anything itself, it only reserves when it WILL publish
  once the hourly `/api/cron/publisher` reaches that slot.
- **"Prochains créneaux" calendar strip on `/content-formats`** — a simple day-grouped,
  color-badged chronological list of every upcoming *scheduled* (`status='pending'`) item
  across the 3 formats (`GET /api/content-batches/calendar`, `getUpcomingContentBatchItems`).
  Draft rows are excluded on purpose: their `scheduled_at` is a generation-time placeholder,
  not a real reserved slot, so showing them would be misleading.

## [0.5.92.17] - 2026-09-21

Content-scale chantier merged: 3 new organic-video ad formats (`demand_gen_ext`,
`before_after`, `assembly`) driven by a trend+season priority selector, plus the
approval dashboard to review them — and a round-2 correction pass that replaces
one-off patches with generalized quality gates after Mat found real defects in the
first batch.

### Added

- **Trend+season priority selector** (`src/lib/selectors/content-priority.ts`) —
  combines 14-day sales velocity, active discount and a seasonal multiplier into one
  score, used by all 3 batch scripts to pick which SKUs get videoed first.
- **`demand_gen_ext`** (`scripts/batch-demand-gen-extend.mts`) — extends the
  hand-audited demand-gen pipeline to any priority SKU with source video.
  `src/lib/demand-gen-clean-window.ts` (new): dense ~1/sec Vision sampling, a strict
  dual-gate prompt (product fully visible AND no foreign text/logo, checked
  independently), and a genuine sub-window search at the real render duration —
  replacing a coarser analyzer that missed a flickering supplier logo (837-164WT,
  now permanently excluded) and a too-tight crop (830-243, Christmas tree never
  shown whole).
- **`before_after`** (`scripts/batch-before-after.mts`) — `classifyGalleryForBeforeAfter`
  scores up to 10 gallery images per SKU at once (not just the first/last) and can
  legitimately return "no qualifying pair" instead of forcing a bad match — fixed a
  case (830-323) where the only genuine neutral "before" shot was mid-gallery and
  never considered.
- **`assembly`** (`scripts/batch-assembly.mts`) — animated build-sequence clips;
  fixed a centering bug where ffmpeg's multi-line `drawtext` centers the widest
  line's bounding box only, leaving shorter lines visibly off-center (now one
  `drawtext` call per line, each independently centered).
- **Post-render verification** (`verifyRenderedClip`) — every `demand_gen_ext` clip
  is re-scored by Vision *after* compositing, with a prompt that explicitly ignores
  the pipeline's own intentional overlay (title band, delivery pill, logo) so it only
  flags genuine defects. A clip that still fails is never queued as a draft.
- Licensed Christmas/seasonal music track (Mixkit Free License) added to the
  category-based music pool, routed for `Home Furnishings > Holiday & Seasonal`.
- **`/content-formats` dashboard page** (3 tabs) + `QueueContentType` extended with
  the 3 new types (CHECK-constraint migration, mirrors the existing `sequential_ad`
  pattern) — review, approve and schedule generated clips from one screen.

### Known limitation (documented, not silently dropped)

`findCleanWindow` scores a candidate window by its *average* per-frame score, so a
window can still contain a bad moment if the camera pans within it (confirmed on
830-243 and 924-067V00WT). The post-render check catches the resulting bad clips and
withholds them rather than shipping the defect, but a real fix needs a sliding
*minimum*-score sub-window — left as a follow-up.

## [0.5.92.16] - 2026-09-20

Closes the catalog-freshness gap the 2026-09-20 investigation found: the existing
removed-from-feed reconcile (`removed-catalog.ts`) only zeroes qty for SKUs already
linked to a live Shopify product, leaving ~8,953 never-imported catalog rows with NO
reconciliation at all — some stale 160+ days while still showing a positive qty in the
Catalogue browser, which is why so many import attempts hit the (correctly working)
"no longer available at the supplier" warning added in the mixed-batch/feed-gone fix
(v0.5.92.13).

### Added

- **Catalog-freshness zero-out** (`runCatalogFreshnessZero`, `removed-catalog.ts`) — any
  product row, imported or not, whose `last_seen_at` is 21+ days old gets `qty` set to 0.
  Runs inside `runSyncInit`, the same daily cron path (`/api/cron/sync` → `runSyncFull`,
  06:00 UTC) as the existing removed-from-feed reconcile, right after it — not a new
  process. Non-fatal, independent of today's diff. Covers **both** never-imported
  catalog rows (the gap this closes) **and** already-imported ones — a single uniform
  rule, not two separate paths.
- Idempotent and self-healing: a SKU that reappears in a later Aosom feed is upserted
  with its real qty by the normal daily sync regardless of having been zeroed — no
  separate "excluded forever" flag exists to get stuck.
- No feed-completeness guard on this rule specifically (unlike the existing same-day
  reconcile): the 21-day window already absorbs a single truncated CSV day, and the rule
  only ever runs as part of a sync that itself executed, so a cron outage cannot create a
  false positive.
- `getCatalogFreshnessCandidates` (`database.ts`) — new minimal read (`sku, qty,
  last_seen_at` for every `qty != 0` row) backing the above.

### Dry-run (production, 2026-09-20, threshold=21 days) — confirmed, applied

- **3,218 products** zeroed on first run: 3,168 never imported + 50 already imported
  (persistent stragglers the same-day reconcile's rename-suspect guard leaves live —
  this rule is a slightly earlier catch of what the existing 30-day stale-catalog net
  would eventually draft anyway).
- Age breakdown of the affected set: 1,519 rows >90 days stale, 1,016 rows 60-90 days,
  683 rows 21-60 days.
- Numbers confirmed by the operator before merge; the next 06:00 UTC sync applies them.

## [0.5.92.15] - 2026-09-20

### Added

- **Catalog sort: "Nouveaux produits Aosom"** — new sort option in the Catalogue browser
  (`sort=newest`) ordering by `created_at` DESC, the product row's first-ever `INSERT`
  into `products` (a DB-level default, never touched by the daily upsert's
  `ON CONFLICT DO UPDATE`), which is the best available proxy for "first seen in the
  Aosom feed" — no dedicated `first_seen_at` column existed, and `created_at` already
  captures exactly that for any SKU discovered since the table's 2026-04-11 bulk seed.
  Known limitation, documented in code: the 85% of rows (10,269/12,013) created that
  single seed day all share one timestamp and sort as a same-date tail — correct,
  conservative behavior (never falsely promoted as "new"), but the sort is only fully
  meaningful for SKUs first seen after that date. `sku ASC` tiebreaks same-timestamp rows
  for a deterministic, pagination-stable order. Verified against production data: the
  top results are genuinely the most recently added SKUs (dated 2026-09-16 through
  2026-09-20), not an artifact of another field.

## [0.5.92.14] - 2026-09-20

Three safety nets around the import dashboard's automatic bulk push ("Generate All
Pending"), which until now generated content and pushed to Shopify back-to-back with no
quality check and no way to stop a bad batch early.

### Added

- **Pre-publish quality gate** — before `createShopifyProduct`, every product is checked
  for a clean primary image (`enforceCleanPrimaryImage`, already in place — cache hit in
  the common case since these images were classified once already at queue time), French
  copy (`detectDescriptionLanguage`, already validated 2026-09-11 against 1382 active
  products), and no supplier-brand leak (`forbiddenBrandsIn`, same canonical list
  `stripSupplierBrands` already strips). A failure sets the job to a new `needs_review`
  status instead of `done` — nothing is published, and the rest of the batch continues.
- **Post-publish safety net** — right after a successful push, fetches what Shopify
  *actually* serves and re-runs the same three checks against it, catching drift between
  generation and storage. A failure automatically unpublishes the product
  (`unpublishShopifyProduct`, new — mirror of the existing `publishShopifyProduct`), tags
  it `exclude-stale` so the publish-reconcile cron never silently republishes it, and
  surfaces in the dashboard's existing "Alertes" panel instead of leaving a defect live
  unnoticed.
- **Circuit breaker on the bulk batch** — past a minimum of 10 products processed, if more
  than 15% failed (hard errors + `needs_review` combined), the rest of the batch stops
  automatically with a dashboard banner, instead of continuing to publish against a likely
  systemic bug.
- Zero additional LLM calls in the common case for all three checks — the image check is
  a cache hit, French/brand checks are pure regex.

### Fixed (same-day, before the first production build)

- The circuit breaker's constants briefly lived in the same module as the (server-only,
  DB/API-backed) quality gates; importing them into the dashboard's client component broke
  `next build` on the PR's own preview deployment. Never reached production — caught before
  merge, fixed by moving the circuit breaker into its own zero-dependency module
  (`import-batch-guard.ts`).

## [0.5.92.13] - 2026-09-19

Two confirmed bugs in the import flow, reproduced live against prod before the fix:
submitting a mixed batch (one already-imported variant + a never-imported sibling of the
same PSIN group) silently queued nothing at all, and a SKU discontinued by Aosom between
being catalogued and clicking Confirm vanished with no error — both looked identical to a
full success (200 OK, 0 jobs, no explanation).

### Root cause

`queueForImport()` checked idempotency AFTER `mergeVariants()` folded a batch's SKUs into
one merged product per PSIN group — one already-imported variant anywhere in that merged
group discarded the WHOLE group, including siblings that had never been imported.
Reproduced with `501-004PK` (already on Shopify) + `501-004BK` (never imported, same
group): submitted together, 0 jobs. Separately, a requested SKU no longer present in
`fetchAosomCatalog()` (`840-158GN`, discontinued by the supplier) just never appeared in
`matched`, with nothing recording why.

### Changed

- Idempotency is now checked per requested SKU, before `mergeVariants()` runs, not per
  merged group after. A never-imported sibling now queues normally even when submitted
  alongside an already-imported one; a defensive post-merge re-check remains for the race
  window between the two.
- `queueForImport()` returns `{ jobs, skipped }`, where `skipped` names every requested SKU
  that produced no job and why (`already_imported` or `not_in_feed`) — propagated through
  `POST /api/import/queue`'s response and both CLI callers (`pilot-import.mts`,
  `mass-import-from-batch.ts`).
- Catalog UI: checkboxes for already-imported variants are now disabled (mobile card and
  desktop table row), and "select page" / the header checkbox skip them, so the mixed
  batch this bug depended on can no longer be assembled by hand. `sendToImport()` surfaces
  `skipped` via the existing error banner when nothing queued ("Ce produit n'est plus
  disponible chez le fournisseur, retiré de votre sélection."), or a blocking confirmation
  before navigating away on a partial batch.
- Verified unaffected: `createShopifyProduct`'s publish-as-active-on-create behavior.

## [0.5.92.12] - 2026-09-18

Social post text sometimes didn't match the product in the photo — Mat's report, confirmed
with draft #938 (a Halloween inflatable black cat) whose EN caption opened "This bedroom
collection sells out fast every time it goes on sale."

### Root cause

`mapProductTypeToScope` (`hook-selector.ts`) picks which pool of hooks and hashtags a post
draws from — outdoor, storage/kitchen, pets, bedroom, seasonal, etc. — from the product's
`product_type`. Several `SCOPE_RULES` entries checked BARE category prefixes ("Holiday",
"Home Décor", "Appliances") that can never match: the real Aosom/Shopify taxonomy always
prefixes them with "Home Furnishings > " (e.g. "Home Furnishings > Holiday & Seasonal >
Halloween Decorations"). Every product under Holiday & Seasonal, Home Décor, Appliances, or
Bathroom Furniture silently fell through every specific rule to the generic "Home
Furnishings" catch-all (`mobilier_indoor`) and got served furniture-shopping hooks and
`#deco #meubles #salon` / `#homedecor #furniture #livingroom` hashtags regardless of what was
actually in the photo. `social_hashtags_fr/en` compounded this: a single GLOBAL setting
(patio/garden-themed) applied to every post regardless of scope, so even correctly-scoped
posts carried `#jardinage #patio #mobilierexterieur`.

### Changed — generation pipeline (prevents future occurrences)

- `SCOPE_RULES` gained the real prefixed paths ABOVE the generic "Home Furnishings" rule
  (order matters — first match wins), plus a new `seasonal_decor` scope so Halloween/Noël/
  home-décor items stop being treated as furniture at all.
- Hashtags are now resolved PER SCOPE via a new `SCOPE_HASHTAGS` map + `hashtagsForScope()`,
  read at generation time by `generateBilingual` (`job4-social.ts`) instead of the old global
  setting — the tags now match the category, not a fixed patio default.
- These two changes are structural, not a data patch: every future `new_product` /
  `price_drop` / `stock_highlight` draft resolves its scope through the corrected table, so a
  new Halloween or Appliances product cannot regress into `mobilier_indoor` the way #938 did.
  (Landed via #480, ahead of this release's version bump.)

### Changed — one-time backfill (this release)

- 40 `facebook_drafts` (status draft/approved) generated BEFORE the fix above still carried
  the old mismatched hook + hashtags, including 2 with a `publication_queue` row due the same
  day. `generateBilingual` exported from `job4-social.ts` (no logic change — the exact
  function `triggerNewProduct`/`triggerPriceDrop`/`runStockHighlight` already call) and driven
  by a new one-shot script, `scripts/regenerate-scope-mismatched-drafts.mts`, which re-runs it
  for each affected draft with that draft's original trigger vars, then rewrites
  `post_text`/`post_text_en` and rebuilds any pending `publication_queue.payload` via the same
  `draftToQueueItems` the approve/schedule routes use, so what actually publishes matches the
  regenerated text.
- Executed against prod: 40/40 regenerated, 0 failures, 4 pending queue rows rebuilt.
  Verified live: no residual pre-fix hook text in any of the 40 drafts or their queue
  payloads.

## [0.5.92.11] - 2026-09-17

Dashboard catalog search buried real matches in noise instead of missing them — Mat's
report of "bed frame" seeming to be gone from the catalog.

### Root cause

`toFtsQuery` quoted every search token SEPARATELY (`"bed"* "frame"*`), which FTS5 reads as
an implicit AND of two independent prefix terms — matching any row containing both words
ANYWHERE, in any order. Measured on production: searching "bed frame" returned **100** rows
for **12** real bed frames; the other 88 were raised garden BEDs, mirrors with a metal
FRAME, a hammock stand with a day BED and a metal FRAME — all genuinely in Turso, none
missing, just buried. All 12 real bed-frame SKUs were confirmed present in `products` before
any code changed — this was never an Aosom→Turso sync gap.

The search was also blind to the category/taxonomy text: `product_type` carries the full
Aosom path ("Home Furnishings > Bedroom Furniture > Bed Frames") but was never indexed or
searched, so a term matching only the category, not a product's own title, found nothing.

### Changed

- `toFtsQuery` (`catalog-filters.ts`) now quotes the whole token sequence as ONE FTS5 phrase
  with the prefix operator on the outside (`"bed frame"*`), requiring adjacency instead of an
  unordered AND. Production: "bed frame" 100 → 23 rows (all 12 real matches retained),
  "patio table" 583 → 99, "dog house" 29 → 15 — same pattern each time.
- `products_fts` now indexes `product_type` alongside `sku`/`name` (schema migration in
  `database.ts`: FTS5 can't ALTER a virtual table's columns, so a pre-existing 2-column index
  is dropped and rebuilt; gated by a bumped rebuild marker, non-fatal — degrades to the LIKE
  fallback on failure). The LIKE fallback path also gained `product_type LIKE ?`.
- Dashboard catalog page (`/catalog`): added a "Sous-catégorie" dropdown next to the existing
  category select. No new data source — `product_type_counts` already stored every prefix
  level of the taxonomy path (`rebuildProductTypeCounts`); the page just discarded everything
  but the top level when building the category dropdown. `deriveSubCategoryOptions` (new,
  DB-free, testable) surfaces the next level down; picking one narrows via the existing
  `productType` prefix filter, unchanged.

### Known limitation (not fixed here — needs a human decision)

`products.name` is the raw ENGLISH Aosom title (see `catalog-name-is-english-fr-on-shopify`);
Turso has no French field at all. French search terms ("base de lit", "chaise de bureau")
return **zero** results even though the matching English product exists — confirmed on 5
French category terms, all 0. This is not a bug this fix can close: it would need either
backfilling curated Shopify FR titles into Turso (per-product Admin API calls, rate-limited)
or a translation layer — both bigger, separate scope. The new subcategory dropdown gives a
non-text browsing path around it for the dashboard's category-level use case.

## [0.5.92.10] - 2026-09-14

stale-catalog could not see the products it most needed to see.

### The blind spot

`getStaleImportedProducts` required `qty > 0`, framing the job purely as oversell protection.
That excluded the clearest discontinued case there is — a product BOTH sold out AND gone from
the Aosom feed — and nothing else caught those either: the removed-from-feed reconcile fires on
the day a SKU disappears, not retroactively. So they accumulated.

Measured against production: of the 179 feed-absent products still live in the Meta catalog,
**139 were invisible to this query for that reason alone**, while the cron reported a reassuring
`stale=44` every morning for weeks.

A sold-out stale product is not an oversell risk, but it is dead weight: `active` and published,
occupying a slot in the Meta catalog and showing up in on-site search as a permanently
unavailable result.

### Changed

- `qty > 0` removed from the query. The 30-day candidate list goes from **45 to 406**.
- **`WRITE_CAP = 250`** added to `computeStaleDrafts`, because unbounded was fine at 45 and is
  not at 406: 500ms a write is ~3.4min of writes alone inside a 300s cron that must also
  paginate the whole Shopify catalog first. The cap counts **writes**, not scans, so a run whose
  candidates are mostly already-drafted still reaches the ones needing work.
- `StaleCatalogResult.deferred` + the cron detail string now report what the cap held back.

Safe to cap because the pass is convergent and idempotent: candidates are ordered
`last_seen_at ASC`, an already-drafted product is skipped next run, and the cron is daily.

### Tests

7 new. The cap: stops at the limit and defers the rest, does not burn itself on no-ops, leaves a
normal under-cap run untouched, and converges across two runs with nothing lost or
double-drafted. The query: one pre-existing test asserted the *old* behaviour ("ignores a
product already showing zero stock") and is inverted, with the in-stock case kept explicitly so
the original oversell path stays covered.

## [0.5.92.9] - 2026-09-13

Same treatment as the catalogue import fix, applied to the rest of the dashboard:
a failed mutation now says so, in one shared banner instead of a system modal or
nothing at all.

- `components/error-banner.tsx` — one banner for the whole dashboard. `role="alert"`
  for failures, `role="status"` for successes (polite; nothing is wrong to report).
- `lib/api-error-message.ts` — one place that turns a failure into a sentence:
  `describeApiFailure` (HTTP status, tolerates a non-JSON body — a platform 504
  answers with HTML), `describePayloadFailure` (the `{success:false,error}`
  convention, where `res.ok` is true), `describeNetworkFailure`.
- **settings save** had no `else` AND no `try/catch`: a 504 threw out of the
  function mid-flight, so `saving` stayed true and the Save button froze with
  nothing said. It now reports the failure and deliberately keeps the dirty set,
  since nothing was persisted.
- **social** — the page's ten `alert()` modals are gone. Failures use the shared
  banner; the success notices keep their own tone rather than being painted red.
- **collections** — save and sync had no failure branch at all; both now report.
- **videos** — the status PATCH discarded its response entirely, so a rejected
  change was indistinguishable from an applied one. It now reports and skips the
  refresh instead of showing the row snapping back with no explanation.

Two of the six audited sites turned out to be false positives of the audit
heuristic and were left alone: the `settings` test buttons already render their
errors through `testResults` / `promptPreview`, and `videos` queue-reel already
renders its own per-language error line. Changing them would have been churn.

## [0.5.92.8] - 2026-09-13

Fixed the catalogue import button doing nothing on click — a real silent failure,
not just missing feedback.

Three faults combined. `queueForImport()` walks products sequentially and commit
2f24ff3 (2026-09-11) added `enforceCleanPrimaryImage()`, one LLM vision call per
product, without touching `maxDuration = 60`. Measured ~5 s/product in the Vercel
runtime logs, so any batch over ~11 products was killed mid-loop: 6 × 504 in 48 h,
1-3 jobs written out of the batch, against imports of 13 and 21 products that
succeeded on 2026-09-07. `catalog/page.tsx` then did `if (res.ok)` with no else,
so the 504 produced nothing on screen at all; and the Confirm button was never
disabled, so repeat clicks fired concurrent runs over the same SKUs — three within
two seconds were recorded, each re-paying for the vision call.

- **Timing is now a declared invariant.** `IMPORT` in `lib/config.ts` carries
  `ROUTE_MAX_DURATION_S` (300), `SECONDS_PER_PRODUCT` (5, measured),
  `FIXED_OVERHEAD_S` and `MAX_SKUS_PER_BATCH` (40), with the per-product cost
  spelled out. `tests/import-batch-sizing.test.ts` fails if a batch can no longer
  finish inside the budget, if the 20 % margin is eaten, or if `maxDuration` drifts
  from config. It also pins `maxDuration` as a numeric literal: route segment
  config is read by static analysis, so an imported value would be silently
  ignored — the same class of failure as the bug itself.
- **Failures are now visible.** `describeImportFailure()` maps each status to an
  actionable sentence: a 504 says the batch is partial and to check the Import
  page, a 400 over the cap names how many to deselect, a 401 says to log back in.
  It survives a non-JSON body (a platform 504 answers with HTML).
- **Double-click is blocked.** The Confirm button is `disabled` and `aria-busy`
  while in flight, shows "Importation en cours…", and the handler refuses re-entry.
  The in-flight flag is deliberately not cleared on success, so the async
  navigation to /import cannot leave a re-armed button behind.
- **The cap is shown before submit.** The selection is cumulative across pages and
  filters by design; over 40 the button turns red and disables, with a banner
  naming how many to deselect. Previously this only failed as a 400 the UI never
  displayed.
- **Import page failures now say why.** `updateJobStatus()` carries the reason, so
  a failed Generate/Push no longer shows the bare word "error" after the paid LLM
  call or the Shopify write has already been spent. A push that fails on a network
  timeout now tells the operator to check Shopify before retrying, since
  `createShopifyProduct` may have succeeded anyway.

Audited every other mutation in `src/app/(dashboard)/` for the same anti-pattern;
findings and the remaining lower-risk cases are in the PR.

## [0.5.92.7] - 2026-09-13

Fixed the dashboard crashing on load with an uncaught client exception (React #418
hydration bailout, then `TypeError: Cannot read properties of null (reading
'toLocaleString')`) — root cause found and fixed, not just papered over.

`GET /api/dashboard/llm-usage`'s `maintenance` pool is uncapped by design
(`poolBudget("maintenance")` returns `Infinity` when `LLM_MAINTENANCE_DAILY_BUDGET` is
unset — see `llm-budget.ts`). `NextResponse.json()` calls `JSON.stringify` under the hood,
and `JSON.stringify(Infinity)` silently produces `null` on the wire — there is no way to
send `Infinity` over JSON. `llm-usage-panel.tsx`'s `usage.pools.map(...)` called
`fmtTokens(p.budget)` = `p.budget.toLocaleString()` with no null guard, so every single
dashboard load threw the moment it rendered the maintenance pool's card.

This bug shipped in v0.5.89.0 (2026-09-07, `833477f`) when `maintenance` was added to the
usage panel's `POOLS` list — three full weeks before it was diagnosed here, unrelated to
any of the v0.5.92.x sync/image-compliance work landed this week.

- `route.ts`: sends `budget: Number.isFinite(budget) ? budget : null` explicitly (same
  bytes as before — the point is the client contract is now `number | null` on purpose,
  not `number` that quietly turns into `null` for one specific pool).
- `llm-usage-panel.tsx`: `PoolUsage.budget` typed `number | null`; the card renders
  "illimité" instead of crashing when null. `PoolUsage["pool"]` also gained `"maintenance"`
  (it was already sent by the API, unlabelled, silently rendering a blank pool name).
- New regression test (`dashboard-llm-usage-route.test.ts`) locks the exact wire shape:
  round-trips the response through `JSON.stringify`/`JSON.parse` and asserts the
  maintenance pool's budget is `null`, never `Infinity`/`NaN`.

## [0.5.92.6] - 2026-09-12

v0.5.92.5 guarded the cron path and left the dashboard trigger open. Closing that.

`runSync({shopifyPush:true})` — reached from `POST /api/sync/trigger` — mirrors the cron's
work but had none of its guards, and was **strictly more dangerous than the cron it
mirrors**: it called `computeDiffs` → `applyToShopify(diffsForPush, …)` with no
plausibility check, no `last_seen_at` stamp, no archive breaker, and **no chunk cap**, so
it applied *every* diff in one pass where `runShopifyPush` does 10. On the 2026-09-12 feed
it would have drafted the whole catalogue in a single run rather than over 45 days.

### Fixed — the same four guards, same thresholds

- **`assertFeedPlausible`** before the diff *and* before the dry-run return, so a dry run
  also surfaces a bad feed. Baseline is `phase1Cp.totalProducts`, already in scope from the
  existing F3 concurrency guard and exactly the right number: "products in the Aosom feed
  at the last Phase 1 init".
- **`markSkusSeen`** next to `refreshProducts`, i.e. *after* the dry-run return — it is a
  write, and a dry run must not perform it. Without it a manual sync on a quiet day left
  the same empty "seen today" set that let the cron archive the catalogue.
- **`guardMassArchive`** on the full computed set, with the operator notification.
- **Per-run chunk cap** at `SHOPIFY_PUSH_CHUNK_SIZE` (10). `computeDiffs` sorts
  price-affecting diffs first, so a capped run drains the money-affecting corrections
  first. `runSync` deliberately does **not** touch `shopify_push_checkpoint` — that belongs
  to the cron — so the remainder is picked up by the next Phase 2 run at 08:00 UTC.
- `SyncResult` gains `archivesBlocked` and `pushDeferred` so the dashboard sees both.

### Already safe, verified not assumed

`runRemovedFromFeedDraft` (Phase 6b of the same push branch) is the *other* mass-unpublish
vector here, and it already carries its own coverage guard — `MIN_ACTIVE_COVERAGE = 0.8`
on active-SKU coverage, which refuses to act on a suspect feed. Left untouched.

### Tests

7 new tests driving the incident through the manual trigger: 1,349 archives against 1,382
active are blocked while a legitimate tags diff applies in the same run; 40 archives under
the ceiling are capped to 10 with 30 deferred; 6 real removals still archive; an empty feed
and a sub-50% feed each throw *before* any DB or Shopify write; `last_seen_at` is stamped on
a quiet day and never on a dry run.

The tags diff is used as the "surviving legitimate diff" rather than a price diff because
the price branch runs through `writePriceVerified` → `fetchVariant`, which these mocks do
not provide — the assertion would have passed vacuously, which is the trap PR #464 already
walked into once.

⚠️ The suite's **default** feed fixture was an *empty* feed, which `assertFeedPlausible`
now correctly rejects. It is now a healthy 120-product feed matching the snapshot, so
`toWrite` stays empty exactly as before while the feed itself is plausible. Seven existing
`runSync` tests depended on that default; none of their assertions changed.

## [0.5.92.5] - 2026-09-12

Phase 2 unpublished 30 live, in-stock products this morning. Every component reported
success while it happened. This closes the chain at all four points.

### What happened

`csv-precache` validates the Aosom download against `MIN_CSV_ROWS = 8_000`. Aosom's
catalogue drifted down to ~7,960 rows, so from 2026-09-10 18:00 UTC every run died on
`CSV has only 7962 data rows (min 8000)` — a 0.5% shortfall against a hardcoded number,
rejecting a perfectly good feed. The blob cache stopped being written.

`fetchAosomCatalog` prefers that cache with no age limit, so Phase 1 re-read the same
frozen 2026-09-10 snapshot for two days. On 09-11 the DB converged to it (1,345 rows
written). On 09-12 the feed was byte-identical to the DB, so `diffProductsLight` returned
zero inserts and zero updates, `totalChunks` was 0, and `refreshProducts` — the only
writer of `products.last_seen_at` — never ran.

That is the hinge. `last_seen_at` is read as "this SKU was in the feed" by
`getAllProductsAsAosom`, stale-catalog, inventory-sweep and stock-reconcile, but it was
only ever written for SKUs that *changed*. The two readings agree on any day with churn
and diverge completely on a day with none. So `getAllProductsAsAosom()` returned 0 rows,
`computeDiffs` concluded that all 1,382 active products had left the Aosom catalogue, and
queued 1,349 archives. Phase 2 drained 30 of them at 10 per run across 08:00/08:15/08:30.

No step was buggy in isolation. What was missing everywhere was a statement of what a
plausible result looks like.

### Fixed

- **`last_seen_at` now means what every reader thinks it means.** New `markSkusSeen()`
  stamps every SKU present in the feed during Phase 1 init, changed or not (~16 batched
  UPDATEs for 8k SKUs, ~2s). Presence and change are different facts; Phase 2 asks about
  presence. This alone makes the failure mode impossible.
- **Phase 2 refuses a mass archive** (`guardMassArchive`). Archives above
  `max(20, 5% of active products)` in one computed pass are dropped and the operator is
  notified. Measured on the whole diff set, not the 10-diff chunk: per-chunk the incident
  looked like an ordinary "10 products left the feed", and only the full set (1,349 of
  1,382) showed what was happening. Price, stock, image and tag diffs in the same run are
  untouched — a poisoned archive set must not also cost the store a day of stale prices.
- **Phase 1 refuses an implausible feed** (`assertFeedPlausible`): empty, or under 50% of
  the last good run. It throws before anything is written, so the previous checkpoint —
  the last state known to be good — survives, and the run is recorded as `failed` with a
  notification instead of a silent success.
- **The stale cache is no longer silent.** `fetchAosomCatalog` skips a blob older than
  26 hours (precache runs every ≤10h) and falls through to the live CDN. If Aosom is also
  unreachable it throws, which is the wanted outcome: Phase 1 stops rather than syncing a
  two-day-old catalogue.
- **`csv-precache`'s floor no longer fights the catalogue.** The absolute row floor drops
  8,000 → 4,000 and a self-adjusting check is added (reject under 70% of the last cached
  size). A fixed floor set near the live value becomes a landmine the moment the live
  value drifts.

### Honest scope

`assertFeedPlausible` would *not* have caught this incident: the feed was a healthy 8,018
rows, frozen rather than small. What closes this specific chain is `markSkusSeen` plus the
archive guard; the feed-plausibility and staleness guards are defence in depth for the
adjacent failures.

24 tests, 16 of them pure unit tests of the two circuit breakers, all anchored on the real
numbers from that morning. Two pre-existing fixtures that modelled "no changes" as an
*empty feed* were corrected to use a populated feed matching the snapshot — that exact
conflation is the bug.

### Repair applied separately (no code)

The 30 products were restored to `active` + published and verified on the storefront
(30/30 HTTP 200, 30/30 buyable); the catalogue audit is back to 1382 active / 703 FR /
679 EN, identical to the pre-incident figures. Today's `shopify_push_checkpoint` was
marked `done` to neutralise the remaining 1,319 invalid archive diffs.

## [0.5.92.4] - 2026-09-12

The 312-product queue is emptied, and the two reasons it could fill up again are closed: the
guard now applies the obvious cases itself, and the import pipeline stops creating them.

### Done — the whole backlog applied

All 312 pending proposals went through the real route (`POST /api/images/review`) against prod:
**302 gallery reorders + 10 feed uploads**, 0 failures. The 6 products with no clean photo
anywhere are untouched, as established. Verified against Shopify — not our own DB — on 30
products: 30/30 have the expected image at position 1, and every one of those photos is a
`compliant` verdict in the cache.

**~16% of the proposals had gone stale.** Shopify RE-INGESTED those photos between the audit and
now, which mints a new image id, so the stored `proposed_image_id` 404s while the photo is still
sitting in the gallery. Re-pointing the row by `imageUrlStem` (same photo ⇒ same verdict) fixed
all of them for zero Vision calls. Any deferred replay of a proposal queue needs that step, or
one proposal in six fails.

### Added — `hybrid` mode, now the default

A fourth `image_compliance_mode`: an **obvious** swap applies itself, an **ambiguous** one goes
to `image_review_queue`. Set to `hybrid` in production settings.

The rule is not "is there only one clean photo" but **"is the winner unique in its class"**. One
lifestyle shot against four packshots is not a coin toss — the coded lifestyle > white_bg
preference names a winner. What it cannot break is a tie *inside* a class:

| Clean candidates | Decision |
|---|---|
| exactly one, any background | **obvious** → applied |
| 1 lifestyle + N packshots | **obvious** → the lifestyle is applied |
| 2+ lifestyle, or 2+ packshots with no lifestyle | **ambiguous** → queued |
| model confidence < 0.75 on the pos-1 verdict or on the proposed photo | **ambiguous** → queued |

Deciding this requires scanning the WHOLE image set (`scanAllAlternatives`) instead of stopping
at the first clean photo, so hybrid costs more Vision calls than the other modes. The other
modes keep the cheap partial scan, and a plan without a full scan is never labelled — a
decision from a partial view would be a guess dressed up as a fact.

A feed-only candidate is still **never** applied unattended in any mode: promoting it means
uploading a photo to a live product, well past "reorder what is already there".

### Added — confidence is no longer thrown away

`STRICT_OVERLAY_PROMPT` has always asked for a `confidence`, and the parser always discarded it.
It is now parsed, persisted (`image_classifications.confidence`) and used to route a hedged
verdict to a human. The 3,127 rows cached before this stay `NULL` — **unknown, never "low"**;
reading them as low-confidence would send the entire back catalogue to the queue.

### Added — the import guard (no more recurrence)

`enforceCleanPrimaryImage` runs inside `queueForImport`, after image curation and **before the
product is ever written**. If the candidate pos-1 carries text and a clean photo exists in the
imported set, the clean one is promoted at creation. Every one of the 312 queued products was an
import that went live with a dirty primary image and got corrected weeks later, after customers
had already seen it.

It fails safe in every direction — classification error, empty list, or an all-dirty set returns
the list UNCHANGED and logs the case. An opinion about an image never blocks an import.

Cost, measured from the 1,730-product audit profile rather than estimated: 81.6% of products
have a clean pos-1 (1 call), 18.0% need a scan averaging 5.52 calls → **1.853 calls/product**. At
the measured 349 imports/month that is **~616k tokens ≈ $0.81/month** — above the $0.54 quoted
earlier, which assumed 1.23 calls/product and ignored how many images a dirty product walks
through. Charged to `batch`, not `maintenance` (that pool is scripts-only by design and this is a
production path); 20k tokens/day against a 1.3M/day cap is 1.6% of it.

### Added — `uploadProductImageToFirstPosition`

The missing half of the guard: `POST /api/images/review` used to refuse a feed-only proposal
with a 422 because there was no image id to reorder. It now ingests the photo, confirms it
settled at position 1, and writes the new Shopify id back onto the queue row so a re-run
reorders instead of uploading a duplicate.

## [0.5.92.3] - 2026-09-12

### Fixed — the daily sync was replacing French product descriptions with English

Half the live catalogue was reading in English on a French store. 679 of 1382 active products
showed the raw Aosom supplier copy instead of the French text written at import, and 518 of them
printed the supplier name straight into the product page.

The daily Shopify push compared the feed's English `description` against the product's curated
French `body_html`. Two different languages never match, so the check reported "the description
changed" for every product on every run, and the push wrote the English feed copy over the French
one. Ten products per cron run, three runs a day, every day since 2026-04-05 — a slow burn nobody
could see, because each product only flipped once and then went quiet.

The feed is no longer treated as a source for authored text. `body_html` now has a single writer,
`createShopifyProduct`, at import. Price, stock, images and tags still sync from the feed exactly
as before. Seven regression tests lock the boundary at both layers: the diff can no longer
manufacture a description change, and the push refuses to write `bodyHtml` even if one reaches it.

This stops the damage. The 679 products already flipped are restored separately.

## [0.5.92.2] - 2026-09-12

Two more from the QA pass, both in the Judge.me snippet, both EN-side.

### Fixed — "See all reviews" 404'd on the English storefront

`routes.root_url` is `/` on FR but `/en` with **no trailing slash** on EN, so
`| append: 'pages/avis-clients'` produced `/enpages/avis-clients`. The separator is now written
explicitly and the FR double slash collapsed afterwards: `/pages/avis-clients` on FR,
`/en/pages/avis-clients` on EN. The FR link was correct all along, which is exactly why a
FR-only check would have missed it.

### Fixed — a lone review card pinned to the left of a 1440px viewport

The shop has 2 reviews, so the carousel track does not overflow on desktop and the single card
sat hard against the left edge. `justify-content: safe center` centres the cards while they fit
and falls back to `flex-start` once they overflow — plain `center` would clip the first card's
left edge on a scrolling track.

## [0.5.92.1] - 2026-09-12

Two defects the first QA pass on the draft theme turned up.

### Fixed — a measurement diagram was serving as a category cover

The subcategory tile cover was the best-scoring product's position-1 photo. For "Foyers
extérieurs" that photo is a DIMENSIONED SPEC DRAWING (52 cm / 33 cm annotations burned in), and
several other tiles came back as white-background cut-outs sitting directly under a main category
grid that is all room photography. `isSpecImageUrl` did not catch it: it matches URL keywords and
these filenames carry none.

`resolveTileCover` now runs two passes over a wider candidate pool (12 SKUs, up from 5) — first
the best-scoring product tagged `lifestyle-verified`, whose position-1 photo is an in-room shot by
definition, and only then any photo at all. Six of the eight tiles changed cover.

### Fixed — 136px of dead space under the trust bar

The four new custom-liquid sections did not set `padding_top`/`padding_bottom`. Dawn's schema
defaults them to 40px each, and every other custom-liquid section on this page already zeroes
them, so the trust bar rendered 159px tall for a 23px band. Each snippet owns its own vertical
rhythm; the wrapper contributes none. `apply-landing-refonte.mjs` is idempotent now too, so it can
be re-run against an already-converted theme.

## [0.5.92.0] - 2026-09-12

Landing page refonte: the top of the page is now ranked by what is actually moving, not by a
hand-picked collection. Everything below is computed from data the daily sync already writes to
Turso — there is no new call to Aosom (programmatic requests there 403).

### Added — a composite trend score (`src/lib/trend-score.ts`)

Two signals over a rolling 14 days, each normalised to 0..1 before they are combined, weighted
**60% velocity / 40% price drop**. Velocity is revealed demand — the only signal that says a real
customer chose the product — so it leads; the discount is an offer rather than a behaviour, but it
is what makes a tile worth clicking, so it gets a substantial share rather than a token one.
Neither component is new logic: velocity reuses the `stock_change` sum from
`selectors/best-sellers.ts` ("Fastest Selling"), the discount reuses `compareAtSubquery` from
`selectors/map.ts` through the store's canonical `discountPct()` ≥10% gate
(`selectors/price-drops.ts`). Out-of-stock products are excluded at every level.

Two normalisation decisions that the live data forced:

- **Velocity is log-scaled against p99, not linear against p95.** Velocity is brutally
  long-tailed (p50 = 6 units, p95 = 29, max = 604). Linear/p95 pinned 113 products at exactly
  1.0, so the velocity component was constant across the whole top of the ranking and the
  ordering was silently decided by the discount alone — 9 of the top 10 sat at vNorm = 1.00.
  log1p/p99 cuts that to 3 of 10 and lets a deeply-discounted slow mover trade places with a
  fast mover at list price, which is the entire point of a composite score.
- **The discount anchor is FIXED at 50%, not max-normalised.** Max-normalising would hand a 2%
  rabais a perfect score in a week where nothing is on sale.

### Added — subcategory ranking, de-overlapped

Collection score = mean of its top 5 product scores (a sum just ranks collections by size; a full
mean lets a 4-product collection with one hot item outrank a busy one), with a 3-product floor.
Candidates come from the **live Shopify smart collections**, not `collection_mappings` — 6 of that
table's 14 distinct sub-role collection ids 404 on both REST and GraphQL, so tiles built from it
would have linked to dead collections. The ~90 collections whose rules are all `type contains`
can be evaluated against `products.product_type` offline, which is a real ranking pool.

Two filters keep the grid useful: Shopify's subcategories nest, so a containment check drops
near-duplicates (without it the eight tiles collapsed into four ways of saying "office desk"),
and no top-level category may take more than two tiles.

### Added — `trend_scores` table + weekly cron

`GET /api/cron/trend-scores`, **Mondays 07:50 UTC** (03:50 America/Montreal) — the quietest hour,
deliberately after the 06:00/06:30 sync so the window is fresh, and off the :00/:30 marks the
other crons crowd. Turso write only: it reads Shopify (collection rules, cover photos, EN titles)
but writes nothing there, which is why it needs no approval gate.

`GET /api/trending` serves both sections to the storefront (public, CORS-guarded, edge-cached
30 min). Tiles are served straight from stored metadata; product cards resolve their price live
from Shopify, because `products.price` in Turso is the SUPPLIER price, not the retail price — the
trap `/api/ugc-videos` hit in v0.5.54.24.

### Changed — landing page section order (draft theme only)

Hero → compact trust bar → "Les plus demandés cette semaine" → 8 main category tiles → 8 popular
subcategory tiles → Judge.me reviews → "Voir tout l'inventaire". The "pourquoi nos prix sont bas"
panel becomes a thin three-claim band; "Nouveaux arrivages" is removed and replaced by the
trend-ranked carousel; the reviews section moves up from position 12.

Both tile grids are real CSS grids — 2 columns mobile, 4 desktop, natural wrap. The main category
grid's mobile **swipe carousel** is gone (tile set and labels untouched), so all 16 tiles are
reachable without a horizontal gesture.

### Changed — Judge.me section, five improvements

Overall rating badge opening the section; reviews with customer photos sorted first; a carousel
instead of a stack; a visible "Achat vérifié" badge fed by Judge.me's own `data-verified-buyer`;
and a "Voir tous les avis" link to `/pages/avis-clients`. The app's native `featured_carousel`
block returns an empty item wrapper (re-probed 2026-09-11 — no featured reviews are configured),
so the carousel is built over the app's own rendered review markup rather than on a block that
renders nothing.

### Changed — the stale "759+ produits" statistic

Replaced in all three places it appeared on the landing page (`lc_hero`, `why_us`, `lc_howit`)
with "Des centaines de produits en stock, livrés cette semaine".

### Added — 41 EN translations

40 of the 74 rankable subcategory collections had **no EN title at all**, plus the
`/pages/avis-clients` page. Today's eight tiles happen to be translated, so the gap would only
have surfaced weeks later as French labels on furnishdirect.ca once the weekly re-rank rotated
them in. Registered through the Translations API — no theme or product edits.

## [0.5.91.0] - 2026-09-11

Two things that looked like bugs, investigated. One was real, one was a story.

### Fixed — a failed token-counter write is no longer invisible

`budgetedCreate` recorded usage inside `try { … } catch {}` with an empty body. A counter write
that failed therefore left NO trace anywhere: the call succeeded, Anthropic billed it, and
`daily_llm_budget` silently under-reported. It now logs `UNRECORDED SPEND` with the pool, the
input/output split and the cause. Bookkeeping stays best-effort — a counter failure must never
throw away an already-paid-for generation — it is just never silent.

### Investigated — the `maintenance` pool was not broken

Its counter read zero since creation while ~2M tokens of pos-1 audit had supposedly gone
through it. The write path turned out to be fine; the timeline was the answer:

- the 1,730-product audit **finished at 20:43** (checkpoint mtime),
- the commit introducing the pool (`833477f`) **landed at 20:55**.

The whole audit ran on code that billed `batch` — which is exactly why it blew the 1.3M cap,
blocked imports/blog/social, and had to be zeroed by hand mid-run. The pool was the remedy,
written after the incident, and had never served a single call. Verified against production the
same day: a real vision call charged to `maintenance` increments the table (+929 tokens, vs the
~952 tokens/call measured at 512px). Pinned by tests, including the "counter write fails → it
gets logged" case.

### Added — replacement priority: lifestyle > white background > overlay

`auditProductPos1` now prefers a lifestyle shot when the image set holds several clean
candidates. It is an **ordering, not a filter**: a clean white packshot still beats an overlay
at pos-1 every time, which is what the rule is for.

The rank comes from `classifyImageBackground` (the pixel heuristic already in
`variant-merger.ts`) — it downloads images but spends **zero Claude tokens**. `unknown` ranks in
the MIDDLE so a detection failure can never demote a photo below a KNOWN packshot, and an
all-unknown set degrades to exactly the previous gallery order. Sorting rather than collecting
every clean candidate keeps the vision cost identical: the scan still stops at the first clean
image. `preferLifestyle: false` restores the v0.5.90.0 behaviour.

### Measured — what the new rule actually changes today: nothing

A zero-token re-analysis (cache-only classifier, 1,703 cache hits, 0 calls, 0 writes) over all
318 products whose pos-1 carries an overlay:

- **the 6 "no clean alternative" are confirmed, not an oversight.** Every image in each set was
  scanned (7/7, 14/14, 15/15, 14/14, 15/15, 7/7) and every one carries an overlay. There is no
  clean white-background photo sitting unused — the premise that only lifestyle images could
  trigger a proposal was not the code's behaviour.
- **the classifier is binary** (`{compliant, reason}`) and its prompt forbids judging the
  background, so a clean packshot has been an eligible replacement since day one. Proof from the
  queue itself: **24 of the 312 pending proposals are white backgrounds**, 284 lifestyle, 1
  undetermined.
- **0 proposals change.** The single apparent difference (`836-068BK`) is the SAME photo under a
  new Shopify URL after a re-ingest — identical `imageUrlStem`.

So the ordering is insurance against a future set where it matters, not a fix for a live defect.
Nothing was written to `image_review_queue` (still 312 pending) and nothing to Shopify.

## [0.5.90.0] - 2026-09-11

A catalogue-wide audit of every product's primary image, and the pos-1 guard turned from
auto-swap into human approval.

### Added — pos-1 image audit + approval queue

**`image-compliance-audit.ts`** is now the single verdict engine behind both the mass audit
and the daily sync guard, so the two cannot drift apart on what "clean" means. It classifies
the pos-1 image, then walks the rest of the image set for the first clean alternative.

The candidate set is the Shopify gallery **union** the Aosom feed (`products.image1..7`). The
gallery is not a superset: measured on a random sample, ~3 products in 8 carry feed photos
absent from Shopify, because the feed rotates images after import. A feed-only candidate is
reported as `source:"feed"` and never applied automatically — it needs an upload first.

`imageUrlStem()` reduces the Aosom original, the Shopify copy (`_<uuid>` ingest suffix) and
Shopify's `_WxH` resize to one photo identity, so `image_classifications` caches a verdict per
PHOTO. A second full pass over the catalogue costs ~0 Claude calls.

**`scripts/audit-pos1-compliance.mts`** — dry-run over the whole catalogue, resumable JSONL
checkpoint, HTML+CSV report with before/after thumbnails. It has no `--apply`.

First full run (1,730 live products): **1,412 compliant · 312 fixable · 6 with no clean
alternative · 0 errors.**

### Changed — the guard asks before it writes

The pos-1 guard shipped in **PR #386** (v0.5.54.28) is **kept, not replaced** — the classifier,
the candidate ordering and the `image_checked_at` budget mechanism are all its work. What
changes is the POLICY: it used to apply the swap itself, and now it asks first. It had reached
only 137 of 1,730 products in ~7 days at 20 calls/day, applying 19 unreviewed swaps.

`runImageCompliance` gained a mode, read from the `image_compliance_mode` setting (no deploy
needed to change it):

- **`queue` (new default)** — the proposal lands in `image_review_queue`; **nothing reaches
  Shopify**. A human decides on `/images`, two thumbnails side by side. `POST
  /api/images/review` is now the only path that turns a Vision verdict into a Shopify write.
- **`auto`** — the previous behaviour, kept.
- **`off`** — no-op.

A product whose whole image set is dirty is still never queued (nothing better to offer); it
is logged and marked checked, per spec.

### Added — the `maintenance` LLM pool

A full audit is ~2,500 vision calls ≈ 2 days of the entire `batch` cap. Learned the hard way:
the first audit window drained the day's batch pool and blocked imports, blog and social
generation until the counter was restored.

`ClassifyOptions.maintenance` charges to a third pool, **uncapped** but still counted and
shown on the usage dashboard — a silent bypass would have hidden the spend. Cap it with
`LLM_MAINTENANCE_DAILY_BUDGET`. Scripts only. The repo-wide guard forbidding a bare
`client.messages.create()` stays intact: only the POOL changes, never the entry point.

### Fixed

- `classifyProductImage` used `max_tokens: 200`, which truncated the JSON mid-object on
  verbose verdicts and threw as "invalid JSON". Two products lost their audit to it over a
  1,730-product pass; raised to 400, zero losses.
- Classification at 512px instead of 1024px halves the cost (952 vs 1,961 tokens/call) at
  97.9% agreement over 48 images. The single divergence was a MISSED overlay, i.e. the safe
  direction — a fix is skipped, never a bad swap proposed.
- The audit script re-tries a checkpointed `error` (usually a rate-limit burst) on a later
  window, up to `--max-attempts`, instead of freezing it as a permanent verdict.
- `--queue-only` enqueues a FINISHED audit from its checkpoint. `--queue` only fires on
  products the run itself audits, so a completed audit could not be enqueued at all.

### Operational state at merge

`image_compliance_mode` is set to **`queue`** in production settings, and the 312 proposals
from the dry-run are already in `image_review_queue` with status `pending`. Nothing has been
written to Shopify: six queued products were sampled against the live store and all six still
carry their non-compliant pos-1 image, with zero `sync_logs` image rows for the session.

## [0.5.89.0] - 2026-09-10

A third organic content format reaches a real batch, and the audio pool gained a bed and
lost one.

### Added — assembly clips as an organic format

`scripts/poc-assembly.mts` graduated from a 3-clip proof to a 10-video batch: one clean trim
of a UGC assembly clip, a generic caption naming only the category, the family bed, and
nothing else. No Ken Burns, no Hormozi sequence, no price, no product name — the format lives
on looking unproduced, and a sales script over it kills the thing that makes someone watch.

Coverage is 5 families (extérieur 2, bureau 3, intérieur 3, animaux 1, enfants 1). Animaux and
enfants are thin because the 69 downloadable UGC clips hold exactly one convincing assembly
clip each.

The selection now lives in `asm-batch-v1.json` — sku, family, the second where assembly
actually happens, caption. The proto's equivalent was never committed and was lost with a
terminal, which cost a full re-derivation from contact sheets.

Six clips were rejected on inspection: five carry burned-in English text or a promo code, and
`835-824V00BK` has "AOSOM / HOMCOM Bar Stools Set" burned into its first frame.

The rendered .mp4s stay out of the repo, as the videos always have. They are published by
hand so a trending TikTok/Instagram sound can be laid over them — the family bed is a rhythm
reference, not a final mix, and the cuts are timed to the action rather than to the music.

### Changed — bureau plays Golden Storm

`mixkit-corporate-22` was rejected on listening: too downbeat under assembly footage, which is
all forward motion. The measurement agreed — 194 onsets/min, the slowest-moving bed in the
pool. Replaced by "Golden Storm" (Mixkit id 470, Diego Nava, Mixkit Stock Music Free License
verified per track), 221 onsets/min, gain 1.24.

The livelier "Motivating Mornings" (id 33, 215 onsets/min) was rendered first and dropped: it
is a build, 6.6 dB between its quietest and loudest entry point against 0.9 dB for the bed it
would replace. `TRACK_GAIN` applies one averaged gain per track while each ad enters at a
hash-derived offset, so two bureau ads would have landed up to 6.6 dB apart — the exact defect
the gain table exists to prevent, and it showed in the first render. Golden Storm holds 3.6 dB.

### Removed — corporate-22 from every automatic pick

Dropping it from the family was not enough. Two paths enumerate `src/audio` directly and kept
reaching it: `pickMusic`'s no-family fallback (any product type matching no family) and the
slideshow picker (`listAllMusicTracks`/`pickMusicTrack`, plus `getDefaultMusicTrack`, which
takes whatever sorts first — and "mixkit-corporate-22" often does).

Retirement is a list in `src/lib/music-retired.ts`, not a deleted file: `src/audio` is
gitignored, so deleting works only on the machine that deletes while every other clone keeps
the mp3 and both pickers read the folder.

The two paths differ on an all-retired pool by design. `pickMusic` throws on an empty pool, so
its filter yields the retired bed rather than crash a render; the slideshow renders silent by
design, so its filter is hard. The file and its `TRACK_GAIN` entry stay, so an explicit use is
still level-matched.

### Fixed — a suite that had been red, and a build that would have failed

Two problems from the same cause, pushing after `tsc` without running the tests:

- the family swap left two assertions in `video-ad-composer.test.ts` failing (the fixture pool
  never gained the new bed; one case still expected corporate-22 for Office Products);
- the family-in-filename change in `poc-assembly.mts` read `music.family.split(...)` on an
  optional field, which `tsc` rejects. `scripts/**/*.mts` is inside the tsconfig and the build
  does not ignore type errors, so it would have failed the Vercel build on merge. `tsx` runs
  transpile-only and never saw it.
## [0.5.88.0] - 2026-09-08

Two orphan collections joined the menu and the sub-category tiles. A third was left out on
the evidence, and a `menuUpdate` footgun was found and repaired the hard way.

### Added — Patio Chairs & Tables, Garden Lighting

`chaises-et-tables-de-patio-1` and `jardin-eclairage` had active products but no menu entry
and no tile. Both now sit under Extérieur & Jardin / Outdoor & Garden, in FR and EN:

- `Chaises & Tables de patio` / `Patio Chairs & Tables`, after Mobilier de patio
- `Éclairage de jardin` / `Garden Lighting`, after Jardinage & Serres

The `subcategory-banner.liquid` map is rebuilt from the menu, so the tiles followed
automatically. 10 tiles → 12, both locales, no duplicate handle.

### Not added — jardin-decoration

All 28 of its products are already in `Jardinage & Serres` — a 100% subset. Adding it would
have put the same catalogue behind two adjacent nav entries. Left out pending a decision on
where those products belong.

### Overlap measured before touching anything

`chaises-et-tables-de-patio-1` vs `patio-chaises-longues`: **9 products in common, Jaccard
9.5%** (12.7% of the first, 27.3% of the second). Low, and the shared items are all folding
loungers that legitimately sit in both. Keep separate; do not merge.

The real duplication is elsewhere: `chaises-et-tables-de-patio-1` shares **51 products with
`patio-mobilier` — 71.8% of itself**. Worth revisiting, but it keeps 20 exclusive products,
so it earns its own entry for now.

### Fixed — menuUpdate destroys menu-item translations

`menuUpdate` recreates every item with a new id, which orphans every translation registered
against the old `gid://shopify/Link/<id>`. Adding two items silently wiped **90 of 92** EN
menu translations and reverted the live EN nav to French. All 90 were re-registered against
the new ids and verified at 92/92.

Any future `menuUpdate` on `taxonomie-categories` must re-register the full translation set
immediately afterwards. Checking the item count is not enough — the tree survives, the
translations do not.
=======
## [0.5.87.0] - 2026-09-08

`VERSION` is back in sync with `package.json`, and a test now fails when they drift apart.

### Fixed — VERSION sat five releases behind

`VERSION` held `0.5.78.0` while `package.json` and the CHANGELOG had moved to `0.5.82`.
The repo carries the version twice on purpose — `VERSION` is the 4-digit source of truth,
`package.json` the npm-valid 3-digit translation, because npm rejects a fourth component —
and `/ship` writes both in one step through `gstack-version-bump`. The releases v0.5.79.0
through v0.5.83.0 bypassed that path and edited `package.json` by hand, so `VERSION` was
never written.

Nothing in the repo noticed: no CI job, no script and no test reads `VERSION`, so the two
files could disagree indefinitely. `/land-and-deploy`'s drift check reads
`git show HEAD:VERSION`, so it was comparing against a value four releases stale.

### Added — a guard that survives bypassing the release path

`tests/version-file-sync.test.ts` asserts that `package.json` is exactly the first three
components of `VERSION`, that both match their expected shapes, and that the newest
CHANGELOG heading equals `VERSION`. The failure message names both values and points at the
release path rather than just reporting two unequal strings.

This lives in the repo rather than in the bump tool deliberately. The tool is not broken —
it was never called. A check inside it cannot catch a release that goes around it; a test
can, because `/ship` gates on a green suite before every PR.
=======
## [0.5.86.0] - 2026-09-08

Theme ids are no longer hardcoded. `getLiveThemeId()`, `getDraftThemeId()` and
`getBackupThemeId()` read them from `themes.json` on use, so a publish can no longer
leave a constant pointing at the wrong theme.

### Fixed — the constants went stale on every publish

`LIVE_THEME_ID` / `DRAFT_THEME_ID` / `BACKUP_THEME_ID` had to be re-pointed by hand after
each publish; PRs #411, #424 and #441 exist only to do that. Between a publish and its
re-point PR, `LIVE_THEME_ID` names a theme that is no longer live — and a checkout that
predates the re-point carries those wrong ids indefinitely. The write guard itself has
asked Shopify since #433, so production was not reachable, but anything reading the
constants to *choose* a target was working from a value nobody had re-read.

### Added

- `getLiveThemeId()` — the single `role: "main"` theme. Throws, listing every theme, when
  zero or more than one claims it, rather than handing back a guess.
- `getDraftThemeId()` / `getBackupThemeId()` — newest and second-newest `unpublished` by
  `updated_at`. Names are useless here (the live theme is called "DRAFT DE TRAVAIL"), so
  recency is the only signal; when the top two share a timestamp they throw with the full
  list and take an explicit `{ themeId }` instead of coin-flipping.
- `listThemes()` — one cached `themes.json` fetch per process, now shared with
  `themeRoles()` instead of each doing its own request.

### Changed

- 71 scripts migrated off the constants to the resolvers.
- `getAsset` / `putAsset` default to the resolved DRAFT instead of the `BACKUP_THEME_ID`
  constant. The old default meant that a publish promoting the backup theme turned every
  omitted-argument call into a production edit; that is now structurally impossible.
- 11 new tests over the resolvers, including the zero-main and multiple-main cases.
Six music beds instead of two, chosen by what the product is rather than by hash across the
whole catalog.

### Added — music families keyed to the product taxonomy

Hashing across the catalog spreads beds evenly, which is exactly wrong for a brand: someone
who sees five of our ads should hear a category, not a shuffle. The family is picked from
`product_type`; the hash then desynchronises WITHIN it, the same trick one level down.

| famille | piste | product_type |
|---|---|---|
| exterieur | joyinsound + sigmamusicart *(inchangé)* | `Patio & Garden%` |
| interieur | `mixkit-lounge-695` | `Home Furnishings%` |
| bureau | `mixkit-corporate-22` | `Office Products%` + `Storage & Organization` |
| enfants | `mixkit-pop-250` | `Toys & Games%` |
| animaux | `mixkit-funk-1140` | `Pet Supplies%` |

Outdoor keeps the two original beds: that is what every published patio ad already sounds
like. Storage lives under `Home Furnishings`, so the `bureau` test runs before `interieur`;
a test pins that order.

The four new tracks are Mixkit, all carrying the **Free License** (commercial use including
online ads and social media marketing, no attribution). Verified per track rather than by
reputation — Mixkit mixes Free and Restricted in one catalog. On each genre page the track
count equals the "Free License" count and "Restricted License" appears zero times:
corporate-music 36/36/0, lounge 32/32/0, pop 36/36/0, funk 31/31/0.

### Fixed — the pool was not level-matched

Measured across the eight entry points, joyinsound sits at −9.3 dB and mixkit-funk-1140 at
−19.6 dB, and the code applied a flat `volume=0.22`. A pet ad came out roughly half as loud as
a patio ad — a category identity must not also be a volume difference.

`TRACK_GAIN` nudges each track toward a −10.5 dB reference, the level the two original beds
already average, so the approved creative barely moves. Output spread went **5.3 dB → 3.1 dB**.

### Fixed — the filename helper only split on "/"

It came out of a patch as `split(/[\/]/)`, which misses the backslashes `path.join` produces on
Windows, so every family silently fell back to the whole pool. The helper is now regex-free,
and the test fixture uses Windows paths — with forward slashes it passed while broken.

The mp3s are gitignored, so a family whose file is absent falls back to the whole pool and
says so in the render log rather than crashing a clone that never downloaded them.
## [0.5.85.0] - 2026-09-08

Six music beds instead of two, chosen by what the product is rather than by hash across the
whole catalog.

### Added — music families keyed to the product taxonomy

Hashing across the catalog spreads beds evenly, which is exactly wrong for a brand: someone
who sees five of our ads should hear a category, not a shuffle. The family is picked from
`product_type`; the hash then desynchronises WITHIN it, the same trick one level down.

| famille | piste | product_type |
|---|---|---|
| exterieur | joyinsound + sigmamusicart *(inchangé)* | `Patio & Garden%` |
| interieur | `mixkit-lounge-695` | `Home Furnishings%` |
| bureau | `mixkit-corporate-22` | `Office Products%` + `Storage & Organization` |
| enfants | `mixkit-pop-250` | `Toys & Games%` |
| animaux | `mixkit-funk-1140` | `Pet Supplies%` |

Outdoor keeps the two original beds: that is what every published patio ad already sounds
like. Storage lives under `Home Furnishings`, so the `bureau` test runs before `interieur`;
a test pins that order.

The four new tracks are Mixkit, all carrying the **Free License** (commercial use including
online ads and social media marketing, no attribution). Verified per track rather than by
reputation — Mixkit mixes Free and Restricted in one catalog. On each genre page the track
count equals the "Free License" count and "Restricted License" appears zero times:
corporate-music 36/36/0, lounge 32/32/0, pop 36/36/0, funk 31/31/0.

### Fixed — the pool was not level-matched

Measured across the eight entry points, joyinsound sits at −9.3 dB and mixkit-funk-1140 at
−19.6 dB, and the code applied a flat `volume=0.22`. A pet ad came out roughly half as loud as
a patio ad — a category identity must not also be a volume difference.

`TRACK_GAIN` nudges each track toward a −10.5 dB reference, the level the two original beds
already average, so the approved creative barely moves. Output spread went **5.3 dB → 3.1 dB**.

### Fixed — the filename helper only split on "/"

It came out of a patch as `split(/[\/]/)`, which misses the backslashes `path.join` produces on
Windows, so every family silently fell back to the whole pool. The helper is now regex-free,
and the test fixture uses Windows paths — with forward slashes it passed while broken.

The mp3s are gitignored, so a family whose file is absent falls back to the whole pool and
says so in the render log rather than crashing a clone that never downloaded them.

## [0.5.84.0] - 2026-09-08

The ad creative, rebuilt around the three things that were wrong with it: the copy covered the
product, the animation could not be seen, and every ad used the same eight bars.

### Changed — the copy goes where the product is not

Vision already scores 12 frames per clip; it now also reports which third the PRODUCT occupies,
and the text band is placed in a different one. The band is capped at 2 lines and under 25% of
the frame, against v2's 4 lines at 86 px centred on H/2 behind a 0.65 slab covering 46%.

Measured over the three test clips, the centre of the frame — where the product is — came out
**+105% to +114% brighter**. That number is the product becoming visible again.

### Changed — motion the eye can actually catch

- **Two-stage push-in.** A linear zoom over 15 s measured as nothing in the opening seconds, so
  it is front-loaded: 0.07 in the first 1.2 s, then 0.06 drifting across the rest. Same end
  scale, motion moved into the window where a thumb decides.
- **Word-by-word hook.** The headline assembles itself, one word every 0.1 s.
- **Gold keyline that wipes its width open** under each message. A solid shape growing reads far
  better in a feed than text changing opacity.
- **One-frame white flash** at each message change.

Total inter-frame motion is **+73% to +97%**.

### Removed — the 0.8 s black opening card

On a muted autoplay feed that was 40% of the two-second window spent showing nothing. The ad now
opens on footage, already pushing in, first word at 0.15 s. Mean luminance over the first two
seconds went **+72% to +97%**.

An honest note on measurement: v2 scored *higher* on raw inter-frame difference in 0-2 s. That
was one frame — the cut out of black spikes to 38.0 against v3's 12.5 — not sustained motion.
Inter-frame difference rewards hard cuts, so the totals above are the meaningful comparison.

### Changed — two music files, many beds

`pickMusic` derives track × start offset (8 entry points) × tempo (0.94-1.08) from the SKU hash.
Deterministic, so a re-render is identical. The offset does most of the work: the same bed
starting at 0 s and at 36 s does not sound like the same music. The three test clips came out at
mean −23.3, −24.9 and −28.5 dB.

### Fixed — every hook word was drawn on top of the others

`drawtext` centres each draw independently, so giving every word `x=(w-text_w)/2` stacked the
whole headline on one spot. ffmpeg cannot be asked how wide the previous words were, so
`layoutWords` computes the line breaks and absolute x positions here and hands over fixed pixels.
There is a test asserting the x values are distinct and left-to-right.

### Fixed — a regex that split on the letter "s"

`split(/s+/)` instead of `split(/\s+/)` made the hook a single 40-character "word". Two composer
tests caught it before it shipped.

### Verified

| SKU | zone produit | segment | bed | texte |
|---|---|---|---|---|
| `836-068WT` | bottom → copy en haut | 7-27 s | joyinsound @6 s ×0.98 | 72/60/72/60 px |
| `833-804WT` | middle → copy en bas | 0-19.9 s | sigmamusicart @36 s ×1.06 | 72/72/72/60 px |
| `D04-169` | bottom → copy en haut | 6-26 s | joyinsound @0 s ×1.08 | 72/72/72/66 px |

All 15.00 s, 1080×1920, H.264. In `C:\Users\vente\Downloads\test-videos-v3\`.

### Still true

`D04-169`'s clip shows a MacBook and a corgi, not the dog sofa the SKU sells. Vision keeps
saying so. The footage is mismatched to the product and no amount of creative fixes that.

## [0.5.83.0] - 2026-09-07

Sequential ads stop guessing. Claude Vision picks which seconds of the clip to show, Haiku
writes copy for the individual product, and the text moves.

### Added — `analyzeClip` (`src/lib/video-scene-selector.ts`)

Scores 12 frames across the clip with Claude Vision and returns the best 15-20 s window. The
renderer used to hard-code `-ss 3` and take whatever came next, which on a real customer reel
is a coin flip: UGC opens on a hand reaching for a box, cuts to a spec card, and shows the
assembled product somewhere in the middle.

Never throws on a scoring failure — an unreadable frame is dropped, and a clip where every
frame fails still returns a usable window. `bestWindow` slides a candidate start over a
0.25 s grid rather than walking frame indices, because frames go missing exactly when the
clip is patchy and the choice matters most. Ties go to the earliest window: the sooner the
product is on screen, the better.

### Added — `generateVideoCopy` (`src/lib/video-copy-generator.ts`)

One hook per SKU, written by Haiku from the product's own FR title, price and category, on the
campaign's angle (autumn = comfort, winter = gift, pets = the animal's own comfort). The old
`CAMPAIGN_COPY` gave all 29 autumn ads the same four lines.

Duplicate hooks are both discouraged in the prompt and **rejected after the fact**: the
instruction alone is not enough, since models converge on the same phrasing for similar
products. A collision retries once, then falls back. The price line is the one message never
improvised — if the model drops the figure, it is rebuilt from the product.

### Added — 0.8 s hook card, animated text, dynamic scrim

Black card with the hook fading in over 0.3 s, then a **hard cut** to footage. Messages are
timed 0-3 / 3-8 / 8-12 / 12-15 s and each moves: hook slides up (0.4 s, ease-out), benefit
fades, price pops from 0.8 to 1.0 scale, CTA slides in from the right.

Scrim is 0.2 over the whole frame, with a band under the text zone that ramps to a composited
0.65 in 0.2 s. `drawbox`'s alpha cannot be animated (`black@'min(1,t)'` is rejected outright),
so the band is an overlay faded with `fade=alpha=1`.

### Fixed — an animated `fontsize` SEGFAULTS ffmpeg 8.1.1

The obvious way to write the price pop is `fontsize='72*(0.8+0.2*…)'`. drawtext accepts it —
`-h filter=drawtext` marks fontsize timeline-evaluated — and then **crashes partway through
the encode**, exit 139, at every preset, with an empty stderr and a truncated MP4. The
identical graph with a constant fontsize encodes clean. drawtext reallocates its glyph cache
on a per-frame size change and does not survive it.

The pop is now 5 constant-size draws over the same 0.3 s. Same effect on screen, no per-frame
resize. There is a comment in the renderer saying not to "simplify" it back.

Two things made this findable and are kept: ffmpeg's stderr is now surfaced in the thrown
error instead of the command line, and the 4 KB filtergraph goes through
`-filter_complex_script` instead of one enormous argv entry.

### Added — `--out <dir>`, `--no-analyze`, `--no-ai-copy`, `SEQ_KEEP_GRAPH`

`--out` renders to disk and stops: no Blob upload, no queue row, for reviewing a creative
before committing a campaign to the store. The two `--no-*` flags skip the paid steps for a
cheap re-render. `SEQ_KEEP_GRAPH=1` leaves the filtergraph on disk, which is the only way to
debug a 4 KB graph of time expressions.

Vision runs on `--apply` only: 12 calls per clip is real money and a dry-run exists to check
copy and slots.

### Verified on three clips

| SKU | campagne | segment retenu | score | hook généré |
|---|---|---|---|---|
| `836-068WT` | automne | 7-27 s | 4.89/10 | TON BUREAU EST TROP PETIT POUR TOUT |
| `833-804WT` | maison | 0-19.9 s | 6.75/10 | VOTRE SALON ATTEND CETTE TABLE DEPUIS UN AN |
| `D04-169` | animaux | 6-26 s | 4.89/10 | TON CHIEN DORT PAR TERRE AU LIEU DU SOFA |

All three: 15.80 s (0.8 + 15), 1080×1920, music at −30.0 dB. Hook card measures YAVG ≈ 17
against YAVG 83-95 for the footage, so the cut is doing what it should.

⚠️ Vision's note on `D04-169` says the frame shows "a MacBook with a corgi", not the dog sofa
the SKU sells. The clip is mismatched to the product — worth checking before that ad runs.

⚠️ The brief asked for Montserrat Bold 52 px on the hook card. No Montserrat is bundled or
installed here, so it renders in DM Sans, the brand face already used everywhere else.

## [0.5.82.0] - 2026-09-07

The /sequential-ads list showed 50 of 134 ads and gave no sign of it. Three whole campaigns
were unreachable, including 8 Christmas drafts waiting for approval.

### Fixed — the campaign filter now runs in SQL

A campaign dropdown already existed, but it filtered in the browser over the page the server
had already truncated, and it built its own options from that same page. Two consequences,
both silent:

- **automne-2026 showed 18 of its 29 ads.** Selecting the campaign could not surface the other
  11, because they were never sent to the browser.
- **patio-ete-2026, halloween-2026 and noel-2026 were not in the dropdown at all.** Their rows
  fell outside the 50 newest, so no option existed to select them. `noel-2026` holds 8 drafts
  scheduled 1 Oct to 1 Dec that an operator has to approve; there was no way to reach them.

`GET /api/sequential-ads/queue` now takes `?campaign=`, filters in SQL and lifts the cap to 500
for a filtered request, so picking a campaign returns all of it.

### Fixed — unfiltered cap 50 → 200, and the truncation is now visible

200 covers the current 134 rows with room to grow. When a page is still a subset the header
reads "N affichées sur M" and an amber line says how many are hidden and that choosing a
campaign shows them. Silent truncation is what let this sit unnoticed.

### Fixed — the dropdown lists every campaign

`getSequentialAdCampaigns()` is a separate `GROUP BY` over every non-cancelled row, ordered by
most recent activity. It has to be independent of the row page: the dropdown's job is to reach
campaigns the cap is hiding, so deriving it from the visible page defeats the filter exactly
when it is needed.

### Fixed — `ugc_video` had no label

The style chip rendered the raw key on all 61 UGC ads shipped in v0.5.81.0. Now "📱 UGC client",
alongside the existing hero-slides and demand-gen labels.

### Measured against production

| campagne | total | visible avant | visible après |
|---|---:|---:|---:|
| hiver-2026 | 4 | 4 | 4 |
| animaux-2026 | 5 | 5 | 5 |
| enfants-2026 | 12 | 12 | 12 |
| maison-2026 | 11 | 11 | 11 |
| automne-2026 | 29 | **18** | **29** |
| noel-2026 | 8 | **0** | **8** |
| halloween-2026 | 3 | **0** | **3** |
| patio-ete-2026 | 62 | **0** | **62** |

**84 ads became reachable again.** Unfiltered, the list goes from 50 to 134 rows; the dropdown
from 5 options to 8.

## [0.5.81.0] - 2026-09-07

Five seasonal ad series built from the authentic customer UGC reels: 61 drafts across
automne, maison, enfants, animaux and hiver — every in-stock clip that is not patio.

### Added — campaign copy for the four UGC campaigns

`CAMPAIGN_COPY` had entries for `halloween-2026` and `noel-2026` only; anything else fell
through to the default patio slate. The dry-run made that concrete: a dog staircase and a cat
litter enclosure both rendered "GRANDE LIQUIDATION DE MOBILIER D'EXTÉRIEUR". Each new campaign
now leads with the room its clip actually shows, then price, then free shipping.

### Changed — `--ugc` is its own creative style

`STYLE_KEY` mapped `--ugc` onto `demand_gen_messages`, the patio product-clip style. UGC is a
third creative: the footage is a real customer's reel, not a studio clip, and an operator
reviewing `/sequential-ads` has to tell them apart before approving. New rows are labelled
`ugc_video`; stored rows keep whatever style they were written with.

### Data — 57 drafts enqueued

95 clips in `src/ugc/` (not 87): all 95 resolve in Turso, 90 are imported to Shopify, **69 are
in stock**. Excluding patio/outdoor per the brief (5) and 3 off-theme leaves 60; 3 of those are
Halloween, already covered.

| campagne | pubs | composition |
|---|---:|---|
| automne-2026 | 29 | bureau 6, rangement 12, chambre 5, cuisine 6 |
| maison-2026 | 11 | salon |
| enfants-2026 | 12 | jouets + meubles enfants |
| animaux-2026 | 5 | pet |
| hiver-2026 | 4 | ficus, congélateur, 2 stations de musculation |

Rendered 1080×1920, 15 s, music verified present (mean −30.1 dB — the worktree silent-audio
trap needs `SEQ_MUSIC`/`SEQ_CLIP_DIR` pointed at the main clone).

What is left after all five campaigns: 21 clips out of stock, 6 not imported to Shopify, and
9 patio/outdoor excluded by the brief. Nothing in-stock and on-theme remains unrendered.

### Added — `hiver-2026`, 4 drafts from the leftover clips

**No UGC clip is a Christmas product.** 844-335 sits under `product_type` "Artificial Trees"
and its real FR title is *Ficus artificiel réaliste en pot* — a houseplant, not a tree. An
earlier version of this entry called it a Christmas product; it is not, and there were zero.

What the autumn campaigns left unused is a coherent gift set instead: the ficus, a compact
freezer (800-127V80GY) and two power towers (A91-113, A91-290V02BK). Four clips, over the
3-clip threshold, none already advertised. The copy sells them as gifts against a 15 December
deadline rather than as decoration.

The existing `noel-2026` campaign (8 drafts, 1 Oct to 1 Dec, built from the `src/` product
clips rather than UGC) is untouched and stays the actual Christmas-product series.

`halloween-2026` was likewise left alone: it already holds exactly the 3 Halloween UGC SKUs
(844-037 and 844-522V00BK pending, 844-692V00GN published). Re-rendering would have duplicated
a live campaign.

### Note — draft slots are tentative, and overlap on purpose

The 57 drafts all book from 2026-09-09 and overlap, up to 6 on one timestamp. That is correct:
`idx_publication_queue_active_slot` is UNIQUE only `WHERE status IN ('pending','publishing',
'published')`, so drafts are deliberately outside the slot pool, and `getOccupiedQueueSlots`
excludes them. `/api/sequential-ads/approve` tries the draft's own slot, catches
`QueueSlotTakenError`, and recomputes the next free one — so the series spreads itself at one
per day as the drafts are approved, roughly 9 Sept to early November for all 57.

## [0.5.80.0] - 2026-09-04

The 🎃 Halloween category could not produce a single post. Fixed at the source: 24 products
tagged, 13 gallery images reordered. Halloween goes from 0/34 postable to 34/34.

### The cause

Not the category filter, which worked. `postableLifestyleUrl()` requires
`life.verified && life.primaryImageUrl`, and `verified` is `tags.includes("lifestyle-verified")`
— nothing else. All 24 Halloween products had 7-8 clean `cdn.shopify.com` images returning 200,
and `primaryImageUrl` resolved fine. Every one of them was missing the tag.

They were missing it because the Phase-3 classification campaign covered **759 of 1655
products** and never reached the Halloween batch: 0 of the 24 appear in
`lifestyle-classification-first759.detail.json` or `lifestyle-verified-ids.json`. The generator
samples 15 candidates per draft, all 15 failed the same check, so the run produced nothing and
reported "aucun produit lifestyle-verified".

### Fixed — 37 Shopify writes, each read back

Classified all 232 images of the 24 products with the campaign's own Claude Vision prompt:

- **11 products** already had a clean `lifestyle_no_people` photo at position 1 → tag only.
- **13 products** had a detail shot or a text-overlaid image at position 1, with a clean one at
  position 4-6 → image moved to position 1, then tagged.
- **0 unusable.**

Applied with the existing `scripts/lifestyle-pos1-fix.mjs` and `scripts/lifestyle-tag-verified.mjs`
(2 req/s, re-GET verification after every PUT, resumable checkpoint). 13/13 swaps and 24/24 tags
verified. End-to-end re-check: **24/24 now pass `postableLifestyleUrl()`**.

The 13 swaps change the hero image on those product pages. That is the pos-1 rule working as
intended (ambiance photo first), but it is visible to shoppers.

### Changed — `lifestyle-tag-verified.mjs` takes `--ids <file.json>`

It read `lifestyle-verified-ids.json` from a hardcoded path. The Halloween batch needed the same
merge-tag pass over a different list, and this gap will recur on every future seasonal import.
Defaults to the original file, so existing invocations are unchanged.

### Not done — filtering the seasonal categories by Shopify tag

Requested, then measured against production and dropped. The numbers:

|  | `product_type` | Shopify tag | écart |
|---|---:|---:|---|
| Halloween | 24 | 24 | **the same 24** |
| Noël | 25 | 40 | 15 false positives |

Halloween is a wash — both signals select the identical 24 products, so switching could not have
been the fix. Noël is worse: `noel` is a **merchandising tag** on this store, not a category. It
sits on a cat house, a hardtop gazebo, and electric ride-on cars tagged `cadeau Noël`; two more
match on `bois de sapin` — fir **wood**, a material, not a Christmas tree. Filtering "🎄 Noël" by
tag would put a sun lounger in the Christmas highlights.

Tag filtering also costs a full Admin API sweep (1655 products, 7 pages, **6.6 s measured**) per
click, since Turso has no `tags` column. It buys nothing on Halloween, loses precision on Noël,
and adds latency everywhere. The measurement is now pinned in `social-categories.ts` and in a
test, so a future edit has to confront it rather than re-derive it.

### Not done — bypassing the lifestyle gate for Halloween/Noël

Also requested, also dropped, for the same reason: of the 24 Halloween pos-1 images, **only 11
were clean**. A bypass would have published 13 posts carrying a detail shot or a text-overlaid
image — exactly what the gate exists to prevent. Fixing the images instead gets 24/24 clean and
needs no code change. (Stock highlights stay drafts pending approval; autopost only ever applies
to price drops, so the blast radius would have been bounded, but the drafts would still have been
wrong.)

### Still open

Roughly **870 products remain unclassified** and are silently unpostable by the social generator
— rangement 110 of 118, salon 95 of 142, exterieur 170 of 326. And nothing classifies a product
on import, so every new batch arrives invisible to the generator. Halloween is fixed; the
mechanism that broke it is not.

## [0.5.79.0] - 2026-09-03

A category selector on the "Generate Highlights" button, so a social post can be aimed at
Halloween, patio furniture or discounted stock instead of the whole catalog at random.

### Added — 13 categories, filtered in SQL

`src/lib/social-categories.ts` holds the table: key, French label, and the SQL predicate
that selects it. `getEligibleHighlightCandidates()` takes it as an optional filter and ANDs
it into the eligibility query it already runs, so a filtered pick costs the same as an
unfiltered one. `POST /api/social {action:"generate"}` accepts `category`; an unknown key is
a 400, never a silent catalog-wide run.

Eligible SKUs per category, measured against production 2026-09-03:

| catégorie | éligibles | dont photo lifestyle validée |
|---|---:|---:|
| Toutes | 2350 | 658 |
| 🎃 Halloween | 34 | **0** |
| 🎄 Noël | 54 | 7 |
| Salon & Canapés | 291 | 102 |
| Chambre & Literie | 94 | 30 |
| Bureau & Télétravail | 217 | 59 |
| Extérieur & Patio | 525 | 159 |
| Cuisine & Salle à manger | 253 | 114 |
| Rangement | 227 | 10 |
| Enfants & Jouets | 184 | 64 |
| Animaux | 187 | 100 |
| En solde | 1404 | 392 |
| Nouveautés (30 j) | 5 | **0** |

### Added — a seasonal default when nothing is picked

Sept-Oct → Halloween, Nov-Dec → Noël, Jan-Feb → Salon & Canapés, Jun-Aug → Extérieur & Patio,
Mar-May → no preference. This applies to the daily social cron too, not just the button.

It is a **preference, not a filter**. Halloween is 34 products and Noël 54; a strict seasonal
filter would produce zero drafts in exactly the months we most want posts. On a miss the run
widens to the whole catalog once (`fellBackToAll` in the response) and the dashboard says so.
An explicit choice is never widened this way — pick Halloween and you get Halloween or a
message saying why not.

### Fixed — the button no longer swallows its own failures

`generateHighlight()` ignored the response entirely. A category with nothing to post, a 422,
a 500: all looked identical to a successful run that happened to produce nothing. It now
reads the response and reports.

The empty-run message names the category and the reason, because those are different
problems: **Halloween has 34 products in stock and not one with a validated lifestyle photo**,
so it can never post and retrying is wasted time; Rangement has 10 of 227, so roughly every
second draft misses and a second click is worth it. Categories with zero validated photos are
labelled `(aucune photo validée)` in the dropdown itself.

### Notes on the spec

Three deviations, each because the data says so:

- **Halloween/Noël come from `product_type`, not Shopify tags.** There is no `tags` column in
  Turso, so tag filtering would mean paging the whole Admin API on every click. Aosom's own
  `product_type` already carries `Holiday & Seasonal > Halloween` (34) and `> Christmas` (54).
- **"En solde" uses `has_discount`, not `compare_at_price > price`.** Turso has no compare_at
  column; `has_discount` is the repo's canonical discount signal, indexed, and what the
  catalog's own "Avec rabais" filter uses.
- **"Nouveautés (30 j)" matches 5 products**, none with a validated photo. Kept at 30 days as
  specified; 90 days would be 179. The dropdown marks it unusable rather than hiding it.

## [0.5.78.0] - 2026-09-03

Permanent traceability for every price the protection layers touch, and an immediate
full reconciliation rather than waiting for the hourly cron.

### Added — every price correction is now a `sync_logs` row

`recordPriceCorrections()` writes one row per applied correction:

| colonne | valeur |
|---|---|
| `action` | `price_correction` (constant `PRICE_CORRECTION_ACTION`) |
| `sku` | the SKU corrected |
| `old_value` | the price Shopify was showing |
| `new_value` | the price Turso says it should be |
| `field` | the REASON — `reconciliation`, `sync_retry` or `hausse_20pct` |
| `shopify_product_id` | the parent product |
| `sync_run_id` | `reconcile-<ISO>`, shared by every correction of one pass |

The three reasons map to the three layers that can move a price: the hourly sweep
(`reconciliation`), the daily sync's write-then-verify loop (`sync_retry`), and a >20%
supplier increase that was HELD and drafted rather than pushed (`hausse_20pct` — logged
so a held change is auditable instead of invisible).

`sync_logs.sync_run_id` is NOT NULL and a reconciliation is not a sync, so these rows
carry a synthetic `reconcile-<ISO>` id rather than creating a `sync_runs` row. That keeps
the sync-history page and `/api/health`'s `lastSync` reporting real catalog syncs instead
of being flooded by 24 reconciles a day, while still grouping one pass under one key.

`getPriceCorrections({ limit, reason, sku })` reads the trail back.

⚠️ Only APPLIED corrections are logged. A write that failed verification produces a
dashboard notification, not a `sync_logs` row — a row claiming a price is live when it is
not would be worse than no row.

### Changed — `SyncLogEntry.action` accepts `price_correction`

The union was `"create" | "update" | "archive"`; the column has always been free-form
TEXT. `field` widens to `ChangeType | string` because these rows carry a reason, not a
change type.

### Changed — the reconcile route reports its trail

`/api/cron/price-reconcile` now returns `runId`, `logged` and the full `corrections`
array, so a manual run is auditable from the response alone. The `cron_runs` detail line
gained `logged=N`.

### Note on naming

The module stays `src/lib/price-reconcile.ts`, matching the route
`/api/cron/price-reconcile`. There is no `price-reconciliation.ts`.

## [0.5.77.0] - 2026-09-02

Five layers of price protection between the Aosom feed and the live storefront, plus the
concurrency fix that let one variant of a two-variant product silently lose its update.

### Why

Investigating SKU `830-821V80BK` (Aosom 135,99 $ vs storefront 119,99 $) surfaced the real
problem. `runShopifyPush` applies at most `SHOPIFY_PUSH_CHUNK_SIZE` (10) product groups per
cron run, three runs a day = **30 per day**, against **1,559 pending diffs** — and its
checkpoint is keyed on the date, so the 1,529 unprocessed groups were **discarded at
midnight**, never drained. Price changes reached the store essentially at random: 1.9% per
day, whichever groups happened to sort first.

The 09:30 floor audit was quietly repairing the damage, which is why nobody noticed. But it
only ever pushes prices **UP** to the Aosom floor. When Aosom **drops** a price, nothing
corrected it — we stayed more expensive than the supplier indefinitely. The white variant of
this very product was 5 $ above Aosom for exactly that reason.

The signature is visible in `price_history`: the `price_increase` rows of 08-26 and 08-28
both carry `applied_to_shopify = 0`, each followed minutes later by a `floor_correction` with
`= 1`. The push never applied them; the audit did.

### Added — LAYER 1: every price write is read back and retried

`writePriceVerified()` writes, then **reads the variant back** and confirms the value stuck,
retrying up to 3 times with backoff. A deleted variant fails immediately rather than burning
all three attempts.

A 200 from Shopify's PUT means the request was accepted, not that the value persisted — a
concurrent admin edit, a throttled retry, or another app managing prices can all leave a
different value stored. `applyToShopify` previously marked the `price_history` row applied on
the strength of the PUT alone, which is how rows ended up flagged `applied_to_shopify = 1`
for prices that were never live.

### Added — LAYER 2: hourly reconciliation (`/api/cron/price-reconcile`, `0 * * * *`)

Compares **every** active Shopify variant against Turso and corrects the gap **in both
directions**. This is the backstop for the 30/day ceiling. Capped at 300 corrections per run
(≈5 min of API time at 2 req/s, inside the route's `maxDuration = 300`); a larger backlog
drains over successive hours instead of being SIGKILLed mid-write.

Explicitly not the same thing as `/api/health/price-audit`, which only pushes up to the floor.

### Added — LAYER 3: dashboard alerts

Any unresolved mismatch becomes a notification with SKU, both prices and the signed gap:
`price_write_failed` (write never confirmed), `price_drift` (deferred over the cap),
`price_spike_held` (layer 5), `post_sync_sample` (layer 4).

### Added — LAYER 4: post-sync sample verification

After the **last** chunk of the daily push (so the store is settled, not mid-write), 50 random
products are re-read and compared on **price and inventory**. Layer 2 already covers price;
what this uniquely catches is inventory drift and a systematic failure of the reconcile itself.

### Added — LAYER 5: supplier spike guard (>20%)

An Aosom increase beyond +20% **drafts the product** and alerts instead of silently repricing
a page shoppers are browsing. The whole product is held, not just the offending variant: a
two-variant product half-repriced is worse than one briefly unpublished.

Only increases are held. A drop is never held back — that is the failure mode this release
exists to fix. For reference, the 119,99 → 135,99 move that started this work is +13,3% and
goes live normally.

### Fixed — FAILLE C: variant writes are sequential

`applyToShopify` wrote a product's price changes through `Promise.all`. Two variants of the
**same** Shopify product written concurrently race through Shopify's product-level write lock
and one update is silently dropped. Now a sequential loop, which also keeps us inside the
2 req/s Admin API limit.

### Data — 830-821V80 corrected live

Pushed the feed price per variant, sequentially, each read back:

| SKU | avant | après | |
|---|---|---|---|
| `830-821V80BK` | 119,99 $ | **135,99 $** | +13,3 %, était 16 $ sous le plancher Aosom |
| `830-821V80WT` | 109,99 $ | **104,99 $** | −4,5 %, était 5 $ au-dessus |

Not 139,99 $ on both variants as first requested: the feed says 135,99 for black and 104,99
for white, and `PRICE_MARKUP = 0` means we sell at the Aosom price. Putting white at 139,99
would have priced it 35 $ over its supplier price.

## [0.5.76.0] - 2026-09-02

Cleanup pass from the 2026-09-02 codebase audit: dead routes deleted, every ESLint error
fixed with a real type rather than a suppression, and `sharp` moved to where it is actually
used from.

### Removed — 7 API routes with no caller (685 lines, plus 463 lines of their tests)

Each was confirmed unreachable on six independent signals before deletion: no caller in the
repo (only comments and their own tests), absent from `vercel.json`, **zero hits in 24 h of
production runtime logs**, **zero Shopify webhooks registered on the store at all**, Shopify
ScriptTags pointing only at the two pixel routes, and no reference in the deployed storefront
theme (home + PDP fetch only `/api/ugc-videos`, `/api/assistant`, `/api/price-alert`).

| Route | Lines |
|---|---|
| `/api/slideshow/generate` | 218 |
| `/api/queue/add` | 143 |
| `/api/slideshow/products-preview` | 100 |
| `/api/slideshow/preview` | 83 |
| `/api/sync/health` | 58 |
| `/api/social/content/generate-weekly-mix` | 47 |
| `/api/products/categories` | 36 |

Slideshow generation moved to `scripts/generate-slideshow-batch.mts`, which imports the engine
directly instead of calling the route — that is what orphaned the three `slideshow/*` routes.

Tests deleted with them: `slideshow/__tests__/generate.test.ts`,
`slideshow/__tests__/products-preview.test.ts`, `tests/health-route.test.ts`, plus Scenario 6
(97 lines) of `tests/job1-sync.test.ts`, which covered `/api/sync/health`.

⚠️ `nextFreeSlot` in `draft-scheduler.ts` lost its only caller with `/api/queue/add`. It is
kept, tested and now unused; CLAUDE.md no longer claims it is live wiring.

⚠️ 24 h is the full runtime-log retention on Vercel Pro, so "no calls" is strong evidence, not
proof against a weekly external caller. `git revert` restores any route in one command.

### Fixed — 16 ESLint errors, none suppressed

Two of the sixteen lived in test files deleted above. The other fourteen:

- `scripts/register-en-translations.mts` (5): `gql()` returned `Promise<any>`, so every field
  access in the file was unchecked. It is now generic over the response shape
  (`gql<T>(): Promise<GqlEnvelope<T>>`), with each of the four call sites naming what it
  expects. The types immediately surfaced a real latent bug: `c.value` is optional on a
  translatable field, and `MENU_EN[c.value]` would have thrown on a LINK with no title value.
  Now guarded.
- `scripts/apply-strip-h2.mts` (2): two `as any` casts on GraphQL responses replaced with
  `ProductsPage` / `ProductUpdateResult` interfaces.
- `scripts/generate-app-icon.js` (3): a CommonJS file in a repo with no `"type": "module"`.
  Converted to ESM and renamed `generate-app-icon.mjs` (`__dirname` derived from
  `import.meta.url`), matching the convention of every other script here. The two live
  references in `docs/meta-app-review-submission.md` were updated; the CHANGELOG entry that
  names the old path is history and was left alone.
- `scripts/vectorize-logos.ts` (1): the file carried `// @ts-nocheck` because `potrace` ships
  no types — which silenced every error in the file, not just the untyped import. Replaced
  with `src/types/potrace.d.ts`, a minimal ambient declaration of the surface actually used.
- `tests/job1-sync.test.ts` (3): `as any` casts replaced with `as unknown as SyncRun` and
  `as Phase1BlobProductRow[]`.

ESLint is now at **0 errors** (39 `@next/next/no-img-element` warnings remain on dashboard
thumbnails, untouched — internal UI, no shopper impact).

### Fixed — `sharp` was a runtime dependency filed under devDependencies

`sharp` is imported from four modules under `src/lib/` (`variant-merger.ts`, on the daily sync
path, plus the three slideshow renderers) yet sat in `devDependencies`. The imports are
dynamic, so nothing failed at build time — it would have failed at runtime, on the sync, the
first time a production install skipped dev dependencies. Moved to `dependencies`.

`potrace` stays in `devDependencies`: it is only used by `scripts/vectorize-logos.ts`, which
is correct.

## [0.5.75.0] - 2026-09-02

The four critical findings from the 2026-09-02 codebase audit. Two of them cut what the
catalog costs to query; one recovers posts that used to vanish; one is groundwork that does
nothing until the assistant moves back to Sonnet, and says so in the code.

### Fixed — the assistant paid for a `COUNT(*)` it threw away

`getProducts()` always ran `SELECT COUNT(*)` beside the data query. `searchCatalog()` reads
only `products` — `total` was never touched. With the search predicate being unindexable,
that count was a second full scan of ~11,900 rows, and the assistant issues up to 4 of these
per shopper question (2 tool searches × the in-stock fallback): roughly 47,500 rows scanned
for two values nothing consumed.

New `skipCount` filter skips the count *and* the product-type lookup, and returns `total: -1`
("not computed") with `productTypes: []`. The assistant passes it. The catalog page, which
does render both, does not.

### Added — FTS5 index on the catalog search

The search was `name LIKE '%term%' OR sku LIKE '%term%'`. A leading wildcard defeats a
B-tree, so `idx_products_name` and `idx_products_name_sku` could never serve it and every
search scanned the table. `EXPLAIN QUERY PLAN` on the old predicate: `SCAN products`.

`products_fts` is an external-content FTS5 table over `(sku, name)` with
`unicode61 remove_diacritics 2`, kept in step by three triggers on `products`. The new plan
is `SEARCH products USING INTEGER PRIMARY KEY (rowid=?)`. Diacritic folding is a bonus the
LIKE never had: "canape" now finds "Canapé".

The audit asked for this on `title_fr` / `title_en`. Those columns do not exist — `products`
carries `name` (the raw English Aosom title) and `sku`, which are the two columns the search
predicate actually referenced.

Two safety properties, both exercised against a real SQLite file:

- **A term that finds nothing under FTS still finds its rows.** FTS matches whole-token
  prefixes; LIKE matches inside a word. `getProducts` re-runs the LIKE (count included) when
  an FTS search returns zero rows, so a purely-infix term like "ardin" still finds "jardin".
  ⚠️ Corrected after the deploy: this was first written as "results can only get cheaper,
  never narrower", which is **false**. The fallback fires on zero results only, so a term
  matching both as a word and as an infix returns a smaller set. Measured on production
  (11,896 rows): `sofa` 416 = 416, `outdoor` 3568 = 3568, `garden` 2264 = 2264 unchanged;
  `chair` 1922 vs 1957 (LIKE also caught "armchair"); `table` 1609 vs 4656 (LIKE also caught
  "Adjustable", "Portable", "Foldable"). Kept as a relevance improvement — a shopper
  searching "table" wants tables, not every adjustable desk. Drop `searchMode: "fts"` at the
  call site to restore the old behaviour exactly.
- **Shopper text can never be an FTS query injection.** `toFtsQuery` splits on
  non-alphanumerics and re-quotes every token, so `"`, `*`, `^`, `-`, `NEAR` and `OR` are
  inert. Raw MATCH input is a query language, and this endpoint is public.

⚠️ The one-time backfill is guarded on a `settings` marker, NOT on
`SELECT COUNT(*) FROM products_fts`. On an external-content FTS5 table that count reads
through to `products` and reports the full catalog even when the index is empty — the guard
would have skipped the backfill forever and left search returning nothing. Caught in QA, not
in review.

### Fixed — posts stranded in `publishing` are now retried

If the publisher was killed between `claimQueueItem` and `markPublished` (Vercel SIGKILL at
maxDuration, an instance recycle, an uncaught throw), the row stayed `publishing` forever.
`getNextPending` only selects `pending`, so nothing picked it up again: an approved post
silently never went out, and the documented recovery was a hand-written UPDATE.

`drainPublisherQueue` now reaps before it selects, so a reclaimed row is drained in the same
run. New `publication_queue.claimed_at` records when the row was claimed.

⚠️ The stale window is **360s, not the 300s (5 minutes) the audit suggested**, and
`reclaimStrandedPublishing` throws below 300. That bound is the entire safety argument:
Vercel kills the publisher at `maxDuration = 300`, so a claim older than that is provably
dead. A window at or under 300s can flip a row that is *still publishing* back to `pending`,
the next run claims it, and the same post goes out twice on Facebook. The extra 60s covers
the claim-to-kill gap and clock skew between instances.

Existing `publishing` rows are stamped `claimed_at = now` by the migration rather than left
NULL, so they age into eligibility instead of being reaped next to a publish that may still
be running. Rows with a NULL `claimed_at` are never reaped.

### Added — prompt-cache breakpoint on the assistant's stable prefix (inert today)

`cache_control: {type:"ephemeral"}` now marks the system block, which caches the tool schema
and the system prompt together — ~1,150 tokens that are byte-identical on every step of the
tool loop.

⚠️ **This saves nothing on the current model.** The minimum cacheable prefix is
model-dependent and Haiku 4.5's is 4096 tokens; ours is ~1,150, so the API accepts the marker
and silently writes nothing. It is in because it is free, correct, and self-activating: set
`CLAUDE_ASSISTANT_MODEL=claude-sonnet-4-6` (minimum 1024) and the prefix starts caching with
no code change. Padding the prompt to clear 4096 would spend more than it saves, so it is not
done. `logCacheUsage()` prints `cache_creation_input_tokens` / `cache_read_input_tokens`
whenever the API reports cache activity, so whether this is live is checkable in the runtime
logs rather than assumed.

## [0.5.74.0] - 2026-09-02

The storefront assistant stops reporting a 503 when its daily token pool is spent, and runs
on Haiku instead of Sonnet. Measured before this change: the `assistant` pool hit its
500,000-token cap on every one of the last 7 days, and `/api/assistant` answered 331 requests
a day with a 503.

### Fixed — a spent budget is a 200, not a 503

`POST /api/assistant` returned HTTP 503 once `LlmBudgetExceededError` fired. The body was
already the graceful bilingual hand-off card, so shoppers were not seeing an error (the
deployed widget ignores the status and renders on `success === true`) — but 331 responses a
day were filed as server errors in the Vercel runtime logs, burying real faults, and any
client that checks `res.ok` before reading the body would have thrown the card away.

The exhausted-pool path now returns **200** with `{ limitReached: true, message, reply,
products: [] }`. The PDP "Complétez la pièce" mode (`runComplementary`) is handled by the same
catch, so it gets the same 200 card.

Shopper-facing copy is now self-contained — it names the address itself instead of taking the
generic "Écrivez-nous : …" tail, which would have printed the email twice in one bubble:

- FR: "Notre assistant est temporairement indisponible. Écrivez-nous à info@ameublodirect.ca 😊"
- EN: "Our assistant is temporarily unavailable. Email us at info@ameublodirect.ca 😊"

### Changed — the assistant runs Haiku 4.5

New `CLAUDE.MODEL_ASSISTANT` (default `claude-haiku-4-5-20251001`, override with
`CLAUDE_ASSISTANT_MODEL`) is what `runAssistant` sends. Haiku 4.5 is exactly one third of
Sonnet 4.6 on both input ($1 vs $3 per MTok) and output ($5 vs $15), so a saturated
500k-token day drops from ~$2.10 to ~$0.70 — about $42/month at current volume.

`CLAUDE.MODEL` stays Sonnet 4.6 and keeps one job: the tier `generateProductContent` re-runs
on when `MODEL_BATCH` output fails validation. Pointing the assistant at `CLAUDE.MODEL`
directly would have collapsed that escalation into a same-model retry.

⚠️ This changes cost per token, **not** tokens consumed. The pool caps tokens, so the swap
alone serves no additional shopper — raising `LLM_ASSISTANT_DAILY_BUDGET` does that, and at
Haiku rates 1.5M tokens/day costs what 500k did on Sonnet.

### Fixed — dated model ids were priced as Sonnet

`MODEL_PRICING` has no `claude-haiku-4-5-20251001` key, so the dashboard cost estimator would
have silently fallen back to Sonnet rates and over-reported the assistant pool by 3×.
`pricingKey()` strips a trailing `-YYYYMMDD` snapshot suffix so a dated id prices off its
family.

## [0.5.73.0] - 2026-08-31

Seasonal sequential-ad campaigns are now possible. Two shipped with this change:
**halloween-2026** (3 ads) and **noel-2026** (8 ads).

### Added — copy that belongs to a campaign instead of the whole catalog

`MESSAGES` in `scripts/render-sequential-ads.mts` was a module constant, so every sequential
ad in every campaign rendered the same four generic liquidation slates. There was no way to
write a themed offer: no hook, no price, no deadline.

`CAMPAIGN_COPY` keys copy by campaign name. Templates carry `{price}` and `{title}`, resolved
per product at render time (`{price}` in fr-CA, `79,99 $`). A campaign absent from the map
falls back to `MESSAGES`, so `patio-ete-2026` renders byte-identically to before.

`--skus a,b,c` replaces discovery with an explicit list. This was the other half of the block:
every discovery query is patio-scoped (`patioByVelocity`, `patioClipSkus`) or `video_ugc`-scoped,
so a seasonal campaign came back empty from all of them however the SKUs were spelled. Per-asset
checks still run — demand-gen throws on a missing clip, hero skips a product with no
cdn.shopify image — but the patio and lifestyle-verified gates do not, because the operator
picked the products.

### Added — sequential ads now carry the brand signature

`renderDemandGen` draws the same lower-third as `scripts/render-ugc-branded-batch.mjs`: navy
`#1A2340` at 0.65 over the bottom 170px, white logo plate at x=44, gold `ameublodirect.ca`
right-aligned. Same geometry and colours, so a sequential ad and a branded UGC clip read as
one brand in the feed instead of two unrelated formats from the same account.

The logo enters as ffmpeg input `[2]`, not `[1]`: the music is `[1]` and the audio graph
references `[1:a]`, so appending keeps every existing stream index valid. Messages centre on
H/2 and a 4-line block bottoms out near y=1220, clear of the bar at y=1750.

### Added — re-rendering a campaign no longer discards its schedule

`--replace` re-points an existing draft at a freshly rendered blob in place, keeping id, slot
and status. Without it a second run goes through `pickSlot`, which cancels the old row and
books a NEW slot: right for a first run, wrong for a re-render, where it leaves the campaign
as cancelled rows plus new ids on new dates and silently throws away whatever dates an
operator chose. Superseded blobs are reported, never auto-deleted — a draft mid-review is
safer with its old asset still resolvable.

Dry-run prints the resolved copy per SKU: `{price}` substitution is the one thing you cannot
verify after the fact without re-watching the MP4.

### Fixed

- `--skus` no longer upper-cases the operator's SKUs. Those strings are the canonical SKU
  downstream (`productsBySkus` compares with case-sensitive SQLite `=`, the clip path embeds
  them, and so does `content_id`), so with `--replace` a casing mismatch would have failed to
  match the existing `content_id` and inserted a duplicate instead of replacing. Latent — the
  catalog has no lower-case SKUs — and the normalisation bought nothing.
- The first `--skus` implementation filtered after `--limit` had already truncated the
  candidate list, so a 3-SKU themed run silently rendered nothing.

## [0.5.72.0] - 2026-08-30

Sold-out variants can no longer be bought when a sibling variant is still in stock.

### Fixed — the oversell guard skipped exactly the variants that needed it

A Shopify variant created with `inventory_management: null` — the legacy dropship default
still set by `createShopifyProduct` — sells forever. Shopify ignores its quantity entirely,
and `inventory_policy: deny` does nothing, so `setInventoryLevel(0)` on one is a silent
no-op that reports success. The daily sweep filtered these out (`if (!v.tracked) continue`)
on the reasoning that you cannot set inventory on an untracked item. True, and precisely
backwards: those are the only variants that are always sellable.

The sweep now switches Shopify tracking on and then writes 0 whenever the feed says an
untracked variant is sold out. Tracking is enabled first because a level written to an
untracked item never lands. Healthy untracked variants are left alone — turning tracking on
for one Aosom can still supply would freeze it at a number that moves once a day, which is
worse than leaving it uncapped until it actually sells out.

Found on **A2-0054** (Red chair variant): absent from the Aosom feed since 2026-07-23,
`inventory_quantity: -1` on Shopify, still purchasable, while its sibling A2-0051 (Black,
110 units) sold normally. A dry-run against the live feed plans 63 such writes, all
enable-tracking-then-zero, with A2-0054 in and A2-0051 correctly out.

None of the five existing protections could catch it: the removed-from-feed draft and the
stale-catalog pass act on whole products and would have killed the in-stock sibling; the
`<= 10` threshold and the daily push both live on the `stock` change path, which a vanished
variant never enters (it emits `removed_variant`, which `job1-sync.ts` logs and nothing
acts on); and the post-write canary only samples writes that happened.

### Changed — the truncated-feed guard no longer decays as dead stock accumulates

A tracked variant already capped at 0 now counts as covered. It is a discontinued SKU that
is supposed to be absent from the feed, so scoring it as missing measured catalog age, not
feed health. Without this the newly-tracked dead variants above would have pushed coverage
under the 0.70 floor within days and disabled all oversell protection. Counting them in the
numerator rather than dropping them from the denominator keeps the sample from collapsing
in the degenerate case where every tracked variant sits at 0. Live coverage: 1351/1351.

The extra tracking call is rate-limited like any other write, so an untracked variant no
longer burns two Shopify calls per tick against the ~2 req/second budget. The cron detail
line reports `tracking+=N`; that number should trend to zero as the legacy untracked
population drains.

## [0.5.71.0] - 2026-08-28

CSO finding 2, the last open item from the 2026-08-28 audit.

### Security — the assistant's only identity gate was a header anyone can set

`POST /api/assistant` is public (the storefront widget calls it cross-origin) and gated on
`Origin`. That is a request header, not a fact: `curl -H 'Origin: https://ameublodirect.ca'`
passed it. The route now also requires `X-Assistant-Token` — HMAC-SHA256 of
`ASSISTANT_SECRET` over the UTC day, truncated to 32 hex chars, compared in constant time.

**This is not authentication, and it would be dishonest to file it as such.** The widget is
an inline `<script>` in a public Shopify theme, so anything it can compute is readable with
View Source. What it buys is bounded and real: opportunistic scanners and generic bots are
out, a scraped token dies within 24 hours, and rotating `ASSISTANT_SECRET` revokes every
copy at once. The actual spend ceiling is the per-IP quota and the daily pool below.

Yesterday's token is accepted as well. Without that, every shopper mid-conversation at
00:00 UTC gets a 403 and any page loaded before midnight keeps sending a stale value until
reloaded — a daily burst of false failures on a customer-facing widget, bought for nothing.

`X-Assistant-Token` is added to `Access-Control-Allow-Headers`. A custom header makes the
POST non-simple, so without the preflight entry the browser silently drops the header and
the widget 403s in a way that never reaches our logs.

**Rollout order is load-bearing.** The deployed widget sends no custom headers, so an
unconditional check would take the storefront assistant down the moment this deploys. The
gate is keyed on the env var: no `ASSISTANT_SECRET` set means no token required. Update the
theme snippet first, *then* set the variable in Vercel. `scripts/assistant-token.mts` prints
the token and the snippet to paste. A test pins the grace path, since losing it silently
kills the widget.

### Changed — the rate limit now says when to come back, and it says 429

Correcting the premise: the per-IP hourly quota was **already** Turso-backed and already
shared across Vercel instances — it was never in-memory. What actually changed:

- Cap 10 → 20 per rolling hour, at the operator's instruction. Plainly: this **loosens** the
  ceiling, doubling what one address can spend per hour. The security gain in this release is
  the token gate, not this number.
- The response is `429` instead of `200`, and it names the wait. `secondsUntilAssistantSlot`
  reads the oldest in-window row for that IP, so "réessayez dans environ 10 minutes" is
  computed rather than a constant.
- The body still carries `success: true` and `data.reply` on that 429. Deliberate: the
  deployed widget does `fetch().then(r => r.json())` with **no status check** and renders
  `data.reply` only when `j.success` is true. With `success: false` the shopper would get the
  generic "Désolé, une erreur est survenue" instead of being told when to return. Status for
  machines, body for humans.

### Fixed — an exhausted budget told shoppers the assistant was broken

`LlmBudgetExceededError` fell through to the generic 500, so a rationed assistant looked like
a crashed one. It now returns 503 with "Notre assistant est temporairement indisponible" plus
the contact address, in FR and EN. Caught in the outer handler so the PDP "Complétez la
pièce" path (`runComplementary`, same pool) gets the same hand-off rather than a 500 —
wrapping `runAssistant` alone missed it.

This is the common path, not a corner case: the `assistant` pool stood at **501 252 / 500 000**
when this was verified.

### Verification

Against a running production build on production Turso, not only unit tests:

- The exact spoofed-Origin curl that used to succeed → **403**. Wrong token → 403. Valid
  token without Origin → 403. Preflight advertises `X-Assistant-Token`.
- 20 seeded rows for a TEST-NET-3 IP → **HTTP 429**, `retryAfter: 586`, FR "Trop de requêtes.
  Réessayez dans environ 10 minutes." / EN "Too many requests. Please try again in about 10
  minutes." Seeded rows removed afterwards.
- A normal call returned the **503 hand-off card** because the pool was genuinely over cap —
  the graceful path firing on the real condition it exists for.

1999 tests pass (+34). `tsc --noEmit`, ESLint and `next build` clean.

## [0.5.70.0] - 2026-08-28

### Fixed — the content cron had not produced a draft since June, and the generator was never the problem

`/api/cron/content` `fetch()`ed its own `/api/social/content/generate`. Vercel Cron invokes a
function on the **deployment** URL, which SSO Deployment Protection guards, so the platform
answered that self-call **401 at the edge** before the route's own `CRON_SECRET` check ran.
Every run from 2026-07-29 to 2026-08-28 failed the same way: **14 runs, 14 errors, zero drafts.**
The last `content_template` draft before this fix was created **2026-06-22**.

The generator itself worked the whole time. A direct POST to the production alias with the same
secret creates a draft on the first try, and a bogus slug comes back `404 template not found` —
proof that auth passes and the handler runs. Only the self-call was blocked.

`/api/cron/blog` hit this identical wall and was moved in-process, leaving a comment saying so.
This route never got the same treatment. It has it now:

- Generation moved to `lib/content-template-generator.ts`, shared by both callers.
- The cron calls it directly. No network hop to reach code in its own bundle.
- The HTTP route stays the operator-facing entry point and is a thin wrapper: auth, rate limit,
  validation, status mapping. `ContentGenerationError` carries the status so 404 / 422 / 502 /
  503 survive instead of collapsing into a 500.
- `maxDuration` 120 → 300: both Claude calls now run inside the cron function rather than in a
  child route, so its budget has to cover them end to end.
- A regression test asserts the cron never calls `fetch`. Without it, reintroducing the self-call
  passes every other test while failing 100% of the time in production.

Verified against production Anthropic + Turso: `GET /api/cron/content` returned
`{success: true, generated: 2}`, and `cron_runs` recorded its **first ever `success` row** for
this job. The real Vercel cron had failed again with the same 401 earlier that same day.

### Fixed — the model was writing "Accroche:" in front of its own hook

Three of the five drafts generated on 2026-08-28 (#807, #808, #810) opened with a literal
`Accroche: "Pourquoi ton salon paraît étouffant?"`. The system prompt orders a scroll-stopping
opener; the model obeys, then narrates the obedience. That prefix publishes verbatim to Facebook.

The hook is good copy and the body never repeats it, so the line stays and only the label and its
wrapping quotes come off — deleting it would throw away the opener the style guide exists to
produce.

Two traps, both caught by tests before commit: consuming a generic non-letter run after the colon
eats the hook's own opening quote **and** a leading emoji (`Accroche: ☀️ T'as attendu 8 mois…`,
draft #808), silently truncating the copy. Only horizontal whitespace is consumed now, and quotes
are unwrapped only when they enclose the whole first line.

The strip lives in `cleanSocialCaption`, the single entry point every social-caption generator
already uses, so product posts, content templates and publish-time Reel captions are all covered.
The system prompts now also instruct the model not to write the label, as a first line of defence.
Tests use the verbatim text of the three leaked drafts.

## [0.5.69.0] - 2026-08-28

### Security — the lockfiles were still shipping the versions the last audit told us to replace

`/cso` found that `package.json` said `next@16.3.1` (the v0.5.63.0 security bump) while
**both** lockfiles still resolved `next@16.2.6` — inside `>=16.0.0 <16.2.11`, the vulnerable
range for the Turbopack + single-locale Middleware/Proxy bypass. This app matches those
preconditions exactly, and `proxy.ts` is the only auth gate in front of the dashboard and
every non-public `/api` route.

Production was never exposed: the Vercel build runs a plain `npm install`, which resolves
past a stale lock and prints "Detected Next.js version: 16.3.1". The hole was that any
lockfile-honouring install (`npm ci`, `bun install --frozen-lockfile`, a fresh clone) got
16.2.6, and nothing would have told us. A security bump that lives only in `package.json`
is a bump that can be silently un-applied by whichever install path an environment takes.

Both lockfiles regenerated. `npm audit --omit=dev` on the production tree goes from
**7 high + 1 moderate to 0**:

| Package | Was | Now | Why it mattered |
|---|---|---|---|
| next | 16.2.6 | 16.3.1 | Middleware/Proxy bypass + 8 more HIGH advisories |
| dompurify | 3.4.7 | 3.4.14 | 5 sanitizer bypasses, and it guards the one `dangerouslySetInnerHTML` in the app — which renders Aosom feed HTML, i.e. third-party input |
| undici (under `@vercel/blob`) | 6.26.0 | 6.28.0 | TLS bypass, header injection, cache poisoning |
| fast-uri | 3.1.2 | 3.1.6 | host confusion |
| postcss | 8.5.15 | 8.5.23 | sourceMappingURL arbitrary file read |
| nanoid | 3.3.12 | 3.3.18 | infinite loop on degenerate size |

The three transitive pins that no direct dependency would lift on its own are held by an
`overrides` block, scoped where the consumers disagree (`@vercel/blob` needs undici 6.x,
jsdom needs 7.x, so a flat override cannot serve both).

**Known divergence, deliberate:** bun applies flat `overrides` but ignores scoped ones, so
`bun.lock` keeps `undici@6.25.0` under `@vercel/blob`. A local `bun install` therefore still
has the vulnerable undici; the npm lock that actually builds production does not. The real
remedy is to stop tracking two lockfiles that cannot express the same constraints — that is
a workflow decision, not a security patch, so it stays open.

### Fixed — `.env.example` advertised a fallback that was deleted two releases ago

It told operators that session signing "falls back to AUTH_PASSWORD" when `SESSION_SECRET`
is unset. That fallback was removed in v0.5.54.31; `auth.ts` now throws and refuses to sign
or verify. Following the old comment gets you an environment where every login 500s. This
cost real time during QA of this very release.

## [0.5.68.0] - 2026-08-28

### Fixed — the sequential-ads date picker opened on July

`/sequential-ads` showed dates two months in the past. Not a date-generation bug: the picker
is a single `<input type="datetime-local">` whose initial value was the queue row's stored
`scheduled_at`, verbatim. The 57 `sequential_ad` rows still sitting in `draft` were all created
on 2026-07-08 with slots dated 2026-07-08 through 07-17, so the picker was faithfully showing
a dead date.

Clicking "📅 Planifier" without editing then hit the server's own past-slot guard in
`/api/sequential-ads/schedule` and came back 400 "Cette date est déjà passée." The server was
right; the client was proposing a value it had no business proposing. To an operator that reads
as a broken button, not a stale row.

- `initialSlotValue()` keeps the stored slot while it is still in the future and otherwise
  falls forward to a floor of **now + 24 h**. An unparseable slot falls forward too, rather
  than emptying the input.
- The same floor feeds the input's `min`, so the browser's native picker cannot walk back into
  the past either.
- The submit guard recomputes the floor per render instead of reading the value captured at
  mount. This dashboard is left open for hours; a floor frozen at mount drifts into the past
  and would have let a stale tab send exactly the request this change exists to prevent.

Consequence of the 24 h floor, by design: an ad already `pending` for later today can no longer
be nudged to another slot the same day. Its real créneau stays visible on the card, and leaving
the field alone changes nothing.

`toLocalInputValue` keeps its existing behaviour and its existing tests; the local wall-clock
formatting moved into a shared helper rather than being duplicated.

## [0.5.66.0] - 2026-08-22

### Fixed — theme writes are guarded at the choke point, not per script
86 ops scripts carried a hardcoded Shopify theme id. Roles move on every publish, so an id
frozen in June says nothing about what that theme is today.

Triaging them changed the plan. 48 are read-only. Of the 38 that write, 19 already re-checked
the target's role against Shopify — a good guard — and 19 did not. But the sharper problem was
one level down: **`putAsset`'s default target was `BACKUP_THEME_ID`, and 41 of its 63 call
sites omit the theme argument**, so any of them wrote to the rollback theme.

So the guard now lives once, inside `putAsset`:
- `themeRoles()` fetches `themes.json` once per process (a failure is not cached, so a blip
  cannot poison the rest of a run).
- `assertWritableTheme(id)` refuses anything that is not an existing **unpublished** theme,
  and names it in the error — the live theme is called "DRAFT GOOGLE SHOPPING 2026-08-07", so
  an id alone tells an operator nothing.
- It asks Shopify rather than comparing against `LIVE_THEME_ID`, because a constant that has
  drifted since the last publish protects the wrong theme — exactly the failure it exists for.
- `putAssetToPublishedTheme` is the deliberate exception, and it refuses an *unpublished*
  target: a script meant to fix production must not quietly edit a dead theme instead.

### Fixed — the ids themselves
All 85 hardcoded ids now resolve from `_shopify-lib` (`DRAFT_THEME_ID` / `LIVE_THEME_ID`),
chosen per call site by what the variable meant. Zero literal theme ids remain in script code.
Notable individual cases:
- `_apply-card-discount-badge.mjs` compared its target against a hardcoded `LIVE` that had not
  been live since July — its "never write to live" guard was checking the wrong theme.
- `create-draft-theme.mjs` duplicated a June theme to make "the next working draft"; it now
  duplicates the current live one.
- Five read-only dumps and audits were reporting on an abandoned theme, so their output
  described assets nobody was looking at.
- `themes-list.mjs` and `publish-preview-live.mjs` gated on theme **names** ("Copie de Copie de
  Trade v2"). Names are historical labels that survive a publish, so the check fails on a
  correct setup and can pass on a wrong one. Both now gate on the role.

### Changed — the token is read lazily, and the environment wins
`_shopify-lib` read `.env.local` at module load, so importing it anywhere without one threw
before a single call was made — which is also why nothing in `scripts/` had ever been tested.
It is now resolved on first request, preferring `process.env.SHOPIFY_ACCESS_TOKEN`: these
scripts are routinely run as `SHOPIFY_ACCESS_TOKEN=… node-x64 scripts/…` from a clone whose
`.env.local` holds different credentials, and reading the file first silently used the wrong
one.

### Added — `tests/shopify-lib-theme-guard.test.ts`
12 tests, the first over `scripts/`. Covers the refusal of a published target, of an id the
store does not have (the stale-constant case), of the omitted-argument default; the deliberate
published-theme path in both directions; and that roles are fetched once but a failure is not
cached.

## [0.5.65.6] - 2026-08-22

### Changed — database.ts triaged by call site, not by coverage percentage
database.ts sat at 19% lines, the biggest single number on the coverage map. Testing it by
volume would have been the wrong move: 34 of the 137 test files mock `@/lib/database` and
assert the contract at the call site, so most of these functions ARE verified — what never
executes is their SQL body. Two different risks wearing one number.

Tracing all 155 exports against the jobs, crons and pipeline libraries found **68 on an
unattended/critical path, and only 5 named by no test at all**. Of those 5, two turned out
to be dead and three were real gaps.

### Removed — two dead exports
- `claimFacebookDraft` claimed `facebook_drafts` rows with `status='scheduled'`. That
  publishing path was retired when everything moved to `publication_queue`, so nothing sets
  that status and nothing calls this — its only other mentions were two code comments.
  `claimQueueItem` is the live equivalent, and it is tested.
- `markPriceChangeApplied(id)` has no caller either; the sync uses
  `markPriceChangeAppliedBySku`, because Phase 2 can push without a fresh price_history row
  to key on. A log line in job1-sync also named the wrong function — it reported
  "markPriceChangeApplied failed" for a `markPriceChangeAppliedBySku` failure. Fixed.

### Added — tests for the three live, untested critical queries
`tests/database-critical-queries.test.ts` (17 tests) drives the REAL exported functions
against the REAL schema in an in-memory libsql database — not a copy of their SQL pasted into
the test, which is how the existing DB suites work and which cannot catch the query drifting
away from the mirror.

- `getStaleImportedProducts` (stale-catalog drafts what it returns): the `qty > 0` filter (the
  risk is overselling, and a sold-out product cannot oversell), the direction of the
  `last_seen_at` comparison, the window argument being honoured, and longest-unseen-first
  ordering so a capped run drafts the worst offenders.
- `getPendingWaitlist` (decides who gets a back-in-stock email): never an unconfirmed address
  (double opt-in), never a second email, never another SKU's subscribers.
- `markWaitlistNotified`: stamps only the given ids, is idempotent, and **issues no query at
  all** for an empty list.

Also documents, as a failing-on-purpose guard, that a numerically-bound `shopify_product_id`
round-trips through SQLite's TEXT affinity as `"123456789.0"` and would never match Shopify.
Every writer types it `string`, so this cannot happen today; the test exists to fail if that
type is ever widened.

**Mutation-checked, and two of the checks corrected themselves:**
- The empty-list test originally asserted "does not throw", which SQLite makes vacuous — it
  accepts `IN ()` and matches nothing, so removing the guard changed nothing observable. The
  test now counts queries, which is the guard's actual job.
- One mutation appeared to survive because the anchor matched a *sibling* function sharing the
  same three lines. Re-anchored on the signature, it fails as it should. The mutant was
  mis-aimed, not the test — worth recording, because "the mutant survived" is only useful
  evidence when the mutant hit the code under test.

database.ts: 18.8% → 20.6% lines. Repo total 55.2% → 55.4%. The percentage moves little by
design: the remaining 835 uncovered lines are overwhelmingly operator-driven admin queries
reached from the dashboard, where a fault is visible immediately.

## [0.5.65.5] - 2026-08-22

### Added — the merchant feeds' network half, and all 7 feed routes
`lib/feeds/` was the zone with the worst track record this summer (#403, #405, #410, #414 all
fixed live Google Merchant problems). Its pure mapping helpers were already well covered by
`feeds.test.ts`; the untested remainder was everything that talks to Shopify, plus all seven
public routes at 0%.

`tests/feeds-source-fetch.test.ts` (24 tests) covers `getFeedItems`, `fetchTitleEnMap`,
`fetchMaterialMap` and `scrubSupplier`. What is pinned:
- **The partial-feed guard.** Past MAX_PAGES the loop must throw, not return what it has: a
  truncated feed still answers 200, gets CDN-cached, and products silently vanish from Google.
- The two fetchers' opposite failure postures, which is deliberate and easy to "fix" wrongly:
  `fetchMaterialMap` swallows everything and returns an empty map (a missing material must
  degrade to an omitted attribute, never a dead feed), while `fetchTitleEnMap` throws (an EN
  feed that silently falls back to French titles is worse than no feed).
- `fetchMaterialMap` costs exactly ONE cheap probe while no material metafield is defined.
- `scrubSupplier` replaces every occurrence, honours the locale's house brand, and respects the
  word boundary — the supplier name is strictly forbidden in client-facing copy.

`tests/api/feeds-routes.test.ts` (36 tests, table-driven over the 7 routes) pins the three
invariants they share: a success is CDN-cached 10 minutes while **a failure is `no-store`** (a
cached 500 would hand Google an error page for the whole window from one transient blip);
every outcome is recorded in `feed_syncs` under that route's own key, since that table is the
only place a silently-dying feed surfaces; and only `pinterest-en` requests English items.

`lib/feeds/source.ts`: 45.7% → **94.6%**. All 7 routes: 0% → **100%**. Repo 53.7% → 55.2%.

**Mutation-checked.** Worth recording that the first attempt at one mutation *survived*:
forcing the material pass to run with no metafield defined changed nothing observable, because
the resulting error is absorbed by the function's own catch-all. The replacement mutation —
making the definition filter accept keys that are not defined — failed 5 tests. A surviving
mutant is the useful signal; it says the assertion was weaker than it looked.

## [0.5.65.4] - 2026-08-22

### Added — tests for the intraday stock-check cron, which had none
`GET /api/cron/stock-check` ran three times a day, unattended, deciding which products show
as out of stock, which get drafted as discontinued and which get republished — at 0% coverage.
Its failure mode is silent: no crash, just a catalogue saying the wrong thing.

24 tests in `tests/api/cron/stock-check.test.ts`, covering the behaviours that carry the risk:
- **The feed guard bails before any write.** A thin CSV must not mass-flip the catalogue, so
  the test asserts `planStockActions` is never even reached, not merely that it 500s.
- **Worst-first ordering.** OOS/draft are processed before restock/reactivate so the 150-write
  cap can never starve rupture detection; the overflow is `deferred`, not dropped.
- **A 404 costs no cap budget.** A catalogue full of deleted products must not eat the run.
- **We only ever republish what WE drafted.** Both the `restock` and `reactivate` paths are
  pinned against an operator's hand-set draft and against the `exclude-stale` opt-out, and
  `reactivate` re-checks live state because the plan was built from an older draft fetch.
- **Waitlist notification precedes baseline persistence** (at-least-once: a crash between the
  two must re-notify next run, never drop the alert), and the baseline is written per product
  rather than batched, so a budget-killed run keeps its progress.
- Degradation: a failed draft-states fetch skips reactivation instead of aborting rupture
  detection; one product's failure is counted and the loop continues.

The tag helpers are deliberately not mocked — most assertions are the exact tag list sent to
Shopify, which is the thing a shopper actually sees.

**Mutation-checked**, as in v0.5.65.3: dropping the worst-first sort, charging a 404 to the
write cap, skipping the reactivate re-check, letting restock resurrect an operator's draft,
and an off-by-one on the cap each failed 1-3 tests.

`stock-check/route.ts`: 0% → **97% lines, 80% branches**. Repo total 53.1% → 53.7%.

Test-hygiene note: this file uses `vi.resetAllMocks()`, not `clearAllMocks`. Clear only wipes
recorded calls, so the throwing `assertFeedComplete` from the feed-guard test leaked into the
17 tests that followed it.

## [0.5.65.3] - 2026-08-22

### Added — the 11 untested Shopify write paths now have tests
Coverage measurement (v0.5.65.2) showed `shopify-client.ts` at 21% lines, and 11 of its 22
exported functions referenced by no test at all. All 11 have real production callers — none
were dead code — and they group tellingly: **everything touching inventory and publication**
was in the list, including the whole of `publish-reconcile` (up to 67 products put live per
run) and `setInventoryLevel`, which the daily sync calls from three places.

Two files, 42 tests, grouped by concern rather than by function:
- `tests/shopify-client-inventory.test.ts` — `getPrimaryLocationId` (active-location
  preference, fallback, process-lifetime cache), `enableVariantTracking`, `setInventoryLevel`
  (including the 422 "not stocked" → connect → retry branch, and that a non-stocking 422 must
  NOT trigger a connect), `fetchActiveVariantInventory`.
- `tests/shopify-client-publish.test.ts` — `publishShopifyProduct` (pins that it sets
  `published` and leaves `status` alone unless asked: flipping status alone does not publish
  an existing product, which is the gap publish-reconcile exists to close),
  `fetchProductPublishStates` (a FUTURE `published_at` counts as not-yet-published),
  `fetchDraftProductStates`, `getShopifyStockState`, `setProductMetafield`,
  `deleteProductMetafield` (404 on delete is tolerated; other failures are not),
  `fetchAllCollections` (returns [] on HTTP failure — unlike its siblings, it does not throw).

Both files pin the documented pagination gotcha the two paginated readers share: the
`status=` filter goes on the first page only, because Shopify rejects it alongside
`page_info` on follow-ups.

**The tests were mutation-checked rather than assumed.** Five deliberate breaks in
`shopify-client.ts` — dropping `published: true`, ignoring a future `published_at`, keeping
`status=` on page 2, disabling the connect-and-retry, un-tolerating the delete 404 — each
failed between 1 and 3 of the new tests. Coverage counts a line as covered when it merely
runs; this confirms these assertions actually bite.

`shopify-client.ts`: 21% → **69% lines**. Repo total 52.1% → 53.1%.

Config note: token presence is a mutable flag inside the `@/lib/config` mock rather than a
`doMock`/`doUnmock` pair. Unmocking mid-file makes every later `vi.resetModules()` reload the
real config, which throws on a missing `SHOPIFY_ACCESS_TOKEN` — it broke 17 tests before the
switch, and only ordering had hidden it in the first file.

## [0.5.65.2] - 2026-08-22

### Security — the repo is public and nothing ignored credential downloads
A Google OAuth client-secret JSON (`client_secret_*.apps.googleusercontent.com.json`,
project `aosom-dropship`) was sitting untracked at the repo root. It was never committed,
but no `.gitignore` rule covered it — `.env*` does not match — so a single `git add -A`
would have published it permanently. `.gitignore` now covers credential downloads
(`client_secret_*.json`, `*-credentials.json`, `gcp-*.json`, `token.json`), plus the QA
scratch that accumulates at the root: `/.playwright-mcp/` (36 MB of page snapshots),
`/.context/`, `/.draft-scratch-cards/`, root-level `*.png`/`*.jpeg`/`*.jpg` (112 MB of QA
screenshots) and `*.bak`. No currently-tracked file becomes ignored.

### Fixed — /api/video-serve trusted video_path while validating video_url
The route is public (allow-listed in proxy.ts) and validated `video_url` as "defence in
depth against a poisoned DB value", but passed `video_path` straight to `fs.stat` +
`createReadStream`. `video_path` now has to resolve inside the render output dir.

The guard could not simply reuse `video-engines/video-store.ts`: that module was **dead
and divergent**. Nothing imported it, and its `getVideoOutputDir()` pointed at
`/tmp/product-videos` (local: `public/product-videos`) while the pipeline actually writes
to `/tmp/videos` (local: `public/social-videos`) via `resolveVideoOutputPath`. Wiring the
stale resolver in would have 404ed every video in production. `video-store.ts` is deleted;
`videoOutputDir()` + `resolveStoredVideoPath()` now live in `video-generate.ts` next to the
writer, so the reader and the writer cannot drift apart again. Two traversal cases added
to `tests/video-serve-route.test.ts`.

### Removed — unused variables, imports and one dead test helper
ESLint went from 77 problems to 13. `src` is now error-free; what remains is 8 deliberate
`no-img-element` warnings (remote Shopify CDN images in the dashboard) and `no-explicit-any`
in one test file. Notable fixes beyond deleting dead bindings:
- `videos-client.tsx` cleared search hits with a synchronous `setState` inside an effect
  body (cascading renders). The clear moved to the input handler that shortens the query;
  behaviour is identical, since the only other writer, `add()`, already clears hits.
- `tests/inventory-sweep.test.ts` had `mk(n)` ignore its own argument and always build 10
  variants. It now honours `n` — every call site already passed 10, so the 70%-threshold
  assertions are unchanged.

## [0.5.65.1] - 2026-08-22

### Fixed — 5 theme-write scripts pointed their DRAFT target at the live theme
Five `scripts/*.mjs` hardcoded `const DRAFT = "160656818281"` — which became the
LIVE (published) theme after a publish moved the roles. Re-running any of them would
have written to production. They now import `DRAFT_THEME_ID` / `LIVE_THEME_ID` from
`_shopify-lib` (the single source of truth, verified via `themes.json`), so a publish
can't leave their write-target on the wrong theme.
- Scripts: `compare-at-threshold-fix`, `faq-i18n-apply`, `homepage-minor-fixes`,
  `homepage-video-carousel-clean`, `lifestyle-theme-step5`. Operative header comments
  de-hardcoded too. No app or test code imports these scripts.

## [0.5.65.0] - 2026-08-20

### Added — "Consommation API" panel on the dashboard home

Sits between "Résumé du jour" and "Alertes": it is a same-kind daily KPI, and when a pool is
exhausted or the Anthropic key is spend-capped it explains the import/blog failures the
alerts panel reports directly underneath. Reads `daily_llm_budget` through
`GET /api/dashboard/llm-usage` (session-gated, DB-only — it must not depend on the Anthropic
API, since the API being unavailable is one of the things an operator opens it to see).

Shows per pool: tokens used today against that pool's daily cap, the model that pool runs,
a progress bar that turns amber at 80% and red at 100%, and an estimated cost. Plus a
stacked 7-day bar chart and the window total.

**Costs are estimates, and the panel says so.** `daily_llm_budget` stores ONE combined
token count per (day, pool), so the input/output split is assumed per pool — 90% input for
`assistant` (system prompt + tool results in, ≤1024 tokens out), 40% for `batch` (a supplier
description in, up to 4000 tokens of bilingual HTML out). The rates come from the model each
pool actually runs, so the `CLAUDE_BATCH_MODEL` override is reflected without a code change.
Two further caveats are printed in the panel: a zero day means no call *succeeded* (the
counter only increments after a valid response, so a blocked key looks like an idle day),
and past days are priced at each pool's current model.

### Added — conversation limits on the public assistant

`/api/assistant` now ends a runaway conversation with a hand-off to a human instead of
spending more Claude calls:

- **10 messages per IP per rolling hour**, as a Turso-backed sliding window
  (`assistant_rate_limit`). This lives in the DB rather than the in-memory limiter because
  those windows are per Fluid Compute instance and reset on cold start — fine as a burst
  guard, useless as an hourly quota. It also *is* the "10 messages per session" rule: a
  client-supplied session counter is trivially reset, so counting per IP server-side is the
  only version of that rule with teeth, and both numbers are 10.
- **3 consecutive shopper turns** with no assistant turn between them — the shopper is
  firing messages without being helped, so escalate rather than spend three more calls.

Copy, verbatim: FR *"Vous avez atteint la limite de questions. Notre équipe peut vous aider
directement 😊"*, EN *"You've reached the question limit. Our team can help you directly 😊"*,
followed by the contact channel.

Contact details are env-overridable (`ASSISTANT_CONTACT_EMAIL`, `ASSISTANT_CONTACT_WHATSAPP`)
and default to `info@ameublodirect.ca` — the address the docs already use. **No WhatsApp
number exists anywhere in this repo, so no WhatsApp link is rendered until the env var is
set**; an invented number would be worse than no button. The personal Gmail on the privacy
page is deliberately not used as a shopper-facing channel.

Both limits return HTTP **200** with a payload carrying `reply` and `products`, not a 429.
The deployed storefront widget is a theme snippet outside this repo and does
`if (j.success && j.data) { addMsg(j.data.reply); addCards(j.data.products) }` — a 429, or a
payload without those fields, shows the shopper a blank bubble. It inserts text with
`textContent`, so the address is spelled out in the sentence rather than sent as a link;
the structured `contact` object is there for a future widget revision that can draw a button.

Failure behaviour: a tripped limit costs no Claude call, a failed generation does not consume
the shopper's allowance, and an unreachable quota store fails **open** — the storefront
assistant must not go dark because a counter is unavailable.

### Fixed — the 7-day chart rendered no bars

Bar heights were percentages inside an auto-height flex column, so they resolved to zero and
every bar was invisible. Sized in pixels against a constant now, with a 2px floor so a small
day is visible rather than rounded away. Two adjacent-JSX-text spaces were also being
swallowed ("$0.00estimé"); those strings are built as single expressions.

## [0.5.64.0] - 2026-08-19

### Changed — batch LLM work runs on Haiku 4.5; the customer-facing assistant stays on Sonnet

`CLAUDE.MODEL_BATCH` (new, default `claude-haiku-4-5`, override with `CLAUDE_BATCH_MODEL`) now
drives every non-assistant caller: product listings, blog articles, social captions, slideshow
hooks, Kling prompts, image classification. `/api/assistant` keeps `CLAUDE.MODEL`
(`claude-sonnet-4-6`) — it is the only customer-facing generation path and it is ~86% of all
recorded token volume, so it was never a candidate.

Haiku 4.5 is priced at exactly one third of Sonnet 4.6 on **both** input ($1 vs $3 / MTok) and
output ($5 vs $15). The saving on the batch pool is therefore a flat two thirds and does not
depend on the input/output mix — which matters, because `daily_llm_budget` stores a single
combined counter and cannot tell us that mix.

**Quality guard.** `generateProductContent` validates every field of the model's JSON. A
response that fails any check now raises `ContentValidationError` and the *same prompt* is
re-run on `CLAUDE.MODEL`. Only that error escalates — a budget-exceeded or network failure
must not silently buy a second paid call. A cheap-model miss therefore costs one retry, never
output quality. Setting `CLAUDE_BATCH_MODEL=claude-sonnet-4-6` reverts the whole pool with no
code change.

### Changed — a job's stored content is reused instead of regenerated

Product copy is already generated once per PSIN group: `mergeVariants` folds a group's colour
and size variants into one merged product whose full variant list is part of the prompt, and
`import_jobs.group_key` is UNIQUE. What still burned duplicate calls was regenerating a job
that *already held content* — `upsertImportJob` resets a re-queued group to `pending` without
clearing `content`, and a retry after a failed Shopify push lands on the same path.
`generateContent(jobId)` now returns the stored payload when it still satisfies the contract
`importToShopify` relies on. `generateContent(jobId, { force: true })` (and `{"force": true}`
on `POST /api/import/generate`) regenerates deliberately, e.g. after a prompt change.

### Fixed — blog generation bypassed the daily spend cap entirely

`generateArticleJson` called `client.messages.create()` directly rather than `budgetedCreate()`.
Article generation was therefore neither gated by the daily budget nor recorded in
`daily_llm_budget` — a hole in the CSO Finding 2 guardrail that also made every consumption
report undercount. It now goes through `budgetedCreate` on the `batch` pool like every other
caller.

### Fixed — a corrupt `content` column crashed every read of the job

`rowToJob` called `JSON.parse(row.content)` unguarded, so a half-written payload threw on any
read — including the regeneration that would have repaired it. It now degrades to `null`
("no content yet"), which callers already handle by regenerating.

## [0.5.63.0] - 2026-08-19

### Security — Next.js 16.2.6 → 16.3.1 (CRITICAL, GHSA-6gpp-xcg3-4w24 proxy bypass)

16.3.1 is npm `latest`. Not installed locally: this worktree's `node_modules` is a junction to
the main clone, shared with other sessions, so a `bun install` here would swap Next under every
one of them. Vercel installs from `package.json` and builds against 16.3.1 — that build is the
verification. `tsc` and the suite ran green against the source.

### Fixed — CSP had no media-src, so every dashboard video preview was blocked (HIGH)

There is no `Content-Security-Policy-Report-Only` header in this app, only an enforcing CSP,
and it declared no `media-src`. `<video>` therefore fell back to `default-src 'self'` — which
blocks both `blob:` and the public Vercel Blob store the Reels and sequential-ad renders are
served from. Added
`media-src 'self' blob: https://jcskqp8orcub9i0l.public.blob.vercel-storage.com`.
`frame-ancestors 'none'` is unchanged.

### Fixed — supplier and internal names leaking into published blog articles

A scan of all 50 Shopify articles found **8 carrying a forbidden name, 6 of them published**.
Two distinct causes, both code:

- **The system prompt introduced the writer as working "for Aosom Canada".** The model wrote
  what it was told: two published articles opened a paragraph with "Chez Aosom Canada, vous
  trouverez…". The prompt now names the store correctly (Ameublo Direct / Furnish Direct) and
  forbids Aosom, HOMCOM, Outsunny, PawHut, Vinsetto, Qaba, Soozier and internal tool names in
  URLs, UTMs, tags and metadata.
- **`UNSPLASH_APP_NAME` defaulted to `"aosom-sync"`** and is set nowhere, so every Unsplash
  photo credit shipped `utm_source=aosom-sync` — 4× per article, 32 occurrences live. A prompt
  rule cannot fix this: the parameter is appended by `buildAttributionUrl`, never by the model.
  Default is now `ameublodirect`.

Remediation done on Shopify: the two articles with the prose mention (636134359145,
635818115177) were unpublished. `blog_posts` row 1 was moved `published` → `approved` to match.

The 32 existing `utm_source=aosom-sync` occurrences across 8 articles are NOT yet rewritten —
that is a bulk content write awaiting approval.

## [0.5.62.1] - 2026-08-19

### Fixed — /sequential-ads showed a published ad as still scheduled

"Publier maintenant" posts immediately and deliberately leaves `scheduled_at` alone, so a
published ad routinely carries a slot still in the future. The card rendered
`Publié le {scheduled_at}`, so an ad that went out on the 19th was labelled "Publié le
21 août" — reading as if the button had done nothing.

Two real rows made this visible:

| id | scheduled_at | published_at |
|---|---|---|
| 468 | 2026-08-21 13:00 | **2026-08-19 01:24:35** |
| 469 | 2026-08-20 13:00 | **2026-08-19 13:01:46** |

Both carry an empty `error` — the button worked, only the label lied.

- `/api/sequential-ads/queue` now returns `published_at` (the column and
  `PublicationQueueItem.publishedAt` already existed; the route simply never mapped it).
- The card reads `published_at`, falling back to the slot only for rows published before the
  field was exposed, and marks an early publish "en avance sur le créneau".

### Not a bug — /blog publish state

Investigated and could not reproduce: `blog_posts.status` and Shopify agree on all four rows.
Both `published` rows carry a real `published_at` (636134359145 → 2026-08-13, 636150874217 →
2026-08-19); both `draft` rows are unpublished, which is correct for a draft.
`/api/blog/publish` already calls Shopify BEFORE flipping the row, and `publishBlogArticle`
throws on a non-ok response, so a silent divergence has no path. Drafts also already reach the
dashboard: `listBlogPosts` applies no default status filter and the client's `statusFilter`
defaults to `"all"`. No change made.

## [0.5.62.0] - 2026-08-19

### Added — /blog review dashboard (draft → approved → published)

`/blog` was a read-only log of what the generator produced. It now drives the article
through review, the same way `/social` and `/sequential-ads` do for their content.

- **New status `approved`** on `blog_posts`, between `draft` and `published`. It is a
  dashboard-only state: Shopify still holds an unpublished article until someone hits
  Publier. Existing rows migrate in place (guarded `ALTER` for the two new timestamp
  columns, then a guarded table rebuild for the `CHECK` — SQLite can't alter a constraint).
- **`/api/blog/[action]`** — one dynamic segment serving `GET queue`, `POST approve`,
  `POST publish`, and `DELETE :id`. The sibling static `/api/blog/generate` still wins for
  its own path (Next resolves static segments before dynamic ones).
- **Publish calls Shopify first, the DB second.** A rejected publish leaves the row
  `approved` so the operator can retry; flipping the row first would strand it as
  `published` while the article stayed hidden. Shopify's publish is idempotent, so the
  retry is safe.
- **Delete removes the dashboard row only** — the Shopify article is deliberately left
  alone (deleting it there is irreversible, and an unpublished article is harmless). The
  confirm dialog says so.
- **Status transitions are guarded in the `WHERE` clause**, not read-then-write, so two
  operators clicking Approuver at the same time can't both win — the loser gets a 409.
- **A manual publish counts against the weekly cap but is never blocked by it.** The
  auto-publisher *reserves* a slot (`reserveBlogPublishSlot`); the dashboard *counts* one
  (`countBlogPublishSlot`, an unconditional increment). A person clicking Publier shouldn't
  be stopped by an automation quota — but if manual publishes didn't consume slots, the cron
  would auto-publish its full quota on top and the week would exceed `posts_per_week`.
- **Sidebar badge** on Blog counts articles still awaiting approval. It polls every 30s
  and refreshes immediately on approve/publish/delete via a window event, so approving the
  last draft empties the pill right away.
- Filters by language and status run **server-side**, so the list reflects the whole table
  rather than the rows already fetched; the stat cards stay whole-table counts.
- Mutations are admin-only (`reviewer` sessions get 403), matching the `/api/videos` posture.

## [0.5.61.0] - 2026-08-19

### Added — /sequential-ads: publish now + operator-chosen scheduling

Two controls on the Pubs séquentielles cards. Both reuse the existing publish rails, so a
manual publish and a cron publish produce byte-identical posts — only the trigger differs.

- **`POST /api/sequential-ads/publish-now`** — publishes an approved ad immediately through
  `publishQueueItem`, the same function the hourly cron calls. It claims the row first via
  `claimQueueItem` (the atomic `pending → publishing` flip the cron uses), so if the
  scheduler grabbed the item a moment earlier the route answers 409 instead of publishing a
  second copy. On failure the row is marked `failed`, never left stuck in `publishing` where
  the cron (which only reads `pending`) could never see it again.
- **`POST /api/sequential-ads/schedule`** — sets an operator-chosen slot. Accepts a `draft`
  (approve at a chosen time) or a `pending` ad (move it), refuses every other status. Takes
  an ISO-8601 instant WITH an offset, because a bare `2026-08-20T14:00` from a Montreal
  browser would silently shift four or five hours against the UTC queue. Past datetimes are
  refused and point at publish-now rather than posting on the next tick.
- **`rescheduleSequentialAd(id, slot)`** in `database.ts` — one helper for both cases.
  Surfaces the partial-unique slot collision as `QueueSlotTakenError` so a taken minute is
  reported to the operator; a time a human picked is never silently moved.
- **UI** — a `datetime-local` picker plus a 📅 Planifier button on draft and pending cards,
  and a 🚀 Publier maintenant button on pending cards that asks for confirmation first
  (publishing reaches real followers and cannot be undone).

No migration: `publication_queue.scheduled_at` already existed, and the publisher already
honours it — `getNextPending` selects `status = 'pending' AND scheduled_at <= datetime('now')`,
so a future slot simply is not picked up until it arrives. Nothing in the cron changed.

20 new tests, including that the claim happens before the publish call.

## [0.5.60.0] - 2026-08-18

### Added — Pinterest API v5 client + Pin dry-run (dormant: no credentials yet)

Code to publish Pins via the Pinterest API. **Nothing runs in production** — no route, no
cron, nothing in `src/app` imports it. `.env.local` has zero `PINTEREST_*` API vars, so the
live path is unreachable until the account is provisioned.

- **`src/lib/pinterest-client.ts`** — raw REST, no SDK (matches the Meta / Google-ads clients'
  posture). Bearer auth, 20s timeout, retry on 429/5xx honouring `Retry-After`, and a
  `PinterestApiError` that flattens Pinterest's `{code, message}` envelope.
- **Dry-run mode** records the request body in `client.plan` and returns a synthetic id
  instead of sending, so callers build the whole payload through one code path with or
  without credentials — which is why the script renders a complete Pin against an empty
  `.env.local`.
- **`htmlToPinText`** — Aosom's `short_description` is an HTML `<ul>`, and Pinterest renders
  descriptions as plain text; without this, shoppers would see literal `<li>` tags. Caught by
  running the dry-run on a real product, not in review.
- **Field truncation is silent, not fatal** (100 / 800 / 500 chars): a caption two characters
  over the limit should still publish, not fail a queue item at 3am.
- **`scripts/pinterest-pin-dryrun.mts`** — renders the exact Pin for a SKU. Dry-run by
  default; `--apply` refuses without both credentials.

### Notes

`PINTEREST_TAG_ID` **cannot** authenticate this and is deliberately not read by the client:
it is the storefront conversion tag (public, client-side). There is also no separate
"Pinterest Ads API" credential — `/v5/ad_accounts` is the same OAuth with *more* scopes.
Probed against the live API on 2026-08-18: `POST /v5/pins`, `GET /v5/ad_accounts`, and the
tag id passed as a Bearer all return `401 Authentication failed`.

Queue wiring is intentionally **not** included. `publication_queue.platform` carries a CHECK
constraint that SQLite cannot ALTER, so adding `pinterest` means rebuilding a table that holds
live scheduled posts — that migration lands with the credentials, not before. Publishing also
belongs in `queue-publisher.ts`, not `job4-social.ts`: the latter only generates drafts.

## [0.5.59.6] - 2026-08-15

### Added — Google Ads API client + Shopping campaign builder (dormant: no credentials yet)

Code to create and manage Google Ads campaigns via the API. **Nothing runs in production** —
no route, no cron, nothing in `src/app` imports it. `.env.local` has zero `GOOGLE_ADS_*`
vars, so the live path is unreachable until the account is provisioned.

- **`src/lib/google-ads-client.ts`** — raw REST, no SDK dependency (matches the Meta-ads
  scripts' plain-`fetch` posture). Handles the OAuth2 refresh, the `developer-token` header
  Google Ads requires *on top of* OAuth, `login-customer-id` for MCC accounts, retry on
  429/5xx, and flattens Google's nested error envelope into a readable `GoogleAdsApiError`.
- **Dry-run mode** records every mutate in `client.plan` and returns synthetic resource names
  instead of sending. Callers build the whole object chain through one code path with or
  without credentials — which is why the campaign renders against an empty `.env.local`.
- **`scripts/create-google-shopping-campaign.mts`** — builds "Ameublo Direct — Google Shopping
  CA": $15 CAD/day, `MAXIMIZE_CONVERSION_VALUE`, Merchant Center `5804673777` (feed label CA,
  priority MEDIUM), Canada + FR/EN, 24/7 schedule, 10 negative keywords, ad group "Tous les
  produits", Shopping ad + all-products listing group, 8 sitelinks (4 FR + 4 EN). Dry-run by
  default; every object is created PAUSED.
- **Preflight** refuses `--apply` when the account has no `PURCHASE` conversion action —
  value bidding without a value signal spends blind.
- **`docs/GOOGLE-ADS-SETUP.md`** — provisioning walkthrough with the parts that are easy to
  miss: API Center only exists on a **manager (MCC)** account, Basic developer-token access is
  a **1-3 business day manual review** that gates every live call, and the scope is
  `.../auth/adwords` — **not** Merchant Center's `.../auth/content`. A refresh token is bound
  to its consented scopes, so the GMC token **cannot** be reused: it refreshes fine, then
  fails every Ads call.
- 42 tests covering credential resolution/aliasing, bidding-strategy mapping and update masks,
  header composition, token caching, retry and retry-exhaustion, and error flattening.

### Notes — three platform limits the requested config cannot express

Documented in the code, the docs, and printed by every dry-run rather than silently dropped:

- **Smart bidding ignores bid modifiers and the ad group max CPC.** The requested "+20%
  evenings and weekends" does not apply under `MAXIMIZE_CONVERSION_VALUE`; the client omits
  the modifier instead of writing a boost the UI would show and never fire. Use
  `--bidding manual-cpc` for a real +20%.
- **Sitelinks do not render on Shopping ads** (Search only). Shopping promotional pricing
  comes from the Merchant Center promotions feed, not a Google Ads asset.
- **Dynamic remarketing is not a Shopping feature, and Meta/Pinterest pixels can never feed
  Google audiences** — those need the Google tag, GA4, or Customer Match.

### Fixed — incidental

- Sitelink URLs: `/pages/livraison`, `/collections/patio-jardin` and `/collections/nouveautes`
  all 404. Replaced with the real handles (`politique-de-livraison`, `patio-mobilier`,
  `nouveaux-arrivages`), each verified 200 against the live storefront.

## [0.5.59.5] - 2026-08-12

### Fixed — assistant: draft products, ignored budgets, empty promises

Re-lands the behavioural half of v0.5.59.3 (reverted in #419 on a faulty measurement — the
endpoint was returning a 500 because its LLM pool was drained by testing, and the verifier
scored that as "0 products"). This time verified against the live endpoint after deploy.

- **Draft / unpublished products no longer recommended.** The existing FR-title Shopify
  round-trip now also returns `status` + `onlineStoreUrl` and drops anything not live — no
  extra API call, and it runs for EN too. Fails **open** so a Shopify outage keeps cards.
  Measured before: 3 of 5 recommendations were draft and returned HTTP 404.
- **Stated budgets are honoured.** `extractBudget` matches a number adjacent to a currency
  marker (`800# Changelog

All notable changes to Aosom Sync will be documented in this file.

, `500 dollars`, `1200 CAD`) and caps cards at `budget x 1.3`. Adjacency is
  what keeps "terrasse 10x10 pieds" and "sofa 3 places" from reading as a price. Skipped
  when it would empty the list.
- **Empty results no longer promise options.** Zero cards now yield an honest no-match line
  instead of "Voici quelques options qui pourraient convenir." with nothing under it.
  Measured before: 12 of 18 realistic queries hit that state.
- **In-stock preference** on catalog search (`qty > 0`) with a fallback to the unfiltered
  search — dropship stock lives only in the CSV mirror and can be stale, so never a hard filter.

### Security

- **Shopper text is stripped of markup and control characters** before reaching Claude
  (`sanitizeShopperText`). Defence-in-depth for the echo path: the model can repeat back what
  the shopper typed and the storefront widget renders that reply, so markup is cut server-side
  rather than trusting a theme snippet outside this repo.

**CSP was NOT changed.** The requested switch to `Content-Security-Policy-Report-Only` was
declined: a CSP already ships and is **enforcing** (`next.config.ts`, live in prod headers).
Report-only does not block anything, so the change would have removed a working protection.

## [0.5.59.4] - 2026-08-12

### Fixed — EN assistant links pointed at a domain that does not exist

Re-lands the one-line half of v0.5.59.3 (reverted in #419). STORE_URL.en was
`https://furnishdirect.ca`, which is NXDOMAIN at the .ca registry (verified against CIRA;
Shopify reports exactly one domain, `ameublodirect.ca`). Every English recommendation from
the shopping assistant was a dead link. Now `https://ameublodirect.ca/en`, the live EN
locale — the same fix shipped for the feeds in v0.5.59.1.

Also re-lands `.github/CODEOWNERS` (no runtime effect).

The behavioural half of v0.5.59.3 (draft filter, budget ceiling, empty-state reply,
in-stock preference) is deliberately NOT re-landed here — it needs live verification, and
the assistant LLM budget pool was exhausted at the time of writing.

## [0.5.59.2] - 2026-08-12

### Fixed — v0.5.59.1 changed the EN links but NOT the EN brand

v0.5.59.1 shipped locale-aware branding that did nothing. Verified on the live feed right
after that deploy: all 2 164 EN links moved to `/en/products/`, but every `<g:brand>` still
read **"Ameublo Direct"**.

Cause: `resolveBrand` keeps a real product vendor (Outsunny, …) over the house brand, and
Shopify's `vendor` field is set to **"Ameublo Direct" on 100% of products** (250/250 sampled
2026-08-12). Our own store name was being treated as a third-party manufacturer, so the
"a real vendor wins" branch fired and pinned the EN feed to the FR brand. The v0.5.59.1
change only ever applied to products with an empty or "Aosom" vendor — the catalogue has none.

- `resolveBrand` now recognises **either house brand** in the vendor field (case-insensitive)
  and replaces it with the locale's brand. A genuine third-party vendor still wins.
- Symmetric guard: an EN-branded vendor cannot leak "Furnish Direct" into the FR feed.

## [0.5.59.1] - 2026-08-12

### Fixed — the EN feed announced one brand and linked to another

The Pinterest EN feed served English titles but pointed every offer at the **French**
storefront and labelled it **"Ameublo Direct"**. An English shopper landed on a French page,
and the feed's brand did not match the branding on the page it linked to — the
brand/landing-page mismatch Pinterest and Google both flag.

- **EN offers now link to the `/en` storefront** — `ameublodirect.ca/en/products/{handle}`,
  verified live (`200`, `<html lang="en">`, page titled "… — Furnish Direct").
- **EN house brand is now "Furnish Direct"**, the store's actual EN identity. A real vendor
  (Outsunny, …) still wins over the house brand, exactly as on the FR feed.
- **Supplier scrubbing is locale-aware.** `scrubSupplier` took the FR brand unconditionally,
  so an EN description read "the Ameublo Direct shelter". It now takes the locale's brand.
- **Channel metadata matches** — the EN feed no longer titles itself "Ameublo Direct".

`furnishdirect.ca` was **not** used: it is **NXDOMAIN** at the .ca registry (verified against
CIRA 2026-08-12; Shopify reports exactly one domain, `ameublodirect.ca`). Linking there would
have shipped a dead link for all 2 164 offers. Furnish Direct is the `/en` locale of the same
store, not a separate site. A test locks the domain out of the feed so it cannot creep back in.

Scope: `preferEnglishTitle` is passed by **`/api/feeds/pinterest-en` only** — no Google EN feed
exists. The FR feeds are byte-identical; regression tests assert their links keep no `/en`.

## [0.5.59.0] - 2026-08-09

### Fixed — the blog cron fired every week and failed 100% of the time

- **Root cause was not in the pipeline.** `/api/cron/blog` did not generate anything itself:
  it made an HTTP call back to its own `/api/blog/generate` endpoint, and that self-call was
  answered with a **401 before the app's own `CRON_SECRET` check ever ran**.
- **Vercel SSO Deployment Protection is enabled** (`all_except_custom_domains`, no custom
  domain) but is **not uniform across hosts** — measured on `/api/cron/blog` with no
  credentials: the **production alias** `aosom-sync.vercel.app` reaches the app (401 from
  `verifyCronSecret`), while the **per-deployment URL** and the **git-branch alias** both return
  `302 Redirecting...` from the SSO edge and never reach the app at all. A self-`fetch()` whose
  origin resolves to either protected host is intercepted; `fetch` follows the 302 into the SSO
  flow and lands on a 401.
- **Which host a Vercel Cron invocation presents was not verified.** The old comment in
  `cron/content/route.ts` asserts `request.url` carries the production origin; that is an
  assumption, not a measurement. Removing the hop removes every variant of the failure, so the
  fix does not depend on resolving it.
- The cron itself was healthy the whole time: 4 runs out of 4 in the 30-day `cron_runs`
  retention window, every one at its scheduled minute, every one an error. Last article
  actually created: **2026-06-22**. `blog_publish_counter` was empty — auto-publish had never
  fired once.
- The sibling `/api/cron/content` shares the architecture and recorded the smoking gun:
  `FR: Generation failed (HTTP 401) | EN: Generation failed (HTTP 401)`, 13 runs out of 13.
  Every cron that does its work **in-process** has zero errors. `content` still has the same
  defect and is **not** fixed here.
- Generation now lives in `lib/blog-generator.ts` and the cron calls it directly: no edge
  round-trip, no protection surface, one function invocation instead of two, and the cron no
  longer consumes `/api/blog/generate`'s 6/min rate limit. The route stays as a thin wrapper
  for manual/admin use and now shares the fail-closed `verifyCronSecret` helper.

### Fixed — Monday and Thursday runs picked the same topic

- Moving the cron to twice a week put both runs inside the **same ISO week**, and
  `selectBilingualTopic` derived its index from the week number alone (`idx = week % 30`).
  Proven: 2026-08-10 (Mon) and 2026-08-13 (Thu) both resolved to `idx=0`. That would have
  published near-duplicate articles to a live storefront every week — an SEO duplicate-content
  problem, not merely wasted spend.
- The index now advances per **run**: `(week * RUNS_PER_WEEK + slot) % len`, slot 0 for
  Mon-Wed and 1 for Thu-Sun. `week*2+slot` is a true sequential counter, so the step is
  exactly 1 and the catalogue still cycles through all 30 topics. A step of 2 would have
  reached only 15 of 30, because the catalogue size is even.
- `blog_schedule.posts_per_week` 2 → 4. The cap counts **articles, not bilingual pairs**, so
  two runs × (FR + EN) needs 4. At 2, the Thursday pair could never publish while still
  costing two Claude generations plus two judge calls every week.

### Added

- **`blog_posts` table** — one row per generated article (`title`, `lang`, `status`,
  `shopify_article_id`, `created_at`), including failures. Silent breakage is now visible
  instead of invisible for seven weeks.
- **`/blog` dashboard** — the article log with status counts and links into Shopify admin.
- **`sanitizeArticleHtml`** — strips `script`/`style`/`iframe`/`object`/`embed`/`form`, inline
  `on*` handlers, and `javascript:`/`data:` URLs from the model's HTML before it is stored.
  The prompt already forbade these, but a prompt is a request, not a guarantee, and this HTML
  renders verbatim to every visitor. Applied before the quality judge so it scores what ships.

### Changed

- Blog cron moved to **Mon + Thu 08:00 UTC** (was Tue 15:00 UTC). It stays a **GET**: Vercel
  Cron only issues GET requests, so a POST handler would never fire.
- Cron `maxDuration` 180 → 300. All generation is in-process now (~120-160s at p50 for two
  articles plus two judge calls); a timeout mid-Shopify-create would create an article
  without logging it.
- The cron propagates each language's real error into `cron_runs.detail`. The old generic
  "Both FR and EN blog generations failed" is precisely why the 401 hid for so long.

## [0.5.58.0] - 2026-08-08

### Fixed — `g:availability` was invalid for Google on every item

- Google accepts **only** `in_stock` / `out_of_stock`. The feed was emitting `in stock` /
  `out of stock` with spaces, which appears in Google's docs as prose, not as a submittable
  value. All 2182 items carried the wrong form.
- **Pinterest is the opposite and it is strict too:** it documents `"in stock"` /
  `"out of stock"` / `"preorder"` with spaces, and `availability` is a *required* attribute.
  `buildPinterestFeed` delegates to `buildGoogleFeed`, so a one-line fix to Google would have
  silently invalidated a required field on every Pinterest item. The format is now a
  parameter (`availabilityValue`), Google gets underscores, Pinterest keeps spaces, and a test
  asserts each channel independently so the two can never be conflated again.
- Bing, Reddit, Meta-XML and the Meta JSON feed are untouched and still emit the spaced form.

### Changed — `g:sale_price_effective_date` now uses store-local time with a real offset

- Was an instant pair in UTC (`…T01:51:01Z/…`). Now whole-day boundaries in store-local time:
  `2026-08-06T00:00:00-04:00/2026-09-05T23:59:59-04:00`, which is how a merchant reads "good
  for 30 days".
- **The offset is derived from `America/Toronto`, never hardcoded.** Quebec is `-05:00` in
  winter and `-04:00` in summer, so a literal `-05:00` would be an hour wrong for eight months
  of the year. Tests lock EST, EDT, and a window that starts on one and ends on the other.

### Verified as already correct, no change needed

- **`g:id` is already the Aosom SKU** (`String(v.sku)`), e.g. `84C-653V00CG`. The numeric
  Shopify id is used for `g:item_group_id`, which is what Google wants there — it is the
  attribute that groups variants of one product.
- **All ten requested EN→FR colour mappings already existed** in `COLOR_EN_FR` (brown→Brun,
  grey→Gris, blue→Bleu, red→Rouge, green→Vert, yellow→Jaune, purple→Violet, pink→Rose,
  orange→Orange, beige→Beige), alongside 18 more.
- **PDP JSON-LD already emits full schema.org availability URLs** (`https://schema.org/InStock`)
  and parses clean (0 errors across its 4 blocks, checked in a browser).

## [0.5.57.2] - 2026-08-06

### Changed — the GCR guard now accepts `order` alongside `customers/order`

- `snippets/lc-gcr-optin.liquid` matches either page type. `customers/order` is the one that
  fires today; `order` is carried so the guard already covers that value should Shopify ever
  introduce it — it is not in the documented `request.page_type` set as of 2026-08, so on its
  own it would match nothing. `order != blank` remains the real safety check: no order
  object, no markup.
- Re-verified on the draft preview after the change: the GCR script stays absent from the
  product page, collections, cart and home, and every JSON-LD block still parses.

### Note — the rest of this batch was already live

No code was needed for the other three items; this records where they landed.

- **Structured data, all three blocks** — `Product` and `BreadcrumbList` render on the product
  page and `WebSite` on the home page, the latter already carrying a complete `SearchAction`
  (`/search?q={search_term_string}` with `query-input`) for the sitelinks searchbox. Shipped
  in `v0.5.56.0`.
- **Sale prices** — the 30-day `sale_price_effective_date` window and the ≥10% floor
  (`SALE_MIN_DISCOUNT = 0.1`) are both in effect: 32 items carry `sale_price` and 32 carry the
  matching window. Shipped in `v0.5.55.0` and `v0.5.57.0`.
- **Variant attributes** — `g:color` on 2160 items (99%), `g:size` on 2104 (96%), `g:material`
  omitted when empty, which is every item today because no material metafield exists. Shipped
  in `v0.5.55.0` and `v0.5.57.0`.

## [0.5.57.1] - 2026-08-06

### Added — Google Customer Reviews opt-in on the customer-account order page

- New `snippets/lc-gcr-optin.liquid`, rendered from `layout/theme.liquid`, emitting the GCR
  survey opt-in (`merchant_id 5804673777`) with the order name, customer email, delivery
  country and an estimated delivery date of **order date + 8 business days**. Liquid has no
  business-day arithmetic, so weekends are skipped explicitly: 10 calendar days for a Mon/Tue
  order, 12 for Wed–Sun, because the run then crosses a second weekend.
- **Read this before expecting opt-ins.** The guard is `request.page_type ==
  'customers/order'` — the signed-in customer's "my order" page. It is **not** the
  post-checkout thank-you page: that page is rendered by Shopify Checkout, not the theme, so
  `layout/theme.liquid` never executes there. `request.page_type` has no value for it at all;
  the documented set is `404, article, blog, captcha, cart, collection, list-collections,
  customers/*, gift_card, index, metaobject, page, password, policy, product, search`. A
  guard written as `request.page_type == 'order'` would have matched nothing, silently.
- Practical reach on a mostly-guest-checkout store is therefore small. The routes that reach
  every buyer remain the Google & YouTube channel app, or a Merchant Center order feed once
  the token gains `read_orders` — both written up in
  `docs/GOOGLE-CUSTOMER-REVIEWS-SETUP.md`.
- Applied to the working draft `161090928745` only; the live theme is untouched. Verified on
  the draft preview that the script is absent from the product page, collections, cart and
  home, and that the single Product JSON-LD is unaffected. Passes Shopify Theme Check (one
  informational warning: Google's `platform.js` is not on the Shopify CDN, which is inherent
  to GCR).

## [0.5.57.0] - 2026-08-06

### Changed — `g:sale_price_effective_date` window is now 30 days

- Was 7 days. The window is a forward validity declaration anchored to feed-generation time,
  not a Shopify promotion (`compare_at_price` stores no schedule), and it is superseded by
  every daily refetch — so the length is a presentation choice rather than a correctness one.

### Changed — `g:material` now comes from a metafield, or not at all

- The previous release derived the material from the description prose (72% coverage). That
  value read correctly most of the time but it was **inferred, not declared**, and Google
  treats `material` as a factual product claim. A feed attribute that guesses is worse than
  one that is absent, so the derivation is removed.
- `material` is now read from the first Shopify metafield present among `custom.material`,
  `custom.matiere`, `custom.matière`, `mm-google-shopping.material`. None exists on the store
  today — verified against `metafieldDefinitions` for both PRODUCT and PRODUCTVARIANT — so
  **`g:material` is currently emitted on 0 items, down from 1572.** Define any one of those
  metafields and it starts flowing with no code change.
- The lookup is gated on a definition existing, so it costs one cheap GraphQL call and never
  paginates while no material metafield is defined. It also swallows its own errors: a
  metafield lookup must degrade to an omitted attribute, never take the feed down.

### Documented — Google Customer Reviews: the extension route, and the one that works

- A Thank-you page UI extension is the right *shape* under Checkout Extensibility but cannot
  host GCR: extensions run in a **sandboxed Web Worker with Shopify-managed components**,
  while GCR's opt-in loads Google's own JS and renders into the page DOM. No third-party
  script, no DOM, and Google exposes no server-side opt-in endpoint to POST to instead. The
  runbook now says explicitly not to scaffold it.
- The route that does work is a **Merchant Center order feed** — no page script, and it takes
  exactly the fields wanted (order id, email, country, estimated delivery = order + 8
  business days). Specified in the runbook, not merged, for two reasons: the Shopify token
  has **no `read_orders` scope** (403, "requires merchant approval"), and an order feed
  carries customer emails, so it must be excluded from the public `/api/feeds` allowlist and
  gated behind auth — a PII surface worth getting right deliberately rather than blind.

## [0.5.56.0] - 2026-08-06

### Added — `g:material` and `g:sale_price_effective_date` in the Google feed

- **`g:material`** — the catalog has no Material option and no material metafield (checked
  across every namespace in use), so the value is read from the description prose against a
  closed whitelist of the ~29 materials this catalog actually contains. Ordered
  most-specific first so "acier galvanisé" beats "acier", and matched on **word boundaries**
  over accent-stripped text — a plain substring test makes "fer" fire inside "offert",
  "fermé" and "différent". Coverage: **1572 of 2182 items (72%)**, led by polyester (375),
  métal (309), acier (233) and MDF (203).
- **`g:sale_price_effective_date`** — emitted alongside `g:sale_price` as an ISO 8601
  interval. Shopify's `compare_at_price` stores no schedule, so this is not a promotion
  being reported: it is a 7-day forward validity window anchored to feed-generation time.
  That holds because the feed is rebuilt on every fetch and Google re-fetches daily, so
  ending a sale drops both attributes from the next feed.

### Changed — product JSON-LD moves to the page `<head>`

- New `snippets/lc-structured-data.liquid`, rendered from `layout/theme.liquid` before
  `</head>` so the markup sits where crawlers read it first. The content is the canonical
  schema previously rendered from `sections/main-product.liquid`; that render call is
  removed, so exactly **one** Product entity exists per URL — two would make Google pick
  arbitrarily.
- The snippet is guarded on `product`, because `theme.liquid` runs on every page. Verified
  on the draft preview: the product page emits 1 Product schema in `<head>` with `sku`,
  `mpn`, `color`, brand = the shop (never the supplier) and `aggregateRating` correctly
  absent at 0 reviews; collections, cart, search and home emit **zero** Product schemas.
- Applied to the working draft `161090928745` only; the live theme is untouched.

### Documented — Google Customer Reviews cannot use "additional scripts"

- `docs/GOOGLE-CUSTOMER-REVIEWS-SETUP.md` now cites Shopify's changelog directly: additional
  scripts on the Thank-you / Order-status pages were **removed on 2025-08-28**, and are the
  thing Checkout Extensibility replaced rather than its modern route. Re-verified on the live
  store: plan `basic`, no `checkout.liquid`, no order-status template, 0 ScriptTags scoped to
  `order_status`. A Web Pixel cannot host it either — GCR's opt-in renders a widget and
  pixels run sandboxed with no top-frame DOM. The Google & YouTube channel app remains the
  only supported path.

## [0.5.55.0] - 2026-08-06

### Added — sale prices and variant attributes in the Google feed

- **`g:sale_price`** — Google only draws a strikethrough "was" price when the feed splits
  the pair, so a discounted item now ships `g:price` = the regular price and
  `g:sale_price` = what the shopper actually pays. 32 catalog items qualify today.
- The split applies only at **10% off or more**, mirroring the storefront, which shows its
  own strikethrough at the same threshold. Google crawls the landing page and compares it
  to the feed; claiming a sale the page does not display invites a price-mismatch
  disapproval. The 2 items discounted below the floor keep the single-price shape.
- **`g:size`** — new, from the Shopify "Taille" option. 2106 of 2184 variants (96%).
- **`g:color`** now prefers the Shopify "Couleur" option over the 2-letter SKU suffix,
  which lifts coverage from 80% to **97%** and distinguishes "Gris foncé" from "Gris".
  English option values inherited from the supplier ("Rustic Brown", "Charcoal Grey",
  "Multi Colour") are translated token by token for the French market; unknown values pass
  through unchanged rather than being dropped.

### Added — `mpn` in the product-page structured data

- The PDP JSON-LD (`snippets/agentic-structured-data.liquid`) now carries `mpn` alongside
  `sku`, so the page declares the same brand + MPN identifier pair the Google feed does.
  Applied to the working draft theme `161090928745`; the repo mirror is re-synced from it.

### Not shipped, and why

- **`g:sale_price_effective_date`** is omitted. Shopify's `compare_at_price` carries no
  start or end timestamp, so there is no schedule to publish — emitting a window would mean
  inventing dates.
- **`g:material`** is omitted. The catalog has no Material option and no material metafield;
  parsing it out of description prose reached 1% coverage with visible bleed between fields.

## [0.5.54.40] - 2026-08-06

### Fixed — strip promotional shipping claims from every shopping feed

- Google prohibits promotional text in the `title` and `description` attributes, naming
  "free shipping" as its example. 18 live Google-feed descriptions carried a
  "Livraison gratuite partout au Canada" tail (written into the Shopify copy at import
  time), making those offers non-compliant even though their price and link are correct.
  `stripPromoText` now removes the claim in the feed layer, so all seven feeds (Google,
  Bing, Pinterest FR/EN, Meta, Meta-XML, Reddit) ship compliant copy.
- Scrubbed in the feed only, never in Shopify: the storefront may legitimately advertise
  free shipping, only the feed must not.
- Matched conservatively — the trailing qualifier is an explicit word list, never a greedy
  run. Verified against all 2188 live descriptions: 18/18 cleaned, 0 residual, and 0 of the
  2170 clean descriptions altered. Legitimate copy such as "Livraison en 3 à 5 jours
  ouvrables" or "Frais de livraison calculés à la caisse" survives untouched, and French
  spacing before `:` / `!` / `?` is preserved. (`src/lib/feeds/source.ts`, +16 tests.)

## [0.5.54.39] - 2026-08-05

### Added — two read-only diagnostics for the Google Merchant "Product page unavailable" flags

- `scripts/google-feed-handle-diagnostic.mjs` answers whether the feed's product URLs
  drift from the storefront's real handles. It rebuilds the feed items exactly as
  `src/lib/feeds/source.ts` emits them, compares each one against Turso's
  `products.shopify_handle`, and HTTP-checks a live sample. Verdict on the 267 flagged
  products: they are stale Merchant Center ghosts, not broken pages. The feed reads
  `p.handle` live from the Shopify Admin API and never touches `shopify_handle`, so
  handle drift is impossible by construction — no code fix was needed.
- `scripts/google-feed-url-sweep.mjs` is the wider net: it HTTP-checks every current
  feed URL against the live storefront and reports the status breakdown.
- Both scripts write nothing, anywhere. They pace Shopify Admin calls at 550ms (the
  ≤2 req/s ceiling) and retry storefront 429s with `Retry-After` backoff, keeping any
  still-throttled URL in its own bucket. That last part matters: a rate-limited sweep
  would otherwise report throttling as mass page-unavailability and send you chasing a
  bug that isn't there. Requests carry a 20s timeout so one hung connection can't stall
  a 1000-URL run.

Operator tooling only — `scripts/` is outside the Next build, so nothing about the
running app changes.

## [0.5.54.38] - 2026-07-21

### Changed — raise the assistant LLM budget-pool default 200k → 500k

- The `assistant` pool's default daily budget (`LLM_ASSISTANT_DAILY_BUDGET`) is now 500k
  (was 200k). A day of normal storefront traffic plus operator QA of the live assistant
  exhausted the 200k pool, fail-closing `/api/assistant` with 500 until the 00:00 UTC reset.
  500k gives comfortable headroom; the pool is still isolated from `batch`, so a bulk import
  can never touch it. Deploying this immediately restores an assistant that hit the old cap
  (used < 500k). (`src/lib/llm-budget.ts`, test updated.)

## [0.5.54.37] - 2026-07-21

### Improved — AI assistant refines across turns + indoor/outdoor intent

- Verified the conversation history the widget sends is actually forwarded to Claude (route →
  `runAssistant` → model `messages`), and added a regression test locking that in.
- System prompt now (a) treats the chat as multi-turn: apply EVERY constraint given so far
  (room, budget, colour, size) and search again with accumulated filters when the shopper adds
  one, instead of repeating the same picks; (b) matches setting to intent — indoor room cues →
  indoor furniture, patio/garden cues → outdoor, don't mix. (`src/lib/assistant.ts`, +2 tests.)

### Added — Pinterest Tag (storefront ScriptTag + checkout Custom Web Pixel), mirrors Meta

- `PINTEREST_TAG_ID` (numeric, from Pinterest Ads Manager) gates both halves; unset ⇒ inert no-op.
- Storefront events (page / pagevisit / viewcategory / search / addtocart) via a ScriptTag →
  `/api/pixel/pinterest-script` (loads `pintrk`). `product_id` = `variant.sku` = the Pinterest feed
  `g:id` (same SKU as the Meta catalog). Route is public (`proxy.ts` allowlist).
- `/api/pixel/install` now manages BOTH tags (Meta + Pinterest) — POST installs both, GET reports
  both (`pinterest` sub-object; Meta fields stay top-level), DELETE removes both. Lib:
  `src/lib/pinterest-pixel.ts`.
- Checkout conversion via a Custom Web Pixel: `docs/pinterest-custom-web-pixel.js` (paste into
  Settings → Customer events; replace the tag-id placeholder). Same lax-sandbox constraint as Meta
  — sends `checkout` via `fetch()` to `https://ct.pinterest.com/v3/`, not the `pintrk` SDK.
  (`config.ts`, `.env.example`, `CLAUDE.md`, +3 route tests.)

## [0.5.54.36] - 2026-07-20

### Fixed — split the LLM daily budget into isolated pools (assistant vs batch)

- A bulk import could exhaust the single shared `daily_llm_budget` counter and take the
  **public storefront assistant** (`/api/assistant`) down with a 500 until the 00:00 UTC
  reset — imports and shoppers drew from the same fail-closed cap.
- The budget is now two independent pools, keyed by `(UTC day, pool)` in the same
  `daily_llm_budget` table: **`assistant`** (only `/api/assistant`, `LLM_ASSISTANT_DAILY_BUDGET`,
  default 200k) and **`batch`** (imports, product/blog content, social, slideshow/video, vision
  — everything else, `LLM_DAILY_TOKEN_BUDGET`, default 1.3M). A bulk `batch` run can no longer
  starve the `assistant` pool.
- `budgetedCreate(client, params, options?, pool="batch")` — pool defaults to `batch`, so a new
  caller can never accidentally spend against the assistant reservation; only `assistant.ts`
  passes `"assistant"`. `assertLlmBudget`/`recordLlmUsage`/`getDailyLlmTokensUsed`/`addDailyLlmTokens`
  are all pool-scoped.
- Guarded migration rebuilds the legacy `day PRIMARY KEY` table to composite `(day, pool)`,
  assigning all pre-split usage to `batch` — so the `assistant` pool starts fresh and the
  endpoint recovers immediately on deploy instead of waiting for 00:00 UTC.
  (`llm-budget.ts`, `database.ts`, `assistant.ts`, +9 budget tests incl. pool isolation.)

## [0.5.54.35] - 2026-07-20

### Fixed — import pipeline: variant-option collisions + import-job id

- `createShopifyProduct` 422'd ("variant already exists") for PSIN groups whose two SKUs map
  to the same (Couleur, Taille) pair (e.g. `B30-054V00BK`/`V01BK`). New `dedupeVariantOptionLabels`
  suffixes the 2nd+ identical pair so every variant stays distinct and the product imports.
- `queueForImport` hit "Job not found" re-importing a previously-failed group: `upsertImportJob`'s
  `ON CONFLICT(group_key)` keeps the existing row's id, so the fresh UUID was orphaned. It now
  `RETURN`s the real id and `queueForImport` uses it. (`shopify-client.ts`, `database.ts`, `import-pipeline.ts`.)

## [0.5.54.34] - 2026-07-19

### Fixed — AI assistant returns curated FR titles

- `/api/assistant` recommended products showed the raw ENGLISH Aosom catalog title inside
  the French UI. `resolveCards` now resolves the curated Shopify FR `product.title` by handle
  (one GraphQL round-trip for the final 3-4 picks) when `locale=fr`; EN is unchanged. Non-fatal:
  falls back to the catalog name if the lookup fails. (`src/lib/assistant.ts`, +4 tests.)

## [0.5.54.33] - 2026-07-19

### Fixed — `/api/assistant` reachable from the storefront (proxy allowlist)

`src/proxy.ts` PUBLIC_PATHS now includes `/api/assistant`. The auth gate (this app uses
`proxy.ts`, not `middleware.ts`) was 307-redirecting the storefront shopping-assistant
widget + PDP "Complétez la pièce" to `/login`, so they were non-functional in production
after 0.5.54.32. The route self-guards (server-side Origin allowlist, per-IP + global rate
limits, daily LLM token budget), so making it public is safe. Regression test added
(`tests/proxy-public-paths.test.ts`) pinning `/api/assistant` public + a private route still
redirecting.

Note: a prior `/cso` pass flagged `/api/collections/mappings`, `/api/notifications`, and
`/api/insights` as unauthenticated — those were **false positives**: `proxy.ts` already
307-gates them to `/login` (verified against prod). No change needed there.

## [0.5.54.32] - 2026-07-19

### Added — "Trouvez le meuble parfait" AI shopping assistant + PDP complementary section

A bilingual (FR/EN) shopping advisor that recommends real catalog products, plus a
storefront chat widget and a PDP "Complétez la pièce" section (draft theme `161069989993`).

- **`POST /api/assistant`** (`src/app/api/assistant/route.ts` + `src/lib/assistant.ts`) — a
  **bounded Claude tool-use loop** (`claude-sonnet-4-6`) over the Turso catalog. A
  `search_catalog` tool returns only imported products with a storefront handle (real PDP
  links); the model replies with 3-4 picks + a FR/EN reason per product. `runComplementary`
  powers the PDP section (3 items from other categories).
- **Public-endpoint hardening** (no auth — called from the storefront): server-side Origin
  gate (CORS headers alone don't stop a direct caller), rate-limit keyed on `x-real-ip` /
  last XFF hop (never the spoofable first hop), a global cost backstop, `MAX_STEPS` capped,
  strict input caps, and a "model cannot invent a product" guarantee (picked SKUs are
  resolved against the pool the tool actually returned — name/price/image/URL never come
  from model text). 16 unit tests.
- **Theme (draft `161069989993`, applied via Asset API — not in this PR):**
  `snippets/lc-assistant-widget.liquid` (floating "🛋️ Aide au choix / Help me choose"
  button + navy/gold chat modal) wired into `theme.liquid`; `snippets/lc-complete-the-room.liquid`
  wired into `main-product.liquid`. All model-emitted text is rendered via `textContent`/escape
  (no DOM-XSS). Widget/PDP call the endpoint, so they are live only after this deploys.

### Added — "Prix en baisse" price-drop badge on collection cards

`snippets/card-product.liquid` (draft `161069989993`): a gold, bottom-left "📉 Prix en baisse /
Price drop" badge shown when `product.metafields.custom.price_badge == "price_drop"`, styled
identically to the existing `-X%` badge, added to both the media and no-media card blocks.

- **`/api/assistant` routes through the global LLM budget** (`budgetedCreate`, added in
  0.5.54.31) so this public endpoint's Claude calls also respect the daily token cap.

## [0.5.54.31] - 2026-07-18

### Security — 3 CSO audit findings fixed

- **Finding 1 (LLM output trust boundary):** `sanitizeHtml()` (`content-generator.ts`)
  now strips executable/XSS vectors (`script`/`style`/`iframe`/`object`/`embed` blocks,
  `on*=` handlers, `javascript:`/`vbscript:` URLs) on top of the existing content cleanup,
  and is applied to Claude's **output** `descriptionFr`/`descriptionEn` before they are
  written to Shopify `body_html` (rendered unescaped on the storefront) — closing the
  stored-XSS gap where input was sanitized but output was not. `sanitizeHtml` exported + tested.
- **Finding 2 (global Anthropic spend cap):** new `src/lib/llm-budget.ts` — `budgetedCreate()`
  asserts a daily token budget (`LLM_DAILY_TOKEN_BUDGET`, default 500k) before every Claude
  call (fail-closed when exceeded; fail-open only when the counter store is unreachable) and
  records input+output tokens after. Counter persisted in Turso (`daily_llm_budget`, keyed by
  UTC day → resets 00:00 UTC) so the cap holds across Fluid Compute instances. All 11 runtime
  `messages.create()` sites routed through it; added `checkRateLimit` to the previously
  uncapped `/api/social/content/generate`.
- **Finding 3 (SESSION_SECRET mandatory):** `auth.ts` drops the `AUTH_PASSWORD` fallback for
  session signing — sessions fail closed when `SESSION_SECRET` is unset, closing the
  known-plaintext oracle. ⚠️ **`SESSION_SECRET` must be set in the Vercel prod env before
  this deploys, or login breaks for both users.**

## [0.5.54.29] - 2026-07-18

### Added — 3 conversion features (30-day price badge, back-in-stock waitlist, orphan menu collections)

**Feature 1 — 30-day price badge.** The daily sync now tags each price-changed product
with a `custom.price_badge` metafield the PDP renders under the price:
- `src/lib/database.ts` — `getPriceBadge(skus)` / `decidePriceBadge(current, min30, reference)`
  compute `best_30d` (current price = the 30-day low) or `price_drop` (below the reference
  price ~30 days ago, but not the low), else nothing. Retention-aware: since `price_history`
  is pruned to 30 days, the reference falls back to the oldest-in-window `old_price` when no
  row precedes the cutoff. A flat-price product with no recorded change gets no badge — the
  badge is a recent-price-activity signal, not a label on every price.
- `src/lib/shopify-client.ts` — `setProductMetafield` (single-call nested-PUT upsert, verified
  in-place) / `deleteProductMetafield` (list + delete by namespace/key, no-op when absent).
- `src/jobs/job1-sync.ts` — `applyToShopify` writes/deletes the badge for each price-changed
  product. Non-fatal: a badge write never fails an already-successful price/stock push.
- `tests/price-badge.test.ts` — `decidePriceBadge` branch coverage + SQL-shape coverage.

**Theme (applied to the working DRAFT `161062551657` only — not in this diff):**
- Feature 1: bilingual badge (💚 Meilleur prix des 30 derniers jours / 📉 Prix en baisse,
  and EN equivalents) under the price on the PDP.
- Feature 2 — back-in-stock waitlist: on an out-of-stock PDP the ATC button is replaced by a
  bilingual "Avertissez-moi / Notify me" email form that POSTs to `/api/waitlist`
  `{email, sku, shopify_product_id}` (double opt-in). Replaced the earlier FR-only draft form.

**Feature 3 — orphan collections in the mega-menu (store-level `menuUpdate`, applied):**
"Véhicules pour enfants" (`enfants-vehicules`) under Enfants & Jouets and "Chauffage"
(`electro-chauffage`) under Électro & Tech in `taxonomie-categories`. All 9 top-level items
preserved by ID. Chips verified via Playwright on `/collections/enfants` and
`/collections/electro-et-tech`.

## [0.5.54.28] - 2026-07-18

### Added — automatic pos-1 image compliance (marketing-overlay auto-swap)

The daily sync now polices the primary (pos-1) product image the way the 141 manual
swaps did, automatically. After products are written, it classifies the newest
never-checked live products' pos-1 image with `claude-sonnet-4-6` and, when that image
carries a **marketing text overlay** (slogans, prices, badges, added logos — diegetic
text like a brand engraved on the product or a book title in the scene is explicitly
excluded), swaps in the first clean image from the gallery (`PUT` position:1 + verify,
the same mechanism as the manual pass). Every swap is recorded in `sync_logs`.

- **`src/lib/vision-classifier.ts`** — `classifyProductImage(url)` → `{ compliant, reason }`,
  the strict validated overlay prompt. Throws on download/API/parse failure so a failed
  classification is never mistaken for a clean image.
- **`src/lib/image-compliance.ts`** — `runImageCompliance()` orchestrator. Cost-guarded at
  **20 Claude calls/run** (shared across pos-1 checks + the gallery scan), newest-import-first
  (`products.created_at DESC`), fully non-fatal. A product is stamped checked only once it is
  genuinely resolved (compliant / verified swap / whole-gallery-had-no-clean-image); transient
  Shopify failures and budget-truncated scans stay unstamped so a later run retries instead of
  abandoning a live overlay.
- **`src/lib/shopify-client.ts`** — `fetchProductImages` + `moveImageToFirstPosition`.
- **`src/lib/database.ts`** — `image_checked_at` column (guarded migration; reset to NULL in
  `refreshProducts` when `image1` changes, NULL-safe) + `getImageComplianceCandidates`
  (deduped per Shopify product) + `markImageChecked`.
- **`src/jobs/job1-sync.ts`** — wired after `refreshProducts` in `runSync` (manual, gated on
  Shopify push) and in `runSyncFinalize` (daily cron, once per sync).
- Tests: 20 new unit cases (classifier + orchestrator). No token → true no-op.

## [0.5.54.27] - 2026-07-17

### Fixed — strip the EN preamble platform-label from social captions
`stripLeadingPlatformLabel` (and therefore `cleanSocialCaption`, used by every
caption path: product posts, content templates, publish-time Reel captions, and
the EN content route's `stripScaffold`) now also removes the English preamble form
the model sometimes prepends — **"This is your Facebook post"**, "Here's your
Instagram post", "Here is your …", "Below is your …" — immediately followed by a
`<Platform> post` / `Post <Platform>` label. The plain `Facebook post:` /
`Instagram post:` forms were already stripped; this closes the EN-preamble gap so
those labels no longer publish at the top of an English caption.

- The preamble is optional and only matches when a platform label follows it, so a
  real opener like "This is your chance…" or "Here's your weekend project:" is left
  untouched (regression tests added).
- **`src/lib/strip-markdown.ts`** — extended the leading-label regex with an
  optional EN preamble group.

## [0.5.54.26] - 2026-07-14

### Changed — `/api/ugc-videos` returns up to 15 videos, active-only, live handles
The homepage UGC reel now returns **up to 15** products (was 5). Each is verified **live on
Shopify** (`status: "active"` — draft/archived skipped) and its **PDP handle + price come from
the live Shopify record** (authoritative), not Turso. Extra candidates are pulled as headroom so
we still reach 15 when some drop out; if fewer than 15 clean CA/US active candidates exist, the
best available are returned.

- **`src/lib/selectors/shopify-product.ts`** — `resolveProductFields` now also returns `handle`,
  `status`, and `price` from the same single cached fetch (`?fields=…,handle,status,variants`).
- **`src/lib/ugc-reel.ts`** — filters to `status === "active"`, uses the authoritative Shopify
  handle, pulls `count + 8` candidates; default count 15.
- **`src/app/api/ugc-videos/route.ts`** — requests 15.

## [0.5.54.25] - 2026-07-14

### Added — `runPublishReconcile`: publish imported products that sit unpublished
`createShopifyProduct` only auto-publishes to the Online Store **at creation**; flipping an
existing product draft→active does NOT publish it, and legacy pre-`beb00b4` (2026-06-07) draft
imports never activated stay hidden. This reconcile (the inverse of `stale-catalog`) publishes
every imported product sellable in **today's** Aosom CSV that is either `draft` (untagged) or
`active`-but-unpublished. It excludes `auto-drafted` (intentional aosom-sync drafts) and
`exclude-stale`, publishes only `stockBufferQty>0` items (no oversell), guards on the same
`assertFeedComplete` (FEED_MIN_COVERAGE 0.70) as `stock-check`, and caps writes at 67/run.

- **`src/lib/publish-reconcile.ts`** — pure `computePublishReconcile` (dependency-injected,
  unit-tested) + `runPublishReconcile({apply})`; DRY-RUN by default. `PUBLISH_WRITE_CAP=67`.
- **`src/lib/shopify-client.ts`** — `publishShopifyProduct` (REST `published:true`, optional
  draft→active) + `fetchProductPublishStates` (id/status/published/tags in one paginated pass).
- **`src/app/api/cron/publish-reconcile/route.ts`** — `GET` dry-run; `?apply=1` publishes.
  Bearer `CRON_SECRET`, 2 req/sec. **Not** on any cron schedule (operator-triggered only).
- **`tests/publish-reconcile.test.ts`** — 11 tests (publish/activate targets, all exclusions,
  write-cap deferral). Verified e2e against prod: guard passes at 80.7% coverage, 47 candidates.

## [0.5.54.24] - 2026-07-14

### Changed — `/api/ugc-videos` serves the live Shopify variant price
The reel card price now comes from the live Shopify first-variant price (fetched alongside the
EN-title metafield), not the daily-synced Turso `products.price`, so cards match the PDP exactly.
Turso price remains a last-resort fallback.

- **`src/lib/ugc-reel.ts`** — `resolveShopifyPrice()` (`/products/{id}.json?fields=variants`),
  resolved in parallel with the EN title.

## [0.5.54.23] - 2026-07-14

### Added — `/api/ugc-videos` (homepage "Voyez-le chez vous" UGC video reel — backend)
Public, edge-cached storefront endpoint that returns the 5 most-in-stock products carrying a
clean CA/US customer unboxing video (`products.video_ugc`), each with curated FR + EN titles,
price, PDP handle, and a clean `cdn.shopify.com` image. Backs the coming theme video-reel
section. Titles resolve from Shopify (curated), never from the raw English `products.name`.

- **`src/lib/database.ts`** — `getUgcVideoCandidates()`: video_ugc products, CA/US-only (source
  country parsed from the `/customer/{CC}/` URL path — FR/Skeepers forbidden, UK/DE excluded),
  in stock, live on Shopify, most-in-stock first.
- **`src/lib/ugc-reel.ts`** — `getUgcVideoReel()`: enriches each with FR title + `cdn.shopify.com`
  image (via `resolveProductFields`) and EN title (via `custom.title_en` metafield, FR fallback).
- **`src/app/api/ugc-videos/route.ts`** — GET, CORS allow-listed to storefront origins,
  `Cache-Control: s-maxage=1800` so Shopify is hit ~1×/30 min, not per homepage load.
- **`src/proxy.ts`** — `/api/ugc-videos` added to the public allowlist.

## [0.5.54.22] - 2026-07-14

### Fixed — social caption: strip platform label even when an emoji precedes it
`stripLeadingPlatformLabel` anchored its leading skip on `\s*` (whitespace only), so a
caption like `"🌿 Post Facebook ⏳ <hook>"` — an emoji BEFORE the label — never reached the
label token and published with the label still attached (draft #680). The anchor now uses
`[^\p{L}\p{N}]*`, which skips leading emoji/punctuation too while still stopping at the first
letter/number, so the label must remain the first *word* (a real opening word like
`"Salut 🌿 Post Facebook…"` never matches). Regression tests added for the emoji-prefixed
case and the negative (real-word-first) case.

- **`src/lib/strip-markdown.ts`** — leading anchor `^\s*` → `^[^\p{L}\p{N}]*`.
- **`tests/strip-markdown.test.ts`** — +2 cases (emoji-prefixed strip, real-word-first no-op).

## [0.5.54.21] - 2026-07-14

### Fixed — social posts auto-generate again (daily pending sweep + batch)
Since the `lifestyle-verified` gate landed (#340, 2026-07-05), the per-event social
triggers (`new_product` on import, `price_drop` on sync) evaluated the one just-changed
product — which isn't verified yet (classification runs later) — so they skipped and the
event was lost forever (no re-trigger). Result: `new_product` drafts stopped 2026-07-01
and `price_drop` = 0 in 30 days despite 287 qualifying drops; only the daily
random-highlight cron survived.

- **`src/lib/database.ts`** — new `getPendingSocialCandidates()`: recently **imported**
  products (joined via `import_jobs.shopify_id`, the real Shopify-import time — not
  `products.created_at`, which only tracks first feed appearance) first, then recent
  **≥ threshold price drops** (`price_history`), both in-stock, live, and not posted within
  `social_min_days_between_reposts`.
- **`src/jobs/job4-social.ts`** — new `generateSocialBatch(count=3)`: sweeps pending
  candidates (re-firing the dropped import/price-drop events now that the products are
  verified) then tops up with random stock highlights. `triggerStockHighlight(count=1)` is
  now a batch (returns an array); `triggerPriceDrop` now marks the product posted (prevents
  a same-run double post). Per-candidate try/catch + a wall-clock budget so one bad draft
  can't abort the batch or blow the cron timeout.
- **`/api/cron/social`** now runs `generateSocialBatch(3)` daily (`maxDuration` 200→300s);
  **`/api/social`** `generate` makes `stock_highlight` a batch (`count`); the dashboard
  **"Generate Highlights"** button generates 3 per click.
- **Note:** `social_price_drop_threshold` = 10 (%). Price drops weren't zero for lack of
  drops (287 ≥10% in 14 days) — the gate skipped them all; the sweep recovers them.

## [0.5.54.20] - 2026-07-13

### Chore — re-point theme IDs after the 2026-07-13 conversion/UX publish
Published the conversion + UX-polish draft to live (`160944193641` "DRAFT CONVERSION 2026-07-13").
Re-pointed the tooling constants so the `apply-*.mjs` production guard protects the right theme:

- **`scripts/_shopify-lib.mjs`** — `LIVE_THEME_ID` `160749813865` → `160944193641`;
  `DRAFT_THEME_ID` `160856965225` → `160945012841` (fresh `themeDuplicate` of the new live);
  `BACKUP_THEME_ID` `160656818281` → `160749813865` (the just-demoted previous live = rollback target).
- **`CLAUDE.md`** — new "Shopify theme IDs (live vs draft)" section documenting the current
  live/draft/backup IDs and the "roles move on every publish — trust themes.json, not names" rule.

## [0.5.54.19] - 2026-07-13

### Fixed — Custom Web Pixel Purchase now saves + fires (sandbox-safe fetch beacon)
The `docs/meta-custom-web-pixel.js` Purchase pixel wouldn't save in Shopify Admin →
Customer events: custom pixels run in a **lax sandbox** (iframe, no top-frame DOM), so
the `fbq`/`fbevents.js` SDK loader is rejected. Rewrote the send path to a `fetch()`
beacon to `https://www.facebook.com/tr/` (Meta's noscript GET mechanism) — no SDK, no
DOM. Data extraction is unchanged (SKU `content_ids` + `contents`, `value`, `currency`,
`num_items`, `eid`=checkout token for phase-2 CAPI dedup); page URL from
`event.context.document.location`. All expressions single-line, no `undefined` literal
(the pixel editor's linter rejects both). Verified end-to-end: real $0 checkout →
Purchase **Processed** in Meta Test Events (dataset `214720653324969`).

- **`CLAUDE.md`** — new "Meta Pixel" section documenting the two-part setup: ScriptTag
  (storefront events) + the **manually-installed** Custom Web Pixel (Purchase); the repo
  file is only the paste-source, there is no code/API path that installs it.

## [0.5.54.18] - 2026-07-12

### Fixed — Meta Pixel `content_ids` now match the catalog; Purchase fires again
The storefront pixel sent the numeric Shopify `variant.id` for `content_ids`, but the
Meta catalog (`384890002574549`) keys products on `retailer_id` = the **SKU** (e.g.
`01-0901`), so ViewContent/AddToCart never matched the catalog. Purchase never fired at
all: ScriptTags no longer run on the Checkout-Extensibility Thank-You page.

- **`src/app/api/pixel/script/route.ts`** — `content_ids` now use `variant.sku`
  everywhere. ViewContent reads the **selected** variant (`?variant=`), not always
  `variants[0]`. AddToCart resolves the added variant's SKU + price (reads the form
  field or the `/cart/add` `FormData`/`URLSearchParams` body), dedupes the
  submit-plus-fetch double-fire on AJAX themes, and converts `value` to the buyer's
  presentment currency via `Shopify.currency.rate`. The dead `window.Shopify.checkout`
  Purchase block is removed.
- **`docs/meta-custom-web-pixel.js`** (new) — Custom Web Pixel for Settings → Customer
  events. Subscribes to `checkout_completed` and fires Purchase with SKU-based
  `content_ids`, `value`, `currency`, and an `eventID` (checkout token) for future
  Conversions API dedup. Paste-once, manual admin step.

## [0.5.54.17] - 2026-07-09

### Security — session tokens signed with a dedicated `SESSION_SECRET`
Closes the CSO audit's one HIGH finding: the dashboard session cookie was signed
(HMAC-SHA256) with `AUTH_PASSWORD`, the same low-entropy human login password that
also backs the emergency admin login. Because a token's payload (`ts:role:username`)
is non-secret, any holder of one valid token (e.g. the seeded Meta-review `reviewer`
account) could brute-force `AUTH_PASSWORD` offline from that known-plaintext/signature
pair, then forge an admin token — bypassing the login rate limiter entirely.

- **`src/lib/auth.ts`** now signs and verifies with `process.env.SESSION_SECRET`,
  falling back to `AUTH_PASSWORD` only when `SESSION_SECRET` is unset (deploy safety —
  no login lockout, keeps behavior unchanged until the env var is set). The value is
  trimmed, and a `< 32`-char or whitespace-only secret is rejected (falls back + warns)
  so a fat-fingered env line can't silently become a weak signing key.
- **`.env.example`** documents `SESSION_SECRET` (`openssl rand -hex 32`).
- Tests: `auth-session-secret.test.ts` proves an `AUTH_PASSWORD`-forged token is
  rejected once `SESSION_SECRET` is set; `auth-session-secret-fallback.test.ts` proves
  the whitespace-trim fallback.

> ⚠️ **Deploy action required:** set `SESSION_SECRET` in Vercel **Production AND Preview**
> (`openssl rand -hex 32`) for the fix to take effect. Until it is set, signing falls back
> to the old `AUTH_PASSWORD` key. Setting it logs out existing sessions once (re-login);
> the emergency admin login is unaffected (it validates `AUTH_PASSWORD` independently).

## [0.5.54.16] - 2026-07-09

### Changed — oversell-guard hardening (threshold, guard alert, post-write canary)
Three fixes on top of the sweep, driven by a live prod audit of the oversell protection:

- **Feed-completeness threshold 0.80 → 0.70** (`inventory-sweep.ts`, `stock-reconcile.ts`). The live
  Aosom feed dips to ~79.9% on truncated days (the 2026-07-08 stock-check false-aborted at 996/1247).
  70% still blocks a genuinely broken/half-downloaded CSV from mass-flipping the catalog, but stops
  skipping protection on normal feed wobble. `removed-catalog.ts` kept at 0.80 on purpose — it *drafts*
  products (harder to reverse than a zeroed inventory the sweep self-heals).
- **Guard-trip notification.** When the sweep aborts on low coverage it now raises a dashboard
  notification ("Sweep aborté — couverture feed X% < seuil Y%") via `createNotification`, so a real
  truncation is never a silent success. Wrapped in `safeNotify` — a notification write failure degrades
  to a log, never crashes the cron.
- **Post-write verification canary.** After writing, the sweep re-reads a sample (≤10) of the
  just-written variants via the new `readInventoryLevels()` Shopify helper and confirms each sits AT OR
  BELOW its cap. It guards the OVERSELL direction only: a live value above the cap (or a missing level)
  means the write didn't stick → notification; a value below is expected (a sale under `deny`) and is
  NOT flagged, so a live catalog doesn't generate constant false alerts. Non-fatal: a read failure
  never fails the sweep. cron_runs detail gains `verify=V/S`.

## [0.5.54.15] - 2026-07-09

### Changed — inventory sweep widened to a downward-safe catalog-wide reconcile
`#361` shipped the sweep as a 0-boundary-only guard. It stopped the frozen-inventory oversell but
left the bigger drift untouched: ~78% of active tracked variants had Shopify inventory !=
`stockBufferQty(current feed_qty)`, because the change-filtered Phase-2 push only re-syncs variants
whose feed row moved *today*. Over-counts (threshold change, failed push) sat above the supplier cap
= latent oversell, never corrected.

`planInventorySweep` now reconciles the WHOLE catalog toward the buffered target, but **downward-safe**:
- `to < inv` → write it down (absent/sold-out → 0, over-count → buffered cap): all oversell-direction drift
- `inv = 0` and `to > 0` → self-heal a fully-zeroed variant back into the feed (`0→N`)
- **never** tops a sold-down *nonzero* variant back up (`3→11`)

That last exclusion is deliberate: under `inventory_policy=deny` the Shopify count is the only intraday
oversell guard against a feed that refreshes once at 06:00, so refilling a sold-down variant here would
reopen the exact oversell this workstream kills. Upward "restore" stays with the change-gated daily push,
which fires on a real feed move. NaN feed qty is skipped (never writes/thrashes `NaN`). All existing
guards kept: 80% coverage floor, `WRITE_CAP=250`/run (convergent), 2 req/s, variant-level (live siblings
keep selling), zeros written first so the cap never starves the safety half.

## [0.5.54.14] - 2026-07-09

### Added — daily feed-aware inventory sweep (complete oversell guard)
`#360` raised the sold-out threshold but only caught variants that *change* into the danger band.
The Phase-2 push is change-filtered (`getAllProductsAsAosom` = `last_seen_at >= today`) + chunked,
so a variant that vanished from the feed without "changing" keeps a frozen Shopify inventory > 0
while `inventory_policy=deny` waits for a 0 that never comes.

New **`/api/cron/inventory-sweep`** — feed-aware pass over EVERY active tracked variant, acting on
the 0-boundary (the oversell surface):
- `inv > 0` but **absent** from the feed OR `feed_qty ≤ STOCK_SOLD_OUT_MAX` → set **0** (`deny` blocks the sale)
- `inv = 0` but **back** in the feed with stock → **restore** to the buffered qty (self-heal a transient/wrongful zero)

A nonzero→nonzero drift is left to the daily push — this stays a focused oversell guard, not a full
rewrite. Guards: aborts before any write if the feed covers < 80% of active tracked variants
(truncated-feed protection); `WRITE_CAP=250`/run bounds blast radius (convergent); one
`setInventoryLevel` per item = true 2 req/s; non-fatal per item. Crons 08:45 & 20:45 UTC. Pure core
unit-tested. `scripts/zero-inventory-oos.mjs` becomes redundant once this runs.

Note (separate, bigger finding): ~78% of active tracked variants (790/1011) have Shopify inventory
!= `stockBufferQty(current feed_qty)` — the daily push isn't keeping inventory in sync (many
overstated = latent oversell). Deliberately NOT rolled into this focused guard.

## [0.5.54.13] - 2026-07-09

### Fixed — oversell guard: sold-out threshold raised 5 → 10
An active product stayed buyable while Aosom was out of stock: Shopify `inventory_quantity` was
frozen at an old buffered value and `inventory_policy=deny` only blocks at 0, and nothing zeroed a
variant whose feed qty went low or absent. Audit (2026-07-09) found **131 buyable-but-unshippable
variants** (~2 100 phantom units), zeroed on the spot via the new script.

- **`stockBufferQty` sold-out threshold raised 5 → 10** (`STOCK_SOLD_OUT_MAX`): `feed_qty` 6–10 is
  too thin for dropship (no restock latency of our own), so it now buffers to 0 → `deny` blocks. A
  variant that **drops** into the 0–10 band gets zeroed on its next Phase-2 push. Ripples
  consistently to `productInStock` / stock tags / OOS / restock / drafts.
- **`scripts/zero-inventory-oos.mjs`** — operational tool (dry-run default, `--apply`, `--le N`) for
  stale/absent variants the daily push can't reach (Phase-2's `getAllProductsAsAosom` only sees
  today-changed rows). Used to zero today's 131. `backfill-inventory.mjs` threshold synced.

Note: a fully-*absent* variant whose row didn't change today is not auto-reached by Phase-2 —
closing that needs a dedicated feed-aware daily inventory pass (follow-up); the script covers it
on demand meanwhile.

## [0.5.54.12] - 2026-07-08

### Fixed — auto-drafted products are republished when they return to the feed
A product drafted while it was gone from the Aosom feed stayed drafted forever once it came back:
`stale-catalog` only ever drafts (never republishes), and `stock-reconcile`'s reactivation only
fired on a sold-out→in-stock baseline flip — which a `stale-catalog` draft never triggers (its
`qty` freezes > 0). Result: procurable products stuck unpublished = lost sales (32 found on
2026-07-08). Two changes close the loop:
- **`stale-catalog`** now stamps the `auto-drafted` marker when it drafts (via `updateShopifyProduct`
  + `addAutoDraftedTag`), so its drafts become reactivation-eligible — mirroring what `stock-reconcile`
  already did for its own drafts.
- **`stock-reconcile`** gains a `reactivate` action: a product PRESENT in the feed and sellable that
  is in the auto-drafted set is republished even when the baseline never went sold-out. The
  `stock-check` route builds the auto-drafted set from a `status=draft` Shopify slice
  (`fetchDraftProductStates`, non-fatal), excludes `exclude-stale`, and re-checks draft + auto-drafted
  + not `exclude-stale` at apply time — so it **never** resurrects a draft an operator set by hand nor
  fights an operator opt-out. Reactivation also un-freezes the stale baseline `qty`. The restock-path
  reactivation now respects `exclude-stale` too (consistency).

New shared tag helpers in `diff-engine` (`hasAutoDraftedTag`/`addAutoDraftedTag`/`removeAutoDraftedTag`).
Note: the 32 pre-existing `stale-catalog` drafts have no `auto-drafted` tag, so they are triaged/republished
by hand; this fix covers drafts going forward + `stock-reconcile`'s own drafts.

## [0.5.54.11] - 2026-07-08

### Fixed — SKUs that vanish from the Aosom feed no longer oversell
A variant that disappears from the Aosom CSV entirely (not qty=0, but *gone*) used to stay
`active` and buyable on Shopify: the daily sync discarded `diffProductsLight.removed`, so `qty`
froze at its last value, and `stock-reconcile` only drafts absent products that are *also* sold-out
in the baseline — so "vanished while in stock" was left live until the 30-day `stale-catalog` net
(or never, when tagged `exclude-stale`). That is an oversell window on discontinued items.

New **`src/lib/removed-catalog.ts`** reconciles removed SKUs at sync time (`runSyncInit` prod path +
`runSync` manual, both non-fatal):
- **qty → 0** in Turso (new `zeroQtyForRemovedSkus`, which leaves `last_seen_at` intact so the
  30-day net still works for anything skipped)
- **Shopify DRAFT** for products whose *every* variant is gone from the feed, intersected with the
  diff's `removed` set (never touches a manual/non-Aosom product whose SKUs were never in the feed)
- **rename guard:** a removed SKU with a prefix-relative still in the feed (Aosom variant-suffix
  rename, e.g. `84D-082` → `84D-082V00BG`) is left live
- **`exclude-stale`** opt-out respected; a **feed-completeness guard** (≥80% of *active* variants
  covered) blocks a truncated feed from mass-drafting the catalog
- logs `removed_from_feed` per drafted product

The 30-day `stale-catalog` cron stays as the secondary net. Pure decision core is unit-tested.

## [0.5.54.10] - 2026-07-08

### Added — `products.video_ugc`: Aosom customer/UGC reels
Aosom hosts authentic UGC reels (real unboxing + assembly + in-home lifestyle, portrait 9:16) at
`aosomweb/customer/{CA,US}/{SKU}.mp4` — a path the CSV feed never references, so we never ingested
them. New **`products.video_ugc`** column (guarded `ALTER`, mirrors `shopify_handle`) stores that
reel URL (CA-priority, US fallback). NOT carried by the feed — backfilled by a probe script; it
**survives the daily sync** because `refreshProducts`' UPSERT never lists it. ~3.8% of live SKUs
have one (47 found + downloaded to the gitignored `src/ugc/`). Also: `render-sequential-ads.mts`
`CLIP_DIR` now defaults to the main-clone `src/` (was the retired demand-gen worktree).

## [0.5.54.9] - 2026-07-08

### Added — sequential_ad pipeline (4-message patio ads: hero-slides + demand-gen)
New `content_type='sequential_ad'` on the unified `publication_queue` plus a `metadata` JSON
column (`{style, campaign}`), a dedicated `/sequential-ads` dashboard, and a two-style renderer.
Reuses the existing video draft→approve→schedule→publish rails — `getNextPending` is
content_type-agnostic and the publisher's Reels path now also handles `sequential_ad`, so **no
new cron**. The 4 sequential FR messages mirror the "Entrepôts à Rabais" competitor style.
- **db** (`database.ts`): `metadata` column + `'sequential_ad'` CHECK via a guarded table-rebuild
  migration (same pattern as `+video`/`+draft`); `addToQueue` metadata; `mapQueueItem` metadata;
  `getSequentialAdQueueItems` / `approveSequentialAdDraft` / `cancelSequentialAdDraft`.
- **publisher** (`queue-publisher.ts`): the video Reels branch now also matches `sequential_ad`
  (publish-time clickbait caption + `reelsVideoUrl` routing).
- **dashboard**: `/sequential-ads` page + client (list, status, style/campaign badges, campaign
  filter, approve/cancel), `/api/sequential-ads/{queue,approve}`, sidebar link.
- **renderer** (`scripts/render-sequential-ads.mts`): Style A hero-slides (top-N patio by 14d
  velocity ∩ Shopify `lifestyle-verified`, 4 messages over cdn.shopify photos) + Style B
  demand-gen (4 timed `drawtext` messages over live-action clips); uploads to
  `slideshows/sequential-ads/`, enqueues drafts.
- Verified: `tsc` clean, full suite 1300 tests pass, 3-specialist review clean, sample render
  10 hero + 6 demand-gen (queueIds 392–407) landed as drafts with audio. (Production `next build`
  + dashboard UI validate on Vercel preview — local build blocked by the arm64 Tailwind binding.)

## [0.5.54.8] - 2026-07-08

### Changed — slideshow/demand-gen music volume −18dB → −12dB
Raised `VIDEO_BRAND.music.volume` (`src/lib/video-brand-tokens.ts`) from −18 to −12 dB so the
royalty-free background bed sits more present in generated videos. The ffmpeg engine reads the
token at render time (`buildXfadeFilterComplex` / demand-gen `volume=<db>dB`). Measured effect:
mean loudness across the 40-video slideshow batch rose from ~−35 dB to ~−29 dB. No test impact —
the filter-builder unit tests pass `musicVolumeDb` explicitly (they don't read the token).

## [0.5.54.7] - 2026-07-07

### Added — showroom-messaging: footer + About + PDP buy-box (draft only, not published)
Mirrors 3 of the "online-only = lower prices" showroom-messaging draft changes into the repo.
Bilingual FR/EN via `request.locale.iso_code`, gold `#D4A853` accent, all self-contained theme
assets (no store-level page-body or translation writes → live theme untouched).
- **`sections/footer.liquid`**: a line under the brand blurb — FR *"Boutique 100 % en ligne :
  sans salle de montre ni loyer, des prix imbattables."* / EN *"A 100% online store: no showroom,
  no rent — just unbeatable prices."* Gated on the brand text block's heading. (New file — the
  footer section was not previously tracked in the repo.)
- **`templates/page.json`**: new `custom-liquid` section `lc_about_online`, gated on
  `page.handle == 'a-propos'`, adding the "Notre secret / Our secret" paragraph to the About page
  via the theme (the store-level `page.body_html` is untouched, so it renders only on the draft
  theme, not live). (New file.)
- **`sections/main-product.liquid`**: bilingual buy-box price-justification line under the price.
- Verified live on draft theme 160749813865 (footer FR+EN, About FR+EN). The homepage equation
  band + trustbar reword (REC 1/3) stay on the draft only — the repo's `index.json` is a much older
  homepage snapshot and can't take them without an unrelated full re-sync.
## [0.5.54.5] - 2026-07-07

### Added — gold "-X%" discount badge on collection product cards (draft theme)
Product cards in collections now show a gold discount badge, bottom-left over the
image, on any product with a compare-at price and a discount ≥ 10% (the rule
already used elsewhere in the theme).
- Single-price products show the exact percentage, e.g. `-23%`.
- Multi-variant products whose variants have different prices show a gold
  `Solde` / `Sale` badge instead of a number — because Shopify's product-level
  `price` (lowest variant) and `compare_at_price` (lowest compare-at) can come
  from different variants, an exact percentage there could misstate the discount
  vs the displayed "À partir de / From" price.
- Below 10% or no compare-at: no badge. Sold-out and "Populaire" badges unchanged.
- Mirrors `shopify-theme/snippets/card-product.liquid` from the working draft
  theme (160749813865) into the repo. Draft only — live theme untouched. This is
  a theme snippet; it does not affect the app build or tests.

## [0.5.54.4] - 2026-07-07

### Fixed — stale Shopify theme IDs in `scripts/_shopify-lib.mjs`
Theme roles move on every publish. Verified via `themes.json` (2026-07-07):
`160656818281` is now the LIVE (published) theme and `160749813865` is the active
working draft.
- `LIVE_THEME_ID` `160606093417` → `160656818281` (real current published theme).
- `DRAFT_THEME_ID` `160656818281` → `160749813865` (real current working draft).
- **Why it mattered:** `DRAFT_THEME_ID` was `160656818281`, which is now the LIVE
  theme, so the `apply-*.mjs` default asset-write target pointed at production while
  the `LIVE_THEME_ID` guard protected a since-demoted theme. Fixing `LIVE` alone would
  have left `DRAFT == LIVE`, so both are corrected together. Only `scripts/apply-*.mjs`
  tooling imports these constants; no app or test code does.

## [0.5.54.3] - 2026-07-07

### Fixed — slideshow/carousel video prices use the Quebec comma separator
FR product prices in the generated slideshow and carousel video overlays now show
`432,99 $` (Quebec convention) instead of `432.99 $`. Fixed in the shared
`formatPrice` helper that every overlay builder routes through (current price and
struck-through compare-at). English overlays keep `$432.99`. The Google/Bing/Reddit/
Meta product feeds are unaffected — they use a separate formatter whose machine-read
`<g:price>` field must keep the period.

## [0.5.54.2] - 2026-07-07

### Fixed — social posts no longer start with a "Post Facebook 🌿" label
Generated social captions sometimes opened with a platform-label prefix the model
prepended ("Post Facebook 🌿", "Publication Instagram :", "Facebook Post:"). That
prefix now never reaches a published post — the caption starts directly with the
marketing hook.
- All three caption generators route through one shared `cleanSocialCaption` helper
  (product posts, content-template posts, and publish-time Reel captions), so no
  path can skip the cleanup. The Reel path matters most: it publishes unreviewed on
  the hourly cron.
- Handles the label whether it sits on its own header line (dropped entirely) or
  inline ahead of the hook (only the label token and its `:`/`-`/emoji decoration
  are removed — the real hook is always kept, never silently truncated).
- Also strips Markdown the model may emit (`**bold**`, `#` headers, `---` rules) so
  Facebook/Instagram don't render it literally.

## [0.5.54.1] - 2026-07-07

### Added — sticky Add-To-Cart bar on product pages (draft theme, not published)
New `shopify-theme/snippets/sticky-atc.liquid` rendered from `sections/main-product.liquid`.
A self-contained snippet (markup + scoped `<style>` + vanilla-JS `<script>`, no new asset
files) that shows a bottom-fixed ATC bar when the main "Ajouter au panier" button scrolls out
of the viewport (`IntersectionObserver`), and hides it when the button returns.
- **Content**: product thumbnail + shortened title (ellipsis-truncated) + price + gold ATC
  button. Title mirrors `lc_product_title` (locale-aware: EN metafield on `/en`, else FR).
  Price mirrors `#price-{section.id}` and the button label + disabled state mirror the main
  submit button via `MutationObserver`, so both stay variant-aware and bilingual (FR/EN) with
  no hardcoded strings.
- **Action**: the sticky button clicks the real `#ProductSubmitButton-{section.id}`, reusing
  the `product-form` flow — respects the selected variant and opens the cart drawer. Auto-hides
  while the cart drawer is open.
- **Design**: navy `#1A2340` bar, offWhite `#FAFAF8` text, gold `#D4A853` button, slide-up
  animation; responsive ≤749px; iPhone safe-area inset; respects `prefers-reduced-motion`.
- **A11y**: hidden state uses `visibility:hidden` (with transition delay) so the button leaves
  the tab order when the bar is off-screen, matching `aria-hidden`. Idempotency guard prevents
  double-binding observers.
- Verified live on draft theme 160749813865 via Playwright: desktop + mobile (390×844), FR +
  EN, all states + cart-drawer open. Draft only — live theme not touched, theme not published.

## [0.5.54.0] - 2026-07-07

### Changed — slideshow render engine quality upgrade (Moteur A, `src/lib/slideshow/render.ts`)
A full pass on the ffmpeg slideshow so short-form product videos read as intentional
motion, not a static grid. All changes verified with a local 3-product render (frames
inspected): intro-on-visual, product slides, rotating transitions, and outro.
- **Legible text over motion (the headline fix)**: each segment now renders as TWO ffmpeg
  layers — a photo layer that gets the Ken Burns zoompan, and a SEPARATE transparent text
  overlay (scrim + title + price + CTA) composited **static** on top. Previously the title/
  price/CTA were baked into the photo and the zoom-out (starts at 1.5×) + corner pans scaled
  and shoved the centered text off-frame, worst at the start of every other slide. Inputs are
  now ordered `[photos…][texts…][music]` (music index `2*count`).
- **Fonts + emoji**: `registerBrandFonts()` runs at module load and the fontconfig now
  falls back to Noto Emoji, so DM Sans titles and the 👆 CTA emoji stop rendering as tofu on
  the Linux render host. `src/fonts/NotoEmoji.ttf` (monochrome — librsvg can't rasterize color
  emoji) is bundled and traced into the render functions in `next.config.ts`.
- **Pacing**: faster, tighter — `INTRO` 2→1.2 s, `OUTRO` 2→1.3 s, per-slide 3.5→2.4 s
  (max 8→4 s), 25→30 fps; batch series target 15→12 s.
- **Transitions**: `XFADE` 0.5→0.28 s, rotating through slideleft / smoothleft / wiperight /
  zoomin instead of a uniform fade; urgency / price-drop series get a hard cut.
- **Ken Burns**: larger zoom increment (0.0012→0.0022, cap 1.4→1.5), alternating zoom-in/out
  with a 4-corner pan rotation per slide.
- **Scrim + legibility**: navy semi-transparent scrim + text stroke behind the title/price;
  persistent discreet CTA pill (store URL) on each product slide.
- **CTA copy**: "Magasinez maintenant" → "Lien en bio 👆" / "Link in bio 👆".
- **Music**: fade-in 1→0.3 s, uniform-random rotation across bundled royalty-free tracks.
- **Hook on visual**: non-lifestyle series (best-sellers, enfants, rabais, urgence, top3) use
  the first product's pos-1 Shopify photo as the intro-card background (cover + navy scrim +
  hook), instead of a plain navy card.

## [0.5.53.204] - 2026-07-06

### Fixed — legacy FFmpeg slideshow engine (Moteur B)
- **`video-generate.ts` / `videos/generate/route.ts`**: video slides now use each
  product's live **cdn.shopify.com** image (resolved via `resolveProductImages`,
  like Moteur A) instead of the Turso `image1..7` columns, which hold Aosom-CDN
  URLs that **403 the render workers** (produced all-navy slides). Resolution runs
  in the background so the `jobId` still returns immediately; a resolution failure
  flips the job to `error`. No-Shopify-image products keep the navy fallback.
- **Pacing**: `BASE_CLIP_SECONDS` 5→2.4 and `durationTarget.min` 15→6 so per-slide
  is 2.4 s for 3-6 products (1-2 floor to a 6 s minimum), aligned with Moteur A.
- **`render-demand-gen.mjs`**: navy `0x1B2A4A`→`0x1A2340` to match `VIDEO_BRAND.colors.navy`.

## [0.5.53.203] - 2026-07-06

### Added — slide-out cart drawer on the Shopify theme (draft only, NOT published to live)
Replaced the classic cart page flow with Dawn's slide-out cart drawer on the **draft theme
`160749813865`** (store 27u5y2-kp). Add-to-cart now opens a right-side drawer without leaving
the page: item list, +/- qty stepper per item, estimated total, explicit **"Livraison gratuite"
/ "Free shipping"** line, and a **"Passer à la caisse" / "Check out"** CTA. Bilingual FR/EN via
`request.locale.iso_code`. Verified live on the draft preview (FR + `/en`), screenshots captured.
- **Activation (theme config, on the draft):** `settings.cart_type` `notification` → `drawer`
  (both `current` and the "Default" preset). This alone lights up the drawer stack already wired
  in `layout/theme.liquid` (CSS + `<cart-drawer>` render + `cart-drawer.js`, all gated on
  `cart_type == 'drawer'`); `product-form.js` opens it on add, `cart-drawer.js` on cart-icon click.
- **Enhancement (`snippets/cart-drawer.liquid`, on the draft):** added the explicit bilingual
  free-shipping line (green, truck icon) in the footer and set the checkout CTA to the requested
  wording ("Passer à la caisse" / "Check out"; the `sections.cart.checkout` key rendered
  "Procéder au paiement").
- **This repo change is a versioned trace only:** `shopify-theme/snippets/cart-drawer.liquid`
  mirrors the enhanced snippet. The `cart_type` flip lives in the theme's `settings_data.json`
  on the draft (documented here, not mirrored — it's a config value, not code). **Merging deploys
  nothing**; publishing the draft theme is a separate manual step (live `160656818281` untouched).

## [0.5.53.202] - 2026-07-06

### Changed — social posts now publish the RAW Shopify lifestyle photo (no compositor, no watermark)
Mat asked to simplify radically: Job 4 posts the product's clean Shopify position-1
lifestyle photo **as-is** — no synthetic branded image, overlay, watermark, price footer,
or NOUVEAU/sale badge. The raw `cdn.shopify.com` URL (resolved by `resolveLifestyle`) is
handed straight to the Graph API, which fetches it itself.
- **`job4-social.ts`**: all three triggers (new_product / price_drop / stock_highlight) set
  `imageUrls = [lifestyleUrl]`. Removed `brandImages()`, `pickRandomImages()`,
  `getImageSettings()`, and the `composeImage()` fallback. The lifestyle-verified gate stays
  (unverified products are still skipped, never posted).
- **`facebook-client.ts`**: photos post by public URL (`POST /photos {url}` / album
  `attached_media`) instead of download → watermark → multipart binary upload. Removed
  `addWatermarkToImage`.
- **`instagram-client.ts`**: photo + carousel hand Meta the raw `image_url` instead of a
  watermarked Vercel Blob (removed the Blob host + cleanup). Reels unchanged.
- **Removed (now dead):** `GET /api/image-preview` route, `image-compositor.ts`,
  `image-watermark.ts`, `composeImage()`/`resolveImagePath()` in `image-composer.ts`
  (kept `downloadImage` — still used by the slideshow/FFmpeg engines). Dropped the
  image-preview entries from `next.config.ts` + `proxy.ts`. No `sharp` in the social
  publish path anymore.
- **Note:** the publish-time watermark removal applies to **all** social posts (product +
  content_template), and EN channels now post the identical raw photo as FR (no per-brand
  logo differentiation — intended). Tests rewritten to the raw-URL contract; deleted the
  compositor/watermark/preview-route/branding test files.

## [0.5.53.201] - 2026-07-06

### Docs — Search & Discovery collection filters (Couleur grouping plan + verified live)
- `docs/search-discovery-filters-plan.md`, `docs/couleur-normalization-dry-run.csv`,
  `docs/couleur-sd-grouping-guide.md`: plan, decision record (75 raw `Couleur` values → 41 clean
  FR labels), and step-by-step S&D grouping guide for the Couleur collection filter.
- Grouping is now **100 % live and verified** — Playwright sweep of 5 collections (FR + /en)
  shows `TOTAL_LEAKS = 0`: 23 clean grouped FR colors, zero FR/EN duplicate, zero English leak.
- Docs-only; no code or runtime change.

## [0.5.53.199] - 2026-07-06

### Changed — dedup Shopify fetch: one request per product for images + title + lifestyle
- **New `src/lib/selectors/shopify-product.ts`**: shared `resolveProductFields()` issues a single
  `GET /products/{id}.json?fields=images,title,tags` per product, caches the combined result
  (5 min) and throttles to Shopify's ~2 req/sec. `resolveProductImages`, `resolveProductTitleFr`,
  and `resolveLifestyle` are now thin wrappers that read their slice off this shared cache, so
  resolving a product's images, FR title, and lifestyle status costs **one Shopify request instead
  of up to three** (dedup in `hydrateItems`, `bestSellerImageSeries`, and the social/image-preview paths).
- The three separate throttle chains collapse into one (2 req/sec ceiling honored). Public API,
  test seams, and per-view image logic (array-order hero vs position-sorted lifestyle photo) unchanged.

## [0.5.53.198] - 2026-07-05

### Changed — social auto-posts publish ONLY lifestyle-verified products with a clean photo (#340)
- **`job4-social.ts`**: all three triggers (`new_product` / `price_drop` / `stock_highlight`)
  now **skip** any product lacking the Shopify `lifestyle-verified` tag AND a resolvable clean
  Shopify position-1 photo, and post a **single branded hero** — never the raw Aosom white-bg /
  spec gallery. `stock_highlight` samples a random eligible batch and posts the first postable one;
  an all-unverified sample now fires a `createNotification` instead of stopping silently.
  *Consequence:* new imports don't auto-post until the lifestyle classification tags them (intended).
- **`selectors/shopify-images.ts`**: new `resolveLifestyle(shopifyId)` → `{verified, primaryImageUrl}`
  (tag + clean pos-1 by position, cached 5 min, throttled 2/s, never throws). The pos-1 swap only
  reordered Shopify images, so lifestyle status + the clean photo are resolved from Shopify, not Turso.
- **`/api/image-preview`**: lifestyle-aware source — composes the branded hero from the Shopify
  pos-1 lifestyle photo for verified products (Turso primary fallback for unverified /
  dashboard-preview). A verified-but-null product 404s rather than compose the white-bg image.
  New allow-listed `?img=` override lets the social pipeline pin the compose source, so publishing
  makes **no** render-time Shopify call (blip-proof + no unauthenticated amplification).
- **`database.ts`**: `getEligibleHighlightCandidates(minDays, limit)` (returns rows in shuffled
  `pick` order so the daily highlight is truly random); removed the now-orphaned
  `getEligibleHighlightProduct`.
- Tests: `resolveLifestyle` units, image-preview lifestyle + `?img=` override branches, `price_drop`
  gate/`badge=sale`, and the `IN()`-reorder guard. Full suite 1320 tests green.

## [0.5.53.197] - 2026-07-04

### Fixed — two homepage polish items from the pre-publication audit (draft theme)
- **Product-count badge** (`scripts/homepage-minor-fixes.mjs`): "490+ products / Plus de 490 produits"
  → **759** (the real catalog count), in the hero badge + why_us + howit sections, FR + EN
  (6 occurrences in `templates/index.json`). PUT 200 + verified.
- **"Voyez-le chez vous" video carousel** (`scripts/homepage-video-carousel-clean.mjs`): audit +
  frame-by-frame vetting found **9 of the 10 videos carry burned-in English text and/or supplier
  logos** (Outsunny/HOMCOM/PawHut, and an **"AOSOM" watermark** on the police-car video) — not just
  the parasol. Clean no-text (`-WEB-NT`) cuts were verified per-video (the suffix is NOT a reliable
  guarantee — #6 cage104's `-WEB-NT` still had "Universal Wheel" text). Result:
  - Swapped 4 to their verified-clean `-WEB-NT` cut: parasol, tente, chaise, cage-bois.
  - Kept socle (already `-WEB-NT`).
  - **Removed the 5 with no verified-clean version**: ensemble (403/hotlink-protected, no NT),
    cage104 (NT still texted), tour-chat (no NT), voiture (AOSOM logo, no NT), lit (no NT).
  - Carousel is now **5 clean no-text cards**. PUT 200 + verified on the storefront (0 branded URLs).
- Draft theme `160656818281` only; merging deploys nothing. NB: the 5 removed products lose their
  homepage video slot — re-add if/when the team produces no-text cuts for them.

## [0.5.53.196] - 2026-07-04

### Fixed — compare-at strikethrough + Sale badge now respect the ≥10% discount rule (draft theme)
- Pre-publication audit found the compare-at strikethrough (and the Sale/Promotion badge) showing
  for sub-10% discounts, violating the "strikethrough only when discount ≥ 10%" rule. Root cause:
  the `>= 10` check in `snippets/price.liquid` gated ONLY the custom "Économisez/Save $X" savings
  line — the Dawn strikethrough (`price--on-sale` class + `.price__sale` block) and the Sale badges
  were left on the bare `compare_at_price > price` condition (any discount > 0).
- **`scripts/compare-at-threshold-fix.mjs`** (role-gated, draft `160656818281` only) computes a
  `disc_pct >= 10` gate (`lc_show_strike`) once and applies it to all **5 locations**: price.liquid
  `price--on-sale` class, `volume-pricing--sale-badge` class, `.price__sale` strikethrough render,
  and `price__badge-sale`; plus `card-product.liquid`'s two Sale-badge conditions. Idempotent.
- **Impact:** 3 sub-10% products stop showing a false strikethrough/badge (Ensemble patio 8.3%,
  bac-sureleve-120 3.0%, jardiniere-treillis 6.1%); the other 26 on-sale products (≥10%) are
  unchanged. Applied (both assets PUT 200 + verified) and visually confirmed on the storefront:
  Ensemble patio card + page show no strikethrough/badge; ≥10% products still show theirs. Theme
  change on the draft only; merging deploys nothing.

## [0.5.53.195] - 2026-07-04

### Fixed — forbidden supplier names still visible on the EN storefront (translations layer PR #331 missed)
- Pre-publication visual audit of the draft theme caught "Outsunny"/"Aosom" STILL rendering on
  EN product pages. Root cause: the /en storefront renders Shopify's **native Translate & Adapt
  translations** (`translation.title`, `translation.body_html`, locale en), NOT the
  `custom.*_en` metafields that PR #331 cleaned. The native translations were never touched.
- **`scripts/supplier-name-cleanup-en-translations.mjs`** cleaned **648 fields across 473 products**:
  94 native EN `title` + 86 native EN `body_html` (via `translationsRegister` with source digests)
  + **468 `custom.meta_description_en`** SEO metafields (also never in #331's scope). Same validated
  method (word-boundary removal + tidy; 185 sentence-subject/leading-noun fields Claude-rewritten).
- **Result: 648/648 applied, 0 failed. Verified 0 remaining** via API re-scan (native translations
  + meta) AND an 8-product EN storefront render sweep (0 dirty). Plan + apply checkpoint committed.
- NB: my initial audit scan false-negatived here because a template-literal `\b` became a backspace
  char; the fix script uses regex literals + a startup self-test guard. Content-only; deploys nothing.

## [0.5.53.194] - 2026-07-04

### Fixed — removed forbidden supplier brand names from product content (Aosom + 5 sub-brands)
- Diagnostic found the forbidden supplier names in product descriptions (never titles):
  **Aosom in 406 products** (strictly forbidden), Outsunny 92, Qaba 23, HOMCOM/PawHut/Vinsetto 0.
  Concentrated in the EN body metafield (`custom.body_html_en`) + some FR bodies; 0 in titles.
- **`scripts/supplier-name-cleanup-apply.mjs`** removed all 6 names across **507 products**
  (union), via `productUpdate` (FR `descriptionHtml` + `custom.title_en`/`custom.body_html_en`
  metafields), 2 req/sec, resumable. **507/507 updated, 0 failed. Post-scan: 0 products still
  contain any forbidden name.**
- Method: scripted word-boundary removal + whitespace/punctuation tidy + drop of dangling
  "prep + Name" before punctuation (628 of 635 field-changes). The **7 sentence-subject fields**
  (where a name was the grammatical subject, e.g. "Aosom offers a base") were **Claude-rewritten**
  to restore grammar ("This base features…") — see `supplier-rewrites-7.json`. Full before/after
  audit in `supplier-cleanup-dryrun-6names.csv`.
- Content-only change (Shopify product data + metafields); merging deploys nothing.

## [0.5.53.193] - 2026-07-04

### Added — complete lifestyle catalog map + homepage "lifestyle-verified" filter (Phases 1-2 + tags/collections)
- **Premise correction**: the catalog is **759 products total** (687 active + 70 draft + 2
  archived), not ~980-1400. There are **zero never-scanned** products — v1 already covered all
  759. The real unresolved set was **304** products (291 v1-SWAP never executed + 13 v1-OK)
  that prior PRs left half-finished, not "~649 unscanned".
- **Phase 1** — `lifestyle-map-catalog.mjs` buckets all 759; `lifestyle-classify-304(-batch).mjs`
  re-classify the 304 with the validated v2 method (all positions + `has_text_overlay`,
  claude-sonnet-4-6, READ-ONLY on Shopify), adding OK detection (clean lifestyle already at
  pos-1). Result: **SWAP_CLEAN 259, OK 6, SWAP_TEXT 37, STILL_NO_LIFESTYLE 2**.
  Consolidated into `lifestyle-catalog-status-complete.csv`.
- **Phase 2** — `lifestyle-build-plan-304.mjs` + `lifestyle-apply-swaps-304.mjs` executed the
  **259 new pos-1 swaps** (PUT position:1, verified by re-GET, 2 req/sec): **259/259 PUT 200,
  259 verified, 0 failed**.
- **Clean-pos-1 total: 610** = 345 (prior #323/#326) + 259 (new swaps) + 6 (already OK).
  149 remain not-clean (78 SWAP_TEXT + 71 STILL_NO_LIFESTYLE).
- **Phase 3 (tags + collections)** — tagged **`lifestyle-verified` on all 610** (merged, never
  overwritten; 610/610 PUT 200). Created two published smart collections:
  `nouveaux-arrivages-lifestyle` (tag==lifestyle-verified, created-desc → **610**) and
  `rabais-lifestyle` (tag==lifestyle-verified AND variant_compare_at_price>0 → **32**).
  NOTE: the live `rabais` is disjunctive (compare_at>0 OR tag sale OR tag rabais); Shopify can't
  AND a tag with an OR-group, so `rabais-lifestyle` uses the compare_at signal (32 of rabais' 34).
- **Phase 3 STEP 5 (done, DRAFT only)** — `lifestyle-theme-step5.mjs` repointed two homepage
  sections in `templates/index.json` on the **draft theme `160656818281` only** (role-gated,
  never live `160606093417`): `featured_sale` `rabais`→`rabais-lifestyle` and
  `featured_collection2` `nouveaux-arrivages`→`nouveaux-arrivages-lifestyle` (PUT 200 + verified).
  The change lives on the draft; it reaches shoppers only when that theme is published (separate
  operator decision). Merging this PR still deploys nothing (scripts + data; Shopify tags,
  collections, and the draft-theme edit are already applied out-of-band).
- `rabais-lifestyle` count is **32**, which is the true `rabais ∩ lifestyle-verified` — the 2
  products short of rabais' 34 are genuinely non-lifestyle (a white-bg 12V toy car =
  STILL_NO_LIFESTYLE, a text-overlay gazebo = SWAP_TEXT), correctly excluded.

### Fixed (flaky auth tests — order-dependent mock leak in the full vitest run)
- **`src/app/api/slideshow/__tests__/generate.test.ts`** and
  **`tests/queue-reel-route.test.ts`**: the auth tests (401 unauthenticated / 403
  reviewer) called the `mockAll()` helper — which does `vi.doMock("@/lib/auth", …admin)`
  — and then stacked a **second** `vi.doMock("@/lib/auth", …)` to override it. That
  double-registration of the same module is order-dependent: it wins in isolation but
  intermittently loses to module-registry state left by earlier files in a full
  `vitest run`, so the route saw the admin mock and returned 200 instead of 401/403.
- **Fix:** thread the auth state through `mockAll` (new `auth`/`authOver` param) so each
  test registers `@/lib/auth` **exactly once**. No behavior change, tests only.
- Verified: file passes in isolation, and **5 consecutive full `vitest run`s are
  1303/1303 green** (previously flaked ~1 in 2). Test-only change; merging deploys nothing.

## [0.5.53.191] - 2026-07-03

### Added — lifestyle classifier v2: NO_LIFESTYLE recheck across all image positions
- `scripts/classify-lifestyle-images-v2.mjs` (per-image) and
  `scripts/classify-lifestyle-images-v2-batch.mjs` (batch): re-classify the 434 products
  that v1 marked `NO_LIFESTYLE`, scanning all image positions (not just the first 4), with
  a `has_text_overlay` flag. Read-only on Shopify (GET), rate-limited, resumable via
  per-product checkpoint.
- Data: `lifestyle-classification-v2-no_lifestyle_recheck.csv` — recheck result for the 434
  products: **SWAP_CLEAN 324 / SWAP_TEXT 41 / STILL_NO_LIFESTYLE 69**. Plus the batch-run
  checkpoint `lifestyle-classification-v2b-batch.checkpoint.jsonl` (434 records).
- Classification-only: no Shopify writes, no pos-1 swaps applied. Branch stacks on #323
  (v0.5.53.184); version skips `.185` (on main) to avoid a collision.

## [0.5.53.190] - 2026-07-03

### Fixed (FAQ i18n script pointed at the wrong draft theme — footgun correction)
- **`scripts/faq-i18n-apply.mjs`**: corrected the `DRAFT` constant from
  `160655114345` (an abandoned empty-shell draft created by mistake in #319) to
  the real working draft **`160656818281`** ("Copie de LIVE NOW", which carries the
  premium desktop design). The v0.5.53.189 fix (#321) applied cleanly but to the
  wrong theme; re-running the old script would have hit the dead shell again.
- The i18n fix itself was **re-applied to `160656818281`** out-of-band (locales
  `faq.*` added to en+fr, `agentic-faq.liquid` converted to `| t`; all 3 assets
  HTTP 200 + content-verified). This commit only stops the script from pointing at
  the wrong theme in the future. Store-level theme change; merging deploys nothing.

## [0.5.53.189] - 2026-07-03

### Fixed (product FAQ rendered French for EN visitors — theme i18n on draft 160655114345)
The product-page FAQ (`snippets/agentic-faq.liquid`, rendered at
`sections/main-product.liquid:225`) **hardcoded all its text in French** (title +
4 Q/A via Liquid `assign`, zero `| t`), so EN visitors saw French — including the
FAQPage JSON-LD fed from the same source.
- **Fix (draft `160655114345`):** added a `faq.{title,q1..q4,a1..a4}` namespace to
  **both** `locales/en.default.json` (EN) and `locales/fr.json` (FR), then converted the
  snippet's hardcoded strings to `{{ '…' | t }}` (`q1` uses `| t: title: product.title`
  for the interpolated product name). Single source preserved → visible accordion and
  JSON-LD both localize together. Verified on the draft: `/en/` renders "Frequently asked
  questions"; FR renders "Questions fréquentes".
- **Draft provisioning fix (blocker resolved):** the draft `160655114345` created in
  #319 (v0.5.53.180) was an **empty shell** — Shopify REST `POST /themes.json` **ignores
  `source_theme_id`** (GraphQL-only, and no duplicate-by-id exists: `themeDuplicate` is not
  a mutation; `themeCreate`/REST `src` need a zip URL). Populated it **in place** by copying
  all 410 live assets via REST (`scripts/theme-copy-assets.mjs`, order-retried the 2
  `*-group.json` files). `DRAFT_THEME_ID` stays `160655114345` (no re-point needed).
- Read-only live `160606093417`; all writes to the draft. Scripts: `faq-i18n-diagnose.mjs`,
  `faq-i18n-step3.mjs`, `faq-i18n-apply.mjs`, `theme-copy-assets.mjs`. Store-level theme
  change; merging deploys nothing.

## [0.5.53.188] - 2026-07-03

### Added (EN translations for taxonomy collections + menu nav — bilingual gap fix)
- **New `scripts/register-en-translations.mts`** — registers missing EN `title`
  translations via the Shopify Translations API (`translationsRegister`), throttled
  ~1.9 req/s. Zero theme edits — data only. Dry-run by default; `--apply` writes.
- **Context**: store is FR-primary with EN published as a live locale, but the
  taxonomy refonte shipped its collections + menus with **no EN titles**, so English
  shoppers saw French category names in nav and on collection pages (P0 from the
  bilingual audit).
- **Registered 96 EN titles, 0 failures**: **46 category collections** (all that were
  missing EN — store now 0/72 missing) + **50 navigation LINK labels** (the 41
  `taxonomie-categories` items plus 9 identical labels duplicated in
  `main-menu`/`preview-main-menu`, for a consistent EN nav). Menu labels are LINK
  resources (`gid://shopify/Link/…`), not `MenuItem`.
- Verified: 5 sampled collections resolve EN via the Translations API; full-store
  recount confirms 0 collections without an EN title.

## [0.5.53.187] - 2026-07-02

### Changed — lifestyle pos-1 swap, 324 products (v2, extended positions)
- Executed pos-1 image swaps for the **324 `SWAP_CLEAN`** products from the v2 recheck
  (clean lifestyle photo found beyond the first 4 positions). Each product's best lifestyle
  image moved to position 1 via `PUT /products/{id}/images/{image_id}` (position:1), 2 req/s,
  verified by re-GET. **Result: 324/324 PUT 200, 324 verified, 0 failed, 0 swapped twice.**
- `scripts/build-pos1-plan-v2.mjs` (GET-only plan builder, resumable) →
  `pos1-swap-plan-clean324.json`; `scripts/apply-pos1-swaps-v2.mjs` (executor, resumable,
  per-product error skip) → `pos1-swap-report-v2.json`.
- Product-data change (image order); independent of #325 (classification) and #323 (first 21).

## [0.5.53.185] - 2026-07-02

### Fixed (P2-7 — reviewer role could trigger generation + test posts)
- **`api/social/route.ts`** — added `generate`, `test-prompt`, `test-facebook`,
  `test-instagram` to `REVIEWER_BLOCKED_ACTIONS`. A `reviewer` session could
  previously call these (content generation via Claude, and test posts to
  Facebook/Instagram) since only the mutating queue actions were gated. Now all
  write/side-effecting `POST /api/social` actions return 403 for `reviewer`.
- Security backlog item **P3-10** left documented for later (exploitability 3/10,
  low priority) — no code change here.

## [0.5.53.184] - 2026-07-01

### Added — lifestyle image classifier (catalogue tooling, read-only on Shopify)
- `scripts/classify-lifestyle-images.mjs`: classifies the first 4 images of every
  Shopify product via Claude Vision (`claude-sonnet-4-6`) into
  `white_background` / `lifestyle_no_people` / `lifestyle_with_people` / `detail` / `other`,
  plus a `has_text_overlay` flag (marketing text burned into the image). GET-only on
  Shopify, rate-limited (Shopify 2 req/s, Claude 1 req/s), resumable via a per-product
  checkpoint (`lifestyle-classification.checkpoint.jsonl`).
- `scripts/plan-pos1-swaps.mjs`: DRY-RUN planner — computes the pos-1 reorder (move the
  clean lifestyle hero to position 1) for the clean-hero SWAP set. GET-only; emits
  `pos1-swap-plan-clean21.json`. Applies no writes.
- `scripts/recover-checkpoint-from-log.mjs`: one-off recovery of a killed run's checkpoint
  from its stderr log (re-fetches image URLs only).
- Data: `lifestyle-classification-first759.csv` + `.detail.json` — full classification of
  all 759 products (SWAP 312 / NO_LIFESTYLE 434 / OK 13; 21 clean-hero swap candidates).
  `pos1-swap-plan-clean21.json` — the 21-product dry-run swap plan.
- No Shopify writes performed; no pos-1 swaps applied (pending approval).

## [0.5.53.183] - 2026-07-01

### Changed (theme IDs — re-point DRAFT to the real live copy 160656818281)
- `scripts/_shopify-lib.mjs`: **`DRAFT_THEME_ID` `160655114345` → `160656818281`**
  ("Copie de LIVE NOW", a real full copy of the live theme, verified `role:unpublished`
  with 410 assets). `LIVE_THEME_ID` unchanged (`160606093417` = "LIVE NOW", `role:main`).
  Comment refreshed; all references to the superseded `160655114345` removed from the file.
- Version skips `.182` (claimed by the in-flight FAQ-i18n PR #321) to avoid a collision.
- Config-constant change only; no store writes here.

## [0.5.53.181] - 2026-07-01

### Changed (theme IDs — homepage/taxonomy draft published to LIVE)
On 2026-07-01 the working draft `160606093417` (homepage Option B + taxonomie nav +
mobile fixes) was **published to LIVE** via `PUT /admin/api/2024-01/themes/{id}.json`
`{role:"main"}`, demoting the former live `160584859753` to `unpublished` (kept as the
rollback target). A fresh unpublished copy `160655114345` was created as the new working
draft (`source_theme_id: 160606093417`; name trimmed to Shopify's 50-char limit).
- `scripts/_shopify-lib.mjs`: **`LIVE_THEME_ID` `160584859753` → `160606093417`** (real
  published theme — keeps the `apply-*.mjs` production guard pointing at the right theme);
  **`DRAFT_THEME_ID` `160606093417` → `160655114345`** (new safe write target). Comment
  refreshed with the current roles.
- Scripts added for the record: `publish-draft-to-live.mjs`, `create-draft-theme.mjs`.
- Store-level theme-role change (not a code deploy); merging deploys nothing.

## [0.5.53.180] - 2026-06-30

### Added (bandeau de sous-catégories en tête des pages collection parentes — thème draft)
Un shopper qui arrive sur une collection parente (ex. « Meubles & Déco ») voit
maintenant, en haut de page, un bandeau de tuiles vers les sous-collections au lieu
d'une grille de produits en vrac sans filtre. Déployé sur le thème **draft**
`160606093417` uniquement ; live `160584859753` jamais touché.
- **`snippets/subcategory-banner.liquid`** (nouveau) — auto-détecte les sous-catégories
  selon `collection.handle` (map parent→subs vérifiée contre le store : 7 parents,
  29 sous-collections uniques). Rien à configurer dans le customizer. Rend `nothing`
  sur une collection non-parente. Tuiles : scroll-snap horizontal 45vw sur mobile,
  grille 5 colonnes (4 en tablette, ≤2 rangées) sur desktop. Style calqué sur
  `cat_tiles` (navy `#1B2A4A`, DM Sans, radius 12px, accent gold `#C17F3E`), self-contained.
- **Image par tuile** : asset thème `cat-sub-{handle}.jpg` pour les 25 sous-collections
  qui en ont un → sinon image collection/produit live → sinon tuile navy (les 4
  collections vides : animaux-oiseaux, electro-chauffage, sport-exercice, sport-salle-de-jeux).
  Libellés/liens tirés de `collection.title`/`collection.url` (titres FR curatés). Tout
  output dynamique est échappé (`| escape`).
- **`sections/main-collection-product-grid.liquid`** — injection conditionnelle en tête
  (`{% render 'subcategory-banner' %}` sur les 7 handles parents). Snippet car `render`
  ne charge que depuis `snippets/`. La grille est un snapshot du fichier déployé ; seul
  le bloc d'injection (5 lignes en tête) est nouveau.

## [0.5.53.179] - 2026-06-30

### Fixed (102 produits orphelins invisibles dans la navigation — cohérence `product_type`)
- **Root cause**: 102 des 737 produits Shopify portaient un `product_type` en **libellé libre**
  (`Gazebo`, `Greenhouse`, `Garden Bed`, `Patio Furniture`, `Outdoor Lighting`…) sans le préfixe
  taxonomie Google (`Patio & Garden > …`) exigé par les règles `type contains` des smart
  collections. Résultat : ils ne tombaient dans **aucune** collection parente → invisibles.
  Tous des produits Extérieur & Jardin (sauf 1 rampe d'escalier → Bricolage). Les exemples
  climatiseur/classeur étaient déjà réglés par la refonte du 2026-06-28 ; **0 conflit multi-parent.**
- **Phase 2** — `product_type` corrigé pour les 102 (PUT `/products/{id}.json`, champ
  `product_type` uniquement, 2 req/s) : 54 → `Lawn & Garden`, 21 → `Gazebos & Pergolas`,
  19 → `Patio Furniture`, 3 → `Outdoor Décor`, 3 → `Outdoor Lighting`, 1 → `Patio Shade`,
  1 → `Home Improvement > Tools`. **102/102 OK.** Orphelins **102 → 0** (vérifié).
- **6 nouvelles smart collections** (`published`, `best-selling`): `gazebos-et-pergolas`,
  `jardin-eclairage`, `jardin-decoration`, `piscines-et-spas`, `electro-chauffage`,
  `enfants-vehicules`. 13 collisions de handle réutilisent l'existant au lieu de dupliquer ;
  électro clim/ventilation gardée combinée ; `meubles-bureau` non créée.
- **Comptes live**: `exterieur-et-jardin` 261→360, `jardin-jardinage` 35→89, `patio-mobilier`
  58→77, `gazebos-et-pergolas` 47, `enfants-vehicules` 22, `bricolage-et-outils` 2→3.
- Détail + CSV ligne-à-ligne : `docs/product-type-coherence.md`.

- **CSV réconcilié au live** (post-audit): 27 lignes de `docs/product-type-coherence-fixes.csv`
  portaient des valeurs de planification périmées en `product_type_correct` (21 Wedding & Events
  Tents, 3+3 Lawn & Garden) ne correspondant pas au `product_type` réellement appliqué (Gazebos &
  Pergolas, Outdoor Décor, Outdoor Lighting). Colonnes regénérées depuis Shopify live — le CSV
  reflète maintenant l'état appliqué (état du store inchangé).

## [0.5.53.178] - 2026-06-30

### Fixed (Turso orphan products — rows pointing at deleted Shopify products)
Cleaned up `products` rows whose `shopify_product_id` referenced a **deleted** Shopify
product (HTTP 404 on `GET /admin/api/2024-01/products/{id}.json`). Sourced from the
`fix-primary-image-report.csv` ERROR rows, then **re-verified live** — the CSV's 19 ERROR
rows spanned 8 distinct product IDs, but one (`7750489899113` / `83B-652V00`) was a stale
**HTTP 429** (rate limit), not a deletion, and is **alive (200)** — so it was excluded.
- **7 confirmed-deleted products → 18 SKU rows** set `shopify_product_id = NULL` (rows kept,
  no `DELETE`, so the SKU/catalog trace survives): `84H-209V00 BK/DR/GN/LG/YG`,
  `839-622V01CG`, `84G-230V00 BU/CG/CW/GN/GY/LG`, `84G-351V00 BK/BU/CG`, `84B-136WR`,
  `845-774V00CG`, `84K-241V00CG`.
- Old `shopify_product_id → SKUs` mapping recorded in `scripts/turso-orphan-trace.json`
  for reversibility. Scripts: `turso-orphan-investigate.mjs` (read-only re-verify) +
  `turso-orphan-apply.mjs` (re-checks each id is still 404 before nulling).
- **This is a prod Turso data operation**, not a code deploy; the PR is the record.

## [0.5.53.177] - 2026-06-30

### Added (fix-primary-image — Aosom white-background shot at Shopify position 1)
- **New `scripts/fix-primary-image.mts`** — puts the Aosom white-background primary
  (`products.image1`, the image Aosom orders first) at Shopify position 1 so the store
  shows a uniform white-bg main image. Detection is **positional + stem-based**: there is
  no URL keyword for "white bg"; the intended primary is `image1`, matched against Shopify
  images by the **Aosom hash stem** (Shopify appends a `_<uuid>` suffix on ingest, so
  `BCf8da…​.jpg` and `BCf8da…​_<uuid>.jpg` are the same image).
- **Three outcomes** per product: `OK` (image1 already at pos1), `SWAP` (image1 exists in
  Shopify at pos>1 → reorder via `PUT /products/{id}/images/{img}.json {position:1}`),
  `NO_MATCH` (image1 absent from Shopify = stale image set vs current feed; reported only,
  never auto-touched). Dry-run by default → CSV report; `--apply --from-csv <report>`
  reorders only the SWAP products, **deduped by `shopify_product_id`** (one reorder per
  product, deterministic). All Shopify calls throttled to ~1.8 req/s with 429 retry.
- **Applied**: 215 distinct products reordered (from 290 SWAP rows across variants). Dry-run
  population of 1240 products: 585 OK, 290 SWAP, 346 NO_MATCH, 19 errors (18 deleted
  products, 1 transient 429). Data-only via Shopify Admin API — no theme changes.

## [0.5.53.176] - 2026-06-30

### Changed (full FR ameublo slideshow regeneration on the bilingual engine)
- **Regenerated the complete FR ameublo slideshow batch** — 40 videos across 42
  series (2 remix series skipped: 0 clips) via local FFmpeg, uploaded to the public
  Blob store, enqueued as `status='draft'` (queueIds **#222–#261**). All overlays now
  carry the curated **French** Shopify titles thanks to the bilingual title engine
  shipped in `0.5.53.173` (#308); the prior drafts had rendered the raw English
  `products.name`.
- The batch's `enqueueDraft` cancel-then-insert replaced every prior same-`content_id`
  draft; **2 stale `showcase-*` orphans** (#181, #182, SKUs no longer in the top-5
  rotation, English-titled) were cancelled explicitly so the queue holds exactly the
  40 fresh FR videos.
- **No code change in this release** — the `flagValue` parser fix (`--flag=value` as
  well as `--flag value`) requested for the regeneration was already shipped in
  `0.5.53.173` (#308). This is a release marker documenting the regeneration.

## [0.5.53.175] - 2026-06-30
### Fixed (scripts/_shopify-lib.mjs — stale theme constants)
The shared Shopify helper carried **stale theme IDs**: `LIVE_THEME_ID = "160213696617"`
and `PREVIEW_THEME_ID = "160059195497"`, neither of which is the current published theme.
~40 `apply-*.mjs` scripts guard production with `if (THEME === LIVE_THEME_ID) throw
"refusing to run against the LIVE theme"` — with a wrong `LIVE_THEME_ID`, that guard would
**not** catch a write to the real live theme.
- `LIVE_THEME_ID` → **`160584859753`** (verified `role:main` via `GET /themes.json`). The
  production guard now protects the real live theme.
- Added `DRAFT_THEME_ID = "160606093417"` (verified `role:unpublished`) — the active
  working draft, the safe write target for new scripts.
- `BACKUP_THEME_ID` (`160059195497`) and `PREVIEW_THEME_ID` (alias) kept unchanged for
  backwards-compat with existing importers; `getAsset`/`putAsset` defaults untouched.
- Refreshed the header comment with the real theme roles as of 2026-06-30.

## [0.5.53.174] - 2026-06-30

### Fixed (draft theme mobile issues — draft 160606093417 only, live 160584859753 untouched)
Four issues fixed on the **draft** theme `160606093417`. All writes via Shopify Admin
API to `27u5y2-kp.myshopify.com`; the live theme `160584859753` was verified unchanged
before/after (`templates/index.json` updated_at stayed `2026-06-28T21:31:07-04:00`).
- **P1 — Hero "Magasinez maintenant" CTA dead anchor**: the CTA already targeted
  `#categories`, but the `cat_tiles` section rendered no matching element, so the scroll
  went nowhere. Added `id="categories"` (+ `scroll-margin-top:100px` for the sticky
  header) to the `cat_tiles` wrapper in `templates/index.json`.
- **P2 — /collections/rabais had no category filter**: prepended a conditional
  `quick-cat-banner` (`collection.handle == 'rabais'`) to
  `sections/main-collection-product-grid.liquid`, mirroring the existing /collections/all
  banner. Six navy category pills (Meubles, Extérieur, Électro & Tech, Animaux, Enfants,
  Sports & Loisirs) → `/collections/{handle}?sort_by=price-ascending`, plus a gold
  `--promo` Rabais pill. Same CSS as the existing banner.
- **P3 — branded supplier video in "Voyez-le chez vous"**: removed the
  `poussette-pliable-pour-grands-chiens` block (PawHut-branded `D00-210V00CG-PawHut-WEB.mp4`)
  from `sections/home-video-showcase.liquid`. Three Outsunny patio/gazebo videos remain.
- **P4 — subcategory navigation**: verified, no change needed. The draft header
  (`menu: taxonomie-categories`, `menu_type_desktop: mega`) already exposes all
  sub-categories via the mega-menu for the 7 parents that have them (Meubles 7,
  Extérieur 9, Animaux 4, Enfants 3, Bureau 3, Sports 4, Électro 2); Bricolage & Santé
  have no sub-categories by design.

This PR is the record; the live artifacts are the draft-theme assets already written via
`scripts/draft-theme-fix-*.mjs`. Merging deploys nothing to Shopify.

## [0.5.53.173] - 2026-06-30

### Fixed (slideshow overlays showed English titles — bilingual `--store`)
- **Root cause**: `products.name` in the catalog is the RAW ENGLISH Aosom title, but
  `selectors/map.ts` aliased it to BOTH `title_fr` and `title_en`, so every slideshow
  overlay (and the 40 draft videos #174–213) rendered the English name even for the
  French ameublo brand. The store is French-primary — the curated FR title lives only
  on the live Shopify product.
- **New `selectors/shopify-titles.ts`** — `resolveProductTitleFr(shopify_product_id)`
  fetches the live Shopify product title (curated French) via
  `GET /products/{id}.json?fields=title`, cached 5 min + throttled to ~2 req/s
  (mirrors `shopify-images.ts`). Returns `""` on any failure → caller falls back to `name`.
- **`selectors/map.ts`** — `hydrateImages` → **`hydrateItems`**: now also resolves the FR
  title (when `language !== 'en'`) and writes it to `title_fr`, falling back to the English
  `name`. Runs even in a dry-run (no images) so the real FR overlay text is surfaced.
  `bestSellerImageSeries` (showcase) resolves the FR title too. `language` added to every
  selector cache key so FR/EN don't share a cached result set.
- **`scripts/generate-slideshow-batch.mts`** — new **`--store=ameublo` (FR, default)** /
  **`--store=furnish` (EN)** flag drives brand + overlay/caption/hook language; flags now
  accept `--name=value` as well as `--name value`; `--dry-run` accepted explicitly. Overlay
  text picks `title_fr` (FR) or `title_en` (EN) per store.

## [0.5.53.172] - 2026-06-28

### Added (taxonomie catégories complète + smart collections Shopify)
Built a coherent 2-level category taxonomy from the real catalog's `product_type`
(Google taxonomy) and provisioned it as Shopify smart collections. Store-level
collections + the **draft** theme `160606093417` only; live theme `160584859753`
was never touched.
- **41 smart collections** created/updated (39 new, 2 updated: `electro-et-tech`,
  `enfants`, + 1 rule fix). 9 parent categories (Meubles & Déco, Extérieur & Jardin,
  Animaux, Enfants & Jouets, Bureau & Travail, Sports & Loisirs, Électro & Tech,
  Bricolage & Outils, Santé & Beauté) + ~32 sub-categories. Each driven by a
  `product_type contains "<branch>"` rule so future Aosom imports self-classify.
- **Conflicts resolved**: air-conditioners/fans moved out of Meubles into Électro &
  Tech (`contains "Home Furnishings" AND not_contains "Appliances"`); outdoor
  furniture + patio chairs/tables merged under Extérieur & Jardin as non-redundant
  sub-categories; Animaux split into Chiens/Chats/Petits animaux/Oiseaux; Meubles
  split into Salon/Chambre/Cuisine/Rangement/Salle de bain/Décoration.
- **Draft theme**: `cat_tiles` rebuilt to 8 parent tiles pointing at the new
  collections; new Shopify menu `taxonomie-categories` (9 parents + subs) wired to
  the draft header (theme-scoped). Live nav untouched.
- **Coverage**: of 737 imported Shopify products, 86% fall in a parent and 85% in a
  sub-category; orphan branches documented for future sub-category work.
- **NBSP fix**: 12 `product_type` values carry a non-breaking space (U+00A0) in their
  leaf; only `electro-petit-electromenager` needed an ASCII-safe condition
  (`Appliances > Small`).
- Full report: `docs/taxonomie-categories.md` (taxonomy tree, per-collection counts,
  orphans, import recommendations).

## [0.5.53.171] - 2026-06-28

### Changed (homepage Option B final — preview theme 160584859753)
Mirrors the changes applied directly to the Shopify **preview** theme this session
(source of truth is the deployed theme; repo `shopify-theme/` is the record). Live theme
160213696617 was never touched.
- **`templates/index.json`** — removed the `category-grid` section entirely (order + section
  object); the earlier CSS fixes for it were abandoned. Moved `cat_tiles` up to position 2,
  immediately after `lc_hero`. Renamed the `featured_collection2` section from "Coups de cœur"
  to **"Nouveaux arrivages"**, repointed it at the new `nouveaux-arrivages` collection, and
  capped it at 8 products.
- **`home/cat_tiles.liquid`** — categories section reworked: mobile horizontal snap-scroll
  carousel (`flex:0 0 62vw`, hidden scrollbar, `scroll-snap`), desktop grid unchanged. Added 3
  tiles (Enfants, Électro & Tech, Rabais 🔥 with a gold `#D4A853` overlay). Image box model is
  inlined on each tile so it never depends on a section stylesheet.
- **`assets/cat-tile-sports.jpg`, `cat-tile-electro.jpg`, `cat-tile-rabais.jpg`** — new dedicated
  tile images (no more shared-image duplicates). `cat-tile-electro.jpg` is small home appliances
  (kitchen).
- **Smart collection `nouveaux-arrivages`** created via Admin API (`sort_order: created-desc`,
  catch-all rule, published) so the featured-collection section shows newest products first
  (Dawn `featured-collection` has no per-section sort). This is store-level data, not in the repo.

## [0.5.53.170] - 2026-06-28

### Security (/cso hardening — no P0/P1; defense-in-depth fixes)
- **P3-7 — single `verifyCronSecret` helper.** Extracted the constant-time Bearer
  `CRON_SECRET` check (previously copy-pasted into 16 cron/public routes) into
  `src/lib/cron-auth.ts`: fail-closed on a missing `CRON_SECRET` (→ 401, not a 500
  "Bearer undefined") and length-guarded `crypto.timingSafeEqual`. New routes opt in by
  import, so there's one answer to "is this route authenticated?".
- **P2-4 — admin guard on paid Anthropic routes.** New `isAdmin()` helper (strict
  `role === "admin"`); `/api/import/generate` and `/api/blog/generate` (manual/session
  path) now require an admin session. The cron Bearer paths are unchanged. A `reviewer`
  session can no longer trigger billable generation even if the proxy reviewer-allowlist
  later widens. (`slideshow/generate`, `videos/generate`, `social/content/generate`,
  `generate-weekly-mix` already blocked `reviewer`.)
- **P2-A — `@anthropic-ai/sdk` `0.82.0` → `0.91.1`.** Clears GHSA-p7fg-763f-g4gf
  (insecure default file perms in the Local Filesystem Memory Tool; path unused here —
  app uses only `messages.create`). Tight caret avoids the breaking `0.100.x` major.
  The `undici` HIGH advisories stay deferred: vulnerable copy is `jsdom`-only (dev /
  client-only DOMPurify, never loaded in prod), `@vercel/blob` uses `undici` 6.x, and a
  global override would break it while bun can't express a scoped one. See
  `docs/SECURITY-BACKLOG.md` (2026-06-28).
## [0.5.53.169] - 2026-06-28

### Fixed (homepage "Voyez-le chez vous" — remove HOMCOM-branded videos)
- **`shopify-theme/sections/home-video-showcase.liquid`** — removed the two video cards
  whose source clips carry a burned-in **HOMCOM by Aosom** supplier logo: card 4
  `83A-212V02BK-HOMCOM` (ensemble 4 chaises) and card 6 `924-077V80GY-HOMCOM`
  (classeur 2 tiroirs). The section now shows 4 brand-clean videos (3 Outsunny + 1 PawHut),
  exactly one full desktop row; the mobile carousel no longer surfaces a HOMCOM clip either.
  Applied to the **preview theme `160584859753`** only — live `160213696617` untouched.

## [0.5.53.167] - 2026-06-27

### Fixed (strip supplier brand names from video titles)
- **`video-title-utils.ts`** — `formatVideoTitle` now strips a leading supplier brand
  (Outsunny / HOMCOM / Aosom / Qaba / PawHut / Vinsetto, incl. `®`) **first**, before any
  other processing, so no brand name reaches a video overlay. E.g. "Qaba Kids Seesaw" →
  "Kids Seesaw", "Outsunny Patio Glider" → "Patio Glider". Word-boundary anchored (a real
  word starting with a brand is never truncated); stacked brands are stripped too.
  The inline port in `scripts/render-demand-gen.mjs` is kept in sync, so demand-gen
  overlays are brand-free as well.

## [0.5.53.166] - 2026-06-27

### Changed (slideshow — white-bg images only + stronger clickbait hooks)
- **One image per product** (`selectors/shopify-images.ts`): keep only the FIRST clean
  cdn.shopify.com photo (index 0 = Aosom's official white-background shot); lifestyle/ambiance
  shots at position 2+ no longer leak in. `MAX_PRODUCT_IMAGES` 2 → 1 (spec/diagram filtering kept).
- **Stronger hooks** (`slideshow/hooks.ts`): replaced the intro-card hooks with punchier
  clickbait lines per category (urgency / curiosity, strong lead emoji), 5 per category, FR + EN.

## [0.5.53.165] - 2026-06-27

### Changed (slideshow quality v2 — hooks, image filtering, Top 3, slogans, lifestyle)
- **Marketing hooks** (`src/lib/slideshow/hooks.ts`): the intro card now shows a catchy,
  rotation-randomized hook per content category (best sellers, price drops, summer, low stock,
  Top 3, kids cars/toys, discovery, office) — never the technical series id. `getSlogan` refines
  an emotional seed into a punchy one-liner via Claude (safe fallback to the seed). Intro card
  font enlarged (92) and wrapped to ≤2 lines.
- **Title overlays** (`render.ts`): product titles capped at 28 chars (mobile), wrapped to ≤2
  lines on a word boundary, font −10% — no more overflow/ellipsis.
- **Image filtering** (`selectors/shopify-images.ts`): keep only the first 2 clean cdn.shopify.com
  photos per product; drop spec/diagram/infographic shots and the `-B0`..`-F0` gallery suffixes.
- **Batch series** (`scripts/generate-slideshow-batch.mts`): every series ≤15s and ≤5 products
  (Top 3 = 3 / 10s) for punchy Reels. New series: **Top 3 ×4**, emotional **slogans ×3**
  (Claude-refined), and **lifestyle ×3** with an Unsplash full-bleed hero opener + hook overlay.
- **Hero slides** (`render.ts` + `validate.ts`): a new `SlideshowItem.hero` opener may use an
  Unsplash image (an already-trusted host) with big centered hook text and no price; **product
  slides remain cdn.shopify.com-only** (the invariant is narrowed, not removed).

## [0.5.53.164] - 2026-06-27

### Changed (/videos page cleanup — reflect the real generation workflow)
- **Générer tab**: replaced the in-app `SlideshowGenerator` panel with an info box
  (navy/gold, 🎬) explaining that slideshow videos are generated locally via the Claude Code
  terminal script (`scripts/generate-slideshow-batch.mts`). FFmpeg doesn't run on Vercel.
  - The engine dropdown keeps FFmpeg / Kling / Creatomate / Slideshow, each with a reality
    note: FFmpeg "génération locale uniquement (non dispo sur Vercel)", Slideshow "via le
    script Claude Code", Kling "🔜 compte Kling AI actif requis", Creatomate "🔜 compte
    Creatomate payant requis". Selecting Slideshow now shows guidance instead of a form;
    FFmpeg/Kling/Creatomate keep their product-selection form.
  - Removed the now-orphaned `SlideshowGenerator.tsx` (640 lines) — generation moved to terminal.
- **Bibliothèque tab**: now shows ALL videos, not just legacy `video_jobs`:
  - **Section A — Slideshows générés**: every non-cancelled slideshow from
    `publication_queue` (content_type='video', via `/api/slideshow/queue`), with inline
    video preview, status badge, and approve/delete on drafts / scheduled + published dates.
  - **Section B — Vidéos Demand Gen**: the 6 most recent `video_demand_gen` assets with
    preview, SKU, ratio/duration, a "📱 Publier comme Reel" action (FR/EN, 9:16, reusing
    `/api/social/queue-reel`), and a link to the full `/demand-gen-videos` library.
  - Legacy FFmpeg/Kling/Creatomate renders kept under their own heading.
- **File d'attente tab**: the slideshow video queue fetch + approve/delete are lifted to the
  parent so the tab badge and section header show **"X vidéos en attente d'approbation"**
  (draft count); the queue + library share one source and one approve/delete action.

## [0.5.53.163] - 2026-06-27

### Added (batch slideshow generation script)
- **`scripts/generate-slideshow-batch.mts`** — one-command batch generator over 32 series
  (best-sellers, showcase, kids cars/toys, summer seasonal, top discounts, low-stock urgency,
  thematic remix, WoW discovery, office). Reuses the REAL selectors + slideshow/remix engine
  (imported via tsx) so behaviour can't drift from the app.
  - **`--dry-run` (default)**: selects + prints the products per series, renders/writes nothing.
  - **`--apply`**: renders each MP4 via local FFmpeg, uploads to the PUBLIC Vercel Blob store, and
    enqueues a `status='draft'` row into `publication_queue` for approval in /videos.
  - `--series <id>` / `--limit <n>` to target one series or cap the count.
  - Shopify-CDN images only (Aosom-CDN URLs 403 the render workers); products without one are
    skipped + warned. Seasonal themes match product_type fuzzily (LIKE) since the catalog uses
    values like `Patio Furniture` that the exact-match `seasonal()` selector misses.
  - It's a `.mts` (not `.mjs`): a native-ESM `.mjs` can't reliably import the tsx-transpiled
    engine, and `.mjs` isn't type-checked by tsconfig — `.mts` is the codebase convention for
    engine-importing scripts. Run: `node-x64 --env-file=.env.local node_modules/tsx/dist/cli.mjs
    scripts/generate-slideshow-batch.mts`.

## [0.5.53.162] - 2026-06-26

### Added (video approval flow before publication)
- Generated slideshow Reels now enqueue into `publication_queue` as **`status='draft'`** instead of
  `pending`, so nothing publishes until an operator approves it. The publisher cron is unchanged
  (it drains `status='pending'`, so drafts are inert).
- **`status` CHECK gains `'draft'`** (guarded table-rebuild migration, like the `+video` one).
  Drafts are excluded from the active-slot unique index, so they don't reserve a slot.
- **`POST /api/slideshow/approve`** `{queueId}` — flip a draft → pending, reserving a real slot
  (keeps the draft's tentative slot when free, recomputes + retries on a slot collision). Returns
  `scheduledAt`. **`DELETE`** cancels the draft. Admin-only.
- **`GET /api/slideshow/queue`** — video rows (`content_type='video'`), newest first, with parsed
  payload (reelsVideoUrl/caption/brand) for the approval list. Admin-only.
- **Vidéos → File d'attente** now shows a "Vidéos en attente d'approbation" section: draft cards with
  a video preview + **Approuver** / **Supprimer**, and status badges (Planifié / Publié / Échec).
- The Slideshow generator now reports "généré — en attente d'approbation" (no longer "planifié").
- DB helpers: `addToQueue` `status` param; `cancelQueueItemsForContent` (cancels pending+draft on
  re-generation); `getVideoQueueItems`; `getQueueItemById`; `approveVideoDraft`; `cancelVideoDraft`.

## [0.5.53.161] - 2026-06-26

### Changed (slideshow generation moved to the Vidéos page)
- The full slideshow generation panel (5 selection modes, video params, product dry-run, manifest
  dry-run, Generate) moved from **Settings → Contenu vidéo** to **Vidéos → Générer** as a new engine
  option ("Slideshow"), alongside FFmpeg / Kling / Creatomate. Extracted into a self-contained
  `videos/SlideshowGenerator.tsx` (no behavior change).
- **Settings → Contenu vidéo** (`SlideshowSettingsTab.tsx`) is now passive config only: per-template
  activation toggles + default ratio + default platform. (Publishing cadence stays on the
  Publication tab / `video_schedule`.)

## [0.5.53.160] - 2026-06-26

### Added (video generation UI — product selection modes + dry-run previews)
- **`/api/slideshow/products-preview`** — dry-run of product SELECTION: returns the products that
  would feed a slideshow for a mode (`best_sellers` / `by_category` / `price_drops` / `seasonal` /
  `low_stock` / `manual`), with Shopify-CDN images, derived compare-at and `discount_pct`. Admin-only.
- **`/api/products/categories`** — distinct imported `product_type`s for the category dropdown
  (10-min in-process cache). Admin-only. Backed by `getImportedProductTypes()` (`database.ts`,
  served by `idx_products_category`).
- **`productsBySkus()`** selector (`src/lib/selectors/by-skus.ts`) — fetch specific SKUs in request
  order with resolved Shopify-CDN images (manual mode).
- **`seasonal`** gains a `maison` theme (Indoor Furniture / Storage / Decor).
- **Duration target** — optional `targetDurationSec` on `SlideshowConfig` (threaded from
  `BuildSlideshowOptions.durationSec` + the preview/generate routes). The renderer solves the
  per-slide hold to land near the target (6/15/30s), clamped to a watchable range.
- **`SlideshowSettingsTab.tsx`** — enriched manual-generation panel (no rewrite of the working
  flow): 5 selection-mode tabs with contextual params (limit / category dropdown / min-rabais /
  seasonal themes), full video params (template, ratio, durée, plateforme, langue), a **product
  grid dry-run** (images, titles, discount badges), a **formatted manifest dry-run**, and a
  **Generate button gated on the dry-run** that surfaces the scheduled slot on success.
- The generate route accepts an optional per-request `platform` override.

### Fixed / hardened (pre-landing review)
- UI: `template` is now the single source of truth — the contextual inputs follow the chosen
  template whether picked via a mode tab or the template dropdown (fixes a desync that hid the
  category/theme/SKU field), and the URGENCY stock-threshold input is surfaced.
- `/api/products/categories` now also blocks reviewer sessions (403), matching its admin-only
  contract and the slideshow routes.
- `durationSec` is clamped to [4, 60]s at the route layer (the engine already clamps per-slide).
- The generation result's blob link is rendered only when it's an `https://` URL.

## [0.5.53.159] - 2026-06-26

### Fixed (post-merge build fix — Module D Remotion)
- `src/remotion/compositions/TopFiveCountdown.tsx` — add the `[key: string]: unknown`
  index signature Remotion v4 requires on composition props (`<Composition>`,
  `selectComposition`, `renderMedia` constrain props to `Record<string, unknown>`).
  Without it the integrated tree failed `tsc` after Module D landed. The explicit
  keys keep their real types (`props.items` stays `ProductItem[]`).

## [0.5.53.158] - 2026-06-26

### Added (slideshow — publication integration + settings UI: Module G)
- **`src/lib/slideshow/build.ts`** — `buildSlideshow(template, opts)` factory that bridges the
  content selectors (Module B) and the render engine (Module A): for a template it calls the
  matching selector, maps each `ProductItem` → `SlideshowItem` (keeping only slides with a usable
  `cdn.shopify.com` image), and renders a dry-run manifest or a real MP4. Returns the resolved
  slides alongside the result so the queue layer can derive a caption without re-selecting.
  `isSlideshowTemplate` guard + `languageForBrand` helper.
- **`src/lib/slideshow/captions.ts`** — `getSlideshowCaption(template, language, items)`: default
  per-template caption (lead + up to 3 product names). This is the queue caption; the publisher
  rewrites it into clickbait at publish time, so it carries real product material (never empty).
- **`POST /api/slideshow/generate`** — admin-only. `{ template, opts?, dryRun?, enqueue? }`.
  `dryRun` returns the manifest (no upload); a real render uploads the MP4 and, with `enqueue:true`,
  enqueues it into `publication_queue` as `content_type='video'` with a `reelsVideoUrl` payload — so
  the existing hourly `/api/cron/publisher` publishes it as a Reel (re-captioned by Claude at publish
  time; **no publisher change needed**). Platform from `slideshow_settings`, slot from the
  independent `video_schedule` pool, with `QueueSlotTakenError` retry. Real renders are serialized.
- **`GET /api/slideshow/preview`** — admin-only dry-run manifest for a template (query-param knobs).
- **Settings → "Contenu vidéo" tab** (`SlideshowSettingsTab.tsx`) — per-template activation toggles,
  default ratio + platform, and a manual generation panel (template + contextual params → "Aperçu
  (dry-run)" / "Générer & mettre en file"). Persists `slideshow_settings` via
  `PATCH /api/settings/schedule` (now also reads/writes `slideshow_settings`).
- **`config.ts` / `publication-scheduler.ts`** — `SlideshowSettings` type, defaults, template-key
  list + labels, and `normalizeSlideshowSettings` / `parseSlideshowSettings`.

## [0.5.53.157] - 2026-06-26

### Added (slideshow engine — Module D: Remotion countdown + Module E: image carousels)
- **`src/remotion/`** — [Remotion](https://remotion.dev) composition for the **"Top 5 du mois"
  countdown Reel** (9:16 only):
  - `timing.ts` — pure, Remotion-free timing model (`computeCountdownTiming`): intro (30f) →
    reveal #5…#2 (60f each) → #1 winner (90f) → outro (30f) = **390 frames / 13 s @ 30 fps**.
    Shared by the composition, the Node-side template, and the manifest so they never disagree.
  - `compositions/TopFiveCountdown.tsx` — dark, gold-accented stage; ranks slide in from the
    bottom; product photo (`images[0]`), `formatVideoTitle`-cleaned title, language-aware price,
    and a gold discount badge only when `compare_at >= price * 1.10`.
  - `Root.tsx` / `index.ts` — composition registry + bundle entry (`registerRoot`).
- **`src/lib/slideshow/templates/countdown.ts`** — `buildCountdown()`: picks the 5 best sellers
  with a Shopify-CDN photo; **dry-run returns a manifest** (no Remotion, no Blob — never even
  loads the runtime); real render bundles `src/remotion`, renders the MP4 with `@remotion/renderer`,
  and uploads to the **public** Vercel Blob store at `slideshows/{brand}/countdown/9x16/{ts}.mp4`.
- **`src/lib/slideshow/carousel/`** — branded image carousels (Sharp), 1:1 (`1080x1080`) or 4:5
  (`1080x1350`):
  - `render.ts` — `renderCarousel()`: **dry-run returns a manifest**; real render draws one PNG
    per item (photo on a navy field + title/price/discount-badge overlay + store logo), each
    uploaded to `slideshows/{brand}/carousel/{format}/{ts}/{i}.png`. Registers DM Sans via
    `registerBrandFonts()` so SVG text never renders as tofu. Same CDN/title/badge rules as video.
  - `templates.ts` — `buildBestSellersCarousel` / `buildPriceDropCarousel` / `buildUrgencyCarousel`,
    reusing the Module B selectors (drops any product without a Shopify-CDN image).
- Tests: countdown dry-run (mocked selectors, no Remotion), carousel dry-run + URL validation +
  overlay SVG, and the pure countdown timing model — **17 new tests**.

> **Deployment note.** `buildCountdown`'s **real** render path does not run inside a standard Vercel
> Node function — it bundles `src/remotion` by source path (not traced by Next) and launches a
> headless Chromium (`@remotion/renderer`). Run real renders on a host with the repo source + a
> browser (dedicated worker / CI box / `@remotion/lambda`), loading DM Sans there. The `dryRun`
> manifest path runs anywhere; the carousel (Sharp) and existing video (ffmpeg) real paths run on
> the standard Node runtime.

> **⚠️ Remotion licence.** Remotion is **free** for individuals and companies with **≤ 3 employees**
> (our current case). Larger teams need a paid **company licence** (~$100/month) — see
> https://remotion.dev/license. Documented in the README; re-evaluate before the team grows past 3.

## [0.5.53.156] - 2026-06-26

### Added (slideshow remix engine — Module F)
- **`src/lib/slideshow/remix/`** — compiles the existing demand-gen video library
  (`video_demand_gen`, ~210 rendered clips with public `blob_url`) into new thematic
  compilations without re-rendering from source — marginal cost is one FFmpeg concat
  plus one Blob upload:
  - `types.ts` — `RemixConfig` / `RemixClip` / `RemixManifest` / `RemixResult` contract.
  - `selector.ts` — `selectRemixClips` (cached previews) + `fetchRemixClips` (fresh draw
    for real renders). Theme→`product_type` map (`ete-cour`, `maison`, `enfants`, `bureau`,
    `animaux`, `soldes`), reuses the Module B 5-min cache + injectable DB seam. Skips
    null `blob_url`, clamps `max_clips ≥ 1`, escapes LIKE metacharacters.
  - `render.ts` — `renderRemix()`: **dry-run returns a manifest and writes nothing**; real
    render downloads each clip, xfade-concats them with branded intro/outro cards and
    royalty-free music, uploads the MP4 to the **public** Vercel Blob store at
    `slideshows/{brand}/remix/{theme}/{ratio}/{ts}.mp4`, and cleans up temp files.
  - `index.ts` — `buildEteCour` / `buildMaison` / `buildEnfants` / `buildSoldes` shortcuts.
- **`src/lib/database.ts`** — `idx_vdg_ratio_blob` covering index on
  `video_demand_gen(ratio, blob_url, sku, duration_sec)` for the remix selector.

## [0.5.53.155] - 2026-06-25

### Added (slideshow video templates — Module C)
- **`src/lib/slideshow/templates/`** — six content templates over the Module B selectors that
  each map `ProductItem[]` → `SlideshowItem[]` and delegate to `renderSlideshow()` (Module A):
  - `showcase.ts` — `buildShowcase(sku, opts)`: one hero SKU, one slide per Shopify-CDN image
    (max 8) via `bestSellerImageSeries`; intro card carries store identity (no supplier brand).
  - `best-sellers.ts` — `buildBestSellers(opts)`: top movers (`bestSellers`, 14-day velocity).
  - `price-drop.ts` — `buildPriceDrop(opts)`: active rabais (`priceDrops`, `minPct` default 10),
    so every slide badges (`compare_at >= price * 1.10`).
  - `urgency.ts` — `buildUrgency(opts)`: low stock (`lowStock`, threshold default 5) with a
    scarcity overlay ("Plus que X en stock !" / "Only X left!").
  - `lookbook.ts` — `buildLookbook(opts)`: `byCategory` (or `bestSellers` fallback). Fetches
    ambiance B-roll (Pexels → Unsplash, never throws); see constraint note below.
  - `discovery.ts` — `buildDiscovery(opts)`: WoW edit (`wowDiscovery`, margin/new/random).
  - `index.ts` — barrel + `buildSlideshow(template, opts)` factory (async; rejects on missing
    `sku`/`strategy` or unsupported COUNTDOWN/REMIX).
- All templates: FR-primary (language defaults from brand — ameublo→fr, furnish→en), bilingual
  titles, `dryRun` returns a manifest without upload, and drop products without a `cdn.shopify.com`
  image (the renderer would reject them) with a clear error when nothing renderable remains.
- **Tests** — `templates/__tests__/templates.test.ts` (12): dry-run manifests, price-drop ≥10%
  filtering + badges, urgency stock threshold, showcase image series, discovery, lookbook
  product-only fallback without a B-roll key, and the factory's routing/guards.

### Notes (constraint vs. original spec)
- **Lookbook B-roll is fetched but not rendered.** Module A enforces a hard invariant — every
  rendered image must be a `https://cdn.shopify.com/` URL — and every template must delegate to
  `renderSlideshow()`. External Pexels/Unsplash frames are neither Shopify-CDN nor re-hosted, so
  interleaving them as slides would violate that invariant or fork the shared engine. Lookbook
  therefore renders **product-only** and logs B-roll availability (warns either way).
- **Urgency overlay color is the fixed brand palette** (gold on navy); the renderer has no
  per-template overlay color, so urgency emphasis is carried by the scarcity copy + title card
  rather than a red/orange overlay (changing it would mean editing the shared Module A engine).

## [0.5.53.154] - 2026-06-25

### Added (slideshow engine — shared core: Module A + Module B)
- **`src/lib/slideshow/`** — Turso-driven slideshow/montage render core, reusing the existing
  FFmpeg pipeline primitives (`resolveFfmpegPath`, `formatPrice`/`ctaText`, brand tokens,
  `downloadImage`'s SSRF guard):
  - `types.ts` — shared contract every downstream module (C/D/E/F/G) builds on: `SlideshowItem`,
    `SlideshowConfig`, `SlideshowResult`, `SlideshowManifest`, `SlideshowTemplate` (8 templates).
  - `validate.ts` — config gate: **every image must be `https://cdn.shopify.com/`** (Aosom CDN
    403s our render workers), 1–20 items, valid ratio/brand/language. Centralizes the discount-badge
    rule (`shouldShowBadge`: `compare_at >= price * 1.10`, float-tolerant).
  - `music.ts` — `getDefaultMusicTrack()` resolves the existing bundled royalty-free track
    (`src/audio/…`), null-safe (silent fallback).
  - `render.ts` — `renderSlideshow()`: **dry-run returns a manifest and writes nothing**; real render
    builds branded intro/outro cards + per-slide Ken Burns + xfade crossfades + faded music, then
    uploads the MP4 to the **public** Vercel Blob store at
    `slideshows/{brand}/{template}/{ratio}/{ts}.mp4`. Overlays cleaned via `formatVideoTitle`
    (no ellipsis, no supplier brand names); discount badge only when ≥10%.
- **`src/lib/selectors/`** — content selectors over the catalog (Turso), 5-minute in-memory cache,
  Shopify-CDN image resolution (rate-limited 2 req/sec, per-product cached):
  `bestSellers`, `bestSellerImageSeries`, `priceDrops`, `lowStock`, `wowDiscovery`, `byCategory`,
  `seasonal`. Each returns normalized `ProductItem[]`.
- **Indexes (`database.ts`)** — `idx_ph_velocity`, `idx_products_category`, `idx_products_stock`,
  `idx_products_created` (created post-ALTER, column-guarded; idempotent `IF NOT EXISTS`).

### Security (hardening from pre-landing review)
- `validate.ts` — allowlist `template` (it feeds the Blob object key; an unlisted value
  could escape the `slideshows/` prefix).
- `render.ts` — `assertSafeMusicPath`: a caller-supplied `musicUrl` must resolve to a bundled
  track under `public/music`/`src/audio` (no URL schemes, no traversal) before it reaches
  ffmpeg `-i` (closes an SSRF / arbitrary-file-read sink). Plus a defense-in-depth
  `cdn.shopify.com` check immediately before `downloadImage`.
- `selectors/map.ts` — `compareAtSubquery` rejects any non-identifier table alias (closes a
  latent SQL-injection sink; identifiers can't be parameterized).

### Notes (schema adaptations vs. original spec)
- This schema has **no `compare_at_price` column**; "compare-at" is **derived** from the most recent
  `price_history` drop (same model as `catalog-filters.PRODUCT_HAS_DISCOUNT_SQL`).
- Catalog images (`products.image1..7`) are **Aosom-CDN** URLs; selectors resolve **Shopify-CDN**
  images from the live product instead, so `images[]` only ever holds `cdn.shopify.com` URLs.
- `idx_products_category` deliberately omits `compare_at_price` (nonexistent → would abort schema init).

## [0.5.53.153] - 2026-06-24

### Changed (full 4-way queue isolation)
- Completes the per-content-type slot pools started in v0.5.53.152. The remaining `getNextAvailableSlot`
  callers now scope occupancy to their own `content_type`, so no queue crowds out another:
  - **`drafts/actions.ts`** + **`api/social/route.ts`** (approve → enqueue) pass `content_type='social'`.
  - **`api/queue/add/route.ts`** passes the request's `content_type`.
  - Blog stays isolated by its `shopify_blog` platform (no change needed).
- All these callers already have the `QueueSlotTakenError` retry loop, so independent pools can't
  hard-fail on a rare physical (platform, scheduled_at) collision — they skip past it.
- Tests: `approve-draft-queue` / `social-approve-queue` now assert occupancy is queried with the
  `'social'` scope.

### Changed (independent video queue — Reels no longer crowded out by social posts)
- **`getOccupiedQueueSlots(platform, contentType?)`** (`database.ts`) — optional `content_type`
  filter so occupancy can be scoped to one queue. Omitted = the shared cross-type view
  (backward compatible). Status set stays pending/publishing/published.
- **`getNextAvailableSlot`** (`publication-scheduler.ts`) — new `opts.contentType`; when no
  precomputed `occupied` is passed it now reads the live `publication_queue` via
  `getOccupiedQueueSlots(platform, contentType)` instead of the **retired** `facebook_drafts`
  scheduled path (`getScheduledDraftSlots`).
- **`queue-reel`** now slots Reels against `content_type='video'` occupancy (and the
  `video_schedule` grid) — they get their own slot pool + `max_per_day` and stop competing
  with social posts for July slots. The partial-unique `(platform, scheduled_at)` index still
  prevents two active rows sharing a physical slot across types; the existing
  `QueueSlotTakenError` retry skips past any rare collision.

### Added (Reel clickbait at publish time)
- **`generateReelCaption(productText, language)`** (`queue-publisher.ts`) — at publish, a
  `content_type='video'` item with a `reelsVideoUrl` gets a fresh 2-3 sentence clickbait
  caption from Claude (`claude-sonnet-4-6`), language by brand (furnish→EN, ameublo→FR),
  replacing the stored caption. Generation failure falls back to the original caption — it
  never blocks the publish.

### Notes
- Only the video queue is isolated here; social/blog/draft keep the shared (conservative)
  occupancy view, so they still avoid video slots. Full per-type isolation for those would
  just mean passing their `content_type` at their call sites — deferred (not needed to fix
  the reported Reels-pushed-to-July symptom).

### Added (Video schedule — ratio + platform)
- **`src/lib/config.ts`** — new `VideoSchedule` type (extends `PublicationSchedule`) with
  `ratio: '9:16' | '1:1' | '16:9'` (default `9:16`) and `platform: 'facebook' | 'instagram' | 'both'`
  (default `both`), plus `VIDEO_RATIOS` / `VIDEO_PLATFORMS` constants. `DEFAULT_VIDEO_SCHEDULE`
  now carries both fields.
- **`src/lib/publication-scheduler.ts`** — `normalizeVideoSchedule` / `parseVideoSchedule` now
  validate and persist `ratio` + `platform`, falling back to the defaults on invalid input.
  `/api/settings/schedule` (GET + PATCH) round-trips them unchanged (it delegates to these).
- **`src/app/(dashboard)/settings/PublicationScheduleTab.tsx`** — the Vidéos section gains a
  **ratio selector** (📱 9:16 / ⬛ 1:1 / 🖥️ 16:9) and a **platform selector**
  (Facebook / Instagram / Les deux).

### Changed (queue-reel — schedule-driven)
- **`src/app/api/social/queue-reel/route.ts`** — `ratio` is now driven by `video_schedule.ratio`
  (request body may still override per-call; validated against `VIDEO_RATIOS`), replacing the
  hardcoded `9:16`-only rule. `platform` is driven by `video_schedule.platform`, intersected with
  the brand's active channels (never posts to an inactive channel).
- Caveat: Instagram Reels must be vertical (9:16); a non-9:16 ratio targeting IG yields a
  non-Reel-valid post. Not hard-blocked — flagged as a product decision.
- Tests: `tests/queue-reel-route.test.ts` updated for the schedule-driven contract (+ ratio
  default-from-schedule, platform-narrowing, and inactive-channel cases).

## [0.5.53.150] - 2026-06-24

### Changed (demand-gen render — exclude supplier-logo SKUs)
- **`scripts/render-demand-gen.mjs`** — added `EXCLUDED_SKUS = ['823-002V80', '823-010V81']` and
  filtered the render set so these two SKUs are skipped. Their source footage burns in a HOMCOM
  supplier logo the delogo crop can't fully remove, so we don't ship demand-gen videos for them.
  The filter applies even when a SKU is named explicitly via `--only`.

## [0.5.53.149] - 2026-06-24

### Fixed (Demand-gen video titles)
- **No more truncated `…` titles.** New `src/lib/video-title-utils.ts` `formatVideoTitle()` shortens
  overlay titles on a word boundary (never mid-word), strips any existing ellipsis, drops the
  `AVEC …` tail + decorative descriptors, and upper-cases (fr-CA). Replaces the old
  `truncate(…,35)+"…"` in `scripts/render-demand-gen.mjs` (the demand-gen Reel renderer) and the
  hard `product.name.slice(0,48)` in `video-engines/ffmpeg-slideshow.ts`.
  - Slideshow mode (`{uppercase:false, aggressive:false}`) preserves the product name's casing and
    keeps meaningful `avec …` clauses; only the demand-gen overlays get the aggressive cleanup.
  - 22 unit tests (the 7 catalogue cases + edge cases + slideshow mode).
- **De-flaked** `tests/queue-reel-route.test.ts` slot-retry test — `publication-scheduler` was
  `vi.doMock`'d twice (nondeterministic winner); routed the override through `mockAll` so the module
  is mocked once.

## [0.5.53.148] - 2026-06-24

### Removed (dedupe — Vidéos settings UI)
- **Deleted `src/app/(dashboard)/settings/VideoScheduleTab.tsx`** and its dedicated "Vidéos" tab in
  `settings/page.tsx`. It was a non-functional stub (parallel PR #285): it fetched a
  `/api/settings/video-schedule` endpoint that doesn't exist (404) and its Save was a disabled
  placeholder. The **functional** Vidéos schedule UI ships in the **Publication** tab
  (`PublicationScheduleTab.tsx`, v0.5.53.145) — wired to `/api/settings/schedule` + the `video_schedule`
  setting + `publication_queue`. Removing the stub leaves one source of truth.

## [0.5.53.147] - 2026-06-23

### Added (Settings — Vidéos tab, static UI)
- **`src/app/(dashboard)/settings/VideoScheduleTab.tsx`** (new) — a "Vidéos" schedule tab
  mirroring `PublicationScheduleTab`: enable toggle, ratio selector (9:16 / 1:1 / 16:9),
  platform selector (Facebook / Instagram / Les deux), day×time slot grid, max-per-day, and
  timezone. `load()`/`save()` are wired as stubs against `GET`/`PATCH /api/settings/video-schedule`
  but tolerate the endpoint not existing yet (404/network error → keep local defaults).
- **`src/app/(dashboard)/settings/page.tsx`** — mounts the new tab: adds `"video"` to the tab
  union and the tab bar (`Vidéos`), renders `<VideoScheduleTab />` when selected.
- The `VideoSchedule` type is defined locally (marked `TODO(T1)`) pending the shared type +
  endpoint from the video-schedule backend work. A ⚠ banner stays visible until the endpoint
  answers (`endpointReady` flips on a successful load/save), so the UI never silently pretends
  to persist. No new API route is added in this change.

## [0.5.53.146] - 2026-06-23

### Changed (Google Merchant feed — emit g:mpn for PMax)
- **`src/lib/feeds/feed.ts`** — the Google Merchant feed (`googleItemXml`) now emits
  **`<g:mpn>{SKU}</g:mpn>`** (the Aosom item number == `g:id`, which is the supplier part
  number) and **`<g:identifier_exists>true</g:identifier_exists>`**, replacing the previous
  hardcoded `identifier_exists=false`. The Aosom catalog has no GTINs (`products.gtin` is 0%
  populated), so `brand + MPN` is the available identifier pair — it improves Shopping /
  Performance Max product matching and surface eligibility vs. declaring no identifier.
- `g:brand` is intentionally left as "Ameublo Direct" for now (manufacturer-brand mapping is a
  separate decision). The Pinterest feed reuses this builder, so it gains `g:mpn` too.
- Test: `tests/feeds.test.ts` — asserts `g:mpn` per product, `identifier_exists=true`, and no
  residual `identifier_exists=false`.

## [0.5.53.145] - 2026-06-23

### Added (Settings — independent video/Reel schedule)
- **`video_schedule` setting** (`PublicationSchedule` shape, default wed/fri/sat 10:00, max 2/day,
  America/Toronto) — Reels now publish on their own cadence, independent of social posts + the blog.
  New `config.ts` `DEFAULT_VIDEO_SCHEDULE` + `parseVideoSchedule`/`normalizeVideoSchedule` in
  `publication-scheduler.ts`; `getNextAvailableSlot` gains an optional `schedule` override so the
  video path reuses the same slot/occupancy/max_per_day logic.
- **`publication_queue.content_type` extended to `'video'`** — `queue-reel` now enqueues reels with
  `content_type='video'` and slots them from `video_schedule` (not `publication_schedule`). The
  existing `/api/cron/publisher` drains them via the same platform dispatch (FB/IG Reel) — works
  end-to-end with no new cron. Occupancy stays per-platform so a video can't double-book a social slot.
- **Migration:** SQLite can't `ALTER` a CHECK, so `database.ts` rebuilds `publication_queue` with the
  new CHECK when the live DDL lacks `'video'` (guarded → at-most-once, idempotent re-run; preserves
  rows + both indexes; drops any leftover scratch table first). No-op on fresh DBs.
- **Settings → Vidéos UI** (`PublicationScheduleTab.tsx`) — new section with the same weekly grid +
  enabled toggle + max/day + timezone as the social section (extracted a shared `ScheduleGrid`).
  `/api/settings/schedule` GET/PATCH round-trips `video_schedule`.
- Tests: `publication-scheduler.test.ts` (video defaults distinct from social, `schedule` override,
  disabled→null) + `queue-reel-route.test.ts` updated (`content_type='video'`).

## [0.5.53.144] - 2026-06-23

### Added (Demand-gen videos — one-click Reel publish)
- **`/demand-gen-videos` table gains a "Reel" column** with **📱 Reel FR** / **📱 Reel EN**
  buttons on each `9:16` row (other ratios show "—"). Click → `POST /api/social/queue-reel`
  `{ sku, ratio:"9:16", language, duration_sec, caption? }`, with inline feedback
  (✅ Planifié le {slot} / ❌ {erreur}). The button disables after a successful enqueue to
  prevent double-publishing, and re-enables after an error for retry.
- **EN captions:** the endpoint requires a caption for English (`video_demand_gen` has no EN
  title), so **Reel EN** prompts for one (and Reel FR prompts too when the asset has no
  `title_fr`); FR-with-title is captioned server-side. The row's `duration_sec` is sent so the
  button queues the exact clip on that line, not the SKU's longest cut.

## [0.5.53.143] - 2026-06-23

### Fixed (Meta video ad sets — create-meta-video-adsets.mjs)
- **`scripts/create-meta-video-adsets.mjs`** — added `is_adset_budget_sharing_enabled: false` to the
  campaign payload. The shipped version was **missing it**, so `--apply` failed at the campaign POST
  with Meta `(#100) "You must specify True or False in is_adset_budget_sharing_enabled"` (required by
  OUTCOME_* when budget lives on the ad set). Verified by creating campaign `52570683145805` with 6
  PAUSED video ad sets (top patio/garden SKUs, $5/day each).
- **Idempotent `--campaign-id` resume**: when reusing a campaign, the script now GETs its existing ad
  sets and skips SKUs already built (adset name `Vidéo — {sku}`), so re-running to add the remaining
  SKUs can't duplicate the ones already created.
- Confirms the creative approach: a plain `video_data` sales ad (video → product page) is the proven
  shape on this account; a video tied to a dynamic catalogue creative is rejected (AUTOMATIC_FORMAT,
  subcode 1885373), so DPA-video is intentionally not attempted here.

## [0.5.53.142] - 2026-06-23

### Added (Scripts — Meta video ad sets)
- **`scripts/create-meta-video-adsets.mjs`** — builds Meta VIDEO sales ads from the
  demand-gen videos already uploaded to Meta (`video_demand_gen.meta_video_id`). Selects
  the top-N SKUs (default 6) with a 9:16 video, ranked by 14-day units-moved velocity, one
  duration each (prefers 15s). For each: a plain VIDEO creative (`object_story_spec.video_data`)
  whose SHOP_NOW CTA links to the SKU's product page — not a catalog/DPA creative, since this
  account has no working video+product_set creative (`AUTOMATIC_FORMAT` → code 100/1885373).
  **DRY-RUN by default** (prints selections + payloads, sends nothing); `--apply` creates one
  campaign + per-SKU adset/creative/ad, **all PAUSED** (no spend until activated in Ads Manager).
  Reads `META_ACCESS_TOKEN` from `.env.local`, hard-stops on OAuth #190, Facebook-only
  placements + CA geo (mirrors `meta-ads-dpa-create.mjs`). Manual ops script — not wired into
  any route.

## [0.5.53.141] - 2026-06-23

### Added (Publisher — FB/IG Reels from demand-gen videos)
- **`POST /api/social/queue-reel`** — enqueues a rendered demand-gen video as a Reel:
  body `{sku, ratio:"9:16", language, duration_sec?, caption?}`, looks it up in
  `video_demand_gen`, builds a `reelsVideoUrl` payload, dedups prior pending rows, and
  auto-schedules into `publication_queue` (drained hourly by `/api/cron/publisher`).
  Requires an explicit caption for English (no French caption on the EN brand); 9:16 only.
- **`publishSocialPayload`** — a reel-only payload (`reelsVideoUrl` with no square `videoUrl`)
  now publishes a true **Facebook Reel** (`/video_reels`) as well as an Instagram Reel.
  Payloads carrying both keep the existing contract (square `videoUrl` → FB feed).

## [0.5.53.140] - 2026-06-22

### Fixed (Social images — footer quality)
- **Tofu boxes ("carrés") in branded post images are gone.** The branded hero
  (`image-compositor.ts`, served by `/api/image-preview`) draws the price and the
  NEW/SALE badge as SVG text, which librsvg/Pango render via **fontconfig**. On the
  Vercel render host there was no usable font, so that text composited as `□□□□` tofu.
  The DM Sans registration that already fixed the watermark footer (v0.5.53.135) is now
  extracted into `src/lib/register-brand-fonts.ts` and called at module load by **both**
  compositors, and the TTFs are traced into the `/api/image-preview` bundle. The SVG also
  declares `encoding="UTF-8"` explicitly.
- **Logo is more legible** — `LOGO_MAX_WIDTH` 200 → 260 (+30%). Still fits the 200px band
  (the wordmark is wide, ~47px tall at 260px wide) and stays vertically centred.

### Tests
- `tests/image-compositor.test.ts` — branded SVG declares UTF-8 and names DM Sans for
  every text element; `LOGO_MAX_WIDTH` is 260.
- Verified visually: real `composeProductImage` render shows clean DM Sans price/badge
  (no tofu) and the larger logo.

## [0.5.53.139] - 2026-06-22

### Docs (Demand Gen — full URL record)
- **`docs/demand-gen-urls.json`** — regenerated directly from the `video_demand_gen` Turso table
  (authoritative export) so the committed record == DB: **210 assets / 32 SKUs** = Phase-1 patio +
  Phase-2 home furnishings + the 6 fans/cabinets rendered by T3. Previously the committed doc
  trailed the DB (it only held a subset). No code change.

## [0.5.53.138] - 2026-06-22

### Added (Demand Gen — 6 Phase 2 SKUs: fans + cabinet + sideboards)
- **`scripts/render-demand-gen.mjs`** + **`scripts/build-manifest.mjs`** — added 6 SKUs to the
  demand-gen render `SOURCES[]` and the manifest `A[]`/`TITLES`/`URLS`: `824-033WT` (ventilateur
  sur pied), `824-048V80RD` / `824-056V80WT` (ventilateurs tour), `837-339V80WT` (armoire pharmacie),
  `838-075` / `838-075WT` (buffets sideboard). These are color variants distinct from the Home
  Furnishings batch (`824-033BK`, `838-075BK`, …) already on `main` — no SKU collisions.
- Bucket policy: `cleanDur ≥ 10 → [6,15]` (3 fans + cabinet), sideboards (`cleanDur 9`) → `[6]`. The
  cabinet (`cleanDur 12`) follows the manifest's auto-rule rather than a manual `[6]`, keeping render
  and manifest consistent. dims/dur/fps from ffprobe; ss/cleanDur from the phase-2 audit; pids from Turso.
- **30 assets rendered** (3 ratios × buckets, 0 fail) and uploaded to the public Vercel Blob store
  (`demand-gen/{sku}/{file}.mp4`). Render output (`out/`) is gitignored — code only in this PR.

## [0.5.53.137] - 2026-06-22

### Docs (Demand Gen — Phase 2 record)
- **`docs/demand-gen-urls.json`** — rebuilt as the union of Phase-1 (patio, 87) + Phase-2
  (home furnishings, 93) = **180 assets / 26 SKUs**, so the committed URL record keeps both
  phases. The `video_demand_gen` Turso table was loaded with the 93 Phase-2 rows
  (`load-demand-gen-db.mjs --apply`; table now holds 180 total).
- **`CLAUDE.md`** — documented that demand-gen uploads require the **public** Vercel Blob store
  (`jcskqp8orcub9i0l.public…`); some clones carry a private-store `BLOB_READ_WRITE_TOKEN` that
  fails every upload with `Cannot use public access on a private store`.

## [0.5.53.136] - 2026-06-22

### Added (Demand Gen — Phase 2: Home Furnishings)
- **`scripts/render-demand-gen.mjs`** — added 13 Home Furnishings source SKUs to `SOURCES[]`
  (portable air conditioners, stand/tower fans, medicine cabinets, a queen bed frame, sideboards,
  a bar table set) with per-source `ss`/`cleanDur`/`delogo`/`buckets` from the 2026-06-22 1fps
  filmstrip audit. Produces 93 demand-gen assets (31 clips × 3 ratios: 16:9 / 1:1 / 9:16), uploaded
  to the public Vercel Blob store (`jcskqp8orcub9i0l.public…`).
- **`scripts/build-manifest.mjs`** — added the same 13 SKUs to the manifest audit array (`A[]`),
  `TITLES`, and `URLS`; extended `SRC_30_OK` with the 5 sources long enough for a 30s cut. Re-audited
  `823-002V80` / `823-010V81` (previously marked weak/not-viable) as viable (ss=3, cleanDur=18) with
  a HOMCOM corner-logo `delogo` patch — superseding the prior audit.
## [0.5.53.135] - 2026-06-22

### Added (Social images — Instagram brand footer watermark)
- **Instagram now watermarks photos and carousels**, matching the Facebook footer shipped in
  v0.5.53.133. Because the Instagram Graph API only accepts a public `image_url` (it cannot take a
  binary upload like Facebook), `image-watermark.ts` gains `uploadWatermarkedImage(imageUrl, brand)`:
  it stamps the footer to a PNG buffer, uploads it to **Vercel Blob** (public), and returns that URL
  plus a `cleanup()` that deletes the temp blob after publishing. `instagram-client.ts`
  `publishPhoto` / `publishCarousel` now host each image this way and clean up in a `finally`.
  If watermarking fails, the publish fails (and the hourly publisher retries) rather than posting an
  unbranded image.
- **DM Sans is now bundled** so the footer renders in the brand face instead of a system sans-serif.
  The footer is SVG text rendered by librsvg/Pango, which resolve fonts via **fontconfig** — not
  Sharp's `fontFile` option (that only applies to `sharp({text})`). So `src/fonts/DMSans-Regular.ttf`
  and `DMSans-Bold.ttf` are committed and registered via a generated fontconfig file
  (`FONTCONFIG_FILE`, Linux/Vercel-runtime only, best-effort — falls back to the system face if
  setup fails, so it can never break publishing). The TTFs are traced into the publish-route bundles
  (`/api/cron/publisher`, `/api/cron/social`, `/api/social`) via `next.config.ts`
  `outputFileTracingIncludes`.

### Tests
- `tests/image-watermark.test.ts` — DM Sans TTFs present + valid, fontconfig doc shape,
  `uploadWatermarkedImage` hosts a public PNG and `cleanup()` deletes the blob.
- `tests/instagram-client.test.ts` — `publishPhoto`/`publishCarousel` create containers with the
  hosted blob URL (not the raw CDN URL), temp blobs cleaned up on success and on failure.

## [0.5.53.134] - 2026-06-22

### Docs
- **CLAUDE.md** — corrected the stale "Draft imports" claim. New products are auto-published as
  `active` (live) on import, not draft — `createShopifyProduct` sets `status: "active"` (switched
  draft→active in commit beb00b4, 2026-06-07). Updated the architecture diagram (line 22) and the
  Key Patterns bullet. No code change; the doc was simply out of date.

## [0.5.53.133] - 2026-06-22

### Added (Social images — brand footer watermark)
- **New `src/lib/image-watermark.ts`** (`addWatermarkToImage(imageUrl, brand)`) — downloads a copy
  of the Shopify CDN image (never touches the source asset; 20s download timeout) and composites a
  90%-opacity navy (`#1B2A4A`) footer bar across the bottom: brand name left (`Ameublo Direct` /
  `Furnish Direct`), `Livraison gratuite au Canada` right, white text. Returns a PNG buffer.
  Output = same width, height + 60px. Uses Sharp (already a dependency).
- **`src/lib/facebook-client.ts`** — both `/photos` publish paths (`publishWithImage` single +
  `publishWithImages` album) now watermark each image and upload the binary as multipart `source`
  instead of handing Meta a raw URL. Download → watermark → upload happen in-memory within the
  publish request, so the old Vercel `/tmp` cross-request hazard does not apply. Videos/reels are
  unchanged (still public-URL based). Instagram is out of scope.
- Tests: `tests/image-watermark.test.ts` (buffer non-empty, output dims ≥ input, footer height,
  both brands, download-failure + unknown-brand error paths); `tests/facebook-client-multiphoto.test.ts`
  updated to assert the new multipart binary upload (FormData `source`) instead of the JSON `url` body.

> **Note (font):** the footer renders in the system sans-serif fallback, not DM Sans — libvips has no
> DM Sans installed on Vercel. Bundle the .ttf + fontconfig later if exact brand-font fidelity is needed.

## [0.5.53.132] - 2026-06-22

### Fixed (Social captions — strip *italic* emphasis)
- **`src/lib/strip-markdown.ts`** — `stripMarkdown()` now also strips single-asterisk `*italic*`
  emphasis to its inner text, closing the gap left by the [0.5.53.130] strip (which only handled
  `**bold**`, `#` headers, and `---` rules). LLM social captions occasionally emit `*word*`, which
  Facebook renders literally (asterisks visible) — draft #553's EN caption shipped `*right now*`
  verbatim. The new `.replace(/\*([^*\n]+)\*/g, "$1")` runs **after** the `**bold**` strip so it
  never eats bold markers, and is **same-line only** (`[^*\n]`) so a leading `* ` bullet can't pair
  with the next line's `*`.
- Tests: `tests/strip-markdown.test.ts` + `tests/social-caption-scaffold.test.ts` — cover the #553
  leak case, multi-emphasis on one line, the bold+italic ordering guard, lone-asterisk preservation,
  and the cross-line bullet-safety regression.
- Operational: the 8 already-pending draft fields carrying leaked `*italic*` (drafts #490, #496, #500,
  #519 ×2, #528, #550, #553) were cleaned in-place in `facebook_drafts` with the same transform.

## [0.5.53.131] - 2026-06-22

### Changed (Drafts approve — auto-enqueue all draft types)
- **`src/app/(dashboard)/drafts/actions.ts`** — `approveDraft()` now auto-enqueues **every** approved
  draft into `publication_queue` (one item per active brand via `draftToQueueItems` + `addToQueue` on
  the next free `publication_schedule` slot), not just `content_template` drafts. Removed the
  `triggerType === "content_template"` gate; the `if (draft)` null-check stays. `new_product` (and any
  other) drafts approved from `/drafts` now schedule automatically instead of sitting `approved` for
  manual scheduling. Brings the `/drafts` server action in line with the `/api/social {action:"approve"}`
  path, which was already trigger-type-agnostic.
- Test: `tests/approve-draft-queue.test.ts` — the former "does NOT auto-enqueue non-content_template
  drafts" case now asserts the opposite (a `new_product` draft enqueues the mapped per-brand payload).

## [0.5.53.130] - 2026-06-22

### Fixed (Social captions — strip Markdown)
- **New `src/lib/strip-markdown.ts`** (`stripMarkdown`) — strips Markdown an LLM may emit so it
  isn't published verbatim to Facebook (which renders `**`, `#`, `---` literally): `**bold**`/`__bold__`,
  ATX `#` headers (keeps the text, **preserves `#hashtags`** with no trailing space), `---`/`***`/`___`
  rules, and trailing/blank whitespace. Conservative — leaves emoji, punctuation, and prose intact.
- Applied after generation in both caption paths:
  - `src/app/api/social/content/generate/route.ts` — `stripScaffold` now removes the conversational
    preamble then delegates to `stripMarkdown` (gains `#` header stripping; existing behavior preserved).
  - `src/jobs/job4-social.ts` — previously `.trim()` only, so auto-generated product drafts leaked raw
    Markdown into `publication_queue`; now stripped.
- Tests: `tests/strip-markdown.test.ts` (bold, headers, hashtag preservation, rules, whitespace,
  clean-unchanged, full leaked-shape); existing `social-caption-scaffold` test still green.

## [0.5.53.129] - 2026-06-21

### Fixed (orphaned sync-run self-heal)
- **`/api/health` now sweeps stale `running` sync runs on each poll** (`clearStaleLockIfNeeded(15)`).
  A Fluid Compute function killed by timeout (>800s) leaves its `sync_runs` row stuck at
  `status='running'` until the *next* sync clears it — between syncs the health endpoint and
  dashboard reported a phantom live "running" run for hours. The sweep (best-effort, never flips
  health to "down") closes that gap on the read path; the existing sync-start guard is unchanged.
- One-off data fix: marked the orphan run `efb22093…` (stuck `running` ~11h after a timeout)
  as `failed` with proper ISO `completed_at` + JSON `error_messages`.

## [0.5.53.128] - 2026-06-21

### Added (Ops tooling — product image reorder)
- **`scripts/reorder-product-images.mjs`** — one-shot maintenance script that puts the Aosom
  white-background shot (`products.image1`) in Shopify image **position 1**. Aosom hosts each
  image under a hash that Shopify preserves as the filename prefix before an optional `_<uuid>`
  suffix, so the script matches on that prefix. Per **product** (not per variant): collects every
  variant's `image1` hash, leaves it alone if position-1 already matches any of them, else moves
  the first matching white-bg image to position 1 (`PUT .../images/{id}.json` position=1). Skips
  products whose white-bg image isn't on Shopify. Rate-limited to 2 req/sec, **dry-run by default**
  (`--apply` to write). First run reconciled **165 products** (401 already correct, 83 white-bg
  not on Shopify, 7 deleted/404), 0 PUT failures.

## [0.5.53.127] - 2026-06-21

### Added (stale-catalog `exclude-stale` opt-out)
- **`stale-catalog` now honors an `exclude-stale` Shopify tag** (`src/lib/stale-catalog.ts`).
  A product carrying this tag is never auto-drafted, regardless of staleness or stock —
  the operator opt-out for seasonal or still-procurable products that should stay live even
  while absent from the Aosom feed. Tag match is case-insensitive. Tags are already fetched by
  `fetchAllShopifyProducts`, so the check costs no extra API calls. New `excluded` counter in
  `StaleCatalogResult`; cron `detail` is now `stale=N drafted=X skipped=Y excluded=W failed=Z`.
- Tagged the cantilever patio umbrella (`7752208121961`, 94 units) `exclude-stale` after
  restoring it to `active` — it had been drafted by the 30-day run at peak summer season.
- Tests: new `computeStaleDrafts` case for the exclusion path; cron-route assertions updated.

### Fixed
- Repaired a VERSION / package.json drift (package.json was a patch behind).

## [0.5.53.126] - 2026-06-21

### Fixed (capture live hero `<img>` fix into git)
- **`shopify-theme/templates/index.json`** — the hero fix (custom-liquid section: the
  `.lc-hero__bg` background-image div replaced with a real `<img src="{{ 'lc-hero.jpg' | asset_url }}">`
  element, full-bleed `object-fit:cover`) was applied directly on the live theme and was not
  in the repo. This commits the current theme `templates/index.json` (theme 160213696617) so
  the source of truth lives in git. Validated as well-formed JSON; the hero block now uses
  `<img>` (no inline `background-image`).

## [0.5.53.125] - 2026-06-21

### Changed (Stale-catalog threshold 14 → 30 days)
- **`STALE_DAYS` 14 → 30** (`stale-catalog.ts`) — the daily stale-catalog cron now only drafts
  imported in-stock products absent from the Aosom CSV for **>30 days** (was >14). More
  conservative: a product needs a full month out of the feed before being auto-drafted, avoiding
  false positives from temporary Aosom feed gaps. Route docstring + `getStaleImportedProducts`
  default updated to match.

## [0.5.53.124] - 2026-06-21

### Added (Stale-catalog cron — auto-draft discontinued products)
- **`GET /api/cron/stale-catalog`** (daily 07:30 UTC, `vercel.json`) — drafts Shopify products
  that are imported (`shopify_product_id` not null) + still in stock (`qty>0`) but absent from the
  Aosom CSV for >14 days (`last_seen_at`). These are likely discontinued at Aosom yet still
  sellable on the storefront — an **oversell risk**. Closes that gap automatically (the recurring
  counterpart to the one-shot `scripts/fix-stale-products.mjs`).
- **`src/lib/stale-catalog.ts`** — `computeStaleDrafts` (dependency-injected, unit-tested) +
  `runStaleCatalogDraft`. Reads every product's live status with one paginated
  `fetchAllShopifyProducts`, drafts only the `active` stale ones (already draft/archived → skipped,
  deleted-on-Shopify → failed), Shopify writes rate-limited to 2 req/sec. Idempotent across runs.
- **`getStaleImportedProducts(maxAgeDays=14)`** (`database.ts`). Records `cron_runs` detail
  `stale=N drafted=X skipped=Y failed=Z` via `trackCron`.
- Tests: `stale-catalog` (decision matrix: active→draft, draft/archived→skip, deleted→fail,
  thrown-write→fail, empty) + `cron-stale-catalog` (route auth, success detail, error path).
- Data fix: nulled the dangling `shopify_product_id` on `84G-351V00BG` / `84B-146RD` (deleted on
  Shopify) so the scan no longer 404s on them.

## [0.5.53.123] - 2026-06-20

### Added (intraday stock-check cron — faster Aosom rupture/restock capture)
- **`GET /api/cron/stock-check`** (`vercel.json`: 10:00 / 16:00 / 22:00 UTC) — a lightweight,
  re-runnable reconciliation that re-fetches **only** the Aosom CSV and diffs **qty** (no
  prices/images/titles, no Shopify inventory levels). No date checkpoint → convergent and safe
  to re-run, unlike the date-idempotent daily `sync`.
  - **Went out of stock** → tag `out-of-stock` (stays active; badge + waitlist still work).
  - **Back in stock** (buffered qty > 0) → tag `back-in-stock`; reactivate **iff** we auto-drafted
    it (`auto-drafted` marker tag distinguishes our drafts from operator drafts); fire the
    back-in-stock waitlist via the existing `notifyBackInStockWaitlist`.
  - **Sold out AND gone from the feed > 7 days** → draft + `auto-drafted` marker (discontinued).
  - Availability uses the daily sync's `stockBufferQty` threshold (qty ≤ 5 sold out), product-level.
  - `?dryRun=1` plans without writing.
- **Hardening:** a **feed-completeness guard** aborts with no writes when the fetched CSV covers
  < 80% of imported SKUs (a truncated feed can't mass-flip the catalog), and a **per-run write
  cap** (150, worst-first: OOS/draft before restock) updates the baseline **after each write**
  (not batched at the end) so a budget-killed run persists its progress and the next run resumes.
- **`src/lib/stock-reconcile.ts`** — pure, fully unit-tested planning core; all I/O lives in the route.
- DB helpers `getStockBaseline` / `updateStockBaselineQty`; Shopify `getShopifyStockState`;
  `STOCK_TAG_AUTODRAFTED` constant; `notifyBackInStockWaitlist` now exported.

## [0.5.53.122] - 2026-06-20

### Added (Draft TTL cron — auto-reject stale new_product drafts)
- **`GET /api/cron/draft-ttl`** (daily 10:00 UTC, `vercel.json`) — auto-rejects still-unapproved
  `new_product` drafts older than 7 days. A "new product" post is no longer new after a week, and
  content generation outpaces publishing, so the draft backlog can never drain — this caps it.
- **`expireStaleNewProductDrafts(maxAgeDays=7)`** (`database.ts`) — `UPDATE` to `status='rejected'`,
  `reviewed_by='auto-ttl'`, `review_notes='Auto-expiré: new_product >7j'`. Touches **only**
  `status='draft'` rows, so an approved/queued draft is never affected. Returns rows expired.
  Bearer CRON_SECRET; records the run in `cron_runs` ("expired=N") via `trackCron`.
- Tests: `cron-draft-ttl` — route (auth, success "expired=N", error path) + the TTL `UPDATE`
  SQL (rejects only stale unapproved new_product, leaves fresh/other-type/approved, idempotent).

## [0.5.53.121] - 2026-06-20

### Fixed (Social captions — strip LLM scaffolding)
- **`stripScaffold()` in `/api/social/content/generate`** — defensive cleanup of the model's
  raw caption output before it is persisted to a draft. The prompt asks Claude to "return only
  the post", but LLMs occasionally prepend conversational scaffolding ("Here's a Facebook post
  for your product:"), a markdown `---` rule, or wrap lines in `**bold**`. Relying on the prompt
  alone let a single disobedient generation get saved verbatim and queued for publishing (seen on
  the furnish/EN caption of content 526). `generatePostText` now runs `stripScaffold` instead of
  a bare `.trim()` — removes the preamble variants, leading `---` rules, markdown bold, and
  collapses triple newlines. Applied to both FR and EN. Unit tests cover dirty→clean,
  preamble variants, and clean→unchanged.

## [0.5.53.120] - 2026-06-20

### Added (Blog drafts cleanup script)
- **`scripts/clean-blog-articles.mjs`** — tidies unpublished blog drafts on both blogs
  (FR `90302349417`, EN `91161428073`). Two surgical edits per article: removes the in-body
  duplicate `<h1>` + `<p class="post-meta">` byline (the theme already renders `article.title`
  as the page H1, so the body `<h1>` was a second H1), and adds `summary_html` (first prose
  paragraph, ~155 chars, word-boundary truncation) when missing. **Unsplash credit captions
  are deliberately preserved** — they are the license-required attribution, not body text.
  Idempotent; dry-run by default, `--apply` to write; only touches unpublished articles.
- Applied to the live drafts: **16 of 23 articles updated** (7 were already clean), verified
  idempotent (re-run reports 0 changes). Originals backed up before write.

## [0.5.53.119] - 2026-06-20

### Added (PDP SEO — BreadcrumbList)
- **`shopify-theme/snippets/agentic-structured-data.liquid`** now emits a second JSON-LD
  block: a **`BreadcrumbList`** (Accueil › Collection › Produit). Falls back to
  `product.collections.first` when the `collection` global is nil (direct `/products/` URL)
  and drops the middle node entirely if the product is in no collection. All values escaped
  via `| json`; absolute URLs via `request.origin`. Closes the only structured-data gap found
  in the PDP SEO audit (the `Product`/`Offer`/`FAQPage`/`AggregateRating` schema was already
  present; `AggregateRating` is correctly gated on Judge.me reviews ≥ 1).
- Mirrors the edit already applied to the live theme (`160213696617`) so the next theme
  deploy doesn't revert it. Verified rendering on a live PDP (3-level breadcrumb, valid JSON).

## [0.5.53.118] - 2026-06-20

### Added (Storefront "M'avertir" back-in-stock form)
- **Waitlist signup form in the live theme** (`sections/main-product.liquid`, theme `160213696617`).
  Rendered `{%- unless product.available -%}` right under the buy buttons: an email field + "M'avertir"
  button that POSTs `{ email, sku, shopify_product_id }` to the back-in-stock API. Closes the gap from
  the #243 back-in-stock feature, whose backend (`/api/waitlist`, Klaviyo double opt-in, restock trigger)
  shipped with **no storefront entry point** — customers had no way to subscribe.
- **Cross-origin fix:** the form POSTs to the absolute app URL `https://aosom-sync.vercel.app/api/waitlist`
  (not a relative path) — the storefront (`ameublodirect.ca` / `furnishdirect.ca`) and the API are different
  origins, and `/api/waitlist`'s CORS allow-list authorizes those storefront origins.
- This is a Shopify theme asset (not bundled by the app build). The pre-change live asset is checkpointed
  at `shopify-theme/backups/main-product.liquid.PRE-waitlist.bak`; the deployed version is recorded at
  `shopify-theme/sections/main-product.liquid`. Verified live: form present, CORS preflight + validation
  pass cross-origin (no test signup created).

## [0.5.53.117] - 2026-06-20

### Added (In-app help guide)
- **New `/help` page** (`src/app/(dashboard)/help/page.tsx`) — « Guide d’utilisation — Aosom Sync ».
  A tutorial with one accordion section per dashboard page (10 total), ordered by daily
  usage importance (Dashboard → Drafts → Social → Import → Catalogue → Collections → Vidéos →
  Demand Gen → Settings → Sync History). Each section gives the page's role in one sentence,
  a 3-step typical flow, and usage tips. Server component (native `<details>` accordion, no
  client JS), navy/gold accents over the dashboard's dark panels, DM Sans via `next/font`.
- **Sidebar** (`sidebar.tsx`) — added the « Aide » nav item linking to `/help` (admin role;
  not surfaced for the Meta-reviewer role).


### Added (Price-audit cron-run tracking)
- **`/api/health/price-audit` now records to `cron_runs`** (`route.ts`) via `trackCron`, like the
  other 9 crons. Previously it only wrote `settings.price_audit_result`, so it was invisible to the
  dashboard cron-health view with no run/outcome trail. Each run logs a one-line `detail`:
  `corrected=N failed=M deferred=K violations=V` on success, or the thrown message on error.
  Recording is best-effort (a `cron_runs` write failure can't fail the audit or mask a real error).
- Tests: `cron-price-audit` (success detail format, error detail, auth gate) against the real
  `cron-tracking` path.

## [0.5.53.115] - 2026-06-20

### Fixed (feed titles — strip imperial dimension suffixes)
- **`stripImperialDimensions()` (`feeds/source.ts`)** — removes the trailing English/imperial
  size suffix that Aosom variant "size" options leak into the FR feed titles, e.g.
  `… - Gris / 15.7" W x 11.8" D x 19.3" H`, `… / 42.1" x 24.6" x 17.3"`, an adjustable range
  `43.75"-46.75" H`, or a width-only `47"`. Applied to the composed title in
  `shopifyToFeedItems` **before** truncation, so it cleans every channel feed (Google, Bing,
  Reddit, Pinterest, Meta). Conservative: only the trailing run is stripped — a lone bare `50"`
  or a fraction like `1/2"` inside a real product name is left intact, and no partial/broken
  residue is left behind. Validated against all 999 live Google-feed titles: 450 cleaned,
  0 emptied, 0 broken.
- Tests: new `stripImperialDimensions` unit cases (multi-axis, W/D/H letters, ranges,
  width-only, unicode `×`, and conservative no-strip cases) + a `shopifyToFeedItems`
  integration case.

## [0.5.53.114] - 2026-06-20

### Added (Ops tooling)
- **`scripts/sync-shopify-handles.mjs`** — one-shot maintenance script that resyncs
  `products.shopify_handle` (Turso) from the live Shopify product handles. Brand-cleanup
  renames on Shopify (stripping `-outsunny-`/`-aosom-` tokens) had left the DB column stale, so
  URLs built from it relied on a 301 redirect hop. Fetches every live handle via GraphQL
  (250/page), diffs against the DB, and `UPDATE`s the stale rows. Dry-run by default (writes a
  checkpoint), `--apply` replays the reviewed checkpoint with a drift guard
  (`WHERE shopify_handle = <old>`). Read-only against Shopify; the only write is to the DB.
  First run reconciled 458/638 stale handles.

## [0.5.53.113] - 2026-06-20

### Fixed (Theme-ID constants — live/preview role swap)
- **`scripts/_shopify-lib.mjs` now exports `LIVE_THEME_ID` (`160213696617`) and
  `BACKUP_THEME_ID` (`160059195497`)** as the single source of truth for theme roles.
  Verified via `GET /admin/api/2025-01/themes.json`: the published (`role:main`) theme is now
  `160213696617` "Copie de Copie de Trade v2"; the former live `160059195497` "Copie de Trade v2"
  is `unpublished`. The two themes swapped roles when the preview was published
  (see `publish-preview-live.mjs`), but the scripts still hard-coded the pre-swap IDs.
- **All theme guard-rails now reference `LIVE_THEME_ID`** instead of the stale literal
  `160059195497`. The `if (THEME === …) throw "refusing to run against the LIVE theme"` guards
  (and the `const LIVE` / `PREVIEW === LIVE` checks) previously protected the now-unpublished
  theme while leaving the real live theme (`160213696617`) writable. Every preview `apply-*`
  script now correctly aborts when pointed at the live theme.
- Added guards to two previously unguarded scripts that targeted the now-live theme
  (`apply-out-of-stock-badge.mjs`, `apply-seo-metafields.mjs`). Pointed `verify-og-live.mjs`
  and the `apply-*-live` scripts' `LIVE` constant at the real live theme.
  `getAsset`/`putAsset` default to `BACKUP_THEME_ID` (non-live; same value as the old default).

## [0.5.53.112] - 2026-06-20

### Changed (Homepage redesign — premium hero + bento categories)
- **Theme-only change** deployed to the LIVE Shopify theme (`160213696617`) via the Asset API;
  no Next.js app/runtime code changed. Source versioned under `shopify-theme/` for review.
- **New `assets/lc-home.css`** extracts the homepage CSS out of the inline `custom-liquid` JSON
  blobs into a single asset with design tokens (`--lc-navy`, `--lc-gold`, `--lc-ease`, `--lc-dur`),
  so colours/easing/duration are no longer duplicated ~15× inline.
- **Hero (`lc_hero`)** — dedicated Ken Burns background layer (scale 1.0→1.08 over 20s), kicker
  (`MOBILIER · EXTÉRIEUR · JARDIN`), staggered text reveal (badge→H1→sub→CTA), navy gradient
  overlay replacing the flat black one, larger/tighter H1. Explicit white H1 (Dawn's base `h1`
  colour otherwise wins). FR/EN preserved.
- **Categories (`cat_tiles`)** — asymmetric bento grid (large "Meubles & déco" 2×2 + 5 secondary),
  image-zoom-in-fixed-frame hover, bottom→top gradient, animated label + "Magasiner →" CTA + copper
  accent line. 2-col on mobile with the large tile full-width.
- **Scroll reveal** — `assets/lc-home.js` (IntersectionObserver, respects `prefers-reduced-motion`,
  no-JS `<noscript>` fallback so sections never stay hidden) fades in `lc_story1/2`, `cat_tiles`,
  `why_us` as they enter the viewport.
- **Unified motion language** — single easing `cubic-bezier(0.25,0.46,0.45,0.94)` + `0.35s` duration
  across buttons and cards; full `prefers-reduced-motion` guard.
- **LCP** — homepage-scoped `<link rel="preload">` of `lc-hero.jpg` added to `layout/theme.liquid`.
- Deploy/rollback via `scripts/apply-homepage-redesign.mjs` (dry-run by default, `--apply` pushes
  and backs up `index.json` + `theme.liquid` to `shopify-theme/backups/`).

## [0.5.53.111] - 2026-06-20

### Changed (Price-floor audit → auto-correction)
- **`/api/health/price-audit` now corrects, not just alerts** (`price-audit.ts`, `route.ts`).
  The daily 09:30 UTC cron still detects Shopify variants priced below the Aosom floor, but now
  immediately pushes the corrected floor price back to Shopify (`updateShopifyVariantPrice`) and
  logs each fix to `price_history` with `change_type='floor_correction'` (`applied_to_shopify=1`
  on success, `0` on a failed push / unmatched variant — kept as an audit trail).
- **Per-run safety cap** — corrections are pushed worst-gap first, capped at
  `MAX_CORRECTIONS_PER_RUN` (200) so a large backlog (first run after deploy, or a sync
  regression) can't exhaust the 300s cron budget; the overflow is reported as `deferred` and
  drained by the next daily run. The corrected price reuses `targetSellPrice`, so it can never
  push `$0`/`NaN`/below-floor; recording is best-effort (a successful push is never downgraded to
  failed by a history-write error).
- **Dashboard "Alertes" panel** (`alerts-panel.tsx`) — green card for auto-corrected variants
  (Shopify price → floor), red card for failed corrections (need manual attention), amber for
  deferred. Legacy pre-deploy summaries still raise a below-floor alert via a fallback.
- **`getRecentPriceChanges` excludes `floor_correction`** (`database.ts`) so audit auto-corrections
  (shown on the dedicated floor card) don't crowd real feed-driven price changes out of the
  sync-history feed.
- Tests: `price-audit` (correction success/failure/missing-variant, best-effort recording,
  per-run cap worst-first, persisted-summary shape) and `dashboard-db` (settings → priceFloor
  contract incl. legacy fallback, recent-changes floor_correction exclusion).

## [0.5.53.110] - 2026-06-19

### Added (Back-in-stock waitlist — storefront "notify me", CASL double opt-in)
- **`back_in_stock_waitlist` table** (`database.ts`) — one row per `(email, sku)` with
  `confirmed` / `confirm_token` / `token_expires_at` (double opt-in) + `notified_at`, plus
  `idx_waitlist_sku_pending`. Helpers: `upsertWaitlistEntry` (stores unconfirmed, re-arms on
  re-signup), `confirmWaitlist` (single-use token, 24h expiry), `getPendingWaitlist`
  (confirmed + un-notified only), `markWaitlistNotified`.
- **`POST /api/waitlist`** — public storefront signup (CORS allow-list, per-IP + 1/email/SKU/hr
  rate limits, email + SKU validation, SKU must exist). Stores unconfirmed and sends a Klaviyo
  **"Back In Stock Confirmation"** event with a confirm link. **`GET /api/waitlist/confirm`**
  flips the row to confirmed and redirects to the product page. Both allow-listed in `proxy.ts`.
- **Restock trigger (`job1-sync.ts`)** — `detectChanges` collects SKUs that restock `0 → >5`
  units; `notifyBackInStockWaitlist` fires a Klaviyo **"Back In Stock"** event
  (`sku, title_fr, price, product_url, image_url`) to each confirmed, un-notified subscriber and
  stamps `notified_at` per-recipient (crash-safe, no double-send). Wired into **both** `runSync`
  (manual trigger) and `runSyncInit` (the daily cron path). No-ops when Klaviyo is unconfigured.
- Tests: `waitlist-route`, `waitlist-confirm-route`, `waitlist-db` (10 cases).

## [0.5.53.109] - 2026-06-19

### Added (out-of-stock "Populaire" badge — preview theme)
- **`scripts/apply-out-of-stock-badge.mjs`** — one-off Shopify Asset API edit for
  the preview theme (160213696617). On `sections/main-product.liquid`: inserts a
  `<div class="popular-badge">⭐ Article populaire — Revenez bientôt !</div>` after
  the product `<h1>`, gated on `product.tags contains 'out-of-stock'`, plus the
  `.popular-badge` amber CSS in the existing `{%- style -%}` block. On
  `snippets/card-product.liquid`: a `⭐ Populaire` badge in both `card__badge`
  blocks gated on `card_product.tags contains 'out-of-stock'`, plus
  `.popular-badge-card` amber CSS via a `{% style %}` block (loads on collection
  pages). Dry-run by default; `--apply` writes; idempotent; verify retries past
  the Asset API's read-after-write lag. Applied to the preview theme. Run under
  x64 node — see CLAUDE.md "Windows ARM64".

## [0.5.53.108] - 2026-06-19

### Added (stock-state tags: out-of-stock / back-in-stock)
- **`src/lib/diff-engine.ts`** — `applyStockTags(tags, inStock)` + `productInStock(variants)`:
  product-level stock-state tags driven off the BUFFERED availability. A product is in stock when
  ANY variant buffers > 0 → `back-in-stock`; all buffer to 0 → `out-of-stock` (mutually exclusive
  pair, other tags preserved, case-insensitive de-dup). `diffProduct` emits a `tags` change only when
  the resulting set differs from Shopify's current tags (fires on the >0↔0 transition; no churn).
- **`src/jobs/job1-sync.ts`** — `applyToShopify` recomputes the tag set and pushes it via
  `updateShopifyProduct` (now accepts `tags`); logs `stock tags: <product> → back-in-stock|out-of-stock`.
- **`src/lib/shopify-client.ts`** — product fetch now includes `tags` (comma-split onto
  `ShopifyExistingProduct.tags`); `ChangeType` gains `"tags"`.
- **`scripts/backfill-inventory.mjs`** — product-level tag pass sets each product's current stock-state
  tag; conservative (skips products with no `products`-table qty). Same dry-run / `--apply` gate.
- Tests: `applyStockTags` pair behavior + case-insensitive de-dup, `computeDiffs` tag transitions.

## [0.5.53.107] - 2026-06-19

### Fixed (Oversell stop-gap — tag qty=0 products)
- **`scripts/fix-zero-stock.mjs`** — one-shot: tag the imported products whose Aosom
  stock is qty=0 with `out-of-stock`, so they're flagged while inventory tracking is
  still off (dropship `inventory_management: null` → they stay orderable despite zero
  supplier stock). Stop-gap until the inventory-tracking + stock-buffer feature lands.
  GETs current tags and **appends** `out-of-stock` to the merged set — a plain
  `PUT { tags: "out-of-stock" }` would WIPE all existing tags (Shopify replaces the
  field wholesale), so the read-merge-write is mandatory. Status left untouched (Active
  stays Active — no draft/archive). Dry-run by default; `--apply` writes; backs up
  original tags to `data/shopify-backup/` (gitignored) first; 2 req/s throttle;
  idempotent (skips already-tagged). Applied to prod: 16 tagged, 0 failed, 1 skipped
  (product 7752227815529 returned 404 — deleted from Shopify since the catalog snapshot).
  Run under x64 node (see CLAUDE.md).

## [0.5.53.106] - 2026-06-19

### Added (Shopify inventory tracking + stock safety buffer)
- **`src/lib/shopify-client.ts`** — three inventory functions: `getPrimaryLocationId()`
  (`GET /locations.json`, cached), `enableVariantTracking(inventoryItemId)`
  (`PUT /inventory_items/{id}.json {tracked:true}` — the supported path on API 2025-01,
  where writing `variant.inventory_management` is deprecated), and
  `setInventoryLevel(inventoryItemId, locationId, available)` (`POST /inventory_levels/set.json`,
  with a `connect.json` fallback on the not-stocked 422). `fetchAllShopifyProducts` now maps
  `inventory_item_id` onto each variant (`ShopifyExistingVariant.inventoryItemId`).
- **`src/lib/diff-engine.ts`** — reactivated the variant stock diff (disabled since dropship
  went untracked). New exported `stockBufferQty(qty)`: **`qty <= 5 → 0` (épuisé), else `qty - 3`**.
  Emits a `stock` change only when the buffered qty differs from Shopify's current available
  (no no-op churn). `summarizeDiffs` counts `stockChanges` again.
- **`src/jobs/job1-sync.ts`** — `applyToShopify` pushes buffered stock on `update` diffs:
  `enableVariantTracking` then `setInventoryLevel(inventory_item_id, locationId, safeQty)`,
  logging `stock buffer applied: aosom=X → shopify=Y`.
- **`scripts/backfill-inventory.mjs`** — one-time migration for the existing catalogue:
  per variant, enable tracking + set the buffered level (qty from the `products` table).
  Dry-run by default (`--apply` to write, `--limit N`), 2 req/s throttle, pre-migration
  backup to `data/shopify-backup/`, idempotent. Logs `SKU X : aosom=Y → shopify=Z`.
- Tests: `stockBufferQty` boundary (5→0, 6→3) + diff/no-diff stock behavior.

⚠️ **Activation is gated.** The current `SHOPIFY_ACCESS_TOKEN` lacks `read_locations` /
`read_inventory` / `write_inventory` — add those scopes before any live push. Enabling
tracking with `inventory_policy=deny` (all 1126 variants today) makes a variant at
available=0 **unbuyable**; measure how many `products.qty <= 5` before the backfill. Run the
backfill (`--apply`) only after scopes are confirmed + a checkpoint. Daily sync stock-push
should be enabled only after the backfill, so the first run doesn't flood the Phase-2 queue.
## [0.5.53.105] - 2026-06-19

### Fixed (meta-ads-dpa-create — make `--apply` actually work against Graph v18)
- **`scripts/meta-ads-dpa-create.mjs`** — the v0.5.53.104 `--apply` path was untested and failed
  on live Graph API. Fixed against the real account config (discovered via read-only probes of
  working ad sets):
  - **Objective** `PRODUCT_CATALOG_SALES` → **`OUTCOME_SALES`** (legacy objective is rejected
    `(#100)` on v18) + `is_adset_budget_sharing_enabled: false` (required when budget is on the ad set).
  - **Pixel**: the ad set's `promoted_object` needs the **ad-account conversion pixel**, which is
    NOT the storefront `NEXT_PUBLIC_META_PIXEL_ID` — a wrong pixel fails with a generic `(#2)`.
    Resolved via `--pixel-id` / `META_ADS_PIXEL_ID`.
  - **Ad set**: `destination_type: "WEBSITE"`; dropped `product_catalog_id` from `promoted_object`
    (unsupported for the resolved objective); **Facebook-only placements** (`publisher_platforms:
    ["facebook"]`) since the account has no ads-linked Instagram account (an all-placements ad set
    forces an IG actor it can't supply).
  - **Resume flags** `--product-set-id` / `--campaign-id` / `--adset-id` to continue after a
    mid-chain failure instead of orphaning fresh PAUSED objects (Meta rejects a duplicate
    product-set filter `(#10803)`).
- Verified end-to-end: both campaigns created (all PAUSED, $3/day) — see "Été 2026" in
  `docs/META-ADS-SETUP.md`.

## [0.5.53.104] - 2026-06-19

### Added (Meta DPA campaign builder — summer + best-sellers)
- **`scripts/meta-ads-dpa-create.mjs`** — builds a full Dynamic Product Ads (PRODUCT_CATALOG_AD)
  object chain from the catalog: product_set → campaign → ad set → ad creative → ad, **all
  created PAUSED** (nothing spends until activated in Ads Manager after review). Two campaigns:
  - `--campaign bestsellers` — top movers by the catalog's canonical 14-day velocity
    (`SUM(old_qty - new_qty)` over `price_history` `change_type='stock_change'`, restocks
    excluded — same definition as the `best_sellers` catalog sort), in-stock + live only.
  - `--campaign summer` — in-stock, live `product_type LIKE 'Patio & Garden%'` (the catalog's
    seasonal taxonomy), ranked by the same velocity.
  - Product set uses `{retailer_id:{is_any:[…SKUs]}}` — retailer_id == our variant SKU (catalog feed).
  - DRY-RUN by default (prints selected SKUs + every payload, zero network, DB untouched);
    `--apply` creates; `--limit N` / `--daily-budget` / `--ad-account` flags. Created ids are
    logged to `docs/META-ADS-SETUP.md` ("Été 2026" section). Meta OAuth error **#190** stops the
    run with a token-rotation advisory (never spends). Distinct from `meta-ads-create.mjs`
    (which attaches a creative+ad to the existing FR/EN retargeting campaigns).

## [0.5.53.103] - 2026-06-18

### Added (`--repoll-errors` recovery mode for Meta advideos)
- **`scripts/upload-meta-advideos.mjs`** — new `--repoll-errors` mode recovers rows stuck in
  `meta_status='error'` whose advideos upload actually succeeded (`meta_video_id` is set) but
  whose ready-poll failed mid-batch — e.g. Meta `(#4) Application request limit reached` after
  ~70 uploads. It selects `WHERE meta_status='error' AND meta_video_id IS NOT NULL`, re-polls
  each existing video id (`GET /{id}?fields=status` until ready/error), and updates only
  `meta_status` — **never re-uploads**, so it can't create duplicate videos in the ad library.
  Dry-run by default (lists candidates, DB untouched); `--apply` writes; `--limit N` caps the
  batch. Exits non-zero if any row is still in error. Run under x64 node (see CLAUDE.md).
  Context: the v0.5.53.96 `--apply` run landed 70/87 ready and left 17 in error (SKUs
  84C-226CG, 84H-209V00CG, D51-277V01) when the Graph app quota tripped during polling.

## [0.5.53.102] - 2026-06-18

### Fixed (Brand sanitization — product URL handles, round 2)
- **`scripts/fix-shopify-handles-2.mjs`** — de-brand the 117 Shopify product handles
  that still embedded a supplier brand (`outsunny` ×113, `qaba` ×4 distinct — Google
  feed audit found 160 `<link>` incl. variant dupes, 117 distinct products). Follow-up to
  `fix-shopify-handles.mjs` (PR #208, which only stripped `aosom`). Strips the dash-anchored
  brand token, renames via `PUT /products/{id}`, and **explicitly creates a 301**
  (`POST /redirects.json`) per rename — the REST API does NOT auto-redirect (verified live;
  the brief's auto-301 assumption was wrong), so without this the old indexed URLs would 404.
  Dry-run by default; `--apply` writes. Backs up all originals to `data/shopify-backup/`
  (gitignored) before any write; 2 req/s throttle + 429 backoff; idempotent (re-run skips
  renamed handles, existing 301 → 422). Applied to prod: 117 renamed, 0 failed, 0 redirect
  failures; re-scan 0 branded handles, 301→200 verified. Run under x64 node (see CLAUDE.md).

## [0.5.53.101] - 2026-06-18

### Added (Demand Gen videos dashboard)
- **`src/app/(dashboard)/demand-gen-videos/`** — read-only dashboard page listing
  the `video_demand_gen` assets (87 rows): SKU, FR title, ratio, duration, size,
  Meta/YouTube upload badges (green when `meta_video_id` / `youtube_video_id` is
  set), and a ▶ link to the public blob. Filterable by ratio and SKU, with
  total / Meta `X/87` / YouTube `X/87` counters.
- **`getDemandGenAssets()`** in `database.ts` and **`GET /api/demand-gen-videos`**
  (auth-gated, https-only blob URLs) back the page. Uploads remain script-driven
  (`upload-meta-advideos.mjs`, `upload-youtube.mjs`) — this view is read-only.
- Sidebar nav entry "Demand Gen" (hidden from the reviewer role).

## [0.5.53.100] - 2026-06-18

### Changed (comment cleanup — retire stale social-scheduled references)
- **`src/app/api/social/route.ts`**, **`src/jobs/job1-sync.ts`**, **`src/lib/database.ts`** —
  updated 3 stale code comments that referenced the removed `social-scheduled` cron as if it
  still ran. The `cron_runs` retention notes cited "social-scheduled alone = 96/day"; that cron
  was deleted in v0.5.53.97, so the notes now point at the live high-frequency crons (publisher
  hourly, csv-precache 4x/day). No behavior change.

## [0.5.53.99] - 2026-06-18

### Fixed (approveDraft auto-schedule → publication_queue; remove dead social-scheduled code)
- **`src/app/(dashboard)/drafts/actions.ts`** — `approveDraft()` auto-scheduled `content_template`
  drafts by writing `facebook_drafts.status='scheduled'` onto the M/W/F grid, drained by the
  `social-scheduled` cron. That cron was retired in v0.5.53.93, so those rows would never publish.
  It now enqueues into `publication_queue` (one item per active brand via `draftToQueueItems`) on
  the next free `publication_schedule` slot — same path as `/api/social {action:"approve"}` —
  leaving the draft `approved`. Slot collisions retry past the taken slot (`QueueSlotTakenError`).
  Behavior note: auto-scheduling now respects `publication_schedule.enabled`; if disabled, the
  draft stays `approved` and unscheduled (was always M/W/F before).

### Removed (dead `social-scheduled` path)
- **`src/app/api/cron/social-scheduled/route.ts`** — deleted. The route was already out of
  `vercel.json` (v0.5.53.93) and was the only caller of `processScheduledDrafts()`.
- **`processScheduledDrafts()` in `src/jobs/job4-social.ts`** — deleted, plus its now-orphaned
  `getFacebookDrafts` / `claimFacebookDraft` / `updateFacebookDraft` imports.
- **`tests/scheduled-posts.test.ts`** — deleted (covered the removed function + route).
- `draft-scheduler.ts` is **kept**: `isSqliteUtc` (validates queue slots in `addToQueue`) and
  `nextFreeSlot` (`/api/queue/add`) are still live.

### Tests / docs
- **`tests/approve-draft-queue.test.ts`** — 6 cases: content_template enqueue, bilingual earliest
  slot, schedule-disabled no-op, non-content_template skip, `QueueSlotTakenError` retry, best-effort
  swallow on enqueue failure.
- Updated the CLAUDE.md publication-scheduling section and a stale `social/page.tsx` comment.

## [0.5.53.98] - 2026-06-18

### Fixed (enqueue orphaned approved drafts into publication_queue)
- **`scripts/fix-orphan-drafts.mjs`** — one-off backfill for 6 approved
  `facebook_drafts` (ids 345, 332, 324, 287, 282, 281) that predated the queue
  cutover and were never enqueued, so neither cron path would ever publish them.
  Replays the `/api/social` `approve` path exactly — reuses `draftToQueueItems`,
  `getNextAvailableSlot`, and `addToQueue` rather than reimplementing scheduling
  or payload logic, so it can't drift from production behavior. Enqueues
  platform-correct, publishable items (`caption` + `brand`) onto the next free
  `publication_schedule` slots, with per-platform occupancy accumulated in-memory
  so each item lands on a distinct slot. Dry-run by default; `--apply` writes.
  Idempotent — skips any `(content_id, platform)` already in the queue. Applied to
  production: 11 items enqueued (6 ameublo `both` + 5 furnish `facebook`), 0
  approved orphans remain. Run under x64 node — see CLAUDE.md "Windows ARM64".

## [0.5.53.96] - 2026-06-18

### Changed (publisher cron run summary in cron_runs.detail)
- **`src/lib/cron-tracking.ts`** — `trackCron` now takes an optional `summarize(result)`
  callback that records a one-line `detail` on success, so the dashboard "Résumé du jour"
  shows what a run did, not just that it ran. Backward-compatible: all 9 existing 2-arg
  callers are unchanged. The summarizer runs after `fn` resolves and is best-effort — a
  throw inside it is swallowed (detail dropped), never turning a run whose work already
  succeeded into a failure (same posture as `safeRecord`'s write failures).
- **`src/app/api/cron/publisher/route.ts`** — passes a summarizer that records
  `"X due, Y published, Z failed"` (due = items the run saw this hour, handled + deferred
  past the time budget). Previously the publisher's `cron_runs.detail` was always empty, so
  hourly runs were indistinguishable on the dashboard whether they published 0 or 5 posts.
- Tests: `tests/cron-tracking.test.ts` adds coverage for the success-detail path and the
  summarizer-throw safety net.

## [0.5.53.95] - 2026-06-18

### Fixed (Typecheck — demand-gen test)
- **`tests/load-demand-gen-db.test.ts`** — `buildRows(...).find(...)` returns `T | undefined`,
  so accessing `.title_fr` / `.shopify_product_id` tripped `TS18048 'r' is possibly undefined`
  under `tsc --noEmit` (the project's typecheck was red on `main`). Added an `if (!r) throw`
  guard that narrows the type and fails the test clearly if the expected `01-0415` row ever
  goes missing, instead of silencing it with a non-null assertion.

## [0.5.53.94] - 2026-06-18

### Fixed (Brand sanitization — EN title metafields)
- **`scripts/fix-title-en.mjs`** — one-off de-brand of the 6 `custom.title_en`
  metafields that still opened with the supplier brand `Outsunny ` (all other EN
  titles were already clean — full-catalog audit: 638 products scanned, 6 offenders,
  0 HOMCOM/Aosom/Qaba). Strips a leading `Outsunny ` (case-insensitive) and `PUT`s
  the cleaned value back via the Admin API, preserving the metafield `type`. Dry-run
  by default; `--apply` writes. Idempotent (re-run is a no-op) and guards against
  emptying a title. Applied to production: all 6 fixed, re-scan confirms 638/638
  EN titles brand-free. Run under x64 node — see CLAUDE.md "Windows ARM64".

## [0.5.53.93] - 2026-06-18

### Changed (retire the `social-scheduled` cron; unify scheduling on `publication_queue`)
- **`vercel.json`** — removed the `/api/cron/social-scheduled` cron (was `0,15,30,45 * * * *`,
  96 runs/day). The `facebook_drafts.status='scheduled'` queue it drained is empty, so it ran
  to nothing every 15 minutes.
- **`src/app/api/social/route.ts`** — `{action:"schedule"}` no longer writes a `scheduled`
  facebook_draft. It now enqueues the draft into `publication_queue` at the operator-chosen
  time (one item per active brand via `draftToQueueItems`), leaving the draft `approved` —
  the same path as `approve`, published by `/api/cron/publisher`. With the legacy cron gone, a
  `scheduled` row would never publish, so writing one would have been a silent no-op.
- **`src/app/api/social/drafts/[id]/schedule/route.ts`** — same redirect for the REST schedule
  endpoint used by the `/drafts` page. POST cancels the draft's existing pending queue rows
  first (re-schedule moves the post, no duplicate), then enqueues at the chosen slot; DELETE
  cancels the pending rows and reverts the draft to `draft`. A slot already taken on a platform
  (`QueueSlotTakenError`) skips that brand rather than shifting the chosen time.
- **`src/lib/database.ts`** — new `cancelPendingQueueItems(contentType, contentId)`: flips a
  content item's still-`pending` queue rows to `cancelled` (freeing their slots), leaving
  `publishing`/`published` rows untouched. Backs re-schedule and unschedule.
- **`src/app/(dashboard)/drafts/drafts-client.tsx`** — schedule helper copy updated: posts now
  enter the publication queue and fire at the chosen time (hourly publisher), not the removed
  15-minute cron.
- **Tests** — `tests/social-schedule-queue.test.ts` and `tests/drafts-schedule-route.test.ts`
  (12 cases): enqueue at the chosen slot, bilingual one-item-per-brand, `QueueSlotTakenError`
  skip, past/missing-time → 400, missing draft → 404, terminal draft → 409, DELETE cancels +
  reverts.

## [0.5.53.92] - 2026-06-18

### Added (YouTube uploader for Demand Gen)
- **`scripts/upload-youtube.mjs`** — uploads the 16:9 Demand Gen assets recorded in
  `video_demand_gen` to YouTube via Data API v3 (`videos.insert`, resumable), then writes
  `youtube_video_id` + `youtube_status` back into each row. Raw `fetch` (no googleapis SDK):
  OAuth2 `refresh_token` → access token, then resumable init → single-shot PUT. Source bytes
  come from `blob_url` (runs from any clone). `privacyStatus: unlisted`. Descriptions link to
  the real storefront product via its **handle**, resolved from the Shopify Admin API (the
  `shopify_product_id` column is a GID, which the storefront can't resolve). **DRY-RUN by
  default** (lists candidates, zero YouTube quota); `--apply` uploads, `--limit N` batches,
  `--force` re-uploads. Hard quota guard: refuses any run over the 10000-unit/day quota
  (~6 uploads/day at 1600 units each), escapable only by `--limit`. Idempotent — rows with a
  `youtube_video_id` are skipped. Run under x64 node (see CLAUDE.md).

## [0.5.53.91] - 2026-06-18

### Changed (Demand Gen overlay retouches)
- **`scripts/render-demand-gen.mjs`** — overlay redesign for the Demand Gen video assets:
  - Title moved to the TOP safe zone (y=15%) and **+25%** larger; benefit line is now a
    Gold pill (Navy text) at the BOTTOM safe zone (y=82%).
  - **Titles UPPERCASE** via `toLocaleUpperCase("fr-CA")` (FFmpeg `drawtext` has no
    `upper()` — it renders the literal token; fr-CA handles é→É, à→À, ç→Ç).
  - **Navy backing box** behind each title line (`box=1:boxcolor=0x1B2A4A@0.70:boxborderw=4|8`,
    i.e. 4px vertical / 8px horizontal padding; square corners — FFmpeg has no rounded box).
  - **Scrim** strengthened: Navy peak alpha 0.35→**0.50**, band height 18%→**25%**.
  - Title pipeline now `sanitizeTitle` (strip em/en dashes) + `truncate` to 35 chars + max 2
    lines; faux-bold via same-color outline; optional CLI SKU filter for canary re-renders.
  - Scrim color reuses the `NAVY` const instead of a duplicated `0x1B2A4A` literal.
- **`scripts/build-index.mjs`** — contact-sheet caption updated to describe the new overlay
  (titre MAJUSCULES +25%, fond Navy 70%, scrim Navy 50%).

### Added
- **`scripts/preview-server.mjs`** — tiny static server (`:8080`) for the Demand Gen contact
  sheet, used to visually validate canary re-renders before a full batch.

## [0.5.53.90] - 2026-06-18

### Added (Meta ad video upload — advideos file_url ingest)
- **`src/lib/meta-ads-client.ts`** — `uploadAdVideo(adAccountId, { fileUrl, name })` (POST
  `/act_<id>/advideos` via server-side `file_url` ingest — Meta fetches the public MP4
  itself), `getAdVideoStatus(videoId)` (GET `/{videoId}?fields=status`, normalized to
  `ready`/`processing`/`error`), and `pollAdVideoReady(videoId, { timeoutMs=300_000, intervalMs=5_000 })`
  (polls until ready, throws on Meta error or timeout). Fills the `video_demand_gen.meta_video_id`
  pipeline.
- **`scripts/upload-meta-advideos.mjs`** — pushes rendered Demand Gen videos into the Meta ad
  library and records the result. Selects `video_demand_gen WHERE meta_video_id IS NULL`, uploads
  each `blob_url` → polls status → `UPDATE meta_video_id + meta_status`. Dry-run by default
  (lists candidates, no network mutation, DB untouched); `--apply` to execute; `--limit N` /
  `--ad-account act_…` flags. Throttled to ≤2 Graph req/s. Idempotent (recorded rows skipped;
  upload failure leaves `meta_video_id` NULL for retry). `advideos` only ingests — it never
  spends. Run under x64 node (see CLAUDE.md). Verified dry-run: 87 pending assets.

## [0.5.53.89] - 2026-06-18

### Docs (Meta token rotation runbook)
- **`docs/META-TOKEN-ROTATION.md`** — step-by-step to replace the short-lived USER
  `META_ACCESS_TOKEN` (issued 2026-06-07, ~60-day lifetime) with a non-expiring
  **System User** token: creation steps, required scopes (`ads_read`, `ads_management`,
  `business_management`, `catalog_management`), where to update (`.env.local` + Vercel
  Production + Preview, with redeploy note), and a `debug_token` verification command.
  ⏰ Rotate **before 2026-08-06** (hard data-access cutoff 2026-09-07).

## [0.5.53.88] - 2026-06-18

### Added (Demand Gen video URL persistence)
- **`src/lib/database.ts`** — new `video_demand_gen` table in `initSchema`: durable index
  of the rendered+uploaded Demand Gen assets, one row per `(sku, ratio, duration_sec)`.
  Holds the Vercel Blob source URL plus reserved `meta_video_id` / `youtube_video_id` +
  `*_status` columns for the downstream ad-push jobs (Meta `advideos` `file_url` ingest,
  YouTube upload for Google Demand Gen).
- **`scripts/load-demand-gen-db.mjs`** — reads `out/demand-gen-manifest.json`, upserts the
  87 assets into `video_demand_gen` (idempotent via `ON CONFLICT` — refreshes source fields,
  preserves downstream IDs), and emits `docs/demand-gen-urls.json`. Dry-run by default;
  `--apply` writes to Turso (run under x64 node — see CLAUDE.md "Windows ARM64").
- **`docs/demand-gen-urls.json`** — committed human-readable snapshot of the 87 blob URLs.

## [0.5.53.87] - 2026-06-18

### Fixed (Brand sanitization — URL handles)
- **`src/lib/content-generator.ts`** — added `stripSupplierBrands()`, a deterministic
  backstop that removes supplier brand tokens (Outsunny, HOMCOM, Aosom, Vinsetto, PawHut,
  Soozier, Qaba, ShopEZ, Wikinger, Portland, Aousthop) from a string. Applied to both
  `urlHandleFr` and `urlHandleEn` before `slugify()`, so a brand name the model echoes
  into a handle can no longer leak into product URLs (e.g. `/products/outsunny-...`). The
  system prompt already forbids brand names; this enforces it in code. Tests added in
  `tests/content-generator.test.ts` (case-folding, kebab-embedded brands, word-boundary guard).
  Also reuses this shared helper for the title safety net introduced in 0.5.53.86 (replacing
  that change's inline regex), so titles and handles strip brands through one code path.

## [0.5.53.86] - 2026-06-18

### Fixed (Supplier brand names in generated titles)
- **`src/lib/content-generator.ts`** — programmatic safety net after the Claude response:
  strip supplier brands (Outsunny, HOMCOM, Aosom, Vinsetto, PawHut, Soozier, Qaba,
  ShopEZ, Wikinger, Portland, Aousthop) from `titleFr`/`titleEn`. The model is instructed
  never to put the supplier brand in the title but sometimes does anyway; this enforces it
  deterministically. Runs before the length / meta-title / URL-handle derivation so those
  stay brand-free too. Adds 3 regression tests covering leading, mid-title, case-insensitive,
  and multiple-brand stripping (plus clean-title pass-through).

### Chore
- Synced `package.json` version to `VERSION` (drift from a prior bump that updated VERSION only).

## [0.5.53.85] - 2026-06-18

### Added (Meta token verification)
- **`scripts/verify-meta-token.mjs`** — read-only/dry-run check of `META_ACCESS_TOKEN` via
  Graph `debug_token`. Reports token **type** (`USER` vs `SYSTEM_USER`), `expires_at` +
  `data_access_expires_at` (with relative/expired hints), validity, and granted **scopes**
  (flags missing `ads_read`/`ads_management`). GET-only — never creates, edits, or rotates
  anything. Run under x64 node (see CLAUDE.md). Reference: `docs/META-ADS-SETUP.md` §2.

## [0.5.53.84] - 2026-06-17

### Added (Demand Gen video pipeline + uploader)
- **`scripts/render-demand-gen.mjs`** — FFmpeg renderer that turns real product MP4s into
  branded Demand Gen ad assets: trims each clip's clean window (skips burned-in EN title
  cards), scales/pads to 16:9 · 1:1 · 9:16 at 6s/15s/30s, overlays the FR product title +
  "Livraison gratuite au Canada" (DM Sans), and `delogo`s the supplier corner logo. Reads
  `src/*.mp4` → writes `out/demand-gen/{sku}/`. Produced 87 assets from 13 viable sources.
- **`scripts/build-manifest.mjs` / `scripts/build-index.mjs`** — build
  `out/demand-gen-manifest.json` (per-source trim/delogo/variant plan + audit notes) and a
  local preview contact sheet.
- **`scripts/upload-demand-gen.mjs`** — uploads the rendered assets to Vercel Blob (`put()`,
  public, `demand-gen/{sku}/{file}`) and records each `blob_url` back into the manifest.
  Dry-run by default; `--apply` to upload; 2 uploads/sec; idempotent (skips already-recorded
  assets; atomic re-read + merge of the manifest so a concurrent renderer's writes aren't
  clobbered); refuses a partially-rendered set unless `--force`.
- **`fonts/DMSans.ttf`** — brand font for the overlay.

### Changed
- **`.gitignore`** — ignore `src/*.mp4` (73MB of source product videos, re-fetchable via the
  manifest `source_url`) and `tmp_lines/` (FFmpeg drawtext scratch).

## [0.5.53.82] - 2026-06-17

### Changed (vitest skips agent worktree copies)
- **`vitest.config.ts`** — `test.exclude` now `[...configDefaults.exclude, '**/.claude/**', '**/out/**']`.
  Parallel agent sessions create full repo copies under `.claude/worktrees/`; without
  this, vitest discovered and ran their (stale) test files from the main clone. Spreads
  `configDefaults.exclude` so vitest's built-in ignores (node_modules, dist, …) are kept —
  a bare `exclude` would have overridden them and made vitest scan node_modules.

## [0.5.53.81] - 2026-06-17

### Added (debrand — product descriptions)
- **`scripts/fix-shopify-descriptions.mjs`** — one-off backfill that strips supplier brand
  names (Aosom, Outsunny, HOMCOM, Qaba, Soozier, Vinsetto, PawHut) from existing Shopify
  product `body_html`. Hybrid strategy: **mechanical strip** for the clean majority (brand
  word removed + spacing/punctuation repaired), **Claude rewrite** (`claude-sonnet-4-6`) for
  the minority where a plain strip would break grammar (brand after a preposition+punctuation,
  or brand at a sentence start). Dry-run by default; `--apply` performs the PUTs.
- Safety: dumps every original `body_html` to a timestamped `descriptions-backup-*.json`
  before the first write; refuses any cleaned body that still contains a brand, that came back
  truncated (`stop_reason: max_tokens`), or that lost >40% of its length; 2 req/s on Shopify
  with capped 429 backoff; idempotent (re-run only re-touches descriptions still carrying a brand).
- Scope at run time: 429/638 descriptions affected (400 mechanical + 29 Claude).
- **Supersedes the v0.5.53.80 `fix-shopify-descriptions.mjs`** (mechanical-only, 3 brands, no
  backup) — this version adds the original-`body_html` backup, truncation + length-loss guards,
  the Claude grammar-rewrite path, and 4 more brands (HOMCOM, Soozier, Vinsetto, PawHut). Neither
  version's `--apply` had been run, so no descriptions were touched by the replaced script.

## [0.5.53.80] - 2026-06-17

### Added (Shopify descriptions debrand tool — dry-run default)
- **`scripts/fix-shopify-descriptions.mjs`** — strips supplier brand tokens (Aosom, Outsunny,
  Qaba) from existing products' `body_html`, tidies the resulting spacing/punctuation/caps, then
  PUTs the cleaned description back to Shopify. Backfills the 429 live products that still carry a
  supplier name in their description (complements the generation-time content-generator fix in
  0.5.53.77 and the vendor debrand in 0.5.53.76 / 0.5.53.78).
- Dry-run by default (prints 5 before/after examples); `--apply` executes. Strict 2 req/sec,
  429 retry-after, and only writes products whose cleaned body actually changes.
- Cleanup also drops a leading preposition bound to the brand
  (`from/with/by/of/avec/de/du/des/par` + brand) so "cat tree from Aosom, rest" → "cat tree,
  rest" instead of leaving a dangling "from," (decided at the Mat checkpoint after dry-run).

## [0.5.53.79] - 2026-06-17

### Chore
- **`.gitignore`: add `.claude/` and `out/`.** `.claude/` keeps agent worktrees/scratch
  (e.g. `.claude/worktrees/` created by parallel sessions) out of commits; `out/` catches
  nested build-output dirs (root `/out/` was already ignored). Nothing under either path was
  tracked, so this untracks nothing.

## [0.5.53.78] - 2026-06-17

### Fixed (de-brand the import source — no supplier name on new products)
- **`createShopifyProduct` (`shopify-client.ts`) now sets the public `vendor` field to
  "Ameublo Direct"** instead of `merged.brand || "Aosom"`. New imports never surface the
  supplier name via the vendor field (feeds + analytics). The real supplier brand is still
  recorded internally in the `custom.brand_fr` metafield (unchanged — internal only).
- **`createBlogArticle` (`shopify-blog.ts`) default author byline "Aosom" → "Ameublo Direct"**
  — caught during review: any blog article created without an explicit author (e.g. the blog
  auto-publish cron) would otherwise show "Aosom" as the public byline.

## [0.5.53.77] - 2026-06-17

### Fixed (content generator — debrand)
- **`src/lib/content-generator.ts`** — stop the supplier brand from reaching generated content:
  the `[BRAND NAME]` placeholder now resolves to « Ameublo Direct » (was `product.brand`, the
  supplier name) in both the description and short description before Claude sees them; and the
  SYSTEM_PROMPT prohibition is broadened from the product title to **anywhere in the response**
  (full supplier list — Outsunny, HOMCOM, Aosom, … — unchanged).
- Note: `parsed.brand = product.brand` still records the supplier brand on the output object
  (tested behavior); debranding that field is a separate, follow-up decision.

## [0.5.53.76] - 2026-06-17

### Added (Shopify vendor debrand tool — dry-run default)
- **`scripts/fix-shopify-vendors.mjs`** — rewrites every Shopify product `vendor`
  to « Ameublo Direct » via the Admin API (`PUT /products/{id}.json`). Dry-run by
  default (prints the per-vendor count + a 10-item preview, no writes); `--apply`
  to execute. 2 req/s strict (≥500ms between calls), capped 429-retry/backoff,
  idempotent (skips products already conformant), logs `ancien vendor → "Ameublo Direct"`.
  Closes the supplier-name leak in the Shopify `vendor` field (analytics meta / feeds),
  complementing the JSON-LD `brand` which is already « Ameublo Direct ».
- Dry-run baseline (638 products): Aosom 606 · Qaba 29 · Soozier 2 · Outsunny 1 → all
  to « Ameublo Direct ». **`--apply` is gated on Mat's approval (not run by ship).**

## [0.5.53.75] - 2026-06-17

### Added (FAQ accordion visible sur les PDP — conforme Google Rich Results)
- **`shopify-theme/snippets/agentic-faq.liquid`** (nouveau) — accordéon FAQ **visible**
  (HTML5 `<details>/<summary>`, **zéro JS**, accessible : aria-labelledby, focus-visible)
  + FAQPage JSON-LD, générés depuis **une seule source** de 4 Q/R. Le balisage correspond
  donc exactement au contenu visible (exigence Google, sinon action manuelle). Tokens
  marque : Navy `#1B2A4A`, Gold `#D4A853`, police DM Sans (fallback système). Mobile-first.
- **`shopify-theme/snippets/agentic-structured-data.liquid`** — le FAQPage JSON-LD
  (auparavant invisible) en est **retiré** ; il vit maintenant dans `agentic-faq.liquid`
  pour éviter un doublon et garantir balisage = visible. Product JSON-LD inchangé.
- **`sections/main-product.liquid`** (thème live 160213696617) — `{% render 'agentic-faq' %}`
  inséré à la fin du bloc `description` → FAQ **après la description, avant les specs**.
  Voir `shopify-theme/README.md`.

## [0.5.53.74] - 2026-06-17

### Fixed (import de-brands product handles at the source)
- **`src/lib/shopify-client.ts` (`createShopifyProduct`)** — the Job 3 handle
  (`content.urlHandleFr` or `slugify(titleFr)`) is now stripped of the supplier name
  before the Shopify create: `.replace(/(^|-)aosom(-|$)/gi,'$1$2').replace(/--+/g,'-').replace(/^-|-$/g,'')`.
  The model sometimes embeds "aosom" despite the no-brand prompt rule, which leaked it
  into the public URL (347 existing handles were fixed in PR #208). This closes the loop
  so new imports don't re-introduce branded handles. The trailing trim prevents an orphan
  dash when "aosom" was a prefix/suffix. Tests added in `tests/shopify-client.test.ts`
  (mid/prefix/suffix/case-insensitive + title-fallback path).

## [0.5.53.73] - 2026-06-17

### Added (de-brand Shopify product handles — script, dry-run)
- **`scripts/fix-shopify-handles.mjs`** — renomme les handles produits contenant
  « aosom » pour retirer le nom du fournisseur des URLs (suite Projet #1, « 0 nom
  fournisseur »). **Dry-run par défaut** ; `--apply` requis pour écrire. Transform :
  `handle.replace(/(^|-)aosom(-|$)/g,'$1$2').replace(/--+/g,'-').replace(/^-|-$/g,'')`
  (couvre préfixe/suffixe/milieu — 347/347 handles). Throttle **2 req/sec strict** +
  backoff 429. Détecte les collisions (Shopify suffixe `-1`) et logge chaque `ancien → nouveau`.
- ⚠️ **Le renommage via l'API REST ne crée PAS de redirection automatique** (vérifié en
  prod 2026-06-17 : l'ancienne URL 404). Le script **crée donc explicitement** un 301
  (`POST /redirects.json` path → target) après chaque rename, avec le handle réellement
  stocké (gère `-1` collision) et saute les redirections existantes (422) en re-run.
  Diagnostic live : 638 produits, **347** handles « aosom », **2** collisions.
  Canary `--apply --limit 5` exécuté (5 renommés + 5 redirections 301 vérifiées live).
  ⚠️ `--apply` complet (342 restants) non exécuté — checkpoint Mat.

## [0.5.53.72] - 2026-06-17

### Added (SEO/AEO content engine — lot 1, dry-run)
- **`scripts/generate-seo-articles.mjs`** — generates FR SEO/AEO blog articles via the
  Anthropic API (`claude-sonnet-4-6`): structured JSON output, per-article constraint
  post-checks (no supplier names, no images, « livraison gratuite » ≤1×, méta ≤155 car.),
  2s rate-limit between calls. Writes `docs/seo-articles/<slug>.md`.
- **`scripts/fix-collection-handles.mjs`** — verifies internal-link collection handles
  against the Shopify Admin API (GET only, `custom_collections` + `smart_collections`)
  and corrects drift in the generated markdown.
- **`docs/seo-articles/` — 10 FR articles + `index.md`** across Mobilier extérieur /
  Meubles / Animaux / Enfants (informational, comparative, how-to). Each: ~150-word intro,
  H2/H3 body, 6-Q FAQ + valid FAQPage JSON-LD, accent-free slug, 2 internal collection links.
  Handles verified vs Shopify (1 corrected: `chaises-et-tables-de-patio-1`; 1 repointed to
  the real « Gazébos, parasols et abris » collection). **« Entrée et vestibule » flagged as a
  non-existent collection** — to create or repoint before publish.
- **`dry_run: true`** on every article — nothing pushed to Shopify; pending Mat's editorial approval.

## [0.5.53.71] - 2026-06-16

### Added (Projet #1 — visibilité commerce agentique, AEO/GEO)
Artefacts thème Shopify (déployés sur le thème `160213696617` via Asset API ; voir
`shopify-theme/README.md`) + livrable AEO. Non destructif côté données produits.

- **robots.txt — aucun override (décision après test en prod).** Le store sert déjà le
  défaut Shopify nouvelle génération, optimisé agents (`Allow: /` + publicité
  `agents.md` / `/.well-known/ucp` / UCP-MCP / `shop.app/SKILL.md`). Un
  `templates/robots.txt.liquid` custom **remplace** ce défaut riche par le ruleset
  classique et **supprime ces publicités UCP** = régression. Testé en prod puis
  rollback immédiat. Les agents IA listés sont déjà autorisés par le défaut. Voir
  `shopify-theme/README.md`.
- **`shopify-theme/snippets/agentic-structured-data.liquid`** — remplace
  `{{ product | structured_data }}` sur la PDP. Corrige la fuite `brand = product.vendor`
  (= fournisseur « Aosom ») en forçant `brand = shop.name` ; scrub des noms fournisseur
  dans la description ; `offers` en CAD avec `availability` + `priceValidUntil` ;
  `gtin`/`aggregateRating` (Judge.me) émis seulement si la donnée existe ; FAQPage JSON-LD.
- **`docs/aeo-format.md`** — gabarit de description optimisée agents IA
  (accroche → specs → cas d'usage → matériaux/entretien) + 3 exemples réels.

## [0.5.53.70] - 2026-06-16

### Added (multichannel product feeds)
- **`GET /api/feeds/bing`** — Bing / Microsoft Shopping feed (RSS 2.0 + g:; Microsoft ingests
  the Google Shopping format). Fields: id, title, description, link, image_link, price,
  availability, brand, product_type, shipping.
- **`GET /api/feeds/reddit`** — Reddit Dynamic Product Ads catalog feed (RSS 2.0 + g:). Fields:
  id, title, description, availability, condition, price, link, image_link, brand, product_type.
- Both reuse the shared `getFeedItems()`/`FeedItem` layer, the 10-min CDN window, and on-demand
  refresh via `POST /api/revalidate` (added to its feed list).

### Changed (Google feed enrichment + supplier de-branding)
- **Google feed now emits `g:color`** (derived from the SKU suffix via `parseSku`+`COLOR_MAP`,
  e.g. `…GY` → "Gris"; 859/999 items) and a constant **`g:shipping`** block (CA, 0 CAD).
- **Supplier name "Aosom" is hidden from all feeds** ("0 nom fournisseur"): the brand fallback
  is now "Ameublo Direct" (real product vendors like Outsunny/Qaba/Soozier are kept), and
  "Aosom" is scrubbed from feed titles + descriptions. Verified live: 0 occurrences in
  brand/title/description across 999 items.
  - **Known residual (Shopify-side follow-up):** 666/999 product **URL handles** still embed
    "aosom" (e.g. `/products/…-aosom-…`). These are live Shopify handles and can't be rewritten
    in the feed without 404ing the link — they need a Shopify-side handle rename + redirects.

### Fixed
- **`/api/revalidate` added to the proxy `PUBLIC_PATHS`.** It self-gates on Bearer CRON_SECRET
  (like `/api/cron`), but wasn't allowlisted, so the proxy 307-redirected it to `/login` before
  its own auth ran — the endpoint (shipped in v0.5.53.69) was non-functional. Now reachable.

## [0.5.53.69] - 2026-06-16

### Added (on-demand feed revalidation)
- **`POST /api/revalidate` (Bearer CRON_SECRET)** — refreshes the storefront product feeds
  (Google / Pinterest / Pinterest-EN / Meta / Meta-XML) on demand, e.g. right after a catalog
  sync, instead of waiting out the CDN cache. Calls `revalidateTag('feeds', 'max')` (busts the
  shared Shopify product Data Cache) + `revalidatePath` on each feed route. Returns
  `{ revalidated: true, feeds: [...] }`.
- **`src/lib/feeds/source.ts`** — the shared Shopify products fetch is now Data-Cached and tagged
  (`next: { revalidate: 86400, tags: ['feeds'] }`): a 24h baseline that `POST /api/revalidate`
  can invalidate early.

### Changed
- **Feed CDN window 24h → 10 min** (`s-maxage=600`) across all 5 feed routes, so on-demand
  revalidation propagates to the live feed within ~10 min. The heavy Shopify data stays in the
  Data Cache, so CDN re-pulls remain cheap. (Routes kept request-time; `force-static` was avoided
  because it would crawl Shopify at build and make deploys fragile. Per Next 16 `cdn-caching.md`,
  `revalidateTag`/`revalidatePath` bust Next's server cache but not the CDN copy — the 10-min
  `s-maxage` is the bounded propagation window, not an instant purge.)

## [0.5.53.68] - 2026-06-16

### Fixed (Google Merchant "Product page unavailable" on ~267 offers)
- **Storefront product feeds (Google / Pinterest / Meta) now exclude products that aren't live
  on the Online Store.** `shopifyToFeedItems` kept every `status:"active"` product, but ~78 of
  them are active-yet-unpublished (or scheduled for a future publish) — their `/products/{handle}`
  page 404s, so Google Merchant flagged the offers "Product page unavailable". The `g:link`
  handles were already correct (taken verbatim from Shopify's `handle`); the bug was *which
  products* shipped, not how the URL was built. Added `published_at` to the Shopify fetch and a
  mapper guard `if (!p.published_at || new Date(p.published_at) > now) continue;` (excludes
  never-published and not-yet-live scheduled products), with the excluded count logged.
- Note: the feed route is CDN-cached 24h (`s-maxage=86400`) — after deploy, purge/revalidate
  `/api/feeds/google` (and the Pinterest/Meta feed routes) so the fix takes effect immediately
  instead of after the cache expires.

## [0.5.53.67] - 2026-06-16

### Added (Instagram carousel — multi-photo posts)
- **`publishCarousel()` in `src/lib/instagram-client.ts`** — publishes a 2–10 image
  Instagram carousel via Meta's three-step Graph API flow: one child container per
  image (`POST /{ig-user-id}/media` with `is_carousel_item=true`, no caption on
  children), then a parent `CAROUSEL` container (`media_type=CAROUSEL`, `children=…`,
  caption), then `media_publish`. Image containers process near-instantly so there's
  no status polling (unlike `publishReel`). Every child upload must succeed — any
  failure throws before publishing, since a partial carousel would post in the wrong
  order or with missing photos. 500ms spacing between child uploads mirrors the FB
  album path; caption trimmed to 2200 chars like `publishPhoto`/`publishReel`.
- **`publishSocialPayload` Instagram routing** — `≥2 images → publishCarousel`,
  single image → `publishPhoto` (unchanged). Symmetric with the existing Facebook
  album branch. Images are capped at 10 (IG's limit) before the call. Routing lives
  in one place, so this covers both the draft path (`publishDraftToChannel`) and the
  queue path (`queue-publisher`).
- Tests: +8 (carousel payload shape, child-failure abort, 2–10 guard, container-error,
  and the `≥2 → carousel` / `>10 → cap` routing).

## [0.5.53.66] - 2026-06-16

### Added (unit tests for ensureSchema/initSchema retry — #186)
- **`tests/ensure-schema-retry.test.ts`** — covers the `initSchema()` retry contract that
  shipped without tests (#186, `DONE_WITH_CONCERNS`). Two cases: (1) when the schema-init
  impl throws, the memoized `schemaPromise` is nulled and the next call retries instead of
  re-throwing the cached rejection; (2) when the first attempt fails but the retry succeeds,
  init resolves, the success is memoized (no further re-runs), and the DB it initialized is
  accessible normally.
- **`src/lib/database.ts`** — added a small test-only DI seam (`activeInitSchemaImpl` behind
  `__setInitSchemaImplForTests` / `__getSchemaPromiseForTests`) so a fail-once-then-succeed
  impl can be injected without a live DB. Production behaviour is unchanged: `initSchema()`
  always runs the real `_initSchemaImpl` unless a test overrides it.

## [0.5.53.65] - 2026-06-16

### Fixed (dashboard "File de publication" read the wrong store)
- **The publication queue panel now reads `publication_queue` instead of `facebook_drafts`.**
  Since Approve switched to enqueuing into `publication_queue` (and stopped writing `scheduled`
  facebook_drafts), the panel — which fetched `/api/social?status=scheduled` — was showing a
  near-empty list. New **`GET /api/queue`** (session-auth) returns pending queue items
  (`getPendingQueue()`, oldest slot first) as a lean DTO: `scheduledAt` (converted from the
  table's UTC datetime TEXT to unix seconds), `platform`, `contentType`, `status`, a truncated
  caption/title `preview`, and an `https`-only `imageUrl`. Response capped at 50 items; full
  `payload` never leaves the server.
- **Panel UI** now shows, per post: scheduled time, platform (Facebook / Instagram / both / Blog),
  content preview, and a colour-coded status badge (pending / publishing / published / failed /
  cancelled).

## [0.5.53.64] - 2026-06-16

### Fixed (deprecated Claude model — sync content generation)
- **Replaced the deprecated `claude-sonnet-4-20250514` model ID with `claude-sonnet-4-6`** across
  the shared `CLAUDE.MODEL` constant (`src/lib/config.ts`), the standalone
  `scripts/fix-bilingual-content.js`, the `job1-sync` test fixture, and the `PLAN.md` default.
  Claude Sonnet 4 is deprecated; `claude-sonnet-4-6` is Anthropic's drop-in replacement. All
  callers use a plain `model` + `max_tokens` + `system` + single user-message shape (no assistant
  prefills, no `budget_tokens`/`temperature`), so the swap needed no other code changes. Note: the
  originally-proposed `claude-sonnet-4-5-20250514` was an invalid ID (would 404) and was not used.

## [0.5.53.63] - 2026-06-15

### Changed (Approve enqueues into publication_queue on the configurable schedule)
- **`src/app/api/social/route.ts`** — the `approve` action no longer writes a
  `scheduled` `facebook_draft` on the fixed Mon/Wed/Fri 15:00 UTC `draft-scheduler`
  grid. It now reads `publication_schedule` from settings, picks the next free slot via
  `getNextAvailableSlot` (publication-scheduler), and enqueues the draft into
  `publication_queue` (consumed by `/api/cron/publisher`). The draft stays `approved`
  in `facebook_drafts` — so `/api/cron/social-scheduled` can't also pick it up
  (no double-publish). Falls back to plain `approved` (no queue entry) when the
  schedule is disabled or no slot is free. Response keeps `scheduledAt` as unix
  seconds (the dashboard's contract) and adds `queued` / `queuedCount`.
- **`src/lib/social-publisher.ts`** — new `draftToQueueItems(draft, activeKeys)`:
  maps a draft to one valid `SocialQueuePayload` per brand (ameublo → FR `postText`,
  furnish → EN `postTextEn`), with brand-localized images and `platform` `"both"`
  vs the single active platform. Without this the queue consumer's
  `parseSocialPayload` (which requires `caption` + `brand`) would reject a raw draft
  and every approved post would fail to publish.
- **`src/lib/publication-scheduler.ts`** — `getNextAvailableSlot` now also returns
  `sqlite` (the slot as SQLite `datetime()` text), so the queue path gets the exact
  shape `addToQueue` requires without importing the converter from `draft-scheduler`.
- **`CLAUDE.md`** — documents the two publishing paths and the deprecation of
  `/api/cron/social-scheduled` for Approve (still serves the manual `schedule` action
  + legacy `scheduled` rows). `TODOS.md` tracks surfacing `publication_queue` in the UI.
- **Tests** — `tests/draft-to-queue-items.test.ts` (per-brand mapping: bilingual split,
  EN-caption-missing skip, single-platform collapse, image localization) and
  `tests/social-approve-queue.test.ts` (the approve route enqueues mapped payloads,
  per-brand fan-out, `QueueSlotTakenError` retry, disabled→fallback, 404).

## [0.5.53.62] - 2026-06-15

### Changed (de-dup FB/IG publish routing — no behavior change)
- **`src/lib/social-publisher.ts`** — new exported `publishSocialPayload(platform, payload)`:
  the single implementation of "which media → which Graph API call" (facebook: video →
  album → photo → text; instagram: reel → photo). `publishDraftToChannel` now builds a
  payload and delegates to it instead of carrying its own inline routing.
- **`src/lib/queue-publisher.ts`** — dropped its duplicate `publishToFacebook`/
  `publishToInstagram` (added in #193); `publishQueueItem` and the `both` path now call
  the shared `publishSocialPayload` (via a small `toSocialPayload` normalizer that folds a
  singular `imageUrl` into `imageUrls`). Both the draft and queue publish paths now share
  one routing implementation.
- Behavior-preserving refactor (verified equivalent: the `||`→`??` and array-length
  details are neutralized by `mapDraft`'s `|| null` / `length > 0` normalization). The
  only surface change is the Instagram no-media error text. New
  `tests/social-payload.test.ts` locks the routing contract; all existing
  social-publisher / queue-publisher tests stay green.

## [0.5.53.61] - 2026-06-15

### Added (blog auto-publish — quality + season gated, weekly-capped)
- **`src/lib/blog-auto-publish.ts`** — after the weekly blog cron creates a draft, an
  article goes **live** only if all gates pass: a Claude "judge" quality score
  >= `BLOG.AUTO_PUBLISH_SCORE_THRESHOLD` (80), the topic is **in season**, and the
  weekly cap isn't reached. `scoreArticle` runs a second Claude call (untrusted-content
  delimited to resist prompt injection); a judge failure leaves the article as a draft.
- **`src/lib/blog-topics.ts`** — each of the 30 topics tagged with a `season`
  (`spring|summer|fall|winter|all`); helpers `seasonOf`, `isSeasonActive`,
  `isTopicInSeason`, and `isoWeekKey` (ISO-week-year aware, so the cap counter never splits
  a week at the Dec/Jan boundary). `selectBilingualTopic` now carries the season.
- **`src/lib/shopify-blog.ts`** — `publishBlogArticle(blogId, articleId)` flips a draft
  live (`PUT … {published:true}`).
- **Weekly cap** — `blog_publish_counter` table + atomic `reserveBlogPublishSlot` /
  `releaseBlogPublishSlot` (a failed publish releases its slot). The cap and an on/off
  switch come from the existing **`blog_schedule`** setting (#194's `BlogSchedule`:
  `posts_per_week` + `enabled`), read via `parseBlogSchedule` — no new setting introduced.
- **`/api/blog/generate`** accepts `season` + `autoPublish` and runs the gate after
  creating the draft, returning `{score, published, publishReason}`. Manual/session calls
  default to draft-only (unchanged behavior). The weekly cron passes the topic season and
  `autoPublish: true`.
- Tests: season helpers + ISO-week-key boundary (`tests/blog-topics.test.ts`), the gate
  branches (`tests/blog-auto-publish.test.ts`), the atomic cap SQL (`tests/blog-publish-cap.test.ts`),
  and `publishBlogArticle` (`tests/shopify-blog-publish.test.ts`).

## [0.5.53.60] - 2026-06-15

### Added (configurable publication + blog schedule)
- **`src/lib/config.ts`** — `PublicationSchedule` / `BlogSchedule` types,
  `DEFAULT_PUBLICATION_SCHEDULE` (Mon/Wed/Fri/Sat local slots, `America/Toronto`,
  `max_per_day` 3) and `DEFAULT_BLOG_SCHEDULE` (2/week, Tue+Thu, 10:00), plus the
  `publication_schedule` / `blog_schedule` keys in `ALLOWED_SETTINGS_KEYS`.
- **`src/lib/database.ts`** — seeds both schedule blobs as `settings` defaults
  (`INSERT OR IGNORE`, no migration needed for existing DBs).
- **`src/lib/publication-scheduler.ts`** — new module: timezone/DST-aware slot math
  and `getNextAvailableSlot(platform, settings)` which reads `publication_schedule`,
  skips slots already occupied in the scheduled-draft queue, respects `max_per_day`,
  and returns the next free slot (unix seconds). Pure parse/normalize/enumerate
  helpers are fully unit-tested; wall-clock→UTC conversion resolves the offset twice
  so instants near a DST transition land correctly.
- **`src/app/api/settings/schedule/route.ts`** — `GET` returns the normalized
  schedules (defaults on missing/invalid); `PATCH` validates + persists each block
  (admin-only, reviewers forbidden). Out-of-range / invalid input is clamped or
  dropped rather than rejected (e.g. `max_per_day` 9→5, bad timezone→default).
- **`src/app/(dashboard)/settings/PublicationScheduleTab.tsx`** + **`page.tsx`** —
  new "Publication" tab on Settings: enable toggles, a day×time checkbox grid,
  `max_per_day` slider, timezone selector, and blog cadence (posts/week + preferred
  days/time). The existing settings move under a "Général" tab.
- **`tests/publication-scheduler.test.ts`** — 16 cases covering validators,
  parse/normalize (clamping, dedupe, weekday-order filtering, default fallbacks),
  slot enumeration (DST winter/summer), and `getNextAvailableSlot` (occupancy skip,
  `max_per_day` rollover, disabled→null).

## [0.5.53.59] - 2026-06-15

### Added (publication queue — consumer cron that drains the queue)
- **`src/app/api/cron/publisher/route.ts`** — new `GET /api/cron/publisher` (Bearer
  CRON_SECRET, same `timingSafeEqual` pattern as the other crons) + `POST` manual trigger
  (session). Wraps `drainPublisherQueue()` in `trackCron("publisher", …)` so the run lands
  in `cron_runs`. `maxDuration = 300`.
- **`src/lib/queue-publisher.ts`** — `drainPublisherQueue()` drains up to 5 due items: for
  each it `claimQueueItem` (atomic `pending → publishing`, skips if another instance won the
  claim — no double-publish), publishes, then `markPublished`/`markFailed`. 2s spacing
  between publishes; a wall-clock budget (240s, under maxDuration) stops claiming new items
  so a long run can't get SIGKILLed mid-publish and strand a claim. `publishQueueItem`
  dispatches by platform to the existing clients: `facebook` (video → album → photo → text),
  `instagram` (reel → photo), `both` (publishes to both; succeeds if at least one does, so a
  retry can't double-post), `shopify_blog` (`createBlogArticle`). Validated payload contract
  (`parseSocialPayload`/`parseBlogPayload`) and a content_type↔platform pairing guard fail
  loud (→ `markFailed`) instead of posting garbage.
- **`vercel.json`** — hourly cron `"0 * * * *"` for `/api/cron/publisher`.
- `proxy.ts` is unchanged: `/api/cron/publisher` is already public via the existing
  `/api/cron` prefix in `PUBLIC_PATHS` (same as every other cron).
- Known limitation: an item claimed (`publishing`) but not marked before a hard crash/OOM
  stays stranded (no reaper yet — same gap as `claimFacebookDraft`; the time budget removes
  the common timeout cause). Recover with `UPDATE publication_queue SET status='pending'
  WHERE status='publishing'`. A `claimed_at`-based reaper is a follow-up in the queue-engine.
- Tests: `tests/queue-publisher.test.ts` (per-platform dispatch, `both` partial/total
  failure, payload + pairing validation, claim/skip/fail lifecycle, rate-limit spacing,
  budget deferral).

## [0.5.53.58] - 2026-06-15

### Added (social — Approve queues to the publishing schedule)
- **`src/app/api/social/route.ts`** — the `approve` action no longer just marks a
  draft `approved`; it now auto-schedules the draft onto the next free Mon/Wed/Fri
  15:00 UTC publishing slot (`status='scheduled'`, reusing `draft-scheduler`'s
  `langsOf`/`findSlot`/`buildOccupancy` + `getScheduledDraftSlots`). The existing
  `/api/cron/social-scheduled` cron then publishes it when the slot arrives, so
  approval queues rather than publishes immediately. Falls back to `approved` when
  no slot is free within the horizon. Response now returns `scheduledAt`.
- **`src/app/(dashboard)/social/page.tsx`** — Approve shows a `Schedulé pour [date]`
  confirmation, scheduled drafts render a `🕑 Schedulé — [date]` badge (year shown
  when the slot is not in the current year), and the manual **Publish** button is
  disabled for `scheduled` drafts so an operator can't race the cron and double-post.
- **`src/app/(dashboard)/publication-queue-panel.tsx`** (new) — a "File de publication"
  dashboard panel listing the upcoming queued posts; surfaces fetch errors distinctly
  from an empty queue.

## [0.5.53.57] - 2026-06-15

### Added (publication queue — unified scheduling for social / drafts / blog)
- **`src/lib/database.ts`** — new `publication_queue` table (in `initSchema`) plus
  queue functions: `addToQueue`, `getNextPending`, `claimQueueItem`, `markPublished`,
  `markFailed`, `getPendingQueue`, `getOccupiedQueueSlots`. Timestamps are SQLite
  `datetime()` TEXT (`YYYY-MM-DD HH:MM:SS` UTC), distinct from `facebook_drafts`'
  unix-seconds integers, so the `scheduled_at <= datetime('now')` due-scan compares
  lexicographically. Hardening beyond the base spec: `CHECK` constraints on
  `content_type`/`platform`/`status` (a typo'd status would otherwise vanish from every
  status-filtered query); a partial `UNIQUE(platform, scheduled_at)` index over active
  rows as a double-book backstop; `claimQueueItem` (atomic `pending → publishing`) so a
  future consumer cron can't double-publish under Vercel's overlapping cron instances
  (mirrors `claimFacebookDraft`); and `addToQueue` rejects a non-`datetime()` timestamp
  up front since the lexicographic due-check depends on the format.
- **`src/lib/draft-scheduler.ts`** — `toSqliteUtc` (unix → SQLite datetime TEXT),
  `isSqliteUtc` (format guard), and `nextFreeSlot` (next free M/W/F 15:00 UTC slot for a
  platform, as a SQLite datetime string). Pure and unit-tested.
- **`src/app/api/queue/add/route.ts`** — new `POST /api/queue/add` (session auth, blocks
  the `reviewer` role). Validates `content_type`/`platform`/`content_id`/`payload` (with
  size caps), computes the next free slot for the platform, inserts, and returns
  `{ queued: true, scheduled_at }`. On the rare concurrent slot collision it catches the
  unique-index conflict and retries the next slot.
- Tests: `tests/publication-queue.test.ts` (queue SQL semantics, the unique-slot
  backstop, claim atomicity, CHECK enforcement) and additions to
  `tests/draft-scheduler.test.ts` (`toSqliteUtc`/`isSqliteUtc`/`nextFreeSlot`).

## [0.5.53.56] - 2026-06-15

### Fixed (schema init — retry after transient failure, issue #186)
- **`src/lib/database.ts`** — `initSchema()` memoized the promise from
  `_initSchemaImpl()` even when it rejected, so a single transient failure (e.g. a
  flaky `db.batch` during schema build) wedged every later `ensureSchema()` caller on
  the cached rejection until the next cold start. It now attaches
  `.catch(err => { schemaPromise = null; throw err })` so the next caller re-runs
  `_initSchemaImpl()` instead of replaying the cached reject.
- Wrapped the 8 `db.batch()` calls in `_initSchemaImpl()` with a `runBatch(label, stmts)`
  helper that logs the step label + error before re-throwing, so a schema-init failure
  reports which batch broke instead of an opaque stack.

## [0.5.53.55] - 2026-06-15

### Fixed (content cron — diagnosable failures)
- **`src/app/api/cron/content/route.ts`** — when both the FR and EN draft
  generations fail, the cron threw a generic `"Both FR and EN content generations
  failed"` message, which `trackCron` recorded verbatim in `cron_runs.detail`. The
  real per-language cause (`Generation failed (HTTP <status>)` / `Generate endpoint
  unreachable`) stayed buried in Vercel function logs. The thrown message now appends
  each language's actual error (`FR: … | EN: …`), so the dashboard "Résumé du jour"
  panel and the 500 response surface the cause directly. Bounded by design — only the
  short status strings are propagated, never raw response bodies.
- Regression test in `tests/cron-content.test.ts` asserts the both-fail message carries
  each language's error.

## [0.5.53.54] - 2026-06-15

### Added (Meta Ads — multi-copy Advantage+ creative)
- **`scripts/meta-ads-copy-optimization.mjs`** — replaces the creative on the traffic ad
  set (`52562995963805`, campaign `52562992827605`) with a **dynamic (catalogue)**
  `asset_feed_spec` multi-copy creative: **5 primary texts × 5 headlines × 2 descriptions**,
  `SHOP_NOW` → ameublodirect.ca, `ad_formats: AUTOMATIC_FORMAT` with
  `product_set_id 2891699814486850` so Meta pulls the product images from the catalogue
  automatically (no `image_hash` needed) and tests the copy/headline matrix per user.
- Safe-by-design: **dry-run by default** (prints the full payload, asserts 5/5/2); `--apply`
  creates the new creative + ad in **PAUSED** state **first**, then deletes the old ad
  (create-before-delete, so a creative failure can never strand the ad set with zero ads);
  Graph **#190 / token errors STOP** with a "tell Mat" message; logs the created Ad ID to
  `docs/META-ADS-SETUP.md` on apply.

## [0.5.53.53] - 2026-06-14

### Added (Meta traffic campaign tooling)
- **`scripts/meta-traffic-campaign.mjs`** — creates a broad **$5/day Canada FR/EN traffic
  campaign** (campaign → ad set → creative → ad, all **PAUSED**) driving link clicks to
  `ameublodirect.ca` with a dynamic single-image creative from the Business catalog
  `384890002574549`. **Dry-run by default**; `--apply` creates all four objects, idempotent
  by name. Objective mapped to `OUTCOME_TRAFFIC` (ODAX; Meta rejects legacy `LINK_CLICKS` as a
  campaign objective) with ad-set `optimization_goal: LINK_CLICKS`. Ad set targets Canada,
  25–65, broad (Advantage+ audience + automatic placements). Bilingual FR/EN titles +
  descriptions via `asset_feed_spec`, CTA `SHOP_NOW`, page `1057151924144231`. Real creation
  deferred to running `--apply` after the dry-run payloads are validated.

## [0.5.53.52] - 2026-06-14

### Fixed (P0 — production DB unreachable, `/api/health` db:false)
- **`idx_products_has_discount` is now created AFTER the `has_discount` column migration**, not
  in the early `schemaStatements` batch. Since #180, the partial index ran before the
  `ALTER TABLE products ADD COLUMN has_discount` — on the pre-existing prod `products` table the
  column didn't exist yet → `no such column: has_discount` → the whole `initSchema()` write-batch
  threw → `ensureSchema()` rejected (memoized, never retried) → every query failed → `db:false`
  on every deploy since #180. The ALTER was never reached, so the column never got added.
  Moved the `CREATE INDEX IF NOT EXISTS` to a standalone statement after the ALTER (idempotent;
  fresh DBs unaffected). Regression tests added (index throws without the column; succeeds after).
  Turso itself was healthy throughout (raw `SELECT 1` → 200); the fault was schema-init ordering.

## [0.5.53.51] - 2026-06-14

### Fixed (Meta Dynamic Ads — FR ad set on Business catalog)
- **`scripts/meta-ads-create.mjs` (FR profile) now creates a NEW ad set instead of re-pointing.**
  Meta makes an ad set's `promoted_object` immutable (re-point rejected, code 100 / subcode
  1885090), so the FR profile builds a fresh ad set under the existing campaign `52556997335005`,
  cloning the source ad set `52556997397005`'s Canada-FR retargeting targeting + optimization
  (LANDING_PAGE_VIEWS / IMPRESSIONS) + **bid strategy** (`LOWEST_COST_WITHOUT_CAP` — cloning it is
  required or Meta infers one needing a bid_amount, subcode 2490487), at $20/day, with
  `promoted_object = { product_catalog_id: 384890002574549 (Business), product_set_id: 2891699814486850 }`.
  `--apply` creates ad set + creative + ad, all **PAUSED**. The EN from-scratch placeholder path is
  preserved. Verified via dry-run (no API mutation in this PR).

## [0.5.53.50] - 2026-06-14

### Added (pricing floor — never sell below the Aosom CSV price)
- Decision (Mat): sell at exactly the Aosom CSV price (**0% markup**, competitive) but
  **NEVER below it**. The Aosom price is the absolute floor — it protects the ~18%
  Aosom supplier-discount margin (cost ≈ `aosomPrice × 0.82`).
- **`src/lib/pricing.ts`** (new): `targetSellPrice()` is the single pricing rule, floors
  the result at the Aosom price, and returns `NaN` for a missing/≤0 CSV price so callers
  **skip** instead of pushing $0.
- **Job 1 sync** (`diff-engine.ts`): the price target is `targetSellPrice(aosomPrice)`; a
  Shopify price below the floor is force-corrected upward, and price changes are skipped
  when the Aosom price is invalid.
- **Job 3 import** (`createShopifyProduct`): variant price floored the same way (raw-price
  fallback so a bad CSV value can never emit `"NaN"`).
- **`applied_to_shopify` now actually gets set**: `markPriceChangeAppliedBySku(sku, newPrice)`
  flags the matching recorded `price_history` row after each successful push in
  `applyToShopify` (shared by `runSync` + Phase 2 `runShopifyPush`). Matched on SKU **and**
  the pushed price so Phase 2 / floor-only corrections can't flag the wrong row; wrapped in
  its own try/catch so a bookkeeping write can never fail an already-successful price push.
- Tests: pricing (floor + NaN-on-invalid), diff-engine floor (force-up / never-below),
  mark-applied SQL (price-matched, no-op on no match).

## [0.5.53.49] - 2026-06-14

### Fixed (Shopify price-sync starvation — ~428 SKUs were stuck below Aosom cost)
- **`diff-engine.ts`: stop emitting `stock` diffs.** Dropship variants are untracked in
  Shopify (`inventory_management: null`), so `applyToShopify` never pushed stock — yet a
  `stock` diff was generated for ~every product every day. Those unresolvable diffs
  permanently saturated the per-day Phase-2 chunk queue (`SHOPIFY_PUSH_CHUNK_SIZE=10` × 3
  cron slots = 30/day, checkpoint resets daily to the front of a stable-ordered list),
  starving real price/image/description updates in the tail — so Aosom price increases
  recorded since mid-May never reached Shopify and ~428 SKUs sold below cost. Phase 1 still
  records stock movements separately (`detectChanges` → `price_history.stock_change`).
- **`diff-engine.ts`: price-first ordering** in `computeDiffs` so money-affecting
  corrections drain out of the chunk queue before image/description-only diffs.
- **`scripts/fix-prices-reconcile.mjs`** (one-shot, dry-run by default): raises Shopify
  variant prices that are below `products.price` (Aosom cost) up to cost; only ever raises
  (never lowers, preserving manual markup); strict 2 req/sec; logs each write. Executed
  2026-06-14: **428 corrected, 0 failed**.

## [0.5.53.48] - 2026-06-14

### Added (price-floor monitoring)
- **`GET /api/health/price-audit`** (CRON_SECRET) — compares the live Shopify price of every
  variant against `products.price` (the Aosom feed price = floor) and returns
  `{ total, below_floor, items: [{ sku, shopify_price, aosom_price, gap }] }` (gap = shopify −
  aosom; negative = below floor). Pure `computePriceFloorViolations()` (cents-rounded, exact-match
  counts as at-floor, not below) with 6 unit tests. `maxDuration` 300s.
- **Dashboard red alert** in the "Alertes" panel when `below_floor > 0`, showing the worst items.
  The endpoint persists a compact summary to `settings.price_audit_result`; the dashboard reads
  that cached row (`getDashboardAlerts`) — the expensive Shopify fetch never runs on dashboard load.
- **Daily Vercel cron** at 09:30 UTC (after the morning sync + Shopify price push) so the alert
  stays current.
- First live run: **428 of 1058** live Shopify variants are currently priced below the Aosom floor.

## [0.5.53.47] - 2026-06-14

### Performance (Turso reads — has_discount precompute + cron/feed retention)
Consolidates the only pieces still missing from `main` out of the (now-closed) stale PRs
#170 + #171; the `sync_logs`/`notifications`/`price_history` purges already landed via #172.
- **Precomputed `products.has_discount` flag** (+ partial index `idx_products_has_discount
  ... WHERE has_discount = 1`). `getCatalogStats` and the "Avec rabais" filter now read the
  cheap indexed flag instead of a correlated `EXISTS` over `price_history` on every page
  load. Recomputed once/day at sync finalize (`recomputeHasDiscount`) via the canonical
  `PRODUCT_HAS_DISCOUNT_SQL` predicate (single source of truth shared with the ▼ badge, so
  count/filter/badge stay consistent). One-time backfill in the schema migration.
- **`cron_runs` + `feed_syncs` retention** (`purgeOldCronRuns(30)` / `purgeOldFeedSyncs(30)`
  at sync finalize). `cron_runs` grows ~96 rows/day from `social-scheduled` alone; the
  dashboard only reads the latest run per name/feed. 30-day window can't orphan those rows
  (every cron runs at least daily).

## [0.5.53.46] - 2026-06-14

### Added (Klaviyo Welcome coupon — BIENVENUE10)
- **`scripts/shopify-create-discount.mjs`** — creates the `BIENVENUE10` welcome discount in
  Shopify (10% off, `once_per_customer`, no expiry). Dry-run by default; `--apply` creates it,
  idempotent (skips if the code already exists). Needs the token's `write_discounts` scope.
- **Created live (2026-06-14):** price rule `1916108374121`, discount code `17247691178089`
  (`BIENVENUE10`). Verified: `value -10.0` percentage, `once_per_customer: true`,
  `usage_limit: null`, `ends_at: null`.
- **Docs:** `docs/KLAVIYO-FLOWS.md` records the IDs + the remaining manual steps (insert the code
  into the Welcome email, flip the 4 flows `draft → live` after the pre-launch checklist). Klaviyo
  flow activation stays a dashboard/human action (no `KLAVIYO_API_KEY` in this env, and the
  Cart/Price-Drop emails still need dynamic blocks before going live).

## [0.5.53.45] - 2026-06-14

### Docs
- Added `docs/site-health-report.md` — full read-only production health check (2026-06-14):
  storefront live + new theme active (hero/title/og/meta/0 Liquid errors), 4/4 feeds HTTP 200
  (1064 products each), « Voyez-le chez vous » page (15 `<video>`), 16 `video_ingest_log` rows
  `READY`, Turso responding (11 205 products). **8/8 checks ✅.** No site/data mutations.

## [0.5.53.44] - 2026-06-14

### Fixed (blog cron blocked by auth middleware)
- **Allowlist `/api/blog` in `src/proxy.ts` `PUBLIC_PATHS`.** The blog cron does a
  server-to-server `fetch` to `/api/blog/generate` with `Authorization: Bearer CRON_SECRET`
  and no session cookie. The middleware ran first, ignored the Bearer header, and
  307-redirected the POST to `/login` → 405 → both FR and EN sub-calls failed →
  `"Both FR and EN blog generations failed"` in `cron_runs` (last success 2026-06-09).
  The route already self-gates on CRON_SECRET + session (auth-first, returns 401 for
  unauthenticated requests), exactly like the already-allowlisted `/api/social/content`,
  so making the prefix public exposes nothing — it just lets the cron's request reach the route.

## [0.5.53.43] - 2026-06-14

### Meta Dynamic Ads — activation attempt (blocked upstream) + EN profile
- Ran `scripts/meta-ads-create.mjs --apply` to create the FR Dynamic Ad. **Meta rejected it**
  (`code 10 / subcode 3379015`): the ad set's catalog `1103064966519153` is a *personal*
  Marketplace catalog, which cannot run ads. **No creative/ad was created** — an upstream
  configuration blocker, not a code bug.
- **Script:** added a catalog ads-eligibility **preflight** (fails fast with the remediation
  instead of a raw 400) and a `--profile en` path for Furnish Direct (EN). EN dry-run validated
  (campaign + ad set don't exist yet, so it prints the full structure to create + the EN
  creative/ad payloads). EN held for validation — dry-run only.
- **Docs:** `docs/META-ADS-SETUP.md` documents the blocker, the ads-eligible Business catalog
  `384890002574549` (only 5 products synced — needs the Shopify→Meta sync completed), the exact
  remediation (re-point the ad set to the Business catalog, then re-run `--apply`), and the EN plan.

## [0.5.53.42] - 2026-06-14

### Fixed (ops tooling)
- **`scripts/verify-live-storefront.mjs` — hero/title checks now match the real live HTML.** The
  hero assertion used a plain-accent literal (`Meublez votre espace à votre image`) that never
  matched: the live theme emits the accent as the HTML entity `&agrave;` with a trailing period,
  and the page has a hidden a11y `<h1>` before the hero. The check now decodes HTML entities and
  substring-matches, and additionally asserts the real `<title>`
  (`Ameublo Direct | Meubles et mobiliers extérieurs`). All 6 checks pass against
  https://ameublodirect.ca/.

### Docs
- `docs/DATA-OPS-LOG.md`: recorded the 2026-06-14 theme publish op — the preview→live swap was
  found **already applied** (preview `160213696617` already `role:main`), so no publish was
  performed; the script's abort gate correctly refused. Includes the read-only storefront
  verification.

## [0.5.53.41] - 2026-06-14

### Added (Meta Dynamic Ads activation)
- **`scripts/meta-ads-create.mjs`** — creates the missing Ad Creative + Ad for the (PAUSED)
  retargeting campaign so it becomes operational. **Dry-run by default** (lists current state
  and prints the exact creative/ad payloads, sends nothing); `--apply` creates both as PAUSED
  and is idempotent by name (reuses an existing creative, skips a duplicate ad). Verified live
  against the Graph API v21.0: ad set `52556997397005` → campaign `52556997335005`, catalog
  `1103064966519153`, product set `1718195966267686` (1000 products); no existing catalog
  creative or ad on the ad set. Real ad creation is deferred to running `--apply` after the
  payloads are validated.

### Security (/cso audit — daily, 8/10 gate)
- Ran `/cso` over the current tree + recent Turso-quota merges. **No open P0/P1.** Appended a
  dated run entry to `docs/SECURITY-BACKLOG.md`: secrets clean (`.env*` gitignored, scripts use
  env), SQL fully parameterized (dynamic UPDATEs use column allowlists), `src/proxy.ts` is the
  correctly-wired Next 16 `proxy` middleware (centralized auth resolves the old P2-1). Prior
  P2/P3 items re-confirmed; none exploitable today.

## [0.5.53.40] - 2026-06-14

### Chore (ops tooling)
- Added three standalone theme-publication ops scripts under `scripts/` (recreated from a sibling
  clone where they had only ever existed as untracked working-tree files, never committed):
  - `themes-list.mjs` — read-only theme list + pre-publish gate check (preview/live id + name + role).
  - `publish-preview-live.mjs` — publish the preview theme to live (`role:main`) with an abort gate
    on unexpected state and a post-publish swap confirmation.
  - `verify-live-storefront.mjs` — fetch the live storefront and assert hero title / og:image /
    meta description / no Liquid errors / video section present.
- No application code touched; scripts are run manually via Node. Two reuse the existing
  `scripts/_shopify-lib.mjs` REST helper.

## [0.5.53.39] - 2026-06-14

### Fixed (Turso row-quota — sync_logs + notifications retention)
- **Auto-purge `sync_logs` (7 days)** added to the daily sync finalize via `purgeOldSyncLogs(7)`.
  `sync_logs` grows one row per changed field per sync (~10k rows after weeks); the history UI only
  reads recent runs. `sync_logs.timestamp` is an ISO-8601 TEXT string (not an epoch column), so the
  retention parses it with `unixepoch(timestamp)` for a correct numeric comparison.
- **Auto-purge `notifications` (30 days)** added via `purgeOldNotifications(30)`. Transient dashboard
  alerts regenerated each sync; `created_at` is epoch seconds (uses the existing index). Purges read
  and unread alike (age-based).
- Both purges run in their own non-fatal try/catch in `runSyncFinalize`, mirroring
  `purgeOldPriceHistory` — a purge failure never fails an otherwise-successful sync. Retention-SQL
  tests added for both, including NULL/unparseable-timestamp safety and read/unread parity.

### Docs
- Documented the `AUTH_PASSWORD` fallback login (PR #167) in `docs/TURSO-UPGRADE.md` §7, including the
  **action item for Mat to add `AUTH_PASSWORD` to Vercel env vars** (Production + Preview) so the
  Turso-independent admin login works in prod. `.env.local` / `.env.example` already carry it.

## [0.5.53.38] - 2026-06-14

### Fixed (Turso row-quota purge + auto-purge retention)
- **Daily auto-purge tightened 90d → 30d:** `runSyncFinalize` (`src/jobs/job1-sync.ts`) now calls
  `purgeOldPriceHistory(30)`. The 90-day window never fired while `price_history` data spanned
  <90 days, letting the table reach 242k+ rows and breach the Turso row quota. The guarded purge
  keeps each SKU's latest `price_drop`/`price_increase` row regardless of age, so the "Avec rabais"
  badge (`PRODUCT_HAS_DISCOUNT_SQL`) is preserved.
- **One-time manual purge (2026-06-14):** atomic transaction deleted 104,497 aged `price_history`
  rows (242,695 → 138,198) plus 24 published `facebook_drafts` >30d. Full audit trail in
  `docs/DATA-OPS-LOG.md`, including the accepted side-effect on the internal catalog "Avec rabais"
  filter (not customer-facing; self-heals on next price change).
- **Ops scripts** (read-only audit + dry-run + guarded apply): `scripts/turso-purge-audit.mjs`,
  `scripts/turso-purge-dryrun.mjs`, `scripts/turso-purge-apply.mjs`. The apply script mirrors the
  production retention guard so a re-run cannot over-delete latest-per-SKU price-change rows.

## [0.5.53.37] - 2026-06-14

### Performance (Turso row-read reduction)
- **Composite indexes** added in `ensureSchema()`:
  - `price_history(sku, detected_at)` — accelerates the correlated "Avec rabais" subquery
    (`PRODUCT_HAS_DISCOUNT_SQL`) and the `last_price` CTE; EXPLAIN QUERY PLAN confirms the
    temp-b-tree sort is eliminated. This is the #1 catalog read-cost path.
  - `price_history(change_type, detected_at)` — covering index for the dashboard new-product
    count and the best_sellers/price_drop aggregates.
  - `facebook_drafts(status, created_at)` — serves the drafts review list (status filter +
    `ORDER BY created_at`) and the dashboard stale-draft scan. (Chose `created_at` over
    `trigger_type`: the planner only seeks `status` and post-filters `trigger_type`, so a
    `(status, trigger_type)` index would add write cost with no read benefit.)
- **Dashboard metrics cache:** `getDashboardSummary` / `getDashboardAlerts` now use a 5-minute
  in-memory TTL cache, gated to production (Turso) so local/tests stay uncached. Cuts repeated
  COUNT/aggregate reads when the dashboard is polled. `clearMetricsCache()` exposed for tests.
- Audited the other index candidates (`shopify_product_id`, `sku` PK, `cron_runs`, `feed_syncs`,
  `video_jobs.status`) — already indexed, not re-added. `getProducts()` already selects only
  catalog columns (no heavy `description`/`body_html`), so no SELECT trimming was needed.

## [0.5.53.36] - 2026-06-14

### Fixed (P0 — Turso quota + dashboard login lockout)
- **DB-independent emergency admin login** (`src/app/api/auth/route.ts`): when Turso is blocked
  (monthly row-read quota exceeded) or down, `getUserByUsername()` threw and *nobody* could log
  into the dashboard. Added a fallback that verifies the submitted password against `AUTH_PASSWORD`
  with a constant-time compare and issues an admin session **without any DB query** — runs before
  `ensureSeededUsers()` so an outage never even attempts a query on this path. Restricted to
  username `admin`; rate-limited; non-string JSON inputs now coerced (no more opaque 500s).
- **CDN cache on `GET /api/catalog/stats`** (`s-maxage=600`): the "Avec rabais" count is a
  correlated subquery over `price_history` (one pass per product, ~11k rows) that ran on every
  catalog page mount, uncached. Caching it cuts Turso row-reads on this route ~144×/day.
- **`price_history` retention** (`purgeOldPriceHistory`, called at the end of the daily sync):
  deletes rows older than 90 days to cap storage + discount-query read cost. Keeps each SKU's
  *latest* price-change row so a still-on-sale product (last drop >90 days ago) never silently
  loses its rabais badge / "Avec rabais" count.
- Diagnostic + Turso plan/upgrade analysis documented in `docs/TURSO-UPGRADE.md`.

## [0.5.53.35] - 2026-06-11

### Changed (home video section — mobile horizontal swipe carousel)
- **Mobile (<750px):** the stacked vertical grid of "Voyez-le chez vous" is now a horizontal
  swipe carousel on `sections/home-video-showcase.liquid` (preview theme `160213696617`).
  `display:flex; overflow-x:scroll; scroll-snap-type:x mandatory; scroll-snap-align:start`,
  cards `flex:0 0 80vw` (max 320px) so the next card's edge peeks to invite swiping, scrollbar
  hidden (Firefox `scrollbar-width:none` + webkit `::-webkit-scrollbar`), iOS momentum scroll.
  All 6 cards reachable by swipe; overlay (title/price) always visible. Frees vertical space.
- **Desktop (≥750px):** unchanged — 4-column grid, hover-to-play, cards 5-6 hidden, IO/hover JS
  branch untouched. Live theme (`160059195497`) not touched.
- Adds `scripts/apply-video-horizontal-scroll.mjs` (guarded string-replace apply, preview-only)
  and `scripts/verify-video-horizontal-scroll.mjs` (14 checks). QA: mobile 390 + desktop 1280
  in headless Chromium, 0 bugs, health 100.

## [0.5.53.34] - 2026-06-11

### Security (Voyez-le page — generator hardening)
- **`scripts/apply-voyez-le-page.mjs`**: validate `handle` (`^[a-z0-9-]+$`) and the source
  `video_url` (https Aosom-CDN `.mp4`, no quote/bracket/space chars) before baking them into
  the generated Liquid, and HTML-escape the `data-src` / `data-cat` attribute values. Closes
  a markup/Liquid-injection path where a malformed Turso `video_url` could break out of the
  `<source data-src="…">` attribute on the generated section. Re-ran the generator on PREVIEW
  theme 160213696617 (15 published cards) — live theme untouched. Follow-up hardening on the
  page shipped in #160.

## [0.5.53.33] - 2026-06-11

### Added (preview readiness audit)
- **`docs/preview-ready-checklist.md`.** Read-only audit of preview theme `160213696617`
  (homepage / page "Voyez-le chez vous" / PDP) via Shopify Admin API. Verdict: **PRÊT À PUBLIER**,
  aucun écart bloquant; 3 items signalés pour confirmation visuelle manuelle (provenance Unsplash
  des tuiles, compte exact des swatches couleur côté app, dernier coup d'œil liquid runtime au
  storefront preview). Live (`160059195497`) non touché.
- **`scripts/preview-ready-audit.mjs` / `preview-audit-pdp.mjs` / `preview-audit-tiles.mjs`.**
  Scripts d'audit en lecture seule (GET assets/pages + une requête GraphQL menus) qui produisent
  le checklist : position de la section vidéo, gate hover desktop, autoplay mobile, méga-menu,
  tuiles, why_us, mentions livraison, page Voyez-le, et blocs PDP (eyebrow / Judge.me / ATC navy /
  cross-sell / swatches bilingues).

### Tooling
- Mise à jour gstack `1.57.6.0 → 1.57.10.0` (global, hors dépôt). `/review` `/qa` `/ship` `/cso`
  vérifiés au chargement post-MAJ.

## [0.5.53.32] - 2026-06-11

### Fixed (Aosom video — product 7793455792233 / SKU 84B-146BU)
- **Re-ingested the 84B-146BU product video.** Force-replaced the existing READY media
  (`gid://shopify/Video/39506307907689`) with a fresh upload from the Turso `products.video`
  URL via the validated pipeline (stagedUploadsCreate → GCS upload → productCreateMedia →
  poll READY). New media `gid://shopify/Video/39508139671657` is READY on the live product;
  `video_ingest_log` upserted.

### Added (tooling)
- **`scripts/reingest-84B146BU.mjs`** — single-SKU force re-ingest. Uploads + attaches the
  new video and polls READY **before** deleting the prior media, so a mid-pipeline failure
  can never strand the live product with no video. Download/upload timeouts, a `gql()` data
  guard, and timeout-state logging were added under `/review`.

### Security (/cso daily audit, 8/10 gate)
- No P0/P1. Auth/proxy, 9 cron-secret gates, SQL builders, the SSRF guard, CI, and secrets
  verified clean. `bun audit`: 6 moderate / 0 high-critical, none reachable. Appended
  **P3-8** (bump dompurify/ws) and **P3-9** (operator-script SSRF parity note) to
  `docs/SECURITY-BACKLOG.md`.

## [0.5.53.31] - 2026-06-11

### Fixed (home video section — preview theme 160213696617)
- **Repositioned "Voyez-le chez vous"** (`home-video-showcase`) above the product carousels:
  now directly after `shop_pay_home`, before `featured_sale` / `featured_collection2` in
  `templates/index.json`. Higher visibility for the video gallery on the homepage.
- **Desktop perf fix (≥750px):** static product poster, MP4 loads + plays on hover/focus only
  (`preload="none"`, no upfront fetch); 4 of 6 cards shown in a single row. Eliminates the
  upfront download of multiple videos on desktop page load.
- **Playback gated on input capability, not viewport width** (`(hover:hover) and (pointer:fine)`):
  touch tablets ≥750px now autoplay via IntersectionObserver instead of being stuck on a hover
  that never fires (review finding). Mobile (<750px) unchanged: all 6 cards, lazy autoplay.

### Added (deploy + QA tooling)
- **`scripts/apply-video-section-fix.mjs`** — guarded apply (preview-only; live theme aborted) of the
  section + index reorder.
- **`scripts/verify-video-section-fix.mjs`** — 14 structural checks against the live preview asset.
- **`scripts/qa-render-harness.mjs`** — builds a standalone browser harness from the deployed asset to
  exercise the desktop/tablet/phone branches in headless Chromium (4 scenarios, 0 bugs).
- **`scripts/inspect-video-state.mjs`** / **`scripts/dump-video-section.mjs`** — read-only inspection helpers.

## [0.5.53.30] - 2026-06-11

### Added (batch video ingest — top-30)
- **`scripts/aosom-video-ingest-batch.mjs`.** Batch sibling of the single-product ingest: attaches
  each top-30 SKU's `products.video` Aosom MP4 to its Shopify product as VIDEO media via
  `stagedUploadsCreate(VIDEO)` → multipart POST to the staged GCS target → `productCreateMedia` →
  poll `status` to `READY`. Throttled to ≤2 Shopify req/s. `--dry-run` (default) lists candidates;
  `--apply` executes. Idempotent on three layers: `video_ingest_log` `READY` skip, in-run
  sibling-product dedup (one product carries one video), and a Shopify-side existing-`READY`-video
  skip. Logs every outcome to Turso `video_ingest_log` (matches the live schema, adds a nullable
  `error` column; atomic delete-then-insert upsert).
- **Applied (live):** 17 SKUs with a video URL → 14 unique products. **12 ingested / 5 skipped / 0
  errors** (3 sibling pairs deduped + the 3 already-validated test products). All 14 products now
  carry exactly one `READY` video. Note: these products are currently unpublished to the Online
  Store, so the videos render once each is published. See `docs/DATA-OPS-LOG.md` (2026-06-11).

## [0.5.53.29] - 2026-06-12

### Added (video ingest 2+3) / Security (SSRF P2-6 fix)
- **C1 — Aosom video ingest for the other 2 test products** (`apply-video-ingest.mjs`,
  Mat-authorized): `01-0893` + `120307-025` ingested (staged → multipart POST to GCS 204 →
  productCreateMedia → **READY**), logged to Turso `video_ingest_log`. Idempotent — `01-0415`
  skipped (already has a video). **Final: 3/3 READY.** Pipeline validated end-to-end.
- **C2 — SSRF P2-6 fixed** (`classifyImageBackground`): now calls `assertPublicHttpsUrl(new
  URL(url))` before the fetch and uses `redirect: "error"` (no auto-follow into internal
  hosts); any violation → `"unknown"` failsafe. The guard was extracted to a dependency-free
  `src/lib/url-safety.ts` (re-exported from `image-composer.ts`) so `variant-merger` doesn't
  pull the config/sharp graph. Unit-tested (http/localhost/127.*/169.254.*/10.*/malformed all
  → `"unknown"`, network never hit). Marked **RESOLVED** in `docs/SECURITY-BACKLOG.md`.
- `tsc` clean, **774 tests** green.

## [0.5.53.28] - 2026-06-12

### Changed / Added (swatches + EN parity on PREVIEW; first real video ingest)
- **C1 — full FR+EN swatch map** (`apply-swatches-full.mjs`, PUT 200): replaced the PDP swatch
  color map in `main-product.liquid` with the complete 69-entry FR+EN map (gris clair, bleu
  ciel, sauge, lavande, violet, bambou, rotin, acier, bronze, cuivre, lin, mixte gradient, …).
- **C2 — EN parity featured_sale + cross-sell** (`apply-en-parity.mjs`, 3× PUT 200): these are
  user-set native section values (NOT localizable via locale files / public Translations API),
  so true bilingual rendering was added in the section liquids — `related-products.liquid`
  heading → "You might also like", `featured-collection.liquid` sale subtitle → "Unbeatable
  prices on our favourite picks." (both gated on the FR text so other instances are
  unaffected). The requested `locales/en.default.json` keys were added too (inert for user
  values; documented).
- **C3 — first REAL Aosom video ingest** (`apply-video-ingest-1.mjs`, Mat-authorized test on
  **1 product only**): full pipeline validated — stagedUploadsCreate(VIDEO) → 3.5 MB multipart
  POST to GCS (204) → productCreateMedia → polled **READY** (15 s) → logged to Turso
  `video_ingest_log`. Product `01-0415` (gid 7798393897065). httpMethod is POST (GCS policy
  form), not PUT. Idempotent (skips if the product already has a video). **The other 2 products
  await Mat's validation.** `tsc` clean, 773 tests green.

## [0.5.53.27] - 2026-06-11

### Security (docs-only — `/cso` daily audit, no code change)
- **`/cso` audit (code surface since 2026-06-08, PRs #149–#155).** Appended a dated entry to
  `docs/SECURITY-BACKLOG.md`. One new **P2-6**: `classifyImageBackground`
  (`variant-merger.ts:289`) fetches product image URLs with a raw `fetch` and no SSRF guard —
  no HTTPS enforcement, no internal-host denylist, default auto-follow redirects — unlike the
  hardened `downloadImage`/`assertPublicHttpsUrl` path. Rated P2 (blind, GET-only,
  supplier-feed source). Fix noted in the backlog (reuse `assertPublicHttpsUrl` + manual
  redirects). Verified clean: `stripLeadingHeading` regex (no ReDoS), `/api/video-serve`
  (id-validated, DB-controlled paths), `/api/catalog/stats` (middleware-gated, counts only),
  secret scan.

## [0.5.53.26] - 2026-06-12

### Changed (PREVIEW theme `160213696617` + preview-only menu — live untouched)
- **Enfants mega-menu.** Uploaded 2 Unsplash assets (`cat-enfants-furniture.jpg`,
  `cat-enfants-toys.jpg`) for the Enfants mega cards and repointed the **Enfants parent → the
  unified `enfants` collection** (37 products) via `menuUpdate` on `preview-main-menu` (children
  Jouets/Meubles preserved). Kept dedicated collections rather than `?type=` filters (the
  collection's product types are Google-taxonomy strings, and the mega resolves images by handle).
- **PDP color swatches.** `sections/main-product.liquid` now renders the "Couleur"/"Color"
  variant option as round color swatches (name→hex map FR/EN, partial-match fallback); the
  selected swatch gets a gold `#D4A853` ring. Non-color options keep text buttons. Layered on
  Dawn's picker (no snippet change). QA `scripts/verify-enfants-swatches.mjs`: 10 ✅.

## [0.5.53.25] - 2026-06-11

### Changed (Phase 6 — voice + cross-sell + final audit, PREVIEW `160213696617` only)
- **C1 — Québécois voice on the homepage** (`apply-phase6-voice.mjs`, PUT 200): `featured_sale`
  subtitle "Des prix imbattables sur nos coups de cœur du moment."; `why_us` 4 warmer titles
  (incl. "On est d'ici. On vous répond en français."); `shop_pay` naturalness tweaks
  ("Aucun intérêt", "Approbation instantanée"); announcement bar → "Livraison gratuite au
  Canada · Retours 30 jours · Paiement sécurisé".
- **C2 — curated PDP cross-sell** (`apply-phase6-crosssell.mjs`, PUT 200): the existing
  `related-products` section (Shopify category recommendations + card-product) re-titled
  **"Vous aimerez aussi"**, limited to **4** products. (Config lives in `product.json`, not
  `main-product.liquid`; sold-out moot under dropship.)
- **C3 — final theme audit** (`verify-final-audit.mjs` → `docs/final-theme-audit.md`):
  **18 ✅ / 0 ❌**. Verdict **PRÊT À PUBLIER**, with 2 non-blocking follow-ups (FR color
  swatch config to confirm; EN parity on 2 native settings).
- EN note: `featured_sale` subtitle + `related-products` heading are native monolingual
  settings (FR shown); a theme translation would localize them.

## [0.5.53.24] - 2026-06-11

### Added / Changed (C3 — leading-heading strip + on-push guard)
- **On-push guard.** New pure `src/lib/html-utils.ts` `stripLeadingHeading()` removes a single
  leading `<h1>/<h2>/<h3>` from a description (idempotent, only the first element). Wired into
  `shopify-client.ts` so **new imports** never reintroduce the "duplicate title" marketing
  heading. Tested: `tests/html-utils.test.ts` (8 cases).
- **Backfill applied.** `scripts/apply-strip-h2.mts` (reuses the same helper) stripped the
  leading heading on **26/26** affected products via `productUpdate` (2 req/s, idempotent;
  re-run = 0). Many removed headings also carried the brand (Aosom/Outsunny/Qaba), now gone.
- `tsc` clean, **773 tests** green (765 + 8 new).

## [0.5.53.23] - 2026-06-11

### Added (PREVIEW theme `160213696617` only — live untouched)
- **Home "Voyez-le chez vous" video section.** New `sections/home-video-showcase.liquid`: a
  responsive grid (3/2/1) of **6** product videos (Aosom MP4s) on `#FAFAF8` with navy DM Sans
  titles. Each card autoplays muted/looped **only when scrolled into view** (IntersectionObserver
  + `preload="none"`, so no MP4 downloads on initial load), shows a poster + a navy hover overlay
  with the live title/price (`all_products[handle]`), and links to the product. Added to
  `index.json` after the carousels. The 6 products were filtered to active+published. QA
  `scripts/verify-home-video.mjs`: 10 ✅.
- **`docs/pagespeed-audit.md`** — read-only home perf audit: healthy (0 render-blocking JS, DM
  Sans loaded + preloaded, 102/121 images lazy); refinements flagged (width/height on 6 images,
  lazy on 18 more, trim ~45 KB inline JS).

## [0.5.53.22] - 2026-06-11

### Added (3 data dry-runs — read-only, no writes)
- **C1 — collection match counts** (`scripts/collections-match-dry-run.mjs`): tested the 4
  proposed smart-collection rules against all 502 products. Électronique **18** (mostly
  electric ride-on toys), Décoration **25** (mixes outdoor lighting), Jardin **195** (too
  broad), Enfants **37** (cleanest). No collection created.
- **C2 — EN-title parity** (`scripts/en-titles-parity-dry-run.mjs`): the 7 A1-cleaned products
  still carry the brand in their **EN** titles (6 Translations API, 1 `custom.title_en`
  metafield). **7/7 would change**; before/after reported. No writes.
- **C3 — P0 remediation audit** (`scripts/p0-remediation-audit.mjs`): leading marketing
  heading in `body_html` still present on **26/502** active products (the "duplicate title"
  culprit — a **data** fix, not CSS; some headings repeat the brand); `##` markdown **0/502**;
  the draft "2 H1" is the draft→home redirect, **not a PDP bug** (5 drafts; published PDPs = 1
  H1). No security P0/P1 outstanding.
- Report: `docs/data-chantiers-dry-run.md`. `tsc` clean, 765 tests green. All apply steps
  await Mat's validation.

## [0.5.53.21] - 2026-06-11

### Changed (uniform mega-menu + hero buttons — PREVIEW `160213696617` only, live untouched)
- **Catalog-fit uniform mega-menu.** A collection audit showed the store can't support a
  4-card mega for all 8 proposed categories — **no electronics** (0 collections), and
  Déco/Jardin/Enfants lack dedicated collections. Per Mat's decision (catalog-fit): image
  mega-menus for **Mobilier extérieur (4) · Meubles (4) · Animaux (3) · Enfants (2)**;
  **Rabais 🔥 · Jardin · Coups de cœur · Catalogue** as direct links; **Électronique + Déco
  dropped**. `snippets/mega-menu.liquid` now carries **13 image cards** (Unsplash, navy
  overlay `rgba(27,42,74,.34)`, DM Sans Bold, hover `scale(1.02)`); `header-mega-menu.liquid`
  delegates to it. Separate `preview-main-menu` (menuUpdate); live `main-menu` untouched.
  Script: `apply-menu-uniform-preview.mjs` (idempotent, self-contained).
- **Hero buttons visibility fix** (`lc_hero`): primary = solid navy `#1B2A4A` + gold border;
  secondary = semi-transparent white + navy text + gold border; title/subtitle `text-shadow`;
  bottom gradient overlay (transparent → `rgba(0,0,0,.45)`) + button drop-shadow so the CTAs
  stand out against the photo. Script: `apply-hero-buttons-preview.mjs`.
- **Verification** (`verify-menu-uniform-preview.mjs`): **23 ✅ / 0 ❌** (incl. live
  `main-menu` untouched + liquid tag-balance sanity on both edited snippets).

## [0.5.53.20] - 2026-06-11

### Changed (PREVIEW theme `160213696617` only — live untouched)
- **Phase 4 — PDP redesign.** `sections/main-product.liquid`: added a category **eyebrow**
  (`product.type`, navy uppercase DM Sans) above the H1, the **Judge.me preview badge under the
  H1** (metafield-badge placement), and a **navy `#1B2A4A` ATC button** (radius 4px, hover
  lighter, full-width on mobile). `snippets/price.liquid`: shows **"Économisez X$" only when the
  discount ≥ 10 %**. `templates/product.json` `trust_badges`: under-ATC reassurance converted
  from emoji (🚚🔄🔒⭐) to **navy thin-line SVG** (Livraison gratuite · Retours 30 j · Paiement
  sécurisé · Service québécois). Gallery unchanged (media[0] already featured). QA
  `scripts/verify-pdp-redesign.mjs`: 8 ✅.

## [0.5.53.19] - 2026-06-11

### Docs
- **Pre-publish audit checklist (read-only, no writes).** `docs/pre-publish-checklist.md`
  compares the preview theme `160213696617` against the live `160059195497` and checks SEO,
  home content, performance, and theme security before publishing. Verdict: **publish-ready**,
  26 ✅ / 3 ⚠️ / 0 ❌. The ⚠️ items: confirm the preview render has no liquid error via admin
  Theme → Preview; confirm the Meta Pixel (absent from `theme.liquid` + rendered HTML — may be
  a sandboxed Web Pixel via the Facebook app); plus notes on `preview-main-menu` and the popup
  10% code (Klaviyo flow). Scripts: `scripts/pre-publish-audit.mjs`, `pre-publish-followup.mjs`.

## [0.5.53.18] - 2026-06-11

### Added (PREVIEW theme `160213696617` only — live untouched)
- **First-order discount popup.** New `entry_popup` custom-liquid section: a discreet 10%-off
  email capture (navy/gold DM Sans, FR/EN), opens after 5 s OR 50 % scroll, once per visitor
  (`localStorage`), with close ×/overlay/Esc, mobile-friendly. Email submits via a plain
  Shopify `form_type=customer` newsletter form (→ Klaviyo), not `/api/price-alert`. The 10%
  code itself is delivered by the Klaviyo Welcome flow (attach a discount code there).

### Changed (PREVIEW)
- **"Pourquoi nous choisir" (`why_us`) premium.** 4 distinct points with navy thin-line SVG
  icons on `#FAFAF8`: Catalogue 490+ produits · Livraison gratuite au Canada · Retours faciles
  30 jours · Service client québécois. The reassurance "livraison gratuite" now lives here once.
- **Reduced repetition / polish.** Dropped the "Livraison gratuite" span from `lc_trustbar`
  (home "livraison gratuite" = 2: announcement bar + why_us). Removed the redundant all-caps
  `rich_text` strip. Stripped the 🔥 from the "Meilleures offres du moment" heading.

### Added
- **`docs/preview-final-audit.md`** — read-only audit (livraison/emojis/CAPS/redundancy). QA
  `scripts/verify-polish-final.mjs`: 8 ✅. Scripts under `scripts/*polish*` (preview-guarded).

## [0.5.53.17] - 2026-06-11

### Changed (navigation + hero premium — PREVIEW theme `160213696617` only, live untouched)
- **Premium navigation with image mega-menu.** The shared `main-menu` is store-wide (editing
  it would change the live storefront), so a **separate `preview-main-menu`** was created and
  only the preview theme's header repointed at it (live keeps `main-menu`). New top categories:
  **Rabais 🔥 · Mobilier extérieur · Meubles · Jardin · Animaux · Déco · Catalogue**. New
  `snippets/mega-menu.liquid` renders image cards (8 Unsplash photos keyed by the collection
  handle in each link's URL, navy `#1B2A4A` / gold `#C17F3E`, DM Sans) for the two mega items
  (Mobilier extérieur, Meubles, 4 sub-categories each → existing collections);
  `snippets/header-mega-menu.liquid` now delegates the mega panel to it. Sticky header already
  on (`reduce-logo-size`). Scripts: `apply-nav-preview.mjs`, idempotent.
- **Hero refonte** (`templates/index.json` `lc_hero`): headline → "Meublez votre espace à
  votre image.", subtitle → "Mobilier moderne, livraison gratuite partout au Canada.", two
  CTAs (navy primary "Magasinez maintenant" → /collections/all; outline-gold secondary "Voir
  les rabais" → /collections/rabais), and a floating badge "⭐ Service québécois · Retours 30
  jours". Existing `lc-hero.jpg` kept. Bilingual FR/EN. Script: `apply-hero-preview.mjs`.
- **Verification** (`verify-nav-hero-preview.mjs`): **17 ✅ / 0 ❌** (incl. live `main-menu`
  confirmed untouched).
- **Flag:** no dedicated "Déco" collection exists — "Déco" currently points to
  `meubles-et-decorations` (same as Meubles). Mat to create/curate a real Déco collection if
  he wants it distinct.

## [0.5.53.16] - 2026-06-11

### Changed (PREVIEW theme `160213696617` only — live untouched)
- **Homepage premium — shipping mentions.** Reduced "livraison gratuite" on the home from 4
  to 2 (kept announcement bar + `lc_trustbar`). Replaced `lc_hero` H1 ("Livraison gratuite au
  Canada" → "Satisfaction garantie 30 jours") and the `why_us` truck icon ("Livraison gratuite"
  → "Plus de 490 produits").
- **Homepage premium — category tiles.** Replaced the native `collection_list` ("Magasinez par
  catégorie", 6 plain cards) with a `cat_tiles` custom-liquid grid: Unsplash lifestyle
  backgrounds (uploaded as `assets/cat-tile-1..6.jpg`), navy `#1B2A4A` 50% overlay, white DM
  Sans Bold bilingual titles, hover `scale(1.02)` + lighter overlay, responsive 3×2 / 2-col.

### Added
- **`docs/homepage-audit.md`** — read-only audit (sections/order, navigation, "livraison"
  occurrences, category buttons) produced before any change. QA: `scripts/verify-premium.mjs`
  all ✅. Scripts under `scripts/*premium*`, `homepage-audit.mjs` (preview-guarded).

## [0.5.53.15] - 2026-06-10

### Added (Phase 3 — Aosom video ingest, DRY-RUN)
- **`scripts/aosom-video-ingest-dry-run.mjs`** (read-only): validates the Shopify API path
  for attaching Aosom MP4s to products without ingesting anything.
  - **Scopes:** token has `write_products` ✅ but is **missing `write_files` / `read_files`**
    (the Phase-0 audit had assumed `write_products` sufficed).
  - **API test:** `stagedUploadsCreate(resource: VIDEO)` **succeeded for all 3** tested
    top-30 SKUs (17/30 have a `products.video` URL) — returned GCS staging targets +
    `external_video_id`, proving product videos route through the **product-media** path
    (covered by `write_products`), not the Files API. **No upload, no product change.**
  - Report: `docs/aosom-video-ingest-dry-run.md`. Real ingestion (upload bytes +
    `productCreateMedia` + poll to READY) is **NOT** done — awaiting Mat's validation.

## [0.5.53.14] - 2026-06-10

### Added (Phase 2 — lifestyle featured image, DRY-RUN)
- **White-background detection for featured-image selection.** `variant-merger.ts` gains an
  async curation path: `classifyImageBackground` downloads an image (≤5s, ≤2MB) and measures
  the near-white pixel ratio in its outer-10% border via `sharp` (lazy-imported); >80% reads
  as a white studio background, <80% as lifestyle. `selectProductImagesAsync` orders images
  lifestyle-first (URL regex OR border analysis) → CSV order (unknown/failed) → white
  backgrounds last, keeping the sub-800px filter and 8-image cap. Every failure path
  (timeout, oversize, decode/network error) degrades to "keep CSV order" (failsafe).
- **Job 3 integration:** `import-pipeline.ts` (`queueForImport`) now curates images via the
  async path, so **new imports** get the lifestyle-first ordering. The daily sync is
  untouched (the sync URL-only `selectProductImages` stays for catalog-scale paths).
- **DRY-RUN report:** `scripts/lifestyle-image-dry-run.mts` (read-only) ran the heuristic on
  the 30 top-seller SKUs (docs/audit-pdp-video.md). **24/30 would switch their featured image
  from a white-studio shot to a lifestyle shot**; 6 already lifestyle. Report:
  `docs/lifestyle-image-dry-run.csv`. No Shopify/DB writes. Backfill of existing products
  awaits Mat's validation.
- Tests: `classifyImageBackground` + `selectProductImagesAsync` covered (sharp-generated
  fixtures, injected fetch, failsafe). Full suite 765 green, `tsc --noEmit` clean.

## [0.5.53.13] - 2026-06-10

### Changed (PREVIEW theme `160213696617` only — live untouched)
- **B2 — removed fabricated testimonials.** The "Évaluations de nos clients" multicolumn (5
  invented reviews, 2 "Anonyme") was removed from `index.json` rather than replaced with new
  fake named testimonials (deceptive advertising). The real Judge.me widget stays.
- **B3 — carousels 3 → 2.** Removed `featured_collection1` ("Mobilier extérieur"), which
  overlapped "Coups de cœur" by ~93% (217/≈233 products). Kept "Meilleures offres" (rabais) +
  "Coups de cœur".
- **B3 — reduced "livraison gratuite" repetition** on the home from 8 mentions to 3 (kept the
  hero headline + reassurance bar + structural `why_us` icon; removed/reworded `lc_story2`,
  `lc_trust`, `lc_howit`, `shop_pay_home`, `rich_text`).
- **Preview SEO finalize.** Applied A3 (og:image) + A4 (meta description) to the preview too,
  so promoting it does not revert the live SEO. Removed the earlier duplicate og injection.

### Added
- **`docs/preview-qa-report.md`** — automated QA across the live storefront + preview assets:
  **16 ✅ / 0 ❌ / 0 ⚠️**. Scripts under `scripts/*qa*`, `apply-homepage-improvements.mjs`,
  `apply-preview-seo-finalize.mjs` (all preview-guarded).

## [0.5.53.12] - 2026-06-10

### Fixed (P0, PREVIEW theme `160213696617` — live untouched)
- **featured-collection Liquid render error.** The Phase-1 `where: 'available'` pre-filter
  produced a plain Array, which `{% paginate %}` rejects: *"Array 'cc_available_products' is
  not paginateable"* (`sections/featured-collection.liquid:108`). Restored pagination over
  `section.settings.collection.products` (the original working construct) and moved the
  availability check **inside** the loop (`{%- if product.available -%}`). Keeps the
  sold-out-skip intent without the broken array; fixes all featured-collection instances
  (one shared section file). Verified: 0 `cc_available_products` remain.

## [0.5.53.11] - 2026-06-10

### Changed (PREVIEW theme `160213696617` only — live untouched)
- **B4 — fixed the duplicate "500" social-proof numbers on the home.** Real counts:
  497 active products (not 500+, so the claim was slightly overstated). In
  `templates/index.json`: `lc_hero` and `lc_howit` product counts → "490" (497 rounded down
  to the nearest ten, conservative + accurate); `lc_trust` H2 "Plus de 500 familles
  canadiennes nous font confiance" (unverifiable, duplicate number) → "Satisfaction garantie
  30 jours" / "30-day satisfaction guarantee" (verifiable via the 30-day return policy). 6
  string replacements, verified by re-read (0 stale "500" social-proof strings remain).
  `scripts/apply-social-proof-preview.mjs` (hard-aborts if not the unpublished preview).

## [0.5.53.10] - 2026-06-10

### Changed
- **A2 — quantity steppers removed from product cards (PREVIEW `160213696617` only).**
  The +/- steppers appeared on cards only where a section used `quick_add: "bulk"`
  (single-variant → `card-product.liquid` renders `quantity-input`). The idempotent
  `scripts/preview-card-fixes.mjs` switches those to `quick_add: "standard"` (keeps a single
  add-to-cart button, drops the stepper) across `templates/index.json` (3 home carousels)
  and `templates/collection.json` (1). Quantity belongs on the PDP, not the card.

### Not applied
- **"Default Title" variant label on cards.** A full theme scan found **no visible
  `variant.title` render** on cards (only aria-labels, already de-verbosed by the Phase-1
  `fr.json` change). There is nothing to guard with `{% unless variant.title == 'Default
  Title' %}`. Awaiting an example card URL from Mat to locate the actual source.

## [0.5.53.9] - 2026-06-10

### Docs
- **B1 — discount credibility audit (dry-run, no writes).** `scripts/discount-audit.mjs`
  scans all 502 Shopify products (read-only GraphQL) for variants with
  `compareAtPrice > price`, computes the headline discount %, and buckets it against the
  ≥10% strikethrough rule. Result: 28 on-sale products — **0 below 10%** (nothing to remove),
  24 in 10–40% (ok), 4 above 40% (review). Report in `docs/discount-audit.csv`
  (product_id, title, price, compare_at_price, discount_pct, bucket). No product writes; no
  remediation applied (awaiting decision).

## [0.5.53.8] - 2026-06-10

### Changed (LIVE theme `160059195497` — authorized)
- **A3 og:image on the home — LIVE.** Patched `snippets/meta-tags.liquid` with an
  `{% if request.page_type == 'index' %}` branch so the homepage og:image is the 1200×630
  Unsplash patio asset (`assets/og-image-social.jpg`, uploaded to the live theme) instead of
  the 488px logo. Single og:image tag (the earlier `layout/theme.liquid` injection that
  duplicated the tag was reverted from backup). Other page types keep `page_image`.
- **A4 home meta description — LIVE.** Not settable via the public Admin API (the
  `global.description_tag` metafield is ignored by the theme; the home is not a Page). Applied
  via the same index-branch theme approach in `layout/theme.liquid` (`<meta name="description">`)
  and `meta-tags.liquid` (`og_description` → og/twitter): the home now uses the FR V1 text;
  other pages unchanged.

### Removed
- **Orphan shop metafields** `global.description_tag` and `global.og_image` deleted — they were
  created earlier but never read by the theme (verified no render effect).

### Ops
- `docs/DATA-OPS-LOG.md` logs the live writes (with backups). Scripts:
  `apply-seo-metafields.mjs`, `apply-og-live-v2.mjs`, `apply-meta-desc-live.mjs`,
  `verify-og-live.mjs`.

## [0.5.53.7] - 2026-06-10

### Changed
- **Phase 1 anti-cheap PDP/home fixes — PREVIEW theme `160213696617` only** (never live
  `160059195497`). Applied via the idempotent `scripts/preview-pdp-cheap-fixes.mjs` (Asset
  API, anti-clobber guards, JSON validation):
  1. **Duplicate PDP title** removed — `sections/main-product.liquid` rendered the title
     twice (`<h1>` + a redundant `<h2 class="h1">` link); now a single clean `<h1>`.
  2. **Verbose quantity labels** shortened at the root — `locales/fr.json`
     `quantity.decrease/increase` were "Réduire/Augmenter la quantité **de {{ product }}**";
     now sober "Réduire/Augmenter la quantité" (fixes PDP, cart, featured at once).
  3. **Emoji reassurance badges → thin-line navy (#1B2A4A) SVG.** The home `why_us`
     multicolumn (🚚🏆🔄📞 titles) became a custom-liquid row of inline SVG icons
     (livraison / qualité / retours / support); announcement-bar emojis (🚚🔄🔒⭐) stripped
     for clean text (SVG impractical in a text strip).
  4. **Sold-out products excluded from carousels** — `sections/featured-collection.liquid`
     now pre-filters `collection.products | where: 'available', true`, so home carousels
     (Meilleures offres, Coups de cœur) and any featured-collection skip out-of-stock items.
- **Not applied: literal "##" in descriptions.** A full scan found **0/502** product
  descriptions contain "##"; the description block renders raw HTML with nothing to strip.
  Flagged for Mat (needs a specific example URL — likely a custom_liquid block or metafield).

## [0.5.53.6] - 2026-06-10

### Changed (preview theme `160213696617` only — live untouched)
- **A3 og:image:** uploaded an Unsplash 1200×630 patio-lifestyle image as
  `assets/og-image-social.jpg` and injected `<meta property="og:image">` (via `asset_url`)
  before `</head>` in the preview `layout/theme.liquid`. Caveat documented: it coexists with
  Shopify's `content_for_header` og:image (2 tags) — the clean fix remains the admin Social
  sharing image setting. `scripts/og-unsplash-search.mjs` + `apply-og-newsletter-preview.mjs`.
- **A5 newsletter dedup:** removed the home-body `lc_newsletter` ("Restez à l'affût") section
  from the preview `templates/index.json` (section + `order`); kept the site-wide footer
  `newsletter_DPwWK7`. Klaviyo (account XAvTkS) unaffected — both were native Shopify forms
  feeding the Shopify→Klaviyo sync.

### Docs
- **A4 meta description:** `docs/HOME-META-DESCRIPTION.md` now states the final chosen V1 text
  and the exact admin path (Online Store → Preferences → Homepage meta description) — not
  API-writable. `docs/DATA-OPS-LOG.md` logs the three preview-theme writes. The apply script
  hard-aborts if the target is the live theme or not unpublished.

## [0.5.53.5] - 2026-06-10

### Added
- **A1 supplier-brand title cleanup — applied.** New `scripts/brand-cleanup-dry-run.mjs`
  scans all products via Admin GraphQL for Aosom house-brand tokens leaking into `title`
  (Outsunny, HOMCOM, Aosom, Vinsetto, Kleankin, Zonekiz +
  Soozier/Qaba/PawHut/Sportnow/Aiyaplay/Rosefray; third-party makers like Teamson
  excluded). Cleans the title (brand removed, double space/comma and orphan separators
  tidied, word-joining hyphens like "Brise-Vue" preserved, handles untouched). Vendor left
  unchanged ("Aosom"), per Mat. **7 of 502 titles affected and updated** via `--apply`
  (`productUpdate`, title only); post-write re-scan confirms 0 remaining. Dry-run report:
  `docs/brand-cleanup-dry-run.csv` (UTF-8 BOM).

## [0.5.53.4] - 2026-06-10

### Docs
- **A4 — Homepage meta description rewrite proposed.** Current description is ~230 chars in
  shouty CAPS with "free shipping" twice. `docs/HOME-META-DESCRIPTION.md` proposes two
  ~145-char natural-language FR variants (seasonal/local vs evergreen catalogue) with a
  recommendation. The home renders `{{ page_description }}` from the shop-level
  **Online Store → Preferences → Homepage meta description** SEO setting — not a theme file
  and not writable via the public Admin API — so the doc gives the exact admin path. No
  live-theme edit.

## [0.5.53.3] - 2026-06-10

### Docs
- **A3 — Social sharing image (og:image) documented.** The home og:image is currently the
  488px logo, not a 1200×630 lifestyle image. Diagnosed (`scripts/audit-home-meta.mjs`) that
  og:image is the shop-level **Online Store → Preferences → Social sharing image** setting —
  not a theme file and not writable via the public Admin API (Shopify injects it via
  `content_for_header`, falling back to the logo). `docs/SOCIAL-SHARING-IMAGE.md` gives the
  exact admin steps + a 1200×630 lifestyle-image recommendation. No live-theme edit.

## [0.5.53.2] - 2026-06-10

### Docs
- **PDP + video Phase 0 audit (read-only).** `docs/audit-pdp-video.md` answers the 6
  Phase-0 questions with exact `file:line` citations and live Shopify/Turso evidence:
  featured-image selection (`selectProductImages`, lifestyle-URL promotion else CSV order),
  the Aosom CSV `Video` MP4 field (2210/11126 products populated), the Shopify video media
  path + granted scopes (`write_products` yes, `read_orders` no), the PDP title/`##` finding
  (published pages clean; symptom traced to draft-URL→home redirect + leading marketing
  `<h2>`), the home carousels (featured-collection on `rabais`/`coups-de-coeur`/
  `mobiliers-exterieurs-et-jardins`, best-selling sort, no sold-out filter under dropship),
  and a top-30 best-seller shortlist by inferred stock velocity. Read-only diagnostic
  scripts under `scripts/audit-*.mjs`. No writes performed.

## [0.5.53.1] - 2026-06-09

### Docs
- **Google Customer Reviews setup documented (no theme change).** The requested injection of
  the GMC survey opt-in (merchant `5804673777`) into the order-confirmation page is not
  possible on this store: theme `160059195497` is Online Store 2.0 (no `checkout.liquid` /
  order-status section), the plan is Basic, and the confirmation page is checkout-owned. The
  legacy injection points (order-status Additional Scripts and `order_status` ScriptTags) were
  disabled by Shopify on 2025-08-28. Added `docs/GOOGLE-CUSTOMER-REVIEWS-SETUP.md` (runbook for
  the supported Google & YouTube channel app + Merchant Center path) and a `docs/DATA-OPS-LOG.md`
  entry. No theme/app code changed; no Shopify writes performed.

## [0.5.53.0] - 2026-06-09

Live Shop Pay widget cleanup on the product page + the 2026-06-09 security audit.

### Changed
- **Shop Pay finance block (live theme `160059195497`, `templates/product.json`).**
  The `shop_pay_finance` block computed its own "Payez en 4 × $XX avec Shop Pay" line
  (`price ÷ 4`), which can diverge from the real Shop Pay Installments terms. Replaced it
  with a branded navy/gold banner carrying no hardcoded figure, plus a CSS rule enlarging the
  **native** `<shopify-payment-terms>` widget (`font-size:18px; font-weight:600`) so Shopify
  renders the actual installment amounts. Neutral wording ("plusieurs versements", not "sans
  intérêts") to avoid an inaccurate interest-free claim on the storefront. Applied via the new
  idempotent `scripts/fix-shop-pay-widget.mjs` (anti-clobber guard, PUT confirmed 200).
- **`scripts/_shopify-lib.mjs`**: corrected a stale comment — theme `160059195497` is now
  `role:main` (published/live), no longer the unpublished preview copy.

### Security
- **`/cso` daily audit (8/10 gate) — no P0/P1.** `docs/SECURITY-BACKLOG.md` gains the
  2026-06-09 section covering #125/#126/#127 and the theme edit. Verified clean: all 9 cron
  routes self-gate (`verifyCronSecret` + `timingSafeEqual`), the new paid `/api/videos/generate`
  route is session-gated, price-alert uses a server-side baseline price. New **P3-7** (extract
  the copy-pasted `verifyCronSecret` into a shared `lib/cron-auth.ts` helper); **P3-5/P3-6**
  (video-serve path containment + redirect host allowlist) re-confirmed still open.

## [0.5.52.0] - 2026-06-09

Recâblage du pipeline vidéo sur `video_jobs` comme source de vérité unique
(suite à la note PR #118). Le moteur Kling était branché à l'UI mais orphelin —
il ne faisait que mettre un job en file sans jamais rendre la vidéo — et un
`setDraftVideoPath` mort écrivait encore dans `facebook_drafts.video_path`.

### Changed
- **Kling rendu via `/api/videos/generate` → `video_jobs`** (`route.ts`,
  `video-generate.ts`): la route accepte désormais `engine: 'ffmpeg' | 'kling'`.
  Nouveau `runKlingGeneration` qui lance `generateKlingVideo` en arrière-plan et
  écrit `video_path`/`video_url` dans `video_jobs` via `updateVideoJob`. Échec
  rapide (400) quand Kling n'est pas configuré (`KLING_API_KEY` absent). Ajout de
  `selectProductImages` + `toKlingProduct`.
- **Durabilité Blob partagée**: extraction de `resolveDurableVideoUrl` (upload
  Vercel Blob + repli sur la route de streaming), désormais utilisée par les deux
  moteurs — les clips Kling sont donc servis correctement entre instances Vercel,
  comme la slideshow FFmpeg.
- **Dashboard**: Kling poste maintenant vers `/api/videos/generate` (rend la
  vidéo) au lieu de la file `/api/videos` (qui ne faisait que mettre en attente).

### Removed
- **`setDraftVideoPath` + `FacebookDraft.videoPath`** (code mort): plus rien
  n'écrivait dans `facebook_drafts.video_path`. La colonne reste (legacy) pour
  les lignes existantes; `video_jobs.video_path` est la source canonique.

## [0.5.51.0] - 2026-06-09

### Added
- **Cron instrumentation for the dashboard "Résumé du jour".** Wrapped the three
  remaining un-instrumented cron routes — `/api/cron/blog`, `/api/cron/content`,
  `/api/cron/csv-precache` — in `trackCron()`, so each run records success/error
  (+ message) in `cron_runs`. blog/content throw on total bilingual failure so it
  logs as `error` while keeping their existing 500 response shape. The feeds
  (`google`/`meta`/`meta_xml`/`pinterest`/`pinterest_en`) were already instrumented
  via `recordFeedSync`.

### Fixed
- **`trackCron` recording is now genuinely best-effort.** A `recordCronRun` failure
  (telemetry DB write) no longer turns a successful cron into a 500, nor masks the
  original error on the failure path — it is caught and logged. Matches the helper's
  documented contract. New `tests/cron-tracking.test.ts`.

## [0.5.50.0] - 2026-06-09

Catch-up version bump: four PRs merged to `main` without bumping VERSION/CHANGELOG
(VERSION stayed at 0.5.47.0–0.5.48.0 through these merges). This entry documents
them; no code change. Note: 0.5.49.0 was PR #121 (meta Dynamic Ads).

### Added
- **Klaviyo email flows + Umami verification** (#119): `scripts/setup-klaviyo-flows.mjs`
  creates the `Newsletter` list, bootstraps the `Price Drop Alert` custom metric, and
  builds the four core flows (Welcome Series, Abandoned Cart, Post-Purchase review
  request, Price Drop Alert) in **draft** via the Klaviyo API (revision `2025-01-15`
  for flow creation). Bilingual FR/EN templates; IDs recorded in
  `docs/KLAVIYO-FLOWS.md`. Confirmed Umami tracking is live on the storefront and
  documented API + no-key verification in `docs/UMAMI-SETUP.md`.
- **FFmpeg engine wired into the video dashboard** (#120): the "Générer" tab renders a
  real MP4 through `/api/videos/generate` (async job + status polling), surfacing the
  FFmpeg slideshow engine in the UI.
- **Catalogue improvements** (#123): advanced filters, bulk import, and a stats header
  on the catalogue page.

### Changed
- **Video renders → Vercel Blob + dashboard polish** (#122): `runFfmpegGeneration`
  uploads the rendered MP4 to Vercel Blob and stores the permanent `video_url`, so
  `GET /api/video-serve/:id` works across ephemeral Vercel instances (falls back to
  on-disk serving when no Blob token is set, and a transient Blob failure keeps the
  job `ready`). Dashboard: post-submit redirect to the queue tab + clearer empty
  states. `BLOB_READ_WRITE_TOKEN` documented in `.env.example` and
  `docs/VIDEO-PIPELINE-FFMPEG.md`.

## [0.5.49.0] - 2026-06-09

### Added
- **Meta Dynamic Ads foundation.** `createAdSet(adAccountId, params)` +
  `CreateAdSetParams` in `src/lib/meta-ads-client.ts` — creates a (PAUSED) ad set with
  nested `targeting` + `promoted_object`, defaulting to `IMPRESSIONS` /
  `LOWEST_COST_WITHOUT_CAP` / `OFFSITE_CONVERSIONS`. Complements the existing
  `createCampaign`.
- **`scripts/create-meta-dynamic-ads.mjs`** — builds the first catalog-retargeting
  campaign + ad set for `act_20658834` (catalog `1103064966519153`). **Dry-run by
  default** (prints payloads, sends nothing); `--apply` gated behind a token preflight
  and a required `--audience-id`. Both objects are created PAUSED.
- **`docs/META-ADS-SETUP.md`**: Dynamic Ads section (payloads, ODAX/`OUTCOME_SALES` and
  `product_set_id` caveats, audience requirement) + `createAdSet` in the API table.
- Tests: 3 new in `tests/meta-ads-client.test.ts` (catalog-sales objective, ad-set
  defaults, overrides).

## [0.5.48.0] - 2026-06-08

Merge of `feature/video-engines-publishing` into `main`. The `/api/video-serve/[id]`
route was resolved to main's `video_jobs`-based implementation (#115, below); the
entries here cover this branch's engine + publishing work.

### Added
- **Kling AI video engine** (`src/lib/video-engines/kling-client.ts`): turns a product's
  best photo into a cinematic 9:16 clip — picks the best image, generates a cinematic
  prompt via Claude (templated fallback), calls Kling `/v1/videos/image2video`, polls to
  completion (5min budget), downloads the clip, and runs a best-effort FFmpeg brand
  overlay (navy band + logo, `ffmpeg-brand.ts`). No-ops when `KLING_API_KEY` is unset.
- **Reels publishing**: `publishFacebookReel` in `facebook-client.ts` (resumable
  `/video_reels` start→upload→finish) and `publishReel({videoUrl,caption,pageId,locale})`
  in `social-publisher.ts` routing the Page token per locale. Instagram Reels already
  shipped via `instagram-client.publishReel`.
- **`facebook_drafts.video_path` column + `setDraftVideoPath`**: records a rendered
  clip's local path on a draft (written by the Kling/FFmpeg engines).

### Changed
- **Creatomate client → engine**: moved `creatomate-client.ts` to
  `video-engines/creatomate-engine.ts` with separate FR/EN templates
  (`CREATOMATE_TEMPLATE_ID_FR`/`_EN`, falling back to `CREATOMATE_TEMPLATE_ID`) and shared
  `VIDEO_BRAND` token injection (`renderProductVideoForLocale`).
- **Job 4 → static posts only**: decoupled inline Creatomate video rendering out of
  `job4-social.ts`; video generation is now owned by the FFmpeg slideshow / engine
  pipeline. Adds the `ffmpeg-static` dependency.

## [0.5.47.0] - 2026-06-08

Catch-up version bump: three video feature PRs (#113, #114, #115) merged to `main`
without bumping VERSION/CHANGELOG. This entry documents them; no code change.

### Added
- **Video dashboard skeleton** (#113): `video_jobs` table + indexes, `VideoJob`
  types and `create`/`get`/`list`/`update`/`delete` helpers in `database.ts`;
  `GET`/`POST /api/videos` and `PATCH`/`DELETE /api/videos/[id]` (all
  `isAuthenticated`-gated, writes blocked for `reviewer`); the `/videos` page with
  4 tabs (Générer / File d'attente / Bibliothèque / Publier) + "Vidéos" nav entry.
- **Video pipeline foundation** (#114): brand tokens, Job4 decoupling, and the
  FFmpeg slideshow engine (`src/lib/video-engines/ffmpeg-slideshow.ts`).
- **Public video delivery route** (#115): `GET /api/video-serve/[id]` — 302-redirects
  to `video_url` when set, otherwise streams the local MP4 (`video/mp4`,
  `Accept-Ranges: bytes`, Range/206 support), else 404. Allow-listed in `proxy.ts`
  so the FB/IG Graph APIs can fetch a Reel video by id with no session.
- **furnishdirect.ca EN domain binding** (#115): `docs/FURNISHDIRECT-DOMAIN-SETUP.md`
  updated with the scriptable steps now that `read_markets`/`write_markets` are
  granted, plus `scripts/bind-furnishdirect-domain.mjs` (dry-run by default) which
  adds a second web presence on the Canada market bound to `furnishdirect.ca` /
  `defaultLocale: en`.

## [0.5.46.0] - 2026-06-07

### Added
- **Dashboard "Résumé du jour" panel** (`src/app/(dashboard)/day-summary-panel.tsx`):
  new products imported today (`price_history` `new_product` events), social drafts
  generated in the last 7 days, active (confirmed) price alerts, estimated Meta-Ads
  revenue over 30 days (ROAS × spend, merged from the cached `/api/ads/insights`), and
  each cron's last run with success/error status.
- **Dashboard "Alertes" panel** (`src/app/(dashboard)/alerts-panel.tsx`): import jobs in
  `status='error'` (with SKU pulled from `product_data`), social drafts pending > 7 days,
  Meta token expiry (via Graph `debug_token` — warns when expired or within 7 days), and
  the last successful fetch per Google/Meta/Pinterest feed. Shows an all-clear state when
  nothing needs attention.
- **Cron + feed run tracking** to back those panels: new `cron_runs` and `feed_syncs`
  tables + `recordCronRun`/`recordFeedSync`/`getDashboardSummary`/`getDashboardAlerts` in
  `database.ts`. The sync-family + social crons record via a `trackCron` wrapper
  (`src/lib/cron-tracking.ts`); the Google/Meta/Pinterest feed routes record each fetch.
  (blog/content/csv-precache crons will be wrapped in a follow-up — the table is ready.)
- **`getTokenInfo()`** in `meta-ads-client.ts` (Graph `debug_token`) and pure, unit-tested
  helpers in `src/lib/dashboard-metrics.ts` (date windows, revenue, token-expiry
  classification). Two new API routes: `GET /api/dashboard/summary` and
  `GET /api/dashboard/alerts` (both `isAuthenticated`-gated). 19 new tests.

## [0.5.45.0] - 2026-06-07

### Added
- **Instagram Reels (9:16 video) support.** Previously the publisher skipped video
  on Instagram and posted only the image; now it posts a Reel when a video is
  available.
  - `createReelsVideo()` / `renderReelsVideoAndWait()` in `creatomate-client.ts`
    render a vertical 1080x1920 video from a dedicated `CREATOMATE_REELS_TEMPLATE_ID`.
  - `publishReel()` in `instagram-client.ts` — IG Graph Reels flow: create a
    `media_type=REELS` container, poll `status_code` until the upload finishes
    processing, then `media_publish`.
  - `job4-social` renders the 9:16 reel alongside the square Facebook video
    (best-effort, independent — a reel failure never blocks the draft); stored on
    the new `facebook_drafts.reels_video_url` column.
  - The publisher posts the Reel on Instagram (preferring the 9:16 `reelsVideoUrl`,
    falling back to the square `videoUrl`), and still posts the square video on
    Facebook.

## [0.5.44.0] - 2026-06-07

### Fixed
- **Catalog "In store" links now open the storefront, not the Shopify admin**
  (`src/lib/database.ts`). The catalog `StoreBadge` (added in #107) calls
  `storeLink(shopify_product_id, shopify_handle)`, which prefers the public
  `/products/{handle}` URL — but `getProducts` never SELECTed `shopify_handle`, so the
  badge only saw the numeric id and fell back to the admin product page. Added
  `shopify_handle` to the catalog projection (`catalogColumns` + the CTE `selectCols`);
  `ProductRow`, `rowToProduct`, and `storeLink` already supported it. 2 direct-SQL tests
  lock in that the projection carries `shopify_handle` and that `storeLink` then yields a
  storefront URL (admin fallback only when the handle is missing).

## [0.5.43.0] - 2026-06-07

### Added
- **Creatomate foundation for automated product videos.** New
  `src/lib/creatomate-client.ts` (`createVideoFromTemplate` → render job id,
  `getVideoStatus` → `{status, url}`, `renderVideoAndWait` bounded poll; no-ops
  without `CREATOMATE_API_KEY`). On a **new_product** draft, when
  `CREATOMATE_API_KEY` + `CREATOMATE_TEMPLATE_ID` are set, job4 renders a 1080×1080
  branded video (product image + title + price + logo) and stores the MP4 in the
  new `facebook_drafts.video_url` column. The publisher **prefers the video on
  Facebook** (`publishVideo` → `/{page}/videos`), falling back to the image.
  Instagram keeps the branded image (Reels = follow-up). Setup +
  template/variable guide in `docs/CREATOMATE-SETUP.md`. Foundation: renders are
  async (bounded ~90s wait; slow renders attach later via a future webhook/cron).

### Added
- **Configurable Meta ad account for the dashboard ads panel.** New optional
  `META_AD_ACCOUNT_ID` env var: when set, `/api/ads/insights` reports on that
  account instead of auto-picking the first ACTIVE one. New pure, unit-tested
  `pickAdAccount()` helper (prefers the configured id with/without the `act_`
  prefix, falls back to first ACTIVE, then first).

### Fixed
- **"In store" / "Not imported" badge now works on mobile and desktop.** The
  catalog badge was keyed to `import_status`, a field the catalog API never
  returns, so it rendered on neither layout. It now derives from
  `shopify_product_id` via the shared `storeLink` helper and shows in both the
  mobile cards and the desktop table — "In store" links to the Shopify product
  (storefront when the handle is known, else admin), clickable on mobile too;
  "Not imported" is a muted badge.

## [0.5.41.0] - 2026-06-07

### Changed
- **Deployed the double-opt-in price-alert widget to the live theme** (160059195497).
  The live `price_drop_alert` block still held the old single-opt-in copy ("You're on the
  list…"); replaced it with the canonical `docs/snippets/price-drop-alert.liquid` (animated
  success panel, validation, error handling) whose post-submission message reads "Check
  your email to confirm your alert." / "Vérifiez votre courriel pour confirmer votre
  alerte." New `scripts/update-price-alert-block.mjs` rewrites only that block's
  `custom_liquid` (dry-run by default, `--apply` to PUT); logged in `docs/DATA-OPS-LOG.md`.

### Added
- **`scripts/markets-status.mjs`** — read-only Shopify Markets/locales/scopes probe.
- **`scripts/inspect-product-template.mjs`** — read-only inspector for the live theme's
  `templates/product.json` blocks.

### Docs
- **`docs/FURNISHDIRECT-DOMAIN-SETUP.md`** rewritten with the current state (verified
  2026-06-07): `read_markets`+`write_markets` are now granted (the prior 403 is resolved),
  the store has one region-scoped "Canada" market, and both locales are published. Explains
  why a *second* EN market isn't the right model for English-Canada (a country belongs to
  one market — the FR/EN split is a language+domain mapping inside the Canada market) and
  gives the connect-domain → bind-EN-domain steps + GraphQL path for once furnishdirect.ca's
  DNS is configured. No market was created (domain not connected yet).

## [0.5.40.0] - 2026-06-07

### Added
- **Pinterest EN feed setup guide** (`docs/PINTEREST-EN-SETUP.md`). Step-by-step
  for adding the second (English) catalog source in Pinterest — URL
  `/api/feeds/pinterest-en`, Language English (US), Country Canada — same
  procedure as the already-configured FR feed.

### Changed
- **Price-drop "notify me" widget UX overhaul** (`docs/snippets/price-drop-alert.liquid`,
  injected into live theme 160059195497). No-reload animated ✓ success panel that
  replaces the form on submit; client-side email validation before the network
  call; a button loading state (spinner + "Sending…/En cours…"); and friendly
  error handling that maps the real API responses (429 rate limit, 404 unknown
  product, network failure). Success copy stays double-opt-in accurate ("check
  your email to confirm"). Respects `prefers-reduced-motion`.

## [0.5.39.0] - 2026-06-07

### Changed
- **Blog topic catalogue expanded 12 → 30 bilingual topics** (`src/lib/blog-topics.ts`).
  18 new FR/EN topic pairs with shared English Unsplash queries, covering 2026 decor
  trends, small-space/studio living, all-season (Quebec winter) outdoor furniture,
  furniture care, decor styles (industrial, bohemian, modern minimalist), kid-safe
  furniture, storage & organization, pet-friendly furniture, budget decor, and
  DIY/upcycling. The weekly cron rotation (`week % length`) now cycles through 30
  subjects before repeating. New tests assert ≥30 topics and no duplicate FR/EN/query.

## [0.5.38.0] - 2026-06-07

### Added
- **Meta Ads panel on the dashboard** (`src/app/(dashboard)/meta-ads-panel.tsx`,
  wired into `dashboard-client.tsx`). Shows last-30-days headline metrics: spend
  (CAD), reach, clicks, ROAS, CPM, CTR. When `META_ACCESS_TOKEN` is absent it
  renders a "Connectez votre compte Meta Ads" CTA linking to the setup guide
  (`docs/META-ADS-SETUP.md`) instead of erroring.
- **`GET /api/ads/insights?days=30`** (`src/app/api/ads/insights/route.ts`):
  session-protected (`isAuthenticated`), resolves the first ACTIVE ad account,
  pulls account-level insights via `meta-ads-client.getInsights`, aggregates the
  six metrics. Cached in-process for 1h keyed by (account, days); responses are
  `Cache-Control: no-store` (auth-gated data). Returns `{configured:false, reason}`
  (200) when the token/account is missing so the panel can show its CTA.
- **`src/lib/ads-insights.ts`** — pure, unit-tested helpers: `aggregateInsights`
  (canonical `purchase_roas` — never sums overlapping action types; max-based reach;
  divide-by-zero-safe CPM/CTR), `rangeForDays` (UTC, clamped 1–365), `parseDays`.
  12 tests in `tests/ads-insights.test.ts`.

## [0.5.37.0] - 2026-06-07

### Added
- **Double opt-in for price alerts.** Price-drop signups now require email
  confirmation before any alert is sent:
  - `price_alerts` gains `confirmed` / `confirm_token` / `token_expires_at`
    (CREATE for new DBs + ALTER migration for the table shipped in #99).
  - `POST /api/price-alert` issues a single-use UUID token (24h TTL), stores the
    row as `confirmed=0`, and emails a confirmation link via Klaviyo
    (`Price Alert Confirmation` event).
  - `GET /api/price-alert/confirm?token=…` marks the alert confirmed, clears the
    token, and redirects to the product page (`?price_alert=confirmed`); invalid
    or expired tokens get a bilingual error page.
  - The notify cron now only emails `confirmed=1` alerts — so price drops never
    reach an address that didn't opt in. Storefront widget copy updated to
    "check your email to confirm".

## [0.5.36.0] - 2026-06-07

### Added
- **Second Pinterest feed in English** (`GET /api/feeds/pinterest-en`). Same RSS
  shape as `/api/feeds/pinterest`, but product titles come from the
  `custom.title_en` metafield (falling back to the FR title when it's absent or
  blank), to widen reach with the anglophone Canadian audience. Titles are
  resolved via a paginated Shopify GraphQL query (REST `products.json` does not
  return metafields). CDN-cached 24h; public via the existing `/api/feeds`
  allowlist prefix.
- **Meta Ads automation foundation.**
  - `src/lib/meta-ads-client.ts` — Meta Marketing API v18.0 client (native fetch):
    `getAdAccounts`, `getCampaigns` (active only), `createCampaign` (defaults to
    `PAUSED` so it never auto-spends), `getAdSets`, `getInsights` (spend / reach /
    impressions / clicks / CPC / CPM / CTR / ROAS). Process-local guardrail caps
    usage at 200 calls/hour.
  - `GET /api/ads` — session-protected (`isAuthenticated`); `?resource=accounts`
    (default) | `campaigns` | `insights` (current calendar month). Returns `503`
    when `META_ACCESS_TOKEN` is unset.
  - `docs/META-ADS-SETUP.md` — how to connect an ad account + token to the app.

## [0.5.35.0] - 2026-06-07

### Fixed
- **Catalog price-movement badge now renders** (`src/lib/database.ts`,
  `src/app/(dashboard)/catalog/page.tsx`): the catalog table has long contained a
  ▼/▲ badge that compares each product's current price against `prev_price`, but
  `getProducts` never selected a `prev_price` column, so the badge was permanently
  dead code. Added a `last_price` CTE — `old_price` of each SKU's most recent
  `price_drop`/`price_increase`, selected with `ROW_NUMBER() OVER (PARTITION BY sku
  ORDER BY detected_at DESC, id DESC)` so the pick is deterministic even when two
  price changes share the same `detected_at` second (stock-only changes excluded) —
  LEFT JOINed into all three sort branches of `getProducts`. The badge now shows the
  real last price move and complements the existing "Plus gros rabais" (price drop %)
  sort. `ProductRow` gains an optional `prev_price` field; 3 direct-SQL tests cover
  latest-change selection, stock-change exclusion, and the detected_at tiebreak.

## [0.5.34.0] - 2026-06-07

### Added
- **Price-drop alerts ("notify me when the price drops").** Storefront visitors can
  subscribe to be emailed when a product's price drops:
  - `price_alerts` table (unique per email+sku) + helpers.
  - `POST /api/price-alert` — public, CORS-guarded (storefront origins only),
    per-IP rate-limited; validates the email + an existing SKU, stores the
    **server-side** current price as the baseline, and identifies the Klaviyo
    profile. (The baseline is taken from the catalog, not the client, so a
    forged price can't trigger a spurious alert.)
  - `GET /api/price-alert/notify` — daily cron (09:00 UTC, CRON_SECRET-gated):
    finds alerts whose price dropped below the signup baseline, fires a
    `Price Drop Alert` Klaviyo event per subscriber, and marks them notified
    (only on a confirmed send, so un-sent alerts retry).
  - Bilingual storefront widget as a ready Liquid snippet
    (`docs/snippets/price-drop-alert.liquid`) for the product page.

### Added
- **Klaviyo API client** (`src/lib/klaviyo-client.ts`, revision 2023-10-15):
  `trackEvent(metric, email, props)` and `identifyProfile(email, props)`, capped
  at 10 req/s, reading `KLAVIYO_API_KEY` from the env (no-ops when unset). A ready
  server-side capability — intentionally **not** wired into the catalog/sync jobs,
  because Klaviyo events need a recipient email and those jobs have no customer in
  scope. The browse/cart/price-drop flows are driven by Klaviyo onsite tracking +
  Shopify catalog sync (which Job 1 already feeds). `docs/KLAVIYO-SETUP.md`
  documents the client, the `KLAVIYO_API_KEY` setup, and the one valid future use
  (a price-drop "notify me" list with real subscriber emails).

## [0.5.32.0] - 2026-06-07

### Fixed
- **EN posts now carry the Furnish Direct (EN) logo** on their branded hero image. The
  compositor already supported per-locale logos, but the publisher posted one FR-branded
  image to both channels. `publishDraftToChannel` now rewrites the `/api/image-preview`
  URL's `locale` per channel, so EN channels (Furnish Direct) fetch the EN-branded variant
  while FR channels (Ameublo Direct) keep the FR logo — from a single draft.

## [0.5.31.0] - 2026-06-07

### Security
- **Removed the exact version from the public `/api/health` payload (P3-4 from `/cso`).**
  The endpoint no longer returns `version`, so an unauthenticated caller can't
  fingerprint the precise build against dependency CVEs. `status`/`db`/`lastSync`
  are unchanged for monitoring.

### Added
- **`docs/KLAVIYO-SETUP.md`** — setup guide for Klaviyo email automation
  (account + Shopify connection + Welcome / Abandoned-cart / Post-purchase /
  Browse-abandonment flows, bilingual FR/EN, post-purchase review ask via
  Judge.me). Documentation only — no Klaviyo code in the repo.

## [0.5.30.0] - 2026-06-07

### Security
- **Validated the `/api/image-preview` fallback redirect host (F2 from `/cso`).**
  On composition failure the public route 302-redirected to `products.image1`
  without checking the destination. It now requires HTTPS and an allow-listed
  image host (`cdn.shopify.com`, `img-us.aosomcdn.com`, `images.unsplash.com`)
  before redirecting, returning `502` otherwise — closing the open-redirect risk
  if a bad URL ever lands in the products table. Covered by a new route test.

## [0.5.29.0] - 2026-06-07

### Security
- **Constant-time cron-secret check on the content-generation endpoint.**
  `POST /api/social/content/generate` (a public-prefixed route that triggers paid
  Claude calls) compared its cron Bearer secret with `===`, a timing oracle, while
  every other cron route uses `crypto.timingSafeEqual`. Switched it to the same
  constant-time helper, fail-closed when `CRON_SECRET` is unset. Surfaced by a
  `/cso` security audit; two lower-severity items (image-preview redirect
  validation, `/api/health` version disclosure) are tracked in
  `docs/SECURITY-BACKLOG.md`.

## [0.5.28.0] - 2026-06-07

### Added
- **Meta Catalog XML feed** at `GET /api/feeds/meta-xml`. Meta Commerce ingests RSS/ATOM
  XML (not JSON), so this serves the same RSS 2.0 + `g:` shape as the Google feed, plus
  `g:custom_label_0` (= product_type) and `g:sale_price` (current price) alongside `g:price`
  (regular/compare-at) when a variant is discounted. Public via the existing `/api/feeds`
  proxy allowlist; cached 24h. The feed source now reads Shopify `compare_at_price`.

## [0.5.27.0] - 2026-06-07

### Changed
- **Imports now publish live immediately.** `createShopifyProduct` creates products with
  status `active` instead of `draft`, so an imported product goes straight to the storefront
  (and into the shopping feeds) with no manual draft-review step.

## [0.5.26.0] - 2026-06-06

### Added
- **Branded social post images.** New-product and stock-highlight posts now lead with
  a composed 1080x1080 image — the product photo on an off-white canvas, a navy footer
  band carrying the Ameublo Direct logo and the price, and an optional copper NEW badge —
  instead of the raw Aosom photo. Served by a new public `GET /api/image-preview` route
  (the URL Facebook/Instagram fetch when publishing), with the price baked into the URL
  so the cached image always matches the listing. Raw product photos still follow as the
  gallery. Set `NEXT_PUBLIC_APP_URL` (or rely on the Vercel production URL) to enable it;
  without a public base URL the pipeline falls back to the previous behavior.

### Fixed
- **Hardened image downloads against SSRF and resource abuse.** The shared image
  downloader now re-checks the internal-host guard on every redirect hop, times out
  requests, and caps download size; the compositor caps decoded pixels. The preview
  route is locked to known SKUs and redirects to the raw image rather than erroring, so
  a composition failure can never break a social post.

### Added
- **Shopping feeds** for Google Merchant, Pinterest, and Meta, generated from the live
  Shopify catalogue and served publicly (CDN-cached 24h):
  - `GET /api/feeds/google` and `/api/feeds/pinterest` — RSS 2.0 + `g:` namespace.
  - `GET /api/feeds/meta` — Meta Product Catalog JSON.
  - One item per priced variant SKU of an **active** product (item_group_id groups variants),
    linking to `ameublodirect.ca/products/{handle}`, with brand (vendor), price (CAD),
    availability, and a Google Product Category mapped from the product taxonomy
    (`src/lib/feeds/google-category.ts`).
  - All routes are public (added to `proxy.ts` allowlist). Hardened against feed-poisoning:
    XML-forbidden control chars stripped, `g:id` deduped, retry/backoff on Shopify 429/5xx,
    and a fail-loud guard rather than serving a truncated catalogue.

### Notes
- Feeds use the FR title from Shopify (matches the FR storefront they link to). Follow-ups:
  an EN feed for furnishdirect.ca (needs Shopify EN metafields) and refining availability
  from live Aosom stock.


### Changed
- **Deduplicated the Shopify catalog.** Re-imports had created products sharing variant SKUs.
  Removed all duplicate products (keeping one per cluster: active > most-recent > the listing
  the catalog links to) across two validated passes — **48 draft + 62 active = 110 deleted**,
  597 → **487 products, 0 duplicates remaining**. After each pass the SKU → `shopify_handle` /
  `shopify_product_id` backfill was re-run so the dashboard "In store" links point at the
  surviving products (969 catalog rows linked). 0 keepers ever deleted.

### Added
- `scripts/shopify-duplicate-products-diagnostic.mjs` — read-only duplicate detector (clusters
  products by shared SKU, proposes keepers, dry-run only). Full audit in `docs/DATA-OPS-LOG.md`.

## [0.5.23.0] - 2026-06-06

### Added
- **Auto-scheduling of approved editorial drafts.** Approving a `content_template` draft now
  schedules it onto the next free Mon/Wed/Fri 10:00 EST (15:00 UTC) slot — 1 FR + 1 EN per
  slot — and flips it to `scheduled`. Product drafts still go to `approved` for manual
  scheduling. Pure slot logic in `src/lib/draft-scheduler.ts` (13 tests).
- **`products.shopify_handle`** column + persistence. `createShopifyProduct` now returns the
  Shopify handle; imports persist it (and the product id) onto the catalog rows. The
  dashboard "In store" badge now deep-links to the storefront
  `ameublodirect.ca/products/{handle}`, falling back to the Shopify admin link when no
  handle is known yet.

### Notes
- A read-only backfill diagnostic (`scripts/shopify-handle-backfill-diagnostic.mjs`) showed
  only 74 of 11,093 catalog rows carry a `shopify_product_id` today, while SKU-matching
  reaches ~969 — so the mass backfill (and the "In store" coverage) is pending validation
  before any write.
- **furnishdirect.ca (EN domain):** configuration is blocked by missing Shopify scopes
  (`read_markets`/`write_markets` → 403) and an unavailable REST domains endpoint. Documented
  the manual DNS/admin steps + scopes in `docs/FURNISHDIRECT-DOMAIN-SETUP.md`. No live-store
  change was made.

## [0.5.22.0] - 2026-06-06

### Changed
- **Drafts review defaults to editorial content.** The drafts trigger filter now defaults
  to **Contenu** (`content_template`) and offers three options: Contenu | **Produits**
  (groups `new_product` + `stock_highlight`) | Tous. Product/stock drafts stay in the DB and
  are one click away. New parameterized `triggerTypeClause()` helper in `database.ts` powers
  the grouped "Produits" filter (covered by `tests/drafts-filter.test.ts`).

### Added
- **`scripts/drafts-purge-diagnostic.mjs`** — read-only diagnostic + dry-run for the draft
  backlog (distribution by `trigger_type`/status; per-rule purge counts). Performs no
  deletions; intended to validate purge rules before any cleanup.

### Notes
- The task spec referenced `content_type = 'content_template'`, but the post type lives in
  `trigger_type` (every row's `content_type` is `'product'`). Implemented against the correct
  column. The diagnostic also showed the proposed `hook_id IS NULL` purge rule would flag
  ~299 drafts as "incomplete" when only 1 is actually empty — surfaced for review rather than
  applied.


### Added
- **"In store" / "Not imported" indicator** on the dashboard Price Drops and Trending
  panels. Each product now shows a green **In store** badge (links to the Shopify admin
  product page) or an orange **Not imported** badge (links to the import dashboard), driven
  by `shopify_product_id`. New `src/lib/insights.ts` `storeLink()` helper maps the id to the
  badge state + deep link (built server-side); covered by `tests/insights.test.ts`.

### Security
- Ran `/cso` security review (daily, 8/10 gate): **no new P0/P1.** Verified the auth model
  (`src/proxy.ts` middleware gates all non-allowlisted routes), parameterized/whitelisted
  SQL, DOMPurify-wrapped HTML, and a session-or-cron-secret gate on the public LLM route.
  Prior backlog P2-1 (unauthenticated read routes) is now resolved by `proxy.ts`. Appended
  the audit + two P3 items (3 moderate npm advisories; image-fetch SSRF hardening) to
  `docs/SECURITY-BACKLOG.md`.

### Notes
- The In-store badge links to the Shopify **admin** product page (by id), matching the
  existing import-page pattern. A storefront `/products/{handle}` link would need the handle
  persisted on the products table (not stored today) — tracked as a follow-up.

## [0.5.20.0] - 2026-06-06

### Changed
- **Replaced Plausible with Umami Cloud** for storefront analytics (preview copy theme
  `160059195497`). Plausible costs 9 $/mo minimum; Umami Cloud is free up to 100k events/mo
  with the same guarantees — cookieless, Loi 25/RGPD/PIPEDA compliant, no cookie banner.
  - Umami `cloud.umami.is/script.js` in `<head>`. The website-id is read from `.env.local`
    (`UMAMI_WEBSITE_ID`); until Mat sets it, a clearly-marked `UMAMI_WEBSITE_ID_PLACEHOLDER`
    ships and the migration script warns loudly.
  - The 4 custom events were migrated off Plausible: **Hero CTA** and **Messenger Click** now
    use `data-umami-event` on the `<a>` links; **Sticky ATC** and **Add to Cart** use
    `umami.track()` in JS (Sticky tracks before its full-page POST, with a 500 ms failsafe;
    Add to Cart is scoped to Dawn `<product-form>`). Unlike Plausible, Umami shows custom
    events automatically — no manual goal creation.
  - Sidebar "Analytics" link now opens `https://cloud.umami.is`.

### Removed
- `docs/PLAUSIBLE-SETUP.md` and `scripts/apply-plausible.mjs` (replaced by
  `docs/UMAMI-SETUP.md` and `scripts/apply-umami.mjs`). All `window.plausible()` /
  `plausible-event-name` references removed from the theme.

### Notes
- Theme edits are on the unpublished preview copy `160059195497`. Umami only reports once the
  theme is published and a real `UMAMI_WEBSITE_ID` is set — verify via Umami's Realtime view
  after setup (see `docs/UMAMI-SETUP.md`). Migration driven by the idempotent
  `scripts/apply-umami.mjs` (reads creds only from gitignored `.env.local`).

## [0.5.19.0] - 2026-06-06

### Added
- **Plausible Analytics** on the storefront (preview copy theme `160059195497`). Cookieless,
  RGPD/PIPEDA/Loi 25-compliant analytics — no cookie banner needed. Auto-tracks page views
  plus four custom click goals: **Hero CTA** ("Magasinez maintenant"), **Sticky ATC**
  ("Acheter maintenant"), **Messenger Click** (floating chat button), and **Add to Cart**
  (product page). Single domain `ameublodirect.ca`.
- **"Analytics" link** in the aosom-sync sidebar opening the Plausible dashboard in a new
  tab (hidden from the reviewer role).
- **`docs/PLAUSIBLE-SETUP.md`** — setup guide for Mat: create the account, add the domain,
  verify the script, and configure the four custom-event goals.

### Notes
- `<a>` links (Hero, Messenger) use Plausible tagged events. The **Sticky ATC** button does
  a full-page POST to checkout, so its goal is sent in JS before submit (with a 500 ms
  failsafe) to avoid losing the event to page-unload. **Add to Cart** is scoped to Dawn
  `<product-form>` adds to avoid double-counting.
- Theme edits are on the unpublished preview copy `160059195497`. Plausible only reports
  once the theme is published; verify via Plausible's "Verify installation" after publish.
  Integration is driven by the idempotent `scripts/apply-plausible.mjs` (reads creds only
  from gitignored `.env.local`).

## [0.5.18.0] - 2026-06-05

### Changed
- **Homepage hero, carousels and a new deals strip** (preview copy theme `160059195497`
  only). The hero headline now keeps a space between its two sentences on desktop, where
  the line break is hidden — it reads "Meublez votre espace. Livraison gratuite au Canada."
  on one line instead of running together (FR + EN).

### Added
- **"🔥 Meilleures offres du moment" / EN "🔥 Best deals right now"** carousel on the
  homepage, right under the trust bar, showing the Rabais/Sale collection (12 products) so
  visitors see discounts immediately. Title is bilingual via theme translations.
- **Infinite-swipe carousels.** The homepage product carousels now loop: swiping to the end
  wraps seamlessly back to the start so shoppers can keep discovering products. Implemented
  as a passive clone buffer (clones are `inert` — never clickable or focusable, so no double
  cart-adds), with the slider's "1 / N" counter hidden.

### Notes
- Theme edits are on the unpublished preview copy `160059195497`, pending on-device
  validation before publish. Operational scripts that drive these edits live under
  `scripts/` and read credentials only from gitignored `.env.local`.

## [0.5.17.0] - 2026-06-05

### Changed
- **Homepage polish** (preview copy theme `160059195497` only; the live theme was not
  touched). Hero text now sits in the upper, readable zone instead of the dark center of
  the photo: vertical alignment moved to `flex-start`, padding-top 10% desktop / 15% mobile,
  and a top-to-bottom gradient overlay so the headline reads on the upper third. The
  "Pourquoi nous choisir" section no longer shows Dawn's default "Texte du bouton" button
  (`button_label` is now explicitly blank). Both homepage carousels ("Mobilier extérieur
  populaire", "Coups de cœur") now show 16 products with the desktop slider enabled, so
  shoppers can swipe through more of the catalogue. (Dawn's native slider has no infinite
  loop, so swipe-carousel was enabled instead.)

### Added
- **"Rabais" / EN "Sale" smart collection** (`/collections/rabais`, 29 products) surfacing
  any product with a struck-through `compare_at_price` or a `sale`/`rabais` tag, sorted by
  best-selling. Added first in the main navigation as "Rabais 🔥" / "Sale 🔥" to make
  discounts discoverable. Collection and menu are global Shopify objects, so they appear on
  the live storefront, not only the preview copy.

### Fixed
- **Blog articles no longer render literal ```` ```html ```` markers.** The AI generator
  wrapped each article's HTML in a markdown code fence; the fence markers showed as visible
  text at the top and bottom of every post. Stripped the fences from 16 affected articles
  (5 published, 11 drafts) and hardened `/api/blog/generate` to strip any code fence inside
  the model's `bodyHtml` before saving, so future articles stay clean.

## [0.5.16.0] - 2026-06-05

### Added
- **Synchronized bilingual blog.** The weekly blog cron now publishes a translated PAIR:
  FR (`/blogs/actualites`) + EN (`/blogs/blog`) on the SAME subject, sharing one Unsplash
  photo set per run. New `src/lib/blog-topics.ts` holds 12 index-aligned bilingual topics
  plus pure, unit-tested weekly selection (`tests/blog-topics.test.ts`, 13 tests).
  `/api/blog/generate` accepts an optional pre-fetched `images` set so both languages
  render identical photos; it self-fetches when none is supplied (backward compatible).

### Security
- **Authentication on mutating API routes** (`/cso` P1). Added `isAuthenticated()` guards
  to `/api/import/push`, `/api/import/queue`, `/api/import/generate`, `/api/sync/trigger`,
  and `/api/collections/sync`, which were previously reachable without auth on a
  publicly-served deployment (Claude cost amplification, arbitrary Shopify writes, sync
  triggering). Dashboard flows are unaffected (same-origin cookie). Remaining P2/P3 items
  tracked in `docs/SECURITY-BACKLOG.md`.

## [0.5.15.0] - 2026-06-04

### Added
- **Storefront theme overhaul** (preview copy theme `160059195497` "Copie de Trade v2";
  the live theme `141533905001` was never touched). Bilingual FR/EN B2C storefront:
  light-scheme header with bilingual logo + sofa favicon, lifestyle homepage
  (hero, storytelling, 6-collection grid, "Pourquoi nous choisir", "Comment ça marche",
  blog teaser, newsletter, trust banners), B2C product page (variant picker, quantity,
  buy buttons, trust badges, sticky add-to-cart, accordions), filtered collections
  (4-col / 24-per-page), and a custom bilingual 404. Copper `#C17F3E` palette throughout.
  i18n via `request.locale.iso_code` (custom-liquid) + `translationsRegister` (native sections).
  The theme lives in Shopify (Admin Assets API); `docs/theme-overhaul.md` is the audit trail.
- `scripts/vectorize-logos.ts` — logo vectorization tool (webp → sharp → potrace → SVG),
  plus generated `Logo/` assets (bilingual PNG logos, favicons) and `potrace` dev dependency.
- `docs/BACKLOG.md` — P2 follow-up: synchronize FR/EN blog generation onto the same topic.

### Changed
- Review messaging made honest while Judge.me has 0 reviews: announcement slide 2 →
  "Laissez-nous votre avis après votre achat" CTA, product badge → "Avis clients Judge.me"
  (dropped "vérifiés"). Revisit once reviews accrue.

## [0.5.14.0] - 2026-06-04

### Changed
- **Re-enabled `new_product` social drafts.** A successful product import now fires a
  bilingual social draft again (`importToShopify` → `triggerNewProduct`). The trigger was
  disabled while waiting for image support; that infra is now in place — `pickRandomImages`
  captures the Aosom product photos into `image_urls`, and the publisher falls back to
  `products.image1` (JOIN) so every product post carries an image. Drafts are created in
  `status='draft'` (review-pending) — nothing is auto-published.
- **Re-enabled the daily `stock_highlight` cron.** `/api/cron/social` now calls
  `triggerStockHighlight()` (was a no-op) to generate one highlight draft per day from a
  random eligible product. Returns `skipped` when no product is eligible, `500` on failure.

### Added
- `tests/cron-social.test.ts` — auth, success, no-eligible-product, and failure paths for
  the stock_highlight cron.
- `tests/import-pipeline.test.ts` — asserts a `new_product` draft fires with the primary SKU
  after a successful import.

## [0.5.12.0] - 2026-06-03

### Fixed
- **Idempotent import** — `importToShopify` no longer creates duplicate Shopify
  products. A job that already produced a `shopify_id` returns early
  (`already_imported`), and `queueForImport` skips any SKU already mapped to a
  `shopify_product_id`. Closes the failure mode where re-importing an existing SKU
  created a fresh product (new ID) stripped of its manual tags/metafields.
- **`package.json` version drift** — synced `package.json` (was stuck at `0.5.1.0`)
  to the `VERSION` file, so the health endpoint reports the real version again.

### Added
- `scripts/taxonomy-audit.js` (read-only) and `scripts/taxonomy-build.js`
  (idempotent, dry-run by default; `--apply` to write) — reusable tooling for the
  outdoor-collection taxonomy work.
- `docs/taxonomy-changelog.md` — audit trail of the Shopify-side taxonomy operations
  (5B smart-collection migration, 5C new outdoor collections, 5D handle fix + 301
  redirect, and the 25/25 EN collection-title translations).
- `tests/import-pipeline.test.ts` — 4 tests covering both import idempotency guards.

## [0.5.11.0] - 2026-06-02

### Added
- **`scripts/migrate-existing-products.ts`** — retroactively applies product-naming-v2
  (brand-free titles + native SEO metafields) to already-imported Shopify products.
  Reconstructs each product's Aosom source from the DB (by `shopify_product_id`, falling
  back to SKU), regenerates content with `generateProductContent`, and writes the title +
  SEO metafields. **Never touches the URL handle** (SEO-indexed). Modes:
  - `DRY_RUN=true` (default) — writes a CSV report, no Shopify writes.
  - `APPLY_FROM_CSV=<csv>` — applies already-reviewed content straight from a dry-run CSV
    (no Claude calls): title + `global.title_tag` / `global.description_tag` /
    `custom.title_en` / `custom.meta_description_fr`.
  - `RESUME_CSV=<csv>` — skips `shopify_id`s already present (resume an interrupted run).
  - `CANARY=N` — apply to the first N rows only.
  - Aborts after >10 consecutive errors (network-outage guard).
- **`scripts/verify-products.ts`** — read-only check of a product's title/handle + SEO
  metafields, for before/after migration verification.

### Changed
- **Anthropic client now has a 60s timeout + 3 retries** (`content-generator.ts`). A
  network blip fails fast and retries instead of hanging the process on a half-open
  socket (this previously froze a long migration run indefinitely).

### Notes
- Production migration run: **566 / 577 products migrated** (titles v2, native SEO, no
  supplier brand), 0 errors. 11 not migrated: 4 test placeholders + 6 delisted Outsunny
  products (no Aosom DB source) + 1 invalid-JSON generation error.
- Known gap: `custom.meta_description_en` keeps its old (brand-y) text — the dry-run CSV
  did not capture the EN meta description. A separate pass is planned.

## [0.5.10.0] - 2026-06-02

### Added
- **Image selection at import (Étape 1).** `selectProductImages()` curates a
  product's image list before it becomes a draft: drops images whose URL exposes
  a dimension `< 800px` (kept when size is undetectable — no per-image HEAD
  requests), promotes a `lifestyle`/`ambiance`/`room` image to position 1, and
  caps at **8 images**.
- **`scripts/dry-run-image-selection.ts`** — before/after dry-run against a local
  feed copy, using the real selection function. No Shopify writes.

### Notes
- Applied **only** in `queueForImport` (import/create path), never in
  `mergeVariants` — `mergeVariants` also feeds the daily sync diff, so filtering
  there would re-image products that are already live (that is Étape 4).
- On the current Aosom feed the **size filter and lifestyle promotion are no-ops**:
  image URLs are opaque hashes (`img-us.aosomcdn.com/100/…`) with no dimensions or
  scene keywords. They are forward-compatible if such URLs ever appear.
- The **8-image cap is the active rule**: a dry-run over 5,132 products / 69,095
  image URLs showed 2,415 products (47%) currently exceed 8 images (up to 119).

## [0.5.9.0] - 2026-06-02

### Changed
- **Product titles no longer carry the supplier brand.** Titles now follow a strict
  `[product type] [feature] [size] — [color]` pattern (product type first for SEO,
  max 10 words, no brand, no model number). The supplier brand (Outsunny, HOMCOM, …)
  moves to the Shopify `vendor` field and a `custom.brand_fr` metafield instead of
  cluttering the customer-facing title.

### Added
- **Native Shopify SEO.** Generates `global.title_tag` (≤65 chars, brand-suffix
  preserved via `clampMetaTitle`) and `global.description_tag` (≤155 chars), plus
  EN equivalents in `custom.meta_title_en` / `custom.meta_description_en` for later
  translation.
- **URL handles.** A `slugify`'d, accent-stripped, brand-free kebab-case handle per
  language, set on the product at creation.

### Fixed
- **Empty / stale metafield values no longer 422 the entire product create.** Import
  jobs generated before this feature lacked the new SEO fields and reached Shopify as
  `undefined` metafield values, failing the whole `POST /products.json`. `createShopifyProduct`
  now drops empty-valued metafields and falls back to a title-derived handle; `importToShopify`
  backfills missing SEO fields on stale content with safe defaults.

### Known issues
- `extractBrand` resolves a real supplier brand for only ~10% of products; the other
  ~90% fall back to `vendor = "Aosom"` (deliberate, to match historical DB data and
  avoid false-positive description diffs — see csv-fetcher.ts BUG-C-STEP3). Improving
  brand coverage is tracked as separate work.

## [0.5.8.0] - 2026-06-02

### Fixed
- **compare_at_price discount threshold.** `compare_at_price` was set on ANY price
  drop (even 1%), producing fake "sales" that erode credibility, plus a batch of
  corrupted values (compare_at far below the real price). Now a struck-through "was"
  price renders only for a genuine discount >= `MIN_DISCOUNT_DISPLAY_PERCENT`
  (default 10%, overridable via env); smaller dips and price increases clear it.
  NaN-guarded so a malformed env var falls back to 10 instead of silently disabling
  every sale price.

### Added
- **`scripts/clean-compare-at-price.ts`** — one-shot, dry-run-by-default retroactive
  cleanup that clears invalid (`compare_at <= price`) or sub-threshold
  `compare_at_price` on existing Shopify variants (2 req/s, gitignored report).
  First run cleared 70 of 101 variants (6 corrupted + 64 sub-threshold); 31 genuine
  discounts kept.

## [0.5.7.0] - 2026-05-31

### Fixed
- **Windows ARM64 local dev** (x64 portable runtimes + `dev.ps1`/`test.ps1`).
  Native deps (`libsql`, `rolldown`, `@next/swc`) ship no `win32-arm64-msvc`
  build, so dev/test failed under the arm64 system Node/Bun
  (`Cannot find module '@libsql/win32-arm64-msvc'`). Windows ARM emulates x64,
  so added `dev.ps1`/`test.ps1` wrappers that run under a portable x64 Node
  (with an arch guard and `AOSOM_NODE_X64` override) and documented the setup in
  `CLAUDE.md`. Switched the libsql-backed test suites to in-memory DBs to dodge a
  Windows `EBUSY` file-lock (libsql's `close()` doesn't release the file handle
  synchronously). Also fixed `content-templates` route test mocks
  (`getRecentlyUsedHookIds` + `recordHookUsage`, 4-arg `selectCompatibleHooks`)
  that drifted in 0.5.5.0 and left the suite red.

## [0.5.6.0] - 2026-05-28

### Added
- **Meta Pixel integration.** Installs the Meta (Facebook) Pixel on the Shopify
  storefront via the ScriptTag API, toggled by `NEXT_PUBLIC_META_PIXEL_ID`.
  - `src/lib/meta-pixel.ts`: `installPixel` / `removePixel` / `getPixelStatus`
    (idempotent install — removes existing pixel ScriptTags first).
  - `GET /api/pixel/script` (public): emits the pixel JS at request time from the
    env var (no-op when unset); fires PageView always plus ViewContent, AddToCart,
    and Purchase from guarded Shopify storefront globals. Pixel ID is validated
    `^[0-9]+$` before interpolation.
  - `/api/pixel/install`: GET status, POST install, DELETE uninstall; script src
    derived from the request origin; session-gated by `proxy.ts`.
  - Settings → Meta Pixel section: status, Install/Reinstall/Uninstall, env warning.
  - `proxy.ts` allowlists `/api/pixel/script` (Shopify fetches it without a session).
  - Caveat: ScriptTags don't run on the new Checkout Extensibility checkout, so
    Purchase tracking relies on the legacy order-status page.

## [0.5.5.0] - 2026-05-28

### Fixed
- **Hook deduplication — 7-day window.** The `content_template` generate route
  selected a hook but never recorded its use and passed an empty exclusion list,
  so the same hook resurfaced across drafts (both within the content path and via
  the product path, which judges eligibility by `used_count`/`last_used_at`). Now
  excludes hooks seeded in the last 7 days (`getRecentlyUsedHookIds`, with a
  fallback to the full pool when the window exhausts the compatible set) and
  records usage after the draft is created. Recording is best-effort so a
  bookkeeping failure can't turn a created draft into a 500 + retry duplicate.

### Added
- **Clickbait system prompts + 6 new templates.** Added per-language system
  prompts to the content generate call (none existed): FR opens on a shock
  question / surprising stat and always closes on an open comment-inviting
  question; EN uses a surprising question / counterintuitive statement. Templates
  with an exact hook/closer keep precedence. Added 6 fully-bilingual clickbait
  templates (`clickbait_erreur_meubles`, `clickbait_canape_personnalite`,
  `clickbait_regle_design_pros`, `clickbait_salon_desordre`,
  `clickbait_meuble_essentiel`, `clickbait_hot_take`), seeded via `INSERT OR
  IGNORE` so already-seeded production DBs pick them up.
- **Unsplash images on content_template drafts.** Each `content_template` draft
  is now illustrated with a themed Unsplash photo: the template theme (scopes +
  interpolated vars) maps to an Unsplash query, one landscape image is fetched,
  and `triggerDownload` is called per Unsplash API guidelines. Three new
  `facebook_drafts` columns (`unsplash_image_url`, `unsplash_photographer`,
  `unsplash_photographer_url`) store the image + attribution; the drafts preview
  shows a thumbnail and photographer credit. The image flows into the existing
  multi-photo publish path, ahead of the incidental product image. The fetch is
  best-effort — a failure never blocks draft creation.

## [0.5.4.0] - 2026-05-27

### Added
- **Draft scheduling UI** in `/drafts` dashboard. Each `draft` or `approved`
  draft now exposes a datetime-local input + "Planifier" button. Saving
  flips the draft to `status='scheduled'` with `scheduled_at` set; the
  existing `/api/cron/social-scheduled` cron (every 15 min,
  `processScheduledDrafts`) auto-publishes when the time arrives. Cancel
  reverts to `status='draft'` and clears the timestamp.
- New API endpoints `POST` and `DELETE` on `/api/social/drafts/:id/schedule`
  (session auth, admin only, reviewer role forbidden).
- `Planifié` and `Échec` options in the status filter; `Nouveau produit`
  in the trigger-type filter.

### Fixed
- **Badge contrast** on the drafts dashboard. Status pills moved to higher
  contrast palettes (amber/emerald/gray) and trigger badges (`Contenu`,
  `Produit`, `Nouveau produit`) now use color-coded pills instead of
  faded gray text. Added `publishing` and `failed` status badges to
  cover the full cron pipeline state machine.

### Notes — pipeline already in place
- `facebook_drafts.scheduled_at` column already existed (since v0.1.x).
- `processScheduledDrafts()` in `src/jobs/job4-social.ts` already polls
  for due `status='scheduled'` rows, claims them atomically via
  `claimFacebookDraft` (no double-post on parallel cron instances), and
  publishes through `publishDraftToChannels`. This PR adds only the UI +
  REST shim to feed that pipeline; no cron or schema migration needed.

## [0.5.3.0] - 2026-05-26

### Added
- **Weekly blog auto-cron** (`/api/cron/blog`) — generates 1 FR + 1 EN draft blog
  article every Tuesday 15:00 UTC (11h00 Montréal). Topic rotation by ISO week
  number across 10 FR + 10 EN evergreen topics (same index = paired theme).
  Each article includes 1 featured + 2 inline Unsplash images via the existing
  `/api/blog/generate` route.
- **Dual-auth on `/api/blog/generate`** — POST now accepts a `Bearer CRON_SECRET`
  header in addition to the existing session cookie, so the cron route can
  invoke it server-to-server. Timing-safe comparison.

### Configuration
- `vercel.json` cron entry: `{ path: /api/cron/blog, schedule: 0 15 * * 2 }`
- Function `maxDuration: 180` (two sequential generate calls + 3s spacing)

## [0.5.1.0] - 2026-05-18

### Fixed
- **Bilingual draft display**: EN content_template drafts now correctly stored in `post_text_en`
  (was incorrectly stored in `post_text` / "FRANÇAIS" zone of dashboard)
- Corrected existing EN drafts #329-331 data placement (`post_text → post_text_en`)
- Draft list preview now falls back to `postTextEn` when `postText` is empty (EN-only drafts)

### Changed
- **Disabled stock_highlight draft generation** temporarily — cron returns `skipped` response
  (waiting for image attachments feature; product posts need images to be effective on Facebook)
- **Disabled new_product draft generation** temporarily — import pipeline no longer triggers social draft
  (same reason; will re-enable when image attachments feature is built)
- content_template generation remains fully active (engagement/tips/polls work text-only)

## [0.5.0.0] - 2026-05-13

### Added

- **12 English prompts** for Furnish Direct content generation (`prompt_pattern_en` column)
  - 3 education: `conseil_deco_piece`, `guide_achat_categorie`, `astuces_entretien`
  - 4 inspiration: `inspiration_ambiance_maison`, `inspiration_vie_outdoor`, `inspiration_animaux`, `inspiration_famille`
  - 3 engagement: `sondage_debat`, `devine_quizz`, `aide_choisir`
  - 2 seasonal: `saisonnier_outdoor`, `saisonnier_indoor`
- **EN generation support** in `/api/social/content/generate`
  - `language: "en"` now accepted (was previously blocked with 400)
  - EN uses `prompt_pattern_en`, EN categories/months/seasons, `selectCompatibleHooks(..., "EN", [])`
  - Draft saved with `language: "en"` for correct downstream routing
- **Migration script** `src/scripts/migrate-en-prompts.ts` — parameterized UPDATEs, apostrophe-safe

### Architecture

- Reused existing `prompt_pattern_en` column (was `'TODO_EN'` placeholder in all 12 rows)
- No DB schema migration needed — 12 UPDATE statements only
- `selectCompatibleHooks` already supported `"EN"` language filter
- Brand bifurcation: Ameublo Direct (FR) vs Furnish Direct (EN)
- Audience: Canadian homeowners 25-45, `you/your`, seasonal Canadian milestones

### Tests

- Updated `language=en` test: was expecting 400, now expects 200 with EN vars
- Added 4 new tests: EN vars shape, EN hook selection, unsupported language 400, language default

## [0.4.3.0] - 2026-05-13

### Added

- **Language-selective publish** on `/drafts` dashboard for approved drafts
  - 3 separate publish buttons per draft based on available content:
    - `📢 Ameublo (FR)` — publishes FR caption to Ameublo only
    - `📢 Furnish (EN)` — publishes EN caption to Furnish Direct only
    - `📢 Les deux (FR + EN)` — publishes both (shown only when both captions exist)
  - Language-specific confirmation modals with distinct button colors (blue/indigo/purple)
  - `PublishLanguage = 'fr' | 'en' | 'both'` type exported from server action
  - `publishDraft(draftId, language)` extended with optional `language` param (default `'both'`)

### Not in this ship

- Schedule publish
- Auto-publish cron
- Bulk publish

## [0.4.2.0] - 2026-05-13

### Added

- **Publish Now button** on `/drafts` dashboard for approved drafts
  - Manual trigger only (confirmation modal required — action is irreversible)
  - FR posts → Ameublo Direct (page 1057151924144231)
  - EN posts → Furnish Direct (page 1080288908505354)
  - Bilingual drafts: publishes to both pages in parallel
  - Success / error / partial-failure feedback displayed inline
  - Failed publishes preserve `status='approved'` for retry
- `publish_error TEXT` column on `facebook_drafts` (idempotent `ALTER TABLE` in `ensureSchema`)
- 9 new tests for `publishDraft` server action (mocked `publishText`)
- Pre-existing TS fix: `scheduled-posts.test.ts` fixtures updated for `approvedAt/reviewedBy/reviewNotes`

### Reuses existing

- `facebook-client.ts` `publishText()` helper (audited before use)
- `social-publisher.ts` try/catch pattern
- `facebook_post_id` + `published_at` columns (already in schema)

### Not in this ship

- Image attachments (text-only MVP)
- Auto-publish cron
- Schedule publish (date picker)
- Bulk approve/publish

## [0.4.1.0] - 2026-05-12

### Added
- **Atomic lock for `runSyncFull()`** — prevents parallel executions
  - `src/lib/sync-lock.ts`: `tryAcquireSyncLock()`, `releaseSyncLock()`, `getSyncLockStatus()`
  - Atomic acquire via `db.batch([DELETE stale, INSERT OR IGNORE])` in a single Turso transaction
  - TTL 900s (> maxDuration 800s) — auto-releases on crash/SIGKILL without manual intervention
  - Holder auto-detected by UTC hour: `cron-06-00` / `cron-06-30` / `manual-{timestamp}`
  - Lock released in `finally` block — DB errors on release are caught and logged, never re-thrown (prevents swallowing the original sync error)

### Fixed
- Race condition discovered 12 mai: 4 `runSyncFull()` invocations in parallel → 4× `recordPriceChanges` → duplicate `sync_logs` entries
- Second parallel call now returns immediately: `{ skipped: true, reason: "Another sync in progress", lockHolder: "...", lockAgeSeconds: N }`
- Lock release errors in `finally` no longer replace the original error or turn a successful sync into a 500

### Protected use cases
- Vercel cron 06:00 still running + retry 06:30 starts → 06:30 skips cleanly
- Manual dashboard "Run" clicked multiple times rapidly → only first proceeds
- Crash mid-sync → TTL expires → next scheduled cron auto-recovers

## [0.4.0.0] - 2026-05-12

### Changed (ARCHITECTURE)

- **Plan B Chunked → Fluid Compute single function (Alt B)**
- New `runSyncFull()` séquentielle (init → chunks loop → finalize) in `src/jobs/job1-sync.ts`
- `/api/cron/sync` route now calls `runSyncFull()` with `maxDuration=800` (Vercel Pro Fluid Compute)
- 1 retry cron slot added at 06:30 UTC — idempotent via `Phase1Checkpoint`
- Eliminates Vercel cron missed-invocation fragility (root cause of 3 fails in 5 days)

### Removed (vercel.json crons only — routes kept as code for manual fallback)

- `/api/cron/sync-refresh` × 4 cron slots (06:20, 06:40, 07:00, 07:20)
- `/api/cron/sync-finalize` × 1 cron slot (07:40)
- `MAX_REFRESH_SLOTS` constant + guard (no longer pertinent with Fluid Compute)

### Architecture rationale

Root cause Bug C identified via investigation 12 mai:
Vercel docs: "If a cron invocation fails, Vercel does not retry it."
6 cron slots = 6 chances of fail → 3 fails in 5 days (8, 11, 12 mai).
Migration to 1 + 1 retry = drastically simpler and more robust.

### Fixed (pre-landing)

- Stale error message at `src/jobs/job1-sync.ts:277` still referenced "07:40 UTC" — updated to reflect 06:00/06:30 cron schedule
- `runSyncFull()` now throws if `runSyncFinalize()` returns `skipped=true` unexpectedly, preventing silent partial-sync

### Validation pending (reset 3/3 strict)

- 13 mai 06:00 UTC: 1/3 after architecture migration
- 14 mai 06:00 UTC: 2/3
- 15 mai 06:00 UTC: 3/3 → Bug C truly closed

### Next steps

- Alt C Inngest migration planned in 2 weeks (~8-12h) for full robustness

## [0.3.2.0] - 2026-05-11

### Fixed

- **Bug C infrastructure resilience** — diagnosed 11 mai 2/3 fail, shipped 2 targeted fixes
  - `BLOB_FETCH_TIMEOUT_MS`: `30s → 60s` in `sync-blob-storage.ts` — 19MB Phase 1 blob reads exceeded 30s on degraded Vercel Blob infrastructure (observed 06:00–08:00 UTC 11 mai)
  - Self-healing stale lock in `runSyncRefreshChunk` — calls `clearStaleLockIfNeeded(15)` before `createSyncRun`, clearing orphan 'running' records left by prior SIGKILL/timeout without waiting for 08:00 UTC Shopify sync
- **Root cause confirmed non-regression** — PRs #50/#51/#52 innocent; cause was transient Vercel Blob + Aosom CDN degradation
- **3 new tests** — timeout constant (60s), self-healing ordering, no-op when no checkpoint

### Validation pending (reset 3/3 strict)

- 12 mai 06:00 UTC: 1/3
- 13 mai 06:00 UTC: 2/3
- 14 mai 06:00 UTC: 3/3 → Bug C officially closed

## [0.3.0.0] - 2026-05-10

### Added

- **`/drafts` dashboard page** — master-detail review UI for Facebook drafts
  - Left panel: paginated list with status badge, trigger type, hook indicator (◆), 100-char FR preview, date
  - Right panel: full FR caption, EN caption (if present), review notes (if rejected), approve/reject actions
  - Filters: status (all/draft/approved/rejected/published), trigger type, hook (with/without/all)
  - Approve: one-click, disabled if already approved
  - Reject: requires non-empty reason text (inline textarea), disabled if already rejected
  - Pagination: prev/next with `hasMore` guard
- **`GET /api/drafts`** — paginated query endpoint; filters: `status` (comma-separated), `triggerType`, `hook`, `since`, `until`, `page`, `pageSize` (max 50)
- **Review columns on `facebook_drafts`** — idempotent `ALTER TABLE`: `approved_at INTEGER`, `reviewed_by TEXT`, `review_notes TEXT`
- **`getDraftsForReview()`**, **`approveDraftDb()`**, **`rejectDraftDb()`** — new DB functions
- **`approveDraft` / `rejectDraft` server actions** in `src/app/(dashboard)/drafts/actions.ts`
- **Sidebar** — "Drafts" nav item (clipboard icon) between Social Media and Settings; hidden from reviewer role
- **14 new tests** in `tests/drafts.test.ts` — GET /api/drafts (7) + approveDraft action (2) + rejectDraft action (3) + filter logic (2)

## [0.2.2.0] - 2026-05-10

### Added

- **`GET /api/cron/content`** — scheduled content generation cron, Mon/Wed/Fri at 14:00 UTC
  - Selects a random template weighted by `frequency_per_month`
  - Calls `/api/social/content/generate` internally with Bearer CRON_SECRET auth
  - Returns `{ success, template, contentType, draftId, hookId, triggeredAt }`
  - Returns 503 if no active templates, 500 if generation fails
- **`selectRandomTemplate()`** in `src/lib/content-template-selector.ts` — weighted random selection over active templates; `frequency_per_month=0` treated as weight 1 (never excluded)
- **`vercel.json`** — new cron slot `"0 14 * * 1,3,5"` (12 total, well under 40 limit)
- **10 new tests** — 4 for `selectRandomTemplate` (null/single/weighted/zero-freq) + 6 for the cron route (401×2/503/500/200/fetch-args)

## [0.2.1.0] - 2026-05-10

### Added

- **`POST /api/social/content/generate`** — new endpoint for on-demand content generation from a named template
  - Accepts `{ templateSlug, language }` (only `"fr"` supported)
  - Resolves template → interpolates dynamic vars (saison, mois, category, room) → calls Claude → saves FB draft
  - Returns `{ success, draftId, postText, templateSlug, hookId, vars }`
  - Auth: session cookie OR `Authorization: Bearer CRON_SECRET` (for cron integration)
  - `reviewer` role blocked (403)
  - Graceful errors: 404 template not found, 422 inactive template, 503 no products in catalog, 502 empty Claude response

- **`mode` field on `content_templates`** — distinguishes how each template opens its post
  - `hook_seeded` (3 templates): opening hook pulled from hook pool, injected as `{{hook}}` in prompt
  - `generative_seeded` (9 templates): Claude self-generates its own opening hook — no pool needed
  - Migration: idempotent (`!ctCols.has("mode")` guard), assigns mode to all 12 existing templates on first boot

- **Tutoiement constraint** — 6 inspiration/seasonal templates now enforce `Tutoiement OBLIGATOIRE (tu/te/ton)` in prompt, preventing vous/votre/vos in generated posts. Settings-gated migration (`tutoiement_v1_migrated`).

- **2 new test cases** in `content-templates.test.ts`: `mode hook_seeded calls selectCompatibleHooks and injects hookId` + `mode generative_seeded skips hook selection and saves with hookId=null`

### Changed

- `src/proxy.ts` PUBLIC_PATHS: added `/api/social/content` so Bearer-auth cron calls can reach the route handler without being redirected to `/login`
- `src/lib/database.ts` `ContentTemplate` interface: added `mode` field; both mappers (`getContentTemplates`, `getContentTemplateBySlug`) include mode
- `src/lib/seed/content-templates-megastore.ts`: all 12 templates have `mode`; 9 generative_seeded prompts self-generate hook instead of injecting `{{hook}}`
- `tests/content-templates.test.ts`: `{{hook}}` test is now mode-aware (hook_seeded must contain it; generative_seeded must NOT)

## [0.2.0.0] - 2026-05-09

### BREAKING — Architectural change (Bug C definitively closed)

**Phase 1 sync — monolith → 3-phase pipeline**

Root cause diagnosed 09 mai: `runSync({ shopifyPush: false })` exceeded Vercel `maxDuration=300s` when `fetchAll` was slow (~61s) because `refreshProducts` had no timeout guard and consumed the remaining budget (~239s). Vercel SIGKILL left runs as "running" in DB until stale lock clearer intervened.

Pattern: 3 out of 4 days (06, 07, 09 mai) failed; 08 mai succeeded only because `fetchAll` was unusually fast (29s), leaving 271s for `refreshProducts` (123s).

**New pipeline:**

| Cron | Time (UTC) | Function | Budget |
|---|---|---|---|
| `/api/cron/sync` | 06:00 | `runSyncInit()` — fetchAll + diff + save blob | 200s |
| `/api/cron/sync-refresh` | 06:20, 06:40, 07:00, 07:20 | `runSyncRefreshChunk()` — 2500 rows/chunk | 200s each |
| `/api/cron/sync-finalize` | 07:40 | `runSyncFinalize()` — rebuildCounts + recordPriceChanges + notify | 60s |

`REFRESH_CHUNK_SIZE = 2500`. Typical catalog: 1–3 chunks. Each chunk ~60s.

State is passed via `Phase1Checkpoint` stored in settings table (same pattern as `ShopifyPushCheckpoint`). `toWrite` + `priceChangeEntries` serialized to Vercel Blob between phases.

### Added

- `src/lib/sync-blob-storage.ts` — Vercel Blob helper (`savePhase1Blob`, `readPhase1Blob`, `deletePhase1Blob`) with SSRF guard, 30s timeout, JSON shape validation
- `Phase1Checkpoint` interface + `getPhase1Checkpoint()` + `savePhase1Checkpoint()` in `database.ts`
- `runSyncInit()`, `runSyncRefreshChunk()`, `runSyncFinalize()` in `job1-sync.ts`
- `src/app/api/cron/sync-refresh/route.ts` — new cron route (timing-safe auth)
- `src/app/api/cron/sync-finalize/route.ts` — new cron route (timing-safe auth)
- 40 new tests: 9 job1-sync phases, 16 cron route handlers, 15 blob storage unit tests
- `MAX_REFRESH_SLOTS = 4` guard in `runSyncInit` — throws if `totalChunks > 4` instead of silent pipeline abort
- Concurrent refresh protection — re-reads checkpoint after `refreshProducts` completes; skips save if another invocation already advanced it
- Error notification when `runSyncFinalize` skips due to incomplete refresh (was silent 200 OK)

### Changed

- `src/app/api/cron/sync/route.ts` — now calls `runSyncInit()`, `maxDuration` 300 → 200
- `src/app/api/cron/social/route.ts` — `maxDuration` 120 → 200 (Anthropic retry overhead fix)
- `vercel.json` — 4 new cron slots for sync-refresh (06:20/06:40/07:00/07:20) and sync-finalize (07:40); Phase 2 Shopify push moved to 08:00/08:15/08:30
- `PriceChangeEntry` interface exported from `job1-sync.ts`
- `runSync()` (manual trigger) now refuses to run while Phase 1 chunked pipeline is in progress
- `runSyncFinalize` saves checkpoint as finalized BEFORE deleting blob (prevents silent price history loss on retry)

### Validation pending

3 consecutive healthy Phase 1 completions required to close Bug C:
- 10 mai 06:00–07:40 UTC: 1/3
- 11 mai 06:00–07:40 UTC: 2/3
- 12 mai 06:00–07:40 UTC: 3/3 → Bug C CONFIRMED CLOSED

## [0.1.22.0] - 2026-05-08

### Added
- **Content templates — megastore foundation** — full replacement of 12 placeholder TODO templates with production-ready FR prompts
  - 4 content categories: `education` (3), `inspiration` (4), `engagement` (3), `seasonal` (2)
  - New slugs: `conseil_deco_piece`, `guide_achat_categorie`, `astuces_entretien`, `inspiration_ambiance_maison`, `inspiration_vie_outdoor`, `inspiration_animaux`, `inspiration_famille`, `sondage_debat`, `devine_quizz`, `aide_choisir`, `saisonnier_outdoor`, `saisonnier_indoor`
  - Each prompt: persona Ameublo Direct, tutoiement Québec, `{{hook}}` injection, concrete word/emoji/CTA constraints, example output
- **Schema migration** — 2 new columns on `content_templates`:
  - `frequency_per_month INTEGER NOT NULL DEFAULT 2` — publishing cadence (1–3/month)
  - `scopes TEXT NOT NULL DEFAULT '[]'` — JSON array of applicable product scopes (`mobilier_indoor`, `bedroom_decor`, `outdoor_patio`, `pets`, `kids_toys_sport`, `storage_kitchen`, `universal`)
- **TypeScript interfaces** — `ContentTemplate` interface + `getContentTemplates()` + `getContentTemplateBySlug()` exported from `database.ts`
- **Migration idempotency guard** — `conseil_deco_piece` slug check prevents re-running the DELETE+INSERT on subsequent cold starts (user edits survive)

### Migration notes
- One-shot: runs once on first cold start after deploy, then becomes a no-op
- Safe on prod: Turso columns pre-applied (2026-05-08), 12 templates seeded (IDs 6397–6408)
- EN prompts remain `TODO_EN` placeholder — scheduled for next session

### TODO (next session)
- Write 12 EN prompts (`prompt_pattern_en`) for Furnish Direct brand voice
- Implement `/api/social/content/generate` (Claude API call, replace 501 stub)
- Wire cron scheduling for non-product content

## [0.1.21.0] - 2026-05-08

### Added
- **Catalogue sort options** — 2 new sort options on `/catalog`:
  - **Best sellers (14d)**: products with most units sold in the last 14 days, ranked by `SUM(old_qty - new_qty)` from `stock_change` events in `price_history`. Products with no sales history rank last.
  - **Price drop %**: products with the largest price decrease in the last 14 days, ranked by `(MAX(old_price) - current_price) / MAX(old_price)` from `price_drop` events. Products with no price drop rank last.
- Products with no history in the last 14 days always rank last — so results stay meaningful even when half the catalogue has no recent activity
- Supports import curation: identify what's selling on Aosom (not yet imported) and products with active price drops to exploit

### Fixed
- **Best sellers sort accuracy**: excluded restock entries (`old_qty < new_qty`) from units-moved calculation — restocks would have inflated the negative contribution and pushed heavily-restocked products to the bottom
- **Price drop sort accuracy**: added `change_type = 'price_drop'` filter to exclude stock-change rows where `old_price > current_price` (incidental match, not an actual price drop event); added `old_price > 0` guard for division-by-zero safety

## [0.1.20.4] - 2026-05-08

### Fixed
- **Social cron auto-paused** since ~2026-05-01 due to Vercel 504 timeouts
  - Root cause: `getEligibleHighlightProduct` used `ORDER BY RANDOM()` on 10k+
    products — forces a full table scan on Turso = 60-82s
  - Combined with Anthropic API call (~5s), total exceeded Vercel 120s maxDuration
  - Vercel auto-pauses cron schedules after consecutive 504s
  - Fix: two-step pattern — `SELECT sku WHERE filters` (~4s) + JS random pick
    (instant) + `SELECT * WHERE sku = ?` (<1s). Total: <10s vs 60-82s.
- **Sync-race guard** — step-2 query now re-validates `shopify_product_id IS NOT NULL
  AND qty > 0` to prevent drafts being generated for products that became OOS between
  the two queries (concurrent sync run scenario)

## [0.1.20.3] - 2026-05-07

### Fixed
- **Dashboard Trending Products** — "undefined/day" and "undefined left" displayed
  - `TopSeller` interface expected `soldPerDay`, `currentQty`, `daysTracked`
  - API was returning only `unitsMoved` — 3 fields rendered as undefined
  - Fix: `database.ts` adds `p.qty AS current_qty` to SELECT; `route.ts` computes
    `soldPerDay` (units_moved / 14), `currentQty`, `daysTracked: 14` server-side

### Changed
- Cleaned `TopSeller` interface — removed unused `color` and `productType` fields

## [0.1.20.2] - 2026-05-07

### Fixed
- **Bug C step 3** — Brand extraction inconsistency causing ~7,500 false positive description diffs daily
  - Root cause: `csv-fetcher.ts` `extractBrand()` returned the first word of the product name
    for unknown brands (e.g., `"Commercial"`, `"10x13ft"`, `"Cosmetic"`), but the DB stored
    `"Aosom"` for these same 9,700/10,731 products (91%)
  - Daily mismatch inflated `toWrite` to ~9,000 products (vs ~2,500 real changes),
    causing `refreshProducts` to take 204s and Phase 1 to exceed the Vercel 300s timeout
  - Fix: unknown brands now always return `"Aosom"`, aligned with DB historical data
  - Known brands (Outsunny, HomCom, PawHut…) are NOT affected
  - Math: `toWrite` ~9,000 → ~2,500, `refreshProducts` 204s → ~81s, Phase 1 ~204s → ~140s
- **Bonus** — Exclude `out_of_stock_expected` from `hasChanged()` diff
  - Field contains `"Low Stock Alert"` string (not date-based), only 204/10,731 products (1.9%)
  - Not used business-side (Shopify display). Safe to exclude (same rationale as BUG-C-STEP2)
  - Field still written during upsert when a product changes for another reason

### Tests
- Updated Test 8 in `product-diff.test.ts` — OOS-only change now yields `unchanged` (not `toUpdate`)
- Added Test 8b — OOS + price change still triggers `toUpdate` (price wins)
- Added 2 tests in `csv-fetcher.test.ts` — unknown brand fallback → `"Aosom"`, known brands preserved

## [0.1.20.1] - 2026-05-04

### Fixed
- **Bug C step 2** — Exclude `estimated_arrival` from `hasChanged()` in `product-diff.ts`
  - Aosom advances `Estimated Arrival Time` by 1 day daily for ~2,197 in-stock products
  - This inflated `toUpdate` to ~5,000 products/day, causing `refreshProducts` to hit the
    Vercel 300s function limit (5 batches × 45s = 225s + 75s setup = 300s → killed)
  - Field is not used business-side (Shopify display); exclusion validated 2026-05-05
  - Products with genuine changes (price/qty/stock) still update their ETA in the same upsert
  - Expected impact: `toUpdate` ~5,000 → ~300/day, Phase 1 ~120s (180s margin)

## [0.1.20.0] - 2026-05-04

### Added
- **Hook pool rotation system** for FB/IG draft generation
  - 200 hooks seeded (100 FR + 100 EN, 5 categories × ~20 hooks/language)
  - 7 product scopes: universal, mobilier_indoor, outdoor_patio, pets,
    kids_toys_sport, storage_kitchen, bedroom_decor
  - Multi-tagging: 1 hook can cover multiple scopes (e.g. mobilier+bedroom)
  - Anti-repeat rotation: excludes last 5 *distinct* categories from selection
  - Mode 60% pool (verbatim hook) / 40% generative_seeded (spirit variation)
- DB tables: `content_hook_categories`, `content_hooks`, `hook_usage_history`
- `mapProductTypeToScope()`: 14 prefix rules → 7 scopes (home_office merged into mobilier_indoor)
- `selectHook()`: rotation + scope filter + mode split + 3-level fallback
- `seedHooksIfEmpty()`: lazy seeding with UNIQUE index + INSERT OR IGNORE (race-safe cold starts)

### Changed
- `generateBilingual()` integrates hook selection into prompt construction
- Graceful fallback: if `selectHook()` throws, generation continues without hook
- `facebook_drafts.hook_id` (FK nullable) tracks the hook used per draft

### Fixed
- False-advertising risk: 8 pool-mode hooks with specific stock counts and day-bound deadlines
  moved to generative_seeded mode (Quebec Consumer Protection Act compliance)
- `getRecentHookCategoryIds()` now uses DISTINCT to correctly exclude up to 5 distinct categories
- `selectCompatibleHooks()` uses parameterized LIKE patterns (SQL safety)
- Added "Home Decor" (ASCII) scope rule alongside "Home Décor" (Unicode)

## [0.1.19.0] - 2026-05-02

### Fixed
- **Bug B: UX published posts** — buttons remained clickable after publish,
  allowing accidental re-publish or edit of posts already on Facebook/Instagram
- Edit, Photos, Reject, Publish now disabled when status='published'
- Delete on published draft requires confirmation (warns about history loss;
  FB post stays online)
- Publish panel now closes when draft transitions to published mid-session
  (prevented potential double-post to Facebook via channel buttons)
- Detail-area "Publié le" badge now guarded by isPublished() — was showing
  for any draft with publishedAt set regardless of status
- `publishedAt` guards use `!== null` instead of falsy check — epoch timestamp
  (0) no longer silently hides the badge

### Added
- "· Publié le {date}" badge in draft card header (visible at glance)
- Helpers: isPublished(), formatPublishedAt() with fr-CA locale

### Changed
- `formatPublishedAt` uses `toLocaleString` (ECMA-402 compliant) instead of
  `toLocaleDateString` with time options (non-standard mixing of date+time opts)
- Existing publishedAt timestamp now uses fr-CA format (was browser-dependent)
- 14 new unit tests (logic helpers, 199/199 total)

### Notes
- Tests written as pure logic units (no @testing-library/react in project)
- Asymmetric layout on rejected drafts: backlog P3

## [0.1.18.3] - 2026-05-02 (perf)

### Changed
- **Pin Vercel functions to `yul1` (Montréal)** — co-locate with Blob store
- Before: functions ran in `iad1` (US East), blob in `yul1` → 30s cross-region body read
- After: `yul1::yul1` → blob fetch ~1-2s, Aosom CDN download 9.5s → 2.3s (4×)
- fetchAll still dominated by Shopify API pagination (~70-99s), but blob no longer a risk

## [0.1.18.2] - 2026-05-02 (hotfix)

### Fixed
- **Blob fetch timeout still too short** — `BLOB_FETCH_TIMEOUT_MS` 30s → 60s
- Empirical 02 mai: 30s timeout also triggers live CDN fallback (fetchAll 81.9s)
- Root cause: `AbortSignal.timeout()` covers full body read; 45MB at ~1.5 MB/s
  (Vercel function ↔ Blob throughput) = ~30s body read alone; 60s provides 2× margin

## [0.1.18.1] - 2026-05-02 (hotfix)

### Fixed
- **Blob fetch timeout too aggressive** — `BLOB_FETCH_TIMEOUT_MS` 10s → 30s
- Empirical post-deploy: Vercel function ↔ Blob throughput ~4-5 MB/s on 45MB CSV,
  typical fetch ~10s, causing 10s timeout to trigger live CDN fallback on every Phase 1
- Fix restores the pre-cache benefit: Phase 1 fetchAll expected <30s instead of ~95s

## [0.1.18.0] - 2026-05-02

### Fixed (Bug C definitive)
- **Phase 1 cron timeout 80% of nights** — pre-cache CSV in Vercel Blob
  decouples Aosom CDN download from sync execution

### Added
- Table `csv_blob_cache` (single row) with blob URL + metadata
- DB functions: getCachedBlobUrl, upsertBlobCache, isCacheStale (12h max age)
- `/api/cron/csv-precache` endpoint (Bearer auth, maxDuration 600)
- 4 cron schedules: 04:00 UTC primary, 05:30 backup, 12:00, 18:00
- 13 new tests (3 DB, 5 endpoint, 4 fetcher fallback, 1 stale logic)

### Changed
- `fetchAosomCatalog` uses fallback chain: blob_cache → live_fallback
- csv_source logged: 'blob_cache' or 'live_fallback' for observability
- Empirical: blob fetch 1.22s avg (vs 27-199s Aosom CDN)

### Notes
- Blob access: 'public' (URL random hash, content already public via CDN)
- import-pipeline.ts unchanged (uses live fetch, no Vercel 300s constraint)
- Bench data preserved in commit message for future reference

## [0.1.16.2] - 2026-04-27

### Changed — Observability: Phase 1 timing complet

- Instruments `applyToShopify` + `addSyncLogsBatch` + `createNotification` avec `timing_ms` pour couvrir le gap non instrumenté identifié post-PR #36.
- Aucun changement de logique. Les nouvelles clés `applyToShopify`, `addSyncLogsBatch`, `createNotification` apparaissent dans `timingMs` des sync_runs.

## [0.1.16.1] - 2026-04-26

### Changed — refreshProducts batch size 100 → 1000

- `refreshProducts()` now upserts catalog rows in batches of 1000 instead of 100, reducing the number of Turso HTTP round-trips for a 10k-product catalog from ~103 calls to ~11. Empirical bench (25 avril, 2000 rows): batch_size=1000 totals 82s vs 330s at 100 — a 4× end-to-end speedup driven by Turso's internal SQLite transaction grouping.
- Sibling batch loops in `recordPriceChanges()` and `addSyncLogsBatch()` remain at 100 (small datasets, not the bottleneck).
- Documents the Turso 8MB HTTP API cap: at ~427KB/100 rows, 1000 rows ≈ 4.27MB — within limit.
- New test: 1500 products → asserts exactly 2 batches (1000 + 500). 170 tests total.

## [0.1.16.0] - 2026-04-25

### Added — Non-product content template infrastructure

- New `content_templates` table (slug, content_type, FR/EN prompts, image_strategy, active flag) with indexes on slug and type.
- New `content_generation_log` table for audit trail (template_slug, draft_id, language, success/error).
- `content_type` column on `facebook_drafts` (DEFAULT `'product'`) to distinguish product posts from non-product content.
- Seed of 12 content templates across 3 categories: informative ×4 (seasonal_tip, mistake_listicle, myth_vs_reality, product_comparison), entertaining ×4 (relatable_meme, pov_scenario, nostalgic_throwback, design_quote), engagement ×4 (this_or_that, guess_the_price, caption_this, unpopular_opinion). Prompts marked TODO for creative session.
- `POST /api/social/content/generate` — admin-only stub returning 501 with input echo. Validates `language` (required: fr|en) and `content_type` (optional: informative|entertaining|engagement).
- `POST /api/social/content/generate-weekly-mix` — admin-only stub returning 501. Validates `language` (required).
- 6 new tests: migration idempotency, seed count/idempotency, route 501 and 400 responses. 169 total.

## [0.1.15.1] - 2026-04-25

### Fixed — Non-atomic scheduled draft claim (double-post risk)

- Adds `claimFacebookDraft(id)` in `database.ts`: executes `UPDATE facebook_drafts SET status='publishing' WHERE id=? AND status='scheduled'` and returns `rowsAffected === 1`. If two Vercel cron instances race on the same draft, only one UPDATE matches — the other gets `false` and skips publication.
- `processScheduledDrafts` now uses `claimFacebookDraft` instead of unconditional `updateFacebookDraft(..., {status:'publishing'})`. Drafts that fail to claim are skipped (counted in `processed` but not in `success` or `failed`).
- Previous code used `UPDATE ... WHERE id=?` (no status guard) — both concurrent instances would succeed and both would call `publishDraftToChannels`. Eliminated.
- Replaces 1 mock-weak concurrent test with 3 assertion-strong tests: claim-returns-false skips publish, claim called once per due draft, partial-claim counts correctly.
- 163 tests total (+2 net: 1 replaced by 3).

## [0.1.15.0] - 2026-04-25

### Fixed — Scheduled posts never published

- Adds `processScheduledDrafts()` in `job4-social.ts`: claims drafts via `status='publishing'` (idempotent), reads `social_autopost_channels` setting for target channels, calls `publishDraftToChannels()` (existing shared path), and marks `status='failed'` if all channels fail.
- Adds `/api/cron/social-scheduled` route: GET handler (Vercel cron, Bearer CRON_SECRET) + POST handler (manual trigger, session auth).
- Adds Vercel cron schedule `0,15,30,45 * * * *` (every 15 min) in `vercel.json`.
- No DB schema migration required — existing `scheduled_at`, `channels`, and `status` columns support the workflow.
- `verifyCronSecret` now catches missing `CRON_SECRET` env var and returns `false` (401) instead of throwing (500).
- 14 new tests (161 total), covering route 401/500 paths, empty-channels branch, per-draft error catch, and partial channel success.

## [0.1.14.3] - 2026-04-25

### Fixed — CSV body stream timeout

- `fetchAosomCatalog()` now uses a single 240s `AbortController` timeout covering both the initial connection AND the full body stream download. Previously the timer was `clearTimeout`-ed before `response.text()`, leaving body streaming completely unprotected — on the Aosom nightly CDN slow window this caused Vercel SIGKILL at 300s.
- Removed retry logic: a 240s timeout × 2 retries + backoffs would exceed Vercel's 300s function budget. The daily cron serves as the natural retry.
- On timeout: throws `"CSV fetch exceeded 240s — likely Aosom CDN slow window"` — sync_run is marked `failed` with this message in `errorMessages` instead of dying silently via SIGKILL.
- On HTTP 5xx or network error: throws immediately (single attempt), error propagates cleanly to sync_run.

## [0.1.14.2] - 2026-04-25

### Added — Persistent timing diagnostics

- `sync_runs` table gains a `timing_ms` TEXT column (JSON map of phase → duration in ms). Written incrementally after each of 9 phases so a Vercel SIGKILL mid-run leaves the completed phases queryable via `/api/sync/history`.
- `updateSyncRunTiming(id, timing)` — new DB helper, non-throwing so timing writes never mask or interrupt the real sync error.
- `SyncRun.timingMs?: Record<string, number>` field exposed in the type and `mapSyncRun` (guarded JSON.parse, returns `undefined` on malformed DB value).
- Vercel log streaming proved unreliable for long-running functions (phases 4-10 never appear); DB writes are the only approach that survives SIGKILL.

### Fixed

- `JSON.parse(row.timing_ms)` in `mapSyncRun` now wrapped in safe IIFE — malformed DB value no longer crashes the sync history API.
- `updateSyncRunTiming` in the catch block no longer risks masking the original error (the function itself swallows its own failures with `console.warn`).

## [0.1.14.1] - 2026-04-25

### Added — Observability

- `runSync()` now emits structured JSON timing logs at each phase: `clearStaleLock`, `getLatestSyncRun`, `createSyncRun`, `fetchAll`, `diff`, `detectChanges`, `refreshProducts`, `rebuildProductTypeCounts`, `recordPriceChanges`, `completeSyncRun`.
- Each log line includes `phase` and `duration_ms` fields, plus phase-specific counters (`csv_count`, `snapshot_count`, `shopify_count`, `to_insert`, `to_update`, `unchanged`, `removed`, `rows_written`, `entries`, etc.).
- A `t0Total` wall-clock timer logs total `duration_ms` in both the success path and the catch block — so if Vercel kills the function before completion, the last log still shows elapsed time.
- `recordPriceChanges` phase now always logs (was silent when `entries=0`, creating a gap in the timeline).
- Zero logic changes — pure instrumentation to diagnose the Phase 1 timeout (prod times out at 300s, root cause unknown without timing proof).

## [0.1.14.0] - 2026-04-24

### Changed — Phase 1 sync performance (Bug C fix)

**Root cause:** Phase 1 nightly cron timed out every night because `refreshProducts()` UPSERTed all 10 426 products at ~250ms/row (Turso structural write latency) = ~2600s, well above the 300s Vercel limit.

**Fix: diff-before-upsert (Option α)**
- `runSync()` now fetches the CSV and a lightweight DB snapshot in parallel (`Promise.all`)
- `diffProductsLight()` classifies the 10k rows in O(n): new / modified / unchanged / removed
- `refreshProducts()` is called only for rows that actually changed (typically 100–300 per day, ~25–75s)
- `rebuildProductTypeCounts()` now uses `db.batch()` (1 round-trip vs 307 sequential `db.execute()` calls = ~77s saved)
- `detectChanges()` reuses the snapshot instead of issuing a separate `SELECT *` (8.8s warm removed from critical path)

**Expected Phase 1 budget:** ~1.6s snapshot read + ~3-5s CSV fetch (parallel) + ~25-75s writes = **~30-80s total**, well under 300s.

### Added
- `src/lib/database.ts` — `getProductsSnapshot()`: 13-col lightweight SELECT (~1.6s warm on 10k rows). Exported `ProductSnapshot` interface.
- `src/lib/product-diff.ts` — `diffProductsLight()`: pure O(n) diff function, no DB calls. Exported `ProductDiffResult` type.

### For contributors
- 137 tests (up from 120). New coverage: `getProductsSnapshot` SQL shape (2), `rebuildProductTypeCounts` batch correctness (2), `diffProductsLight` full matrix (11), `runSync` diff-before-upsert invariants (2).

## [0.1.13.0] - 2026-04-23

### Added
- `scripts/force-push-shopify.ts` — one-shot Shopify price drift recovery script. Reads all imported products from Turso, fetches the live Shopify catalog, computes price diffs (0.01 tolerance), and pushes corrections one variant at a time. Dry-run by default; requires `--apply` to write. Idempotent, re-runnable. Rate-limited at 100ms between Shopify calls.
- Writes a timestamped JSON audit report to `scripts/reports/force-push-<timestamp>.json` (gitignored) on both dry-run and apply.

### Fixed
- `loadImportedProducts()` now filters out products with NULL or zero prices before diffing, preventing an accidental `$0` push to Shopify.
- `validateEnv()` fails fast with a clear message if `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, or `SHOPIFY_ACCESS_TOKEN` are missing, rather than producing cryptic downstream errors.

### For contributors
- 120 tests (up from 119). Test suite covers all exported functions: `computePriceDiffs` (missing product, missing variant, price match, price diff, tolerance boundary), `applyPriceDiffs` (success, Error throw, non-Error throw, default/custom delay, partial failure), and `writeReport` (filename, JSON structure). Non-exported `main()` and helpers tested at integration level via the dry-run flow.

## [0.1.12.0] - 2026-04-22

### Fixed
- Social cron no longer silently produces zero drafts when the Anthropic API hangs. Each call now has a 45-second hard timeout via `AbortSignal.timeout()`. On timeout, the cron retries once after a 5-second pause. Worst-case wall time is 95 seconds, well under the Vercel 120-second function limit.
- Retry logic now correctly detects Anthropic SDK abort errors using `instanceof APIUserAbortError` instead of a `.name` string check. The string check (`name === "TimeoutError"`) was dead code — the SDK wraps signal aborts into `APIUserAbortError` (whose `.name` is `"Error"`).

### Added
- Structured logging in Job 4: `anthropic call started` (info, includes estimated token count), `anthropic call completed` (info, includes duration), `anthropic timeout, retrying` (warn), `anthropic failed after retry` (error). Makes future Vercel log triage instant.

### For contributors
- Tests for `triggerStockHighlight` now cover the full timeout + retry matrix: happy path, timeout-then-retry-succeeds, double timeout throws, non-timeout API error (429) bypasses retry.

## [0.1.11.0] - 2026-04-22

### Fixed
- `runShopifyPush()`: `createSyncRun()` now called **before** `fetchAllShopifyProducts()`. Previously the Shopify catalog fetch (~40 pages, >300s) ran before the DB row was inserted, so Vercel SIGKILL left no trace. The run is now visible in DB from the first millisecond, surviving any timeout.
- `runShopifyPush()`: `remaining.length === 0` path now calls `completeSyncRun(status="completed")` before returning, so the run record is properly closed rather than left in `status="running"`.
- `runSync({ shopifyPush: false })`: `fetchAllShopifyProducts()` is now skipped when `shopifyPush=false` (Phase 1 cron). Previously the full Shopify catalog was fetched even though its result was unused in the DB-only path, causing Phase 1 to timeout and create zombie runs.

### For contributors
- Updated Scenario 9: `runShopifyPush — all diffs already processed` now asserts `createSyncRun` IS called and `completeSyncRun(status="completed")` is called with `"Phase 2: no diffs remaining (checkpoint complete)"`.
- Added Test A: `runSync({ shopifyPush: false })` does not call `fetchAllShopifyProducts`.
- Added Test B: `runShopifyPush()` with a failing fetch still has `createSyncRun` in DB and `completeSyncRun(failed)` called (SIGKILL-safe invariant).
- Added Test C: `runShopifyPush()` with `cp.done=true` does not call `createSyncRun` (fast-path guard).
- Added positive-path test: `runSync({ shopifyPush: true })` calls `fetchAllShopifyProducts` (pairs with Test A). Total: 104 tests.

## [0.1.10.0] - 2026-04-19

### Fixed
- Vercel 300s timeout leaving zombie sync runs: cron now runs two phases. Phase 1 (`6:00 UTC`) does the DB sync only (CSV fetch, product upsert, price history). Phase 2 (`6:10`, `6:25`, `6:40 UTC`) reads from DB (no CSV re-fetch), computes diffs, and applies Shopify mutations in chunks of 10 with a persistent checkpoint so multiple cron fires can resume where the previous one left off.
- Stale-product archive regression: `getAllProductsAsAosom` now filters by `last_seen_at >= strftime('%s', date('now'))` (today's Unix timestamp) instead of `IS NOT NULL`, correctly identifying products not present in today's CSV as stale.
- Aborted Shopify fetch requests now produce a clear `"Shopify request timeout after 25s"` error instead of a generic `AbortError`.

### Added
- `GET /api/sync/health` — session-protected monitoring endpoint returning Phase 1 run status, Phase 2 checkpoint progress (`processedDiffs`, `totalDiffs`, `done`), zombie runs (stuck at `status=running`), and 5 most recent sync runs.
- `ShopifyPushCheckpoint` stored in `settings` table (`checkpoint_data` column). Survives Vercel SIGKILL so Phase 2 can resume across cron fires.
- `clearStaleLockIfNeeded(thresholdMinutes)` now accepts a configurable threshold (15 min for Phase 2 cron windows, 30 min for Phase 1).
- `SHOPIFY_MAX_RETRY_AFTER_S = 30` cap on Shopify 429 Retry-After headers.
- Structured JSON logging on `job1-sync` (replaces human-readable format).
- 10 new tests: `shopifyFetch` AbortError path, 429 single retry, 429 max retries, Retry-After cap at 30s; `runSync` dryRun mode; `runShopifyPush` catch block, remaining=0 short-circuit, completion notification. Total: 92 tests.

## [0.1.9.3] - 2026-04-19

### Changed
- Test runner: `bun run test:watch` and `bun run test:ci` scripts added to package.json for watch mode and verbose CI output. `bun run test` remains the correct command — `bun test` (bun's internal runner) silently skips tests that use `vi.stubGlobal` and is not supported.
- CLAUDE.md: added Testing section documenting the bun test vs bun run test distinction to prevent future test runner confusion.

## [0.1.9.2] - 2026-04-18

### Security
- Removed `/api/sync` from `PUBLIC_PATHS` in middleware. `POST /api/sync/trigger` and `GET /api/sync/history` were reachable without authentication — any anonymous user could trigger a live Shopify write sync. Both routes now require a valid session token (middleware-enforced).
- Upgraded Next.js from 16.2.1 to 16.2.4 to patch DoS vulnerability (GHSA-q4gf-8mx6-v5v3, CVSS 7.5) in Server Components request handling.

## [0.1.9.1] - 2026-04-18

### Security
- Reviewer role can no longer publish social posts (`POST /api/social` with action `publish` or `publish-multi` now returns 403 for reviewer sessions). Previously the proxy allowlist let the request through and the action ran unchecked.
- Reviewer role can no longer mutate settings (`PUT /api/settings` now returns 403 for reviewer sessions). GET still works — reviewer needs to view settings to verify the publishing workflow.
- Removed hardcoded HMAC_SECRET fallback in `auth.ts`. `hmacSign` now throws if `AUTH_PASSWORD` env var is missing, preventing silent token signing with an empty secret in misconfigured deployments.
- `ensureSeededUsers()` failure in auth route is now caught and logged as non-fatal, preventing a DB bootstrapping error from blocking all logins.

### Fixed
- Bilingual content migration script (`scripts/fix-bilingual-content.js`): caps Shopify Retry-After header to 30s max to avoid indefinite stalls on malformed rate-limit responses.

### Added
- 17 regression tests (`tests/auth-rbac.test.ts`) covering: 4-part token round-trips (admin, reviewer, colon-username), old 3-part token rejection, tampered payload rejection, invalid role rejection, garbage input, and `isPathAllowedForRole` prefix exactness for all reviewer-allowed and reviewer-blocked paths. Total: 65 tests.

### Changed
- `DbUserRole` in `database.ts` now derives from `UserRole` in `config.ts` (single source of truth). `SidebarRole` local type in `sidebar.tsx` removed in favour of shared `UserRole`.

## [0.1.9.0] - 2026-04-15

### Added
- Meta App Review preparation: everything needed to move the Facebook app from Development to Live mode. New public `/privacy` page (FR + EN, white clean theme) accessible without authentication so Meta reviewers can visit it. Role-based access control with a `reviewer` role restricted to Social Media and Settings pages only — proxy enforces the allowlist at middleware level and returns 403 for blocked API routes. Dedicated `meta-review` user auto-seeded from `META_REVIEW_PASSWORD` env var, revocable after approval.
- App icon generator script (`scripts/generate-app-icon.js`) produces 1024x1024 and 512x512 PNG icons via sharp SVG rasterization — blue gradient with "AS" monogram.
- Complete submission documentation (`docs/meta-app-review-submission.md`): permission descriptions for `pages_manage_posts` and `pages_read_engagement`, test credentials template, 6-scene screencast script, and step-by-step checklist covering Business Verification through post-approval cleanup.

### Changed
- Session tokens now encode the user's role (`ts:role:username:sig` format). Existing sessions force a re-login — no security impact, just a one-time redirect.
- `users` table gains a `role` column (`admin` | `reviewer`) via idempotent migration. Existing users default to `admin`.
- Sidebar filters navigation items by role — reviewer sees only Social Media and Settings.
- Public paths tightened from loose `startsWith` to exact-match + prefix check, fixing a latent bug where `/loginfoo` or `/api/authorize` would have bypassed auth.

## [0.1.8.1] - 2026-04-14

### Added
- Curated mass-import tooling: two new standalone scripts under `scripts/` that together turn a one-click flow into "pick 240 products across 8 categories, smoke test a handful, then push the rest." `curate-import-batch.js` reads the Aosom catalogue from Turso, applies category filters + a pricing/image-quality scoring pass, groups variant SKUs by parent, and writes a dated batch JSON + a markdown report under `data/curation/`. `mass-import-from-batch.ts` reads that batch and drives every listing through the existing import pipeline (content generation → Shopify draft → dual collection assignment → multi-photo social draft), with dry-run by default, `--execute` gate, `--limit=N` and `--spread` for progressive smoke tests, and `--resume` that queries Shopify directly to skip already-imported products. 2s delay between jobs, 5-consecutive-failure abort, JSONL checkpoint log. Proven at scale this release cycle: 226 new draft products landed on Shopify across the smoke + mass runs, only 2 data-level failures (variant collision and one Claude parse error).

## [0.1.8.0] - 2026-04-13

### Added
- Social media drafts now post between 1 and 5 photos per publication instead of a single image every time. Each generated draft picks a random count and shuffles the order from the product's 7 available images, so the Facebook feed no longer looks robotic. New hero + thumbnail row preview on `/social` draft cards, plus a "Photos" action that opens an inline editor to remove or reorder images before publishing.
- Facebook publishing handles multi-photo posts as proper albums: each photo is uploaded unpublished, then one `/feed` post is created with `attached_media` as a native JSON array. Single-photo posts continue to use the existing one-shot path with zero behavior change. Partial upload failures publish the album with whatever succeeded (all-failures throws loudly).
- `PATCH /api/social` accepts an `imageUrls` array on the `update` action so reordering and removing photos from the UI round-trips cleanly through Turso.
- 10 new unit tests covering `pickRandomImages` shuffle/cap behavior and the Facebook Graph API multi-photo payload shape (fetch-mocked — locks in the `attached_media` array format and per-brand Page ID routing). Total test count: 38 → 48.

### Changed
- `facebook_drafts` table gains an `image_urls` TEXT column (JSON array). Idempotent migration backfills legacy single-image drafts from `image_url` on first read. Legacy `image_url` column stays in sync with `imageUrls[0]` so older readers keep rendering thumbnails.
- Instagram publishing still uses only the primary image for now (IG carousel support is a follow-up — logged in `social-publisher.ts`).

## [0.1.7.0] - 2026-04-12

### Added
- Dual collection assignment: every newly imported product is automatically assigned to BOTH its main (broad Aosom category) and sub (specific sub-category) Shopify collection. Shoppers can now browse the store via either a high-level category like "Mobiliers extérieurs et jardins" or a narrower one like "Gazébos et abris extérieurs" and find the same product in both places.
- Three A1a super-main mappings seeded for the largest Aosom categories: "Patio & Garden" → Mobiliers extérieurs et jardins, "Home Furnishings" → Meubles et décorations, "Pet Supplies" → Accessoires pour animaux. Covers 83% of the catalogue (8,568 products).
- `scripts/audit-dual-collections.js` read-only audit tool for ongoing collection health checks.
- `scripts/migrate-collection-mappings-schema.js` idempotent schema migration for the dual-role collection mapping layout.
- `scripts/dry-run-dual-assignment.js` recovers products stuck in only one collection by adding the missing counterpart. Dry-run by default, `--execute` to apply, 422 "already linked" handled as an idempotent skip.

### Changed
- `collection_mappings` table gains a `collection_role` column (`main` | `sub`) with a composite primary key, replacing the old one-row-per-category layout. `/collections` UI continues to work unchanged (one-dropdown-per-category) — the backend now infers the correct role from the key format so saving never pollutes the schema.
- Import pipeline logs per-role assignment success separately (`[IMPORT] Added to [main] ...`, `[IMPORT] Added to [sub] ...`) and warns loudly when a product ends up not dual-assigned, distinguishing "missing mapping" from "POST failed" so partial failures are visible in logs.
- Import pipeline deduplicates when main and sub mappings target the same Shopify collection (e.g., Toys & Games both → "Jouets pour enfants"), avoiding the spurious 422 "already exists" that used to appear in logs.

### Migration
- 48 existing products that were in only one collection have been dual-assigned via the recovery script. Store now has 132 products correctly in main+sub, 3 test products in one collection (expected), 19 products in main+sub+marketing (Collection de printemps overlay, unchanged).

## [0.1.6.1] - 2026-04-12

### Added
- Three standalone Shopify forensic scripts in `scripts/`: `diagnose-shopify.js` audits collections/orphans/publish-state/templates, `compare-csvs.js` diffs a pair of product export CSVs to surface what changed, and `restore-shopify.js` republishes products that lost their published state (dry-run by default, `--execute` to apply, 500ms rate limiting, idempotent).
- Used together to recover from an incident where an Excel-saved CSV reimport flipped the Published column on 104 products and emptied the featured-collection sections on the homepage. All 150 active products are back online.

### Changed
- `.gitignore` excludes `data/shopify-backup/` so raw product CSVs never land in the repo.

### Docs
- TODOS.md adds a full spec for `feature/social-branded-images` (canvas-based template engine for new-product / price-drop / stock-highlight posts, brand identity config, integration points, Vercel serverless constraints).

## [0.1.6.0] - 2026-04-12

### Added
- Mobile responsive layout across every page. The sidebar nav collapses into a hamburger drawer below 768px with a fixed top header, slide-in animation, and a tappable backdrop to dismiss. Every dashboard page (Catalogue, Social, Import, Collections, Settings, Sync History, Dashboard) now stacks cleanly at 375px with no horizontal scroll. The product catalogue swaps its wide table for tappable product cards on mobile and keeps the full table on desktop. Stat rows, filter bars, and action buttons restack to full-width where it makes sense.

### Changed
- `NotificationBell` now mounts in exactly one place depending on viewport (mobile header on phones, sidebar on desktop) instead of rendering twice and double-polling `/api/notifications` every 30 seconds.

### Fixed
- Removed a `setState`-in-effect anti-pattern in the sidebar that tripped the React lint rule, and hoisted `fetchNotifications` behind `useCallback` so it is declared before the effect that uses it.

## [0.1.5.2] - 2026-04-11

### Fixed
- Publishing a social draft to Facebook no longer returns "Internal server error". The old code wrote the composed image to `/tmp/social-images/*.jpg` during draft generation and tried to read it back from disk at publish time, but Vercel serverless `/tmp` is per-instance and ephemeral. The publish request hit a different instance, the file was missing, and the upload crashed. The fix: hand Facebook a public image URL (same mechanism already used for Instagram) and let Meta fetch the image server-side. No more disk reads on the publish path.

## [0.1.5.1] - 2026-04-11

### Fixed
- Social Media drafts now show the product photo thumbnail instead of a broken image icon. Drafts generated on Vercel stored a `/tmp/...` filesystem path as the image source, which 404'd in the browser. The UI now skips those internal paths and falls back to the public Aosom CDN image URL.

## [0.1.5.0] - 2026-04-11

### Added
- Multi-brand social publishing: one click posts to Facebook Ameublo Direct (FR), Facebook Furnish Direct (EN), and Instagram Ameublo Direct (FR)
- Bilingual caption generation: every draft now stores both FR and EN captions, generated in parallel via Claude
- Per-channel publish state tracked in drafts (published / error / pending) with retry button per failed channel
- "Retry all failed" button on drafts with one or more channel errors
- New Instagram Graph API client (2-step media container + publish flow)
- Auto-post on price drop with configurable minimum drop %, daily limit, and channel selection (settings: social_autopost_enabled, social_autopost_min_drop_percent, social_autopost_max_per_day, social_autopost_channels)
- FR/EN preview tab on draft cards and dual-language editor
- New env vars: FACEBOOK_APP_ID, FACEBOOK_APP_SECRET, FACEBOOK_AMEUBLO_PAGE_ID/TOKEN, FACEBOOK_FURNISH_PAGE_ID/TOKEN, INSTAGRAM_AMEUBLO_ACCOUNT_ID

### Changed
- facebook-client.ts now takes a `brand` parameter ("ameublo" | "furnish") to resolve the correct Page ID + token
- facebook_drafts table: added `post_text_en` and `channels` columns (JSON per-channel state) via in-place migration
- /api/social publish action splits into legacy `publish` (single channel, back-compat) and new `publish-multi` (parallel fan-out)

### Notes
- Instagram Furnish Direct is not yet configured (account doesn't exist yet); the code path is ready and activates automatically when `INSTAGRAM_FURNISH_ACCOUNT_ID` is set
- Legacy `FACEBOOK_PAGE_ID` / `FACEBOOK_PAGE_ACCESS_TOKEN` env vars are kept as deprecated fallbacks for one release and will be removed in 0.1.6.0

## [0.1.4.1] - 2026-04-11

### Added
- Rate limiting on Claude API (30 calls/min) and Shopify push (60 calls/min) endpoints to prevent accidental cost spikes

## [0.1.4.0] - 2026-04-11

### Added
- Bulk generate: process all pending products to Shopify in one click with "Generate All Pending"
- Select individual products with checkboxes, then "Generate Selected" for partial batches
- Live progress bar with success/error counters and estimated time remaining
- "Stop" button to cancel a bulk operation mid-batch
- "Retry Failed" button to re-process only errored products
- Confirmation dialog before starting bulk operations
- 5th stat card showing error count

### Changed
- Import page now shows checkboxes for pending products and "Select all pending" toggle
- Status badges show "importing..." during Shopify push phase

## [0.1.3.0] - 2026-04-11

### Added
- Products are now automatically placed into the correct Shopify collection when imported, based on their Aosom category
- New /collections page to view and edit category-to-collection mappings with dropdown selectors
- "Sync Collections" button to assign existing Shopify products to their mapped collections in batch
- 35 pre-seeded mappings covering all 8 top-level Aosom categories (Patio, Home, Pets, Toys, Office, Sports, etc.)
- Hierarchical category matching: if "Patio > Furniture > Bistro Sets" has no exact mapping, it walks up to "Patio > Furniture" automatically
- Collections link added to the sidebar navigation

### Changed
- Collection sync uses in-memory mapping lookup instead of per-product DB queries (N+1 fix)

## [0.1.1.0] - 2026-04-06

### Changed
- Image composer now uses dynamic import for sharp, reducing cold start time on Vercel
- Social media images write to /tmp on Vercel (public/ is read-only in serverless)
- Facebook publish resolves image paths cross-environment via resolveImagePath()
- Sync engine loads all products in one query instead of one per CSV row (N+1 fix for 10k+ products)
- Stock change detection uses Set instead of Array.find() (O(1) vs O(n) per lookup)

## [0.1.0.0] - 2026-04-06

### Added
- Dashboard with sync overview, price drops, fastest selling, and recent sync runs
- Catalogue browser with 10k+ Aosom products, filters by category/price/stock/color, pagination
- Daily sync engine: fetch Aosom CSV feed, diff against Shopify, auto-apply price and stock changes
- Import pipeline: select products from catalogue, generate bilingual FR/EN content via Claude API, push to Shopify as drafts
- Social media pipeline: auto-generate Facebook post drafts for new products, price drops, and stock highlights
- Image composer: generate 1200x630 social media images with sharp (3 templates: new product, price drop, highlight)
- Facebook Graph API integration: publish posts with images, schedule posts, test connection
- Settings page: configure Facebook, social workflow, content, Claude prompts (with "Test Prompt" preview), image composer (color pickers, opacity slider, live preview), Shopify and Claude API connections
- SQLite database with better-sqlite3: products, price history, facebook drafts, settings
- Simple password auth with HMAC-SHA256 signed sessions (Web Crypto API, Edge-compatible)
- Vercel cron configuration for daily sync and social highlight generation

### Fixed
- Session token forgery vulnerability: switched from broken hash to HMAC-SHA256 with constant-time comparison
- Timing attacks on cron secret: replaced === with crypto.timingSafeEqual
- Facebook access token leak: moved from URL query param to Authorization header
- SVG escapeXml missing apostrophe: added &apos; for French product names
- Auth broken in Edge middleware: migrated from Node crypto to Web Crypto API
- Catalogue page crash on missing pagination data
