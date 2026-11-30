import { NextResponse } from "next/server";
import { verifyCronSecret } from "@/lib/cron-auth";
import { trackCron } from "@/lib/cron-tracking";
import { runLocaleTranslate } from "@/lib/locale-translate";

/**
 * GET /api/cron/locale-translate — daily es + pa upkeep for furnishdirect.ca/es and /pa (see locale-translate.ts):
 * missing/outdated translations of articles, pages, collections and recently updated active products, plus product
 * Q&A (custom.faq_es / faq_pa). DRY-RUN unless `?apply=1` (the vercel.json schedule passes it). Bearer CRON_SECRET.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 800;

export async function GET(request: Request) {
  if (!verifyCronSecret(request.headers.get("authorization"))) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }
  const apply = new URL(request.url).searchParams.get("apply") === "1";
  try {
    const data = await trackCron(
      apply ? "locale-translate" : "locale-translate-dryrun",
      () => runLocaleTranslate(apply ? "live" : "dry"),
      (r) =>
        `es/pa champs: ${r.fieldsFound} à faire, ${r.fieldsRegistered} enregistrés, ${r.fieldsSkipped} reportés · ` +
        `Q&R: ${r.faqFound} à faire, ${r.faqWritten} écrites${r.errors.length ? ` · erreurs ${r.errors.length}: ${r.errors[0]}` : ""}` +
        (apply ? "" : " [dry-run]"),
    );
    return NextResponse.json({ success: true, data }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    console.error("[CRON] locale-translate failed:", err);
    return NextResponse.json({ success: false, error: err instanceof Error ? err.message : "locale-translate failed" }, { status: 500 });
  }
}
