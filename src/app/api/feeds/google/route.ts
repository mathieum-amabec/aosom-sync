import { getFeedItems } from "@/lib/feeds/source";
import { stripExternalCompareAtForMerchantFeed } from "@/lib/feeds/external-compare-at";
import { buildGoogleFeed } from "@/lib/feeds/feed";
import { STOREFRONT_BASE_URL } from "@/lib/insights";
import { recordFeedSync } from "@/lib/database";

// Public (allowlisted in proxy.ts) — Google Merchant crawler fetches this with no session.
const CACHE = "public, max-age=0, s-maxage=600, stale-while-revalidate=600"; // CDN-cached 10 min — on-demand refresh via POST /api/revalidate

export async function GET() {
  try {
    const items = await getFeedItems({ rich: true });
    // Merchant Center: no supplier/competitor "was" price in the feed (see external-compare-at.ts).
    await stripExternalCompareAtForMerchantFeed(items);
    const xml = buildGoogleFeed(items, {
      title: "Ameublo Direct — Google Merchant feed",
      link: STOREFRONT_BASE_URL,
      description: "Catalogue Ameublo Direct (meubles, extérieur, animaux).",
    });
    await recordFeedSync("google", items.length, "success");
    return new Response(xml, {
      headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": CACHE },
    });
  } catch (err) {
    console.error("[FEED] google failed:", err);
    await recordFeedSync("google", null, "error", err instanceof Error ? err.message : String(err));
    return new Response("Feed temporarily unavailable", { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
