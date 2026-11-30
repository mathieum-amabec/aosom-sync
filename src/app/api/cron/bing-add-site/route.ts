import { NextResponse } from "next/server";
import { verifyCronSecret } from "@/lib/cron-auth";
import { readBingKey } from "@/lib/bing-submit";

/**
 * GET /api/cron/bing-add-site — operator-triggered (NOT on any schedule), Bearer CRON_SECRET.
 * Adds furnishdirect.ca to Bing Webmaster under the account of BING_WEBMASTER_API_KEY, so the daily bing-submit pass
 * stops failing with "NotAuthorized" and Bing (which ChatGPT / Copilot search lean on) learns the EN, /es and /pa pages.
 *
 *   ?step=add    → AddSite, then returns the site's meta-tag code (msvalidate.01). Put it in the theme <head>.
 *   ?step=verify → VerifySite (the meta tag must be live).
 *   ?step=status → the account's sites with IsVerified.
 *
 * `site` defaults to https://furnishdirect.ca/ and must be one of our two domains. The key never leaves the server.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const API = "https://ssl.bing.com/webmaster/api.svc/json";
const ALLOWED = ["https://furnishdirect.ca/", "https://ameublodirect.ca/"];

async function call(method: string, key: string, body?: unknown) {
  const res = await fetch(`${API}/${method}?apikey=${encodeURIComponent(key)}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let parsed: unknown = text;
  try { parsed = text ? JSON.parse(text) : null; } catch { /* keep text */ }
  return { status: res.status, body: parsed };
}

type BingSite = { Url?: string; IsVerified?: boolean; AuthenticationCode?: string; DnsVerificationCode?: string };
const sitesOf = (b: unknown): BingSite[] => ((b as { d?: BingSite[] } | null)?.d ?? []);
const sameSite = (a?: string, b?: string) => (a ?? "").replace(/\/$/, "").toLowerCase() === (b ?? "").replace(/\/$/, "").toLowerCase();

export async function GET(request: Request) {
  if (!verifyCronSecret(request.headers.get("authorization"))) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }
  const key = readBingKey();
  if (!key) return NextResponse.json({ success: false, error: "BING_WEBMASTER_API_KEY missing" }, { status: 503 });
  const url = new URL(request.url);
  const step = url.searchParams.get("step") ?? "status";
  const site = url.searchParams.get("site") ?? ALLOWED[0];
  if (!ALLOWED.includes(site)) return NextResponse.json({ success: false, error: `site must be one of ${ALLOWED.join(", ")}` }, { status: 400 });

  try {
    if (step === "add") {
      const added = await call("AddSite", key, { siteUrl: site });
      const sites = await call("GetUserSites", key);
      const mine = sitesOf(sites.body).find((s) => sameSite(s.Url, site)) ?? null;
      return NextResponse.json({
        success: added.status < 300 || !!mine,
        site,
        added,
        isVerified: mine?.IsVerified ?? null,
        metaTag: mine?.AuthenticationCode ? `<meta name="msvalidate.01" content="${mine.AuthenticationCode}">` : null,
      });
    }
    if (step === "verify") {
      const verified = await call("VerifySite", key, { siteUrl: site });
      const sites = await call("GetUserSites", key);
      const mine = sitesOf(sites.body).find((s) => sameSite(s.Url, site)) ?? null;
      return NextResponse.json({ success: mine?.IsVerified === true, site, verified, isVerified: mine?.IsVerified ?? null });
    }
    const sites = await call("GetUserSites", key);
    return NextResponse.json({
      success: sites.status === 200,
      sites: sitesOf(sites.body).map((s) => ({ url: s.Url, isVerified: s.IsVerified })),
      raw: sites.status === 200 ? undefined : sites,
    });
  } catch (e) {
    return NextResponse.json({ success: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
