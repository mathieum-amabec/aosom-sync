import { NextResponse } from "next/server";
import { verifyCronSecret } from "@/lib/cron-auth";
import { getScopedAccessToken, readGscConfig } from "@/lib/gsc-client";

/**
 * GET /api/cron/gsc-add-site — operator-triggered (NOT on any schedule), Bearer CRON_SECRET.
 * Adds a URL-prefix property to Search Console under the app's service account, without anyone's Google login.
 *
 *   ?step=token  → asks the Site Verification API for the META tag of `site`. Put it in the theme <head>.
 *   ?step=verify → verifies `site` (the META tag must be live), adds it to Search Console, submits its sitemap.
 *                  `owner=<email>` (optional, repeatable) also makes that Google account a verified owner, so the
 *                  property shows up in that person's own Search Console.
 *   ?step=status → the service account's Search Console sites.
 *
 * `site` defaults to https://furnishdirect.ca/ and must be one of our two domains.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const ALLOWED = ["https://furnishdirect.ca/", "https://ameublodirect.ca/"];
const SV = "https://www.googleapis.com/siteVerification/v1";
const WM = "https://www.googleapis.com/webmasters/v3";

async function call(url: string, token: string, init: RequestInit = {}) {
  const res = await fetch(url, { ...init, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init.headers || {}) } });
  const text = await res.text();
  let body: unknown = text;
  try { body = text ? JSON.parse(text) : null; } catch { /* keep text */ }
  return { status: res.status, body };
}

export async function GET(request: Request) {
  if (!verifyCronSecret(request.headers.get("authorization"))) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }
  const url = new URL(request.url);
  const step = url.searchParams.get("step") ?? "status";
  const site = url.searchParams.get("site") ?? ALLOWED[0];
  if (!ALLOWED.includes(site)) return NextResponse.json({ success: false, error: `site must be one of ${ALLOWED.join(", ")}` }, { status: 400 });

  const cfgRes = readGscConfig({ ...process.env, GSC_SITE_URL: process.env.GSC_SITE_URL || site });
  if (!cfgRes.configured) return NextResponse.json({ success: false, error: `GSC not configured: ${cfgRes.missing.join(", ")}` }, { status: 503 });
  const cfg = cfgRes.config;

  try {
    if (step === "token") {
      const t = await getScopedAccessToken(cfg, "https://www.googleapis.com/auth/siteverification");
      const r = await call(`${SV}/token`, t, { method: "POST", body: JSON.stringify({ site: { type: "SITE", identifier: site }, verificationMethod: "META" }) });
      return NextResponse.json({ success: r.status === 200, site, serviceAccount: cfg.clientEmail, result: r });
    }
    if (step === "verify") {
      const sv = await getScopedAccessToken(cfg, "https://www.googleapis.com/auth/siteverification");
      const verified = await call(`${SV}/webResource?verificationMethod=META`, sv, { method: "POST", body: JSON.stringify({ site: { type: "SITE", identifier: site } }) });
      const owners = url.searchParams.getAll("owner").filter((o) => /^[^@\s]+@[^@\s]+$/.test(o));
      let ownersResult: unknown = null;
      const id = (verified.body as { id?: string; owners?: string[] } | null)?.id;
      if (verified.status === 200 && id && owners.length) {
        const current = (verified.body as { owners?: string[] }).owners ?? [];
        ownersResult = await call(`${SV}/webResource/${encodeURIComponent(id)}`, sv, {
          method: "PUT",
          body: JSON.stringify({ site: { type: "SITE", identifier: site }, owners: Array.from(new Set([...current, ...owners])) }),
        });
      }
      if (verified.status !== 200) return NextResponse.json({ success: false, step: "siteVerification", result: verified }, { status: 502 });
      const wm = await getScopedAccessToken(cfg, "https://www.googleapis.com/auth/webmasters");
      const added = await call(`${WM}/sites/${encodeURIComponent(site)}`, wm, { method: "PUT" });
      const sitemap = `${site}sitemap.xml`;
      const submitted = await call(`${WM}/sites/${encodeURIComponent(site)}/sitemaps/${encodeURIComponent(sitemap)}`, wm, { method: "PUT" });
      return NextResponse.json({ success: added.status < 300 && submitted.status < 300, site, verified, ownersResult, added, submitted });
    }
    const wm = await getScopedAccessToken(cfg, "https://www.googleapis.com/auth/webmasters.readonly");
    const sites = await call(`${WM}/sites`, wm);
    return NextResponse.json({ success: sites.status === 200, serviceAccount: cfg.clientEmail, sites });
  } catch (e) {
    return NextResponse.json({ success: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
