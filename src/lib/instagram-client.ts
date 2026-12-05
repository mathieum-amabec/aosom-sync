import { env, META } from "./config";

/**
 * Instagram Graph API wrapper for Business account publishing.
 *
 * Instagram requires a PUBLIC image_url (Meta's servers fetch it). For photos and
 * carousels we hand Meta the source image URL RAW — no watermark/compositing and no
 * Blob hosting; the post shows the photo exactly as hosted (cdn.shopify.com URLs are
 * already public). (Mat, 2026-07: "publier la photo telle quelle".)
 *
 * Publish flow is two-step:
 *   1. POST /{ig_user_id}/media  → returns creation_id
 *   2. POST /{ig_user_id}/media_publish → publishes the container → returns media_id
 *
 * Reels (vertical 9:16 video) use the same two-step flow with media_type=REELS, but
 * the container must finish server-side processing (Meta downloads + transcodes the
 * MP4) before it can be published — so publishReel polls status_code until FINISHED.
 */

export type InstagramBrand = "ameublo" | "furnish";

export interface InstagramPublishResult {
  id: string;      // media id (the published post)
  creationId: string; // container id used for the publish step
}

interface BrandCreds {
  igUserId: string;
  token: string;
  label: string;
}

function brandCreds(brand: InstagramBrand): BrandCreds {
  if (brand === "ameublo") {
    return {
      igUserId: env.instagramAmeubloAccountId,
      // IG uses the Page Access Token of the linked Facebook Page
      token: env.facebookAmeubloPageToken,
      label: "Instagram Ameublo Direct",
    };
  }
  if (brand === "furnish") {
    const igId = process.env.INSTAGRAM_FURNISH_ACCOUNT_ID;
    if (!igId) throw new Error("INSTAGRAM_FURNISH_ACCOUNT_ID not configured yet");
    return { igUserId: igId, token: env.facebookFurnishPageToken, label: "Instagram Furnish Direct" };
  }
  throw new Error(`Unknown Instagram brand: ${brand}`);
}

/** Public accessor for a brand's IG user id + token (used by the photo-insights reader). */
export function instagramBrandCreds(brand: InstagramBrand): BrandCreds {
  return brandCreds(brand);
}

/**
 * Test the Instagram connection by fetching account info.
 */
export async function testConnection(brand: InstagramBrand = "ameublo"): Promise<{ username: string; id: string; brand: InstagramBrand }> {
  const { igUserId, token } = brandCreds(brand);
  const res = await fetch(`${META.GRAPH_API_URL}/${igUserId}?fields=username,id`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await res.json();
  if (data.error) throw new Error(`${brand}: ${data.error.message}`);
  return { username: data.username, id: data.id, brand };
}

/**
 * Pin a Shopify CDN image to JPEG for Instagram.
 *
 * cdn.shopify.com negotiates the format on the request's Accept header (`Vary: Accept`): a client
 * that accepts WebP gets WebP bytes under the very same `.jpg` URL (measured 2026-11-01 on
 * Iz20aa19496f93381.jpg: Accept "image/webp,*\/*" → image/webp, 77 KB; "*\/*" → image/jpeg, 152 KB).
 * Instagram only ingests JPEG and answers "Only photo or video can be accepted as media type" when
 * its fetcher is served something else — the error 5 of 14 Ameublo semaine posts got between
 * 2026-10-19 and 2026-11-01 while Facebook published the same URLs fine, and the same kind of
 * file (2000×2000 progressive JPEG) succeeded on other days — consistent with an intermittent
 * WebP answer to Meta's fetcher (most likely cause; Meta does not say what it received). `format=pjpg` forces JPEG whatever the Accept header,
 * and returns the original bytes unchanged (same 152,476-byte 2000×2000 file). Note `format=jpg`
 * does NOT pin it (still WebP). Other hosts are left untouched. Pinning JPEG did not end the
 * refusals: see `instagramImageCandidates`.
 */
export function instagramSafeImageUrl(url: string): string {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return url;
  }
  if (u.hostname !== "cdn.shopify.com" && !u.pathname.startsWith("/cdn/shop/")) return url;
  if (u.searchParams.has("format")) u.searchParams.set("format", "pjpg");
  else u.searchParams.append("format", "pjpg");
  return u.toString();
}

/** Meta's `error_subcode` for "The media could not be fetched from this URI" (shown as "Only photo or video can be accepted"). */
const MEDIA_NOT_FETCHED = 2207052;
const IMAGE_RETRY_DELAY_MS = 2_000;
/**
 * New tries allowed for ONE post, all its photos together (about 25 s at most). Without a ceiling a 10-photo carousel
 * could outlive the publisher's function: killed after Facebook had posted, the item would be claimed again and
 * Facebook would post twice.
 */
const IMAGE_RETRIES_PER_POST = 8;
/** This shop's files on Shopify's CDN; the storefront domain serves the same files under /cdn/shop/. */
const SHOP_CDN_RE = /^https:\/\/cdn\.shopify\.com\/s\/files\/1\/0678\/1327\/7801\/(files|products)\//;

/**
 * The URLs to offer Instagram for one photo, in order.
 *
 * Meta's servers refuse to fetch a perfectly good Shopify image at random (measured 2026-12-05 with unpublished
 * containers: 6 of 14 photos that had failed were refused again on cdn.shopify.com, 2 of 14 through the storefront
 * domain, and URLs refused once went through minutes later). The refusal comes back within a second and tends to
 * repeat on the very same URL right away, so each new try uses another spelling of the same picture. The resized
 * spellings are last: Instagram shows at most 1440 px wide anyway.
 */
export function instagramImageCandidates(url: string): string[] {
  const safe = instagramSafeImageUrl(url);
  if (safe === url && !/[?&]format=pjpg(&|$)/.test(url)) return [url, url, url];
  const store = safe.replace(SHOP_CDN_RE, "https://ameublodirect.ca/cdn/shop/$1/");
  const width = (u: string, w: number) => {
    const x = new URL(u);
    x.searchParams.set("width", String(w));
    return x.toString();
  };
  return [...new Set([safe, store, width(safe, 1440), width(store, 1440), width(store, 1080)])];
}

/**
 * Create one image container, moving to the next spelling of the photo when Meta could not fetch it. Only that
 * refusal is retried: nothing has been published at this step, and every other error is thrown at once.
 */
async function createImageContainer(opts: {
  igUserId: string;
  token: string;
  label: string;
  imageUrl: string;
  extra: Record<string, unknown>;
  what: string;
  rateLimited: string;
  noId: string;
  /** Shared by every photo of the post. */
  retries: { left: number };
}): Promise<string> {
  const { igUserId, token, label } = opts;
  const candidates = instagramImageCandidates(opts.imageUrl);
  for (let i = 0; ; i++) {
    const res = await fetch(`${META.GRAPH_API_URL}/${igUserId}/media`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ image_url: candidates[i], ...opts.extra }),
    });
    if (res.status === 429) throw new Error(`${label}: ${opts.rateLimited}, retry later`);
    const data = await res.json();
    if (!data.error) {
      if (!data.id) throw new Error(`${label}: ${opts.noId}`);
      if (i > 0) console.log(`[PUBLISH] ${label} (${opts.what}): photo accepted on try ${i + 1}`);
      return String(data.id);
    }
    const notFetched = data.error.error_subcode === MEDIA_NOT_FETCHED;
    if (!notFetched || i >= candidates.length - 1 || opts.retries.left <= 0) {
      throw new Error(`${label} (${opts.what}): ${data.error.message}${notFetched ? ` [photo not fetched, ${i + 1} tries]` : ""}`);
    }
    opts.retries.left--;
    await new Promise((r) => setTimeout(r, IMAGE_RETRY_DELAY_MS));
  }
}

/**
 * Publish a photo post to an Instagram Business account.
 *
 * Meta fetches the RAW source `image_url` server-side (IG can't take a binary upload).
 * No watermark and no Blob hosting — the URL must be public (cdn.shopify.com is).
 *
 * Note: Instagram caption limit is 2200 characters, up to 30 hashtags.
 */
export async function publishPhoto(opts: {
  caption: string;
  imageUrl: string;
  brand: InstagramBrand;
}): Promise<InstagramPublishResult> {
  const { igUserId, token, label } = brandCreds(opts.brand);

  // Instagram caps captions at 2200 chars; trim defensively
  const caption = opts.caption.length > 2200 ? opts.caption.slice(0, 2197) + "..." : opts.caption;

  // Step 1: Create media container with the raw public image URL.
  const creationId = await createImageContainer({
    igUserId, token, label, imageUrl: opts.imageUrl, extra: { caption },
    what: "create", rateLimited: "Instagram rate limit", noId: "no creation_id returned",
    retries: { left: IMAGE_RETRIES_PER_POST },
  });

  // Step 2: wait for Instagram to say the container is ready (it fetches the image itself), then publish. Publishing
  // right away is refused ("media not ready") whenever that fetch is slow, and that failure is intermittent.
  await waitForContainerReady(creationId, token, label, IMAGE_POLL);
  const publishData = await publishContainer(igUserId, token, label, creationId, "publish");
  return { id: publishData.id, creationId };
}

/** Image containers are usually ready at once: poll every second for at most 30 s. */
const IMAGE_POLL = { intervalMs: 1_000, timeoutMs: 30_000, acceptMissingStatus: true, kind: "photo" } as const;
const PUBLISH_RETRY_DELAY_MS = 4_000;
const PUBLISH_MAX_ATTEMPTS = 3;
/** Errors worth another try a few seconds later: a container that is not ready yet, or a passing Meta hiccup. */
const TRANSIENT_PUBLISH = /not (yet )?(ready|available)|please wait|try again|temporar|unexpected error|(^|\D)9007(\D|$)/i;

/** media_publish with a short retry when Meta says the container is not ready yet. Never retries a refusal (permission, policy). */
async function publishContainer(
  igUserId: string,
  token: string,
  label: string,
  creationId: string,
  what: string,
): Promise<{ id: string }> {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(`${META.GRAPH_API_URL}/${igUserId}/media_publish`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ creation_id: creationId }),
    });
    const data = await res.json();
    if (!data.error) return data;
    const detail = `${data.error.message ?? ""} ${data.error.code ?? ""} ${data.error.error_subcode ?? ""}`;
    if (attempt < PUBLISH_MAX_ATTEMPTS && TRANSIENT_PUBLISH.test(detail)) {
      await new Promise((r) => setTimeout(r, PUBLISH_RETRY_DELAY_MS));
      continue;
    }
    throw new Error(`${label} (${what}): ${data.error.message}${attempt > 1 ? ` [after ${attempt} attempts]` : ""}`);
  }
}

const CAROUSEL_MIN_ITEMS = 2;
const CAROUSEL_MAX_ITEMS = 10;
const CAROUSEL_UPLOAD_DELAY_MS = 500; // Meta throttles rapid /media POSTs (mirrors the FB album path)

/**
 * Publish a multi-photo carousel to an Instagram Business account (2–10 images).
 *
 * Three-step flow (per Meta Graph API docs):
 *   1. One child container per image → POST /{ig-user-id}/media with image_url +
 *      is_carousel_item=true (NO caption on children). Collect each returned id.
 *   2. Carousel container → POST /{ig-user-id}/media with media_type=CAROUSEL,
 *      children=<child ids>, and the caption.
 *   3. Publish → POST /{ig-user-id}/media_publish with the carousel creation_id.
 *
 * Unlike Reels, image containers process near-instantly, so (like publishPhoto)
 * there's no status polling. Every child upload must succeed: a partial carousel
 * would publish in the wrong order / with missing photos, so any child failure
 * aborts before publishing. Use publishPhoto for a single image.
 */
export async function publishCarousel(opts: {
  caption: string;
  imageUrls: string[];
  brand: InstagramBrand;
}): Promise<InstagramPublishResult> {
  if (opts.imageUrls.length < CAROUSEL_MIN_ITEMS || opts.imageUrls.length > CAROUSEL_MAX_ITEMS) {
    throw new Error(
      `Instagram carousel requires ${CAROUSEL_MIN_ITEMS}–${CAROUSEL_MAX_ITEMS} images (got ${opts.imageUrls.length})`,
    );
  }

  const { igUserId, token, label } = brandCreds(opts.brand);
  const caption = opts.caption.length > 2200 ? opts.caption.slice(0, 2197) + "..." : opts.caption;

  // Step 1: create one child container per image (no caption on children), each with
  // the raw public image URL — Meta fetches it directly (no watermark/Blob hosting).
  const childIds: string[] = [];
  const retries = { left: IMAGE_RETRIES_PER_POST };
  for (let i = 0; i < opts.imageUrls.length; i++) {
    if (i > 0) await new Promise((r) => setTimeout(r, CAROUSEL_UPLOAD_DELAY_MS));
    childIds.push(await createImageContainer({
      igUserId, token, label, imageUrl: opts.imageUrls[i], extra: { is_carousel_item: true },
      what: `carousel item ${i + 1}`, rateLimited: `Instagram rate limit on carousel item ${i + 1}`,
      noId: `no creation_id for carousel item ${i + 1}`, retries,
    }));
  }
  // Every child must be ready before the parent can reference it.
  for (const id of childIds) await waitForContainerReady(id, token, label, IMAGE_POLL);

  // Step 2: create the parent CAROUSEL container referencing the children.
  const createRes = await fetch(`${META.GRAPH_API_URL}/${igUserId}/media`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ media_type: "CAROUSEL", children: childIds.join(","), caption }),
  });
  if (createRes.status === 429) throw new Error(`${label}: Instagram rate limit on carousel container, retry later`);
  const createData = await createRes.json();
  if (createData.error) throw new Error(`${label} (create carousel): ${createData.error.message}`);
  const creationId: string = createData.id;
  if (!creationId) throw new Error(`${label}: no creation_id returned for carousel`);

  // Step 3: wait for the carousel container, then publish it.
  await waitForContainerReady(creationId, token, label, IMAGE_POLL);
  const publishData = await publishContainer(igUserId, token, label, creationId, "publish carousel");
  console.log(`[PUBLISH] ${label} carousel posted with ${childIds.length} photos (media: ${publishData.id})`);
  return { id: publishData.id, creationId };
}

const REEL_POLL_INTERVAL_MS = 4_000;
const REEL_POLL_TIMEOUT_MS = 120_000; // IG transcode of a short clip is usually < 1min

/** Poll a media container until it finishes processing. Resolves when the container
 * is FINISHED, throws on ERROR/EXPIRED or when it isn't ready before the timeout. */
async function waitForContainerReady(
  creationId: string,
  token: string,
  label: string,
  opts: { intervalMs?: number; timeoutMs?: number; acceptMissingStatus?: boolean; kind?: string } = {},
): Promise<void> {
  const kind = opts.kind ?? "reel";
  const intervalMs = opts.intervalMs ?? REEL_POLL_INTERVAL_MS;
  const deadline = Date.now() + (opts.timeoutMs ?? REEL_POLL_TIMEOUT_MS);
  for (;;) {
    const res = await fetch(`${META.GRAPH_API_URL}/${creationId}?fields=status_code,status`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const data = await res.json();
    if (data.error) throw new Error(`${label} (status): ${data.error.message}`);
    const code = data.status_code as string | undefined;
    if (code === "FINISHED") return;
    // An answer with no status at all is not a "processing" answer: for photos, go on and let the publish step decide.
    if (code === undefined && opts.acceptMissingStatus) return;
    if (code === "ERROR" || code === "EXPIRED") {
      throw new Error(`${label}: ${kind} container ${code}${data.status ? ` — ${data.status}` : ""}`);
    }
    if (Date.now() >= deadline) {
      throw new Error(`${label}: ${kind} container not ready after ${Math.round((opts.timeoutMs ?? REEL_POLL_TIMEOUT_MS) / 1000)}s (last status ${code ?? "unknown"})`);
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}

/**
 * Publish a Reel (vertical 9:16 video) to an Instagram Business account.
 * videoUrl MUST be a public MP4 URL — Meta fetches and transcodes it server-side.
 *
 * Three steps: create a REELS container, poll until it finishes processing, then
 * publish. `opts` lets tests shrink the poll interval/timeout.
 */
export async function publishReel(opts: {
  caption: string;
  videoUrl: string;
  brand: InstagramBrand;
  poll?: { intervalMs?: number; timeoutMs?: number };
}): Promise<InstagramPublishResult> {
  const { igUserId, token, label } = brandCreds(opts.brand);
  const caption = opts.caption.length > 2200 ? opts.caption.slice(0, 2197) + "..." : opts.caption;

  // Step 1: create the REELS media container.
  const createRes = await fetch(`${META.GRAPH_API_URL}/${igUserId}/media`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ media_type: "REELS", video_url: opts.videoUrl, caption }),
  });
  if (createRes.status === 429) throw new Error(`${label}: Instagram rate limit, retry later`);
  const createData = await createRes.json();
  if (createData.error) throw new Error(`${label} (create reel): ${createData.error.message}`);
  const creationId: string = createData.id;
  if (!creationId) throw new Error(`${label}: no creation_id returned for reel`);

  // Step 2: wait for Meta to finish downloading/transcoding the video.
  await waitForContainerReady(creationId, token, label, opts.poll);

  // Step 3: publish the finished container.
  const publishRes = await fetch(`${META.GRAPH_API_URL}/${igUserId}/media_publish`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ creation_id: creationId }),
  });
  const publishData = await publishRes.json();
  if (publishData.error) throw new Error(`${label} (publish reel): ${publishData.error.message}`);
  return { id: publishData.id, creationId };
}
