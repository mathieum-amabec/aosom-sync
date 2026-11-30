/**
 * Daily es + pa translation upkeep for furnishdirect.ca/es and /pa (2026-11-30).
 *
 * Imports and FR edits never registered Spanish / Punjabi translations, so the gap grew back after every pass
 * (on 2026-11-30: 336 live products with no es/pa title, 1,094 meta descriptions, 55 outdated articles). This job
 * keeps them filled:
 *  - fields: every MISSING or OUTDATED es/pa translation (title, body, SEO title/description, summary, type) of
 *    articles, pages, collections (full scan, they are few) and of ACTIVE products updated in the last 3 days;
 *  - product Q&A: custom.faq_es / custom.faq_pa from custom.faq_en when missing (the theme shows them on /es, /pa).
 * Source = the FR value (fields) or the EN Q&A. `handle` is never translated (URLs stay stable).
 * Capped per run; a value that fails a check (HTML tags changed, supplier name, no Gurmukhi in pa) is skipped, never
 * registered. Mode `settings.locale_translate_mode` = off | dry | live (default live).
 */
import { shopifyFetch } from "@/lib/shopify-client";
import { getAnthropicClient } from "@/lib/content-generator";
import { budgetedCreate } from "@/lib/llm-budget";
import { llmModel } from "@/lib/llm-models";

export const LOCALES = ["es", "pa"] as const;
export type Loc = (typeof LOCALES)[number];
const MAX_STRINGS_PER_RUN = 160;
const MAX_FAQ_PER_RUN = 25;
const CHUNK = 20;
const FORBIDDEN = /aosom|homcom|outsunny|pawhut|costway/i;

async function gql<T = unknown>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
  const res = await shopifyFetch("/graphql.json", { method: "POST", body: JSON.stringify({ query, variables }) });
  if (!res.ok) throw new Error(`Shopify GraphQL ${res.status}`);
  const j = (await res.json()) as { data?: T; errors?: unknown };
  if (j.errors) throw new Error(`Shopify GraphQL: ${JSON.stringify(j.errors).slice(0, 200)}`);
  return j.data as T;
}

/** HTML tags (minus translatable alt/title/aria-label text) and entities: must be identical before and after. */
export function markupSignature(s: string): string {
  return (s.match(/<[a-z/][^>]*>|&[a-z#0-9]+;/gi) || [])
    .map((x) => x.replace(/\s(alt|title|aria-label)="[^"]*"/gi, ""))
    .sort()
    .join("|");
}

/** Brand / domain / dash clean-up applied to every translated value. */
export function postProcess(v: string, loc: Loc): string {
  return v
    .replace(/https?:\/\/(www\.)?ameublodirect\.ca\/(?!cdn\/)/g, `https://furnishdirect.ca/${loc}/`)
    .replace(/https?:\/\/(www\.)?ameublodirect\.ca(?=["'\s<])/g, `https://furnishdirect.ca/${loc}`)
    .replace(/\bAmeublo Direct\b/g, "Furnish Direct")
    .replace(/\s*—\s*/g, ", ");
}

export function acceptable(src: string, v: unknown, loc: Loc): v is string {
  if (typeof v !== "string" || !v.trim()) return false;
  if (markupSignature(v) !== markupSignature(src)) return false;
  if (FORBIDDEN.test(v)) return false;
  const text = src.replace(/<[^>]+>/g, "");
  if (loc === "pa" && /[A-Za-zÀ-ÿ]{4}/.test(text) && !/[਀-੿]/.test(v)) return false;
  return true;
}

const LANG: Record<Loc, string> = {
  es: "Spanish (neutral Latin-American Spanish for a Canadian audience; natural e-commerce tone, the words Spanish-speaking shoppers actually search for)",
  pa: "Punjabi (Gurmukhi script, natural Canadian-Punjabi e-commerce tone; common product words may be transliterated as people say them)",
};
function rules(loc: Loc): string {
  return `Translate each French string into ${LANG[loc]}.
Rules:
- The store is "Furnish Direct" (Canadian online store). Write "Furnish Direct" wherever the French says "Ameublo Direct" or "Ameublo". Never write a supplier name (Aosom, HOMCOM, Outsunny, PawHut, Costway).
- Keep ALL HTML tags, attributes, URLs and entities exactly (alt/title text may be translated). Keep numbers, prices, units (cm, kg, L) and SKUs.
- Dimensions: French "l" (largeur) becomes "W", "P" (profondeur) becomes "D", "H" stays "H". Translate colour names.
- Keep the shipping wording of the source: free shipping almost everywhere in Canada (a few remote areas excluded). Never claim a physical store or showroom.
- No em dashes. SEO titles stay under 70 characters, meta descriptions under 160.
Return ONLY a JSON object with the same keys and the translated values.`;
}

async function llmJson(prompt: string): Promise<Record<string, unknown> | null> {
  const msg = await budgetedCreate(getAnthropicClient(), {
    model: llmModel("strong"),
    max_tokens: 16000,
    messages: [{ role: "user", content: prompt }],
  });
  const block = msg.content[0];
  if (!block || block.type !== "text") return null;
  try {
    return JSON.parse(block.text.replace(/^```json?\s*\n?/m, "").replace(/\n?```\s*$/m, "").trim());
  } catch {
    return null;
  }
}

interface Gap { id: string; key: string; digest: string; src: string; loc: Loc; outdated: boolean }
interface TrNode {
  resourceId: string;
  translatableContent: { key: string; value: string | null; digest: string }[];
  es: { key: string; value: string | null; outdated: boolean }[];
  pa: { key: string; value: string | null; outdated: boolean }[];
}
const NODE_FIELDS = `resourceId translatableContent { key value digest } es: translations(locale: "es") { key value outdated } pa: translations(locale: "pa") { key value outdated }`;

function gapsOf(n: TrNode): Gap[] {
  const out: Gap[] = [];
  for (const c of n.translatableContent) {
    if (c.key === "handle" || !c.value || !c.value.trim()) continue;
    for (const loc of LOCALES) {
      const t = n[loc].find((x) => x.key === c.key);
      if (!t || !t.value) out.push({ id: n.resourceId, key: c.key, digest: c.digest, src: c.value, loc, outdated: false });
      else if (t.outdated) out.push({ id: n.resourceId, key: c.key, digest: c.digest, src: c.value, loc, outdated: true });
    }
  }
  return out;
}

async function scanType(type: "ARTICLE" | "PAGE" | "COLLECTION"): Promise<Gap[]> {
  const gaps: Gap[] = [];
  let after: string | null = null;
  for (let page = 0; page < 20; page++) {
    const d: { translatableResources: { pageInfo: { hasNextPage: boolean; endCursor: string }; nodes: TrNode[] } } = await gql(
      `query($t: TranslatableResourceType!, $a: String) { translatableResources(first: 50, after: $a, resourceType: $t) { pageInfo { hasNextPage endCursor } nodes { ${NODE_FIELDS} } } }`,
      { t: type, a: after },
    );
    for (const n of d.translatableResources.nodes) gaps.push(...gapsOf(n));
    if (!d.translatableResources.pageInfo.hasNextPage) break;
    after = d.translatableResources.pageInfo.endCursor;
  }
  return gaps;
}

async function recentActiveProductIds(days: number): Promise<string[]> {
  const since = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
  const ids: string[] = [];
  let after: string | null = null;
  for (let page = 0; page < 10; page++) {
    const d: { products: { pageInfo: { hasNextPage: boolean; endCursor: string }; nodes: { id: string }[] } } = await gql(
      `query($a: String, $q: String) { products(first: 250, after: $a, query: $q) { pageInfo { hasNextPage endCursor } nodes { id } } }`,
      { a: after, q: `status:active AND updated_at:>='${since}'` },
    );
    ids.push(...d.products.nodes.map((n) => n.id));
    if (!d.products.pageInfo.hasNextPage) break;
    after = d.products.pageInfo.endCursor;
  }
  return ids;
}

async function productGaps(ids: string[]): Promise<Gap[]> {
  const gaps: Gap[] = [];
  for (let i = 0; i < ids.length; i += 50) {
    const d: { translatableResourcesByIds: { nodes: TrNode[] } } = await gql(
      `query($ids: [ID!]!) { translatableResourcesByIds(first: 50, resourceIds: $ids) { nodes { ${NODE_FIELDS} } } }`,
      { ids: ids.slice(i, i + 50) },
    );
    for (const n of d.translatableResourcesByIds.nodes) gaps.push(...gapsOf(n));
  }
  return gaps;
}

async function translateStrings(list: string[], loc: Loc): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const short = list.filter((s) => s.length < 500);
  const jobs: string[][] = [];
  for (let i = 0; i < short.length; i += CHUNK) jobs.push(short.slice(i, i + CHUNK));
  for (const s of list.filter((x) => x.length >= 500)) jobs.push([s]);
  for (const chunk of jobs) {
    const obj = Object.fromEntries(chunk.map((s, n) => [String(n), s]));
    const o = await llmJson(`${rules(loc)}\n\n${JSON.stringify(obj)}`);
    if (!o) continue;
    chunk.forEach((s, n) => {
      const v = o[String(n)];
      if (acceptable(s, v, loc)) out.set(s, postProcess(v, loc));
    });
  }
  return out;
}

type QA = { q: string; a: string };
const nums = (s: string) => (s.match(/\d+(?:[.,]\d+)?/g) || []).map((x) => x.replace(",", ".")).sort().join(",");
export function faqValid(en: QA[], tr: unknown, loc: Loc): tr is QA[] {
  if (!Array.isArray(tr) || tr.length !== en.length) return false;
  return tr.every((o: QA, i) => o && typeof o.q === "string" && typeof o.a === "string" && o.q.trim() && o.a.trim()
    && nums(en[i].q + " " + en[i].a) === nums(o.q + " " + o.a)
    && !FORBIDDEN.test(o.q + o.a) && !o.q.includes("—") && !o.a.includes("—")
    && (loc !== "pa" || /[਀-੿]/.test(o.q + o.a)));
}
const FAQ_RULES = `Translate this list of product questions and answers from English into two languages:
- "es": Spanish (neutral Latin-American Spanish for Canadian shoppers, natural e-commerce tone)
- "pa": Punjabi (Gurmukhi script, natural Canadian-Punjabi tone; common product words may be transliterated as people say them)
Rules: translate colour names and materials into the target language; keep every number, unit (cm, kg, lb, W, D, H, L) and measurement exactly; the store is "Furnish Direct" (never write a supplier name); no em dashes; never add facts; same number of items, same order.
Return ONLY JSON: {"es":[{"q":"","a":""}],"pa":[{"q":"","a":""}]}`;

export interface LocaleTranslateResult {
  mode: string;
  fieldsFound: number;
  fieldsRegistered: number;
  fieldsSkipped: number;
  faqFound: number;
  faqWritten: number;
  errors: string[];
}

export async function runLocaleTranslate(mode: "dry" | "live"): Promise<LocaleTranslateResult> {
  const errors: string[] = [];
  const gaps: Gap[] = [];
  for (const t of ["ARTICLE", "PAGE", "COLLECTION"] as const) gaps.push(...(await scanType(t)));
  const recent = await recentActiveProductIds(3);
  gaps.push(...(await productGaps(recent)));

  // FAQ: recent active products with faq_en and no faq_es/faq_pa
  const faqTodo: { id: string; en: QA[] }[] = [];
  for (let i = 0; i < recent.length && faqTodo.length < MAX_FAQ_PER_RUN; i += 50) {
    const d: { nodes: ({ id: string; en: { value: string } | null; es: { value: string } | null; pa: { value: string } | null } | null)[] } = await gql(
      `query($ids: [ID!]!) { nodes(ids: $ids) { ... on Product { id en: metafield(namespace: "custom", key: "faq_en") { value } es: metafield(namespace: "custom", key: "faq_es") { value } pa: metafield(namespace: "custom", key: "faq_pa") { value } } } }`,
      { ids: recent.slice(i, i + 50) },
    );
    for (const n of d.nodes) {
      if (!n?.en?.value || (n.es?.value && n.pa?.value)) continue;
      try { const en = JSON.parse(n.en.value); if (Array.isArray(en) && en.length) faqTodo.push({ id: n.id, en }); } catch { /* bad json */ }
      if (faqTodo.length >= MAX_FAQ_PER_RUN) break;
    }
  }

  const result: LocaleTranslateResult = { mode, fieldsFound: gaps.length, fieldsRegistered: 0, fieldsSkipped: 0, faqFound: faqTodo.length, faqWritten: 0, errors };
  if (mode === "dry") return result;

  for (const loc of LOCALES) {
    const mine = gaps.filter((g) => g.loc === loc);
    const unique = [...new Set(mine.map((g) => g.src))].slice(0, MAX_STRINGS_PER_RUN);
    const tr = await translateStrings(unique, loc);
    const per = new Map<string, Gap[]>();
    for (const g of mine) {
      if (!tr.has(g.src)) { result.fieldsSkipped++; continue; }
      const arr = per.get(g.id) ?? [];
      arr.push(g);
      per.set(g.id, arr);
    }
    for (const [id, gs] of per) {
      const d: { translationsRegister: { userErrors: { message: string }[] } } = await gql(
        `mutation($id: ID!, $t: [TranslationInput!]!) { translationsRegister(resourceId: $id, translations: $t) { userErrors { message } } }`,
        { id, t: gs.map((g) => ({ key: g.key, value: tr.get(g.src), locale: loc, translatableContentDigest: g.digest })) },
      );
      if (d.translationsRegister.userErrors.length) errors.push(`${id}: ${d.translationsRegister.userErrors[0].message}`);
      else result.fieldsRegistered += gs.length;
    }
  }

  for (const p of faqTodo) {
    const o = await llmJson(`${FAQ_RULES}\n\n${JSON.stringify(p.en)}`);
    if (!o || !faqValid(p.en, o.es, "es") || !faqValid(p.en, o.pa, "pa")) continue;
    const d: { metafieldsSet: { userErrors: { message: string }[] } } = await gql(
      `mutation($m: [MetafieldsSetInput!]!) { metafieldsSet(metafields: $m) { userErrors { message } } }`,
      { m: [
        { ownerId: p.id, namespace: "custom", key: "faq_es", type: "json", value: JSON.stringify(o.es) },
        { ownerId: p.id, namespace: "custom", key: "faq_pa", type: "json", value: JSON.stringify(o.pa) },
      ] },
    );
    if (d.metafieldsSet.userErrors.length) errors.push(`${p.id}: ${d.metafieldsSet.userErrors[0].message}`);
    else result.faqWritten++;
  }
  return result;
}
