import { getFeedItems } from "@/lib/feeds/source";
import { buildPinterestRss, PINTEREST_RSS_THEMES } from "@/lib/feeds/pinterest-rss";
import { STOREFRONT_BASE_URL } from "@/lib/insights";
import { recordFeedSync } from "@/lib/database";

// Public (/api/feeds is allowlisted in proxy.ts): Pinterest's RSS auto-publisher fetches this
// with no session. One URL per board, e.g. /api/feeds/pinterest-rss/liquidation.
const CACHE = "public, max-age=0, s-maxage=3600, stale-while-revalidate=3600";
const PER_DAY = 8; // 5 feeds × 8 = 40 Pins/day, well under Pinterest's 200/day

export async function GET(request: Request, { params }: { params: Promise<{ theme: string }> }) {
  const { theme: key } = await params;
  const theme = PINTEREST_RSS_THEMES.find((t) => t.key === key);
  if (!theme) {
    return new Response(`Unknown theme. Use one of: ${PINTEREST_RSS_THEMES.map((t) => t.key).join(", ")}`, {
      status: 404,
      headers: { "Cache-Control": "no-store" },
    });
  }
  const feedType = `pinterest_rss_${theme.key}`;
  try {
    const items = await getFeedItems({ rich: true, lifestyle: true });
    const { xml, count } = buildPinterestRss(theme, items, {
      now: new Date(),
      perDay: PER_DAY,
      selfLink: new URL(request.url).toString(),
      siteLink: STOREFRONT_BASE_URL,
    });
    await recordFeedSync(feedType, count, "success");
    return new Response(xml, {
      headers: { "Content-Type": "application/rss+xml; charset=utf-8", "Cache-Control": CACHE },
    });
  } catch (err) {
    console.error(`[FEED] ${feedType} failed:`, err);
    await recordFeedSync(feedType, null, "error", err instanceof Error ? err.message : String(err));
    return new Response("Feed temporarily unavailable", { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
