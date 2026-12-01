import { NextResponse } from "next/server";
import { verifyCronSecret } from "@/lib/cron-auth";
import { trackCron } from "@/lib/cron-tracking";
import { runDealTags } from "@/lib/deal-tags";
import { defaultDealTagsDeps } from "@/lib/deal-tags-db";

/**
 * GET /api/cron/deal-tags — daily, after the compare-at sync. Maintains the `liquidation` (our own price dropped
 * >= 20 %), `aubaine-semaine` (40 weekly picks, rotated every Monday) and `presque-epuise` (1-40 units left) tags
 * that drive the red badge, the Liquidation collection and the low-stock message (see deal-tags.ts). `settings.deal_tags_mode` = off | dry | live (default off); `dry`
 * stores the plan in `deal_tags_last_plan` and writes nothing. Protected by CRON_SECRET (Bearer).
 */
export const dynamic = "force-dynamic";
export const maxDuration = 800; // writes stop after WRITE_BUDGET_MS (600 s) so the run is always recorded

export async function GET(request: Request) {
  if (!verifyCronSecret(request.headers.get("authorization"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const r = await trackCron(
      "deal-tags",
      () => runDealTags({ deps: defaultDealTagsDeps() }),
      (x) => `${x.mode}${x.skipped ? ` (${x.skipped})` : ""}: seen=${x.productsSeen} week=${x.week?.key ?? "-"}/${x.week?.size ?? 0}${x.week?.fresh ? " new" : ""} liquidation=${x.liquidation} planned=${x.planned} applied=${x.applied} failed=${x.failed} deferred=${x.deferred}`,
    );
    return NextResponse.json({ success: true, data: r });
  } catch (err) {
    return NextResponse.json({ success: false, error: err instanceof Error ? err.message : "deal-tags failed" }, { status: 500 });
  }
}
