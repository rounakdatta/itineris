import path from "node:path";
import { readFile, rm, statfs } from "node:fs/promises";
import { createHash } from "node:crypto";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { compress } from "hono/compress";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Store, token, TOKEN_RE, hopsOf, MOST, full, wordsIn } from "./store.js";
import { receive, noRoom } from "./receive.js";
import { ingestMedia, backfillMedium, quietVideos, MEDIUM } from "./ingest.js";
import { isVideo } from "./video.js";
import { CardQueue, drawCard } from "./card.js";
import { escapeHtml } from "./preview.js";
import { isLocalIso } from "./time.js";
import { isGoogleMapsUrl, resolveMapsLink } from "./links.js";
import { lookupPlace, needsLookup, searchPlaces, fetchPlaceDetails, isStale, isPlaceId } from "./places.js";
import { validateStyle, validateCaptions, captionsOf, mirror, normalizeStyle, styleOf, MAX_CAPTION_TEXT } from "./caption.js";
import { slugProblem, cleanSlug } from "./slug.js";
import { clientIp, dayOf, makeLimiter } from "./views.js";
import { walkBetween, MAX_WALK_M } from "./walk.js";
import { metresBetween } from "./route.js";
import {
  SESSION_COOKIE, SESSION_DAYS, uidFor, normalizeEmail, signSession, readSession, newSession,
  randomState, authorizeUrl, exchangeCode, readIdToken, allowedBy, redirectUriFor, safeNext,
} from "./auth.js";

const env = (k, d) => process.env[k] ?? d;
const PORT = +env("ITINERIS_PORT", 8080);
const DATA_DIR = path.resolve(env("ITINERIS_DATA_DIR", ".data"));
const SEED_DIR = path.resolve(env("ITINERIS_SEED_DIR", "seed"));
const UI_DIR = path.resolve(env("ITINERIS_CREATOR_UI_DIR", env("ITINERIS_ADMIN_UI_DIR", "dist-admin")));
const MAX_UPLOAD = 200 * 1024 * 1024;
const INCOMING = path.join(DATA_DIR, "incoming");
// Anybody may sign in and add photos, and the disk is shared with whatever else
// runs on the machine: a full one stops all of it. So a guest's journal holds so
// much, and nobody adds anything once there is only so much left. 0 is no limit.
const JOURNAL_GB = +env("ITINERIS_JOURNAL_GB", 5);
const KEEP_FREE_GB = +env("ITINERIS_KEEP_FREE_GB", 2);
// Google counts, and may charge, by the question. All the guests together have so
// many a day, and any one of them half of that, so that the journal this server
// was set up for never goes without because of somebody passing by.
const GUEST_LOOKUPS = +env("ITINERIS_GUEST_LOOKUPS", 1000);

// The creator app lives here. It was /admin behind tinyauth; it is /creator and
// signs people in itself, because anyone can now make their own journal.
const BASE = "/creator";
const UPLOAD = `${BASE}/api/upload`;

// --- who may come in ---------------------------------------------------------
// Google's authorization-code flow when a client is configured; otherwise the
// forward-auth header a trusted proxy sets. Never both: a deployment that has
// Google must not also believe a header anybody on the network can write.
const CLIENT_ID = env("ITINERIS_GOOGLE_CLIENT_ID", "").trim();
const CLIENT_SECRET = env("ITINERIS_GOOGLE_CLIENT_SECRET", "").trim();
const GOOGLE = !!(CLIENT_ID && CLIENT_SECRET);
const PUBLIC_URL = env("ITINERIS_PUBLIC_URL", "").trim();
// Test seam, exactly like ITINERIS_PLACES_ENDPOINT: the harness stands a fake
// Google up on localhost so the whole sign-in can be driven for real.
const TOKEN_ENDPOINT = env("ITINERIS_GOOGLE_TOKEN_ENDPOINT", "") || undefined;
// Sessions outlive a restart, so the key must too: derived from the client
// secret when none is given, rather than a fresh random that signs everyone out.
const SESSION_SECRET = env("ITINERIS_SESSION_SECRET", "").trim()
  || (GOOGLE ? createHash("sha256").update(`itineris:session:${CLIENT_SECRET}`).digest("hex") : "dev-only-not-a-secret");
// A sign-in under way has a signed cookie as well, and a key of its own for it.
// Under the same one it passed for a session, with nobody signed in.
const PENDING_SECRET = `${SESSION_SECRET}:pending`;
// An optional guest list. Empty is the point of the product: anyone with a
// Google account can make their own.
const isAllowed = allowedBy(env("ITINERIS_CREATOR_EMAILS", env("ITINERIS_ADMIN_EMAILS", "")));
// Google Places lookups (ratings on the map). A dedicated server key when the
// browser key is referrer-restricted; else the same key. Empty = no lookups.
const PLACES_KEY = env("ITINERIS_GOOGLE_PLACES_KEY", "") || env("ITINERIS_GOOGLE_MAPS_KEY", "");
const placesStatus = { configured: !!PLACES_KEY, lastError: null, lastRunAt: null, lookedUp: 0 };
// Walking routes ride on the same key: Places API (New) and the Routes API are
// both on the modern surface, and the LEGACY Directions API is not enabled on
// this project on purpose -- Google's own refusal of it says to use Routes.
const walksStatus = { configured: !!PLACES_KEY, lastError: null, lastRunAt: null, lookedUp: 0 };

const store = new Store(DATA_DIR, { cards: (done) => new CardQueue({ draw: (plan) => drawCard(plan, DATA_DIR), done }) });
const app = new Hono();

// Said to whoever ran into it, in words the app can show.
app.onError((e, c) => {
  if (!e.status) console.error(e);
  return c.json({ error: e.status ? e.message : "Something went wrong on the server." }, e.status ?? 500);
});
// Words are small. Photos and videos are not, and have a way in of their own
// (see receive.js). Without this anybody at all could send a body as large as
// they liked, and it was read to the end before anything else was asked.
const upTo = (maxSize) => bodyLimit({ maxSize, onError: (c) => c.json({ error: "That is more than fits in one go." }, 413) });
const words = upTo(1024 * 1024), aWord = upTo(1024);
app.use("*", (c, next) => (c.req.path === UPLOAD ? next() : c.req.path.startsWith(`${BASE}/api/views/`) ? aWord(c, next) : words(c, next)));

// Probe target: kubelet reaches the pod directly, so this must not need identity.
app.get(`${BASE}/healthz`, (c) => c.text("ok\n"));
app.get("/admin/healthz", (c) => c.text("ok\n"));   // the old probe path, while charts catch up

const https = (c) => (c.req.header("x-forwarded-proto") ?? new URL(c.req.url).protocol.replace(":", "")) === "https";
const cookieOpts = (c) => ({ httpOnly: true, sameSite: "Lax", path: "/", secure: https(c), maxAge: SESSION_DAYS * 24 * 3600 });

// The person making this request, or null. Two sources, never at the same time.
function identify(c) {
  if (GOOGLE) {
    const claims = readSession(getCookie(c, SESSION_COOKIE), SESSION_SECRET);
    return claims && { email: claims.email, uid: claims.uid ?? uidFor(claims.email), name: claims.name ?? "", picture: claims.picture ?? "" };
  }
  const email = normalizeEmail(c.req.header("remote-email"));
  return email ? { email, uid: uidFor(email), name: "", picture: "" } : null;
}

// A library is created (and the pre-0.21 single-tenant one adopted) the first
// time its owner is seen in this process: once, however many of their requests
// come in together.
const ready = new Map();
function libraryFor({ uid, email }) {
  if (!ready.has(uid)) ready.set(uid, store.adopt(uid, email).catch((e) => { ready.delete(uid); throw e; }));
  return ready.get(uid);
}

// ---- sign in ----------------------------------------------------------------
app.get(`${BASE}/auth/google`, (c) => {
  if (!GOOGLE) return c.text("Google sign-in is not configured on this server\n", 503);
  const state = randomState();
  const next = safeNext(c.req.query("next"), `${BASE}/`);
  // The state is the CSRF guard and carries where to land; it is signed, so the
  // callback can trust both without a server-side table.
  setCookie(c, "itineris_oauth", signSession({ email: "-", state, next, exp: Math.floor(Date.now() / 1000) + 600 }, PENDING_SECRET), { ...cookieOpts(c), maxAge: 600 });
  return c.redirect(authorizeUrl({ clientId: CLIENT_ID, redirectUri: redirectUriFor(c.req, PUBLIC_URL, `${BASE}/auth/callback`), state }));
});

app.get(`${BASE}/auth/callback`, async (c) => {
  if (!GOOGLE) return c.text("Google sign-in is not configured on this server\n", 503);
  const pending = readSession(getCookie(c, "itineris_oauth"), PENDING_SECRET);
  deleteCookie(c, "itineris_oauth", { path: "/" });
  // Whatever went wrong, they go back to the page they pressed the button on,
  // which says so in its own words and has the button to try again. The address
  // carries one of two words and never a sentence: anybody can write a link,
  // and this page should not say what it tells it to. Why is for the log.
  const back = (trouble, why) => {
    if (why) console.error(`sign-in: ${why}`);
    const next = safeNext(pending?.next, `${BASE}/`);
    const to = new URL(next.startsWith(`${BASE}/`) ? next : `${BASE}/`, "http://here");
    if (trouble) to.searchParams.set("trouble", trouble);
    return c.redirect(to.pathname + to.search + to.hash);
  };
  const refused = c.req.query("error");
  // They pressed Cancel at Google. They know.
  if (refused === "access_denied") return back();
  if (refused) return back("again", `Google said ${String(refused).slice(0, 80)}`);
  if (!pending) return back("again", "no pending sign-in, or it took longer than ten minutes");
  if (c.req.query("state") !== pending.state) return back("again", "the state did not match");
  const code = c.req.query("code");
  if (!code) return back("again", "Google sent no code back");
  let user;
  try {
    const tokens = await exchangeCode({ code, clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, redirectUri: redirectUriFor(c.req, PUBLIC_URL, `${BASE}/auth/callback`), endpoint: TOKEN_ENDPOINT });
    user = readIdToken(tokens.id_token, { clientId: CLIENT_ID });
  } catch (e) { return back("again", e.message); }
  if (!isAllowed(user.email)) return back("guest");
  setCookie(c, SESSION_COOKIE, signSession(newSession(user), SESSION_SECRET), cookieOpts(c));
  await libraryFor({ email: user.email, uid: uidFor(user.email) });
  return c.redirect(safeNext(pending.next, `${BASE}/`));
});

app.post(`${BASE}/auth/signout`, (c) => {
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
  return c.json({ signedOut: true });
});

// ---- everything below is one person's own journal ---------------------------
// `me` answers without a session so the app can render a sign-in screen.
app.get(`${BASE}/api/me`, async (c) => {
  const who = identify(c);
  if (!who) return c.json({ signedIn: false, google: GOOGLE, signInUrl: GOOGLE ? `${BASE}/auth/google` : null });
  if (!isAllowed(who.email)) return c.json({ signedIn: false, google: GOOGLE, error: "not on this server's guest list" }, 403);
  await libraryFor(who);
  return c.json({
    signedIn: true, google: GOOGLE, email: who.email, name: who.name, picture: who.picture,
    owner: (await store.ownerUid()) === who.uid, places: placesStatus, walks: walksStatus,
  });
});

// PUBLIC on purpose, and registered above the session gate so it stays that
// way: this is the one thing a visitor's browser tells the server. It refuses
// tokens that are not a published gallery, dedupes per visitor per day, and
// keeps nothing but a salted hash -- see server/views.js.
const viewLimit = makeLimiter();
app.post(`${BASE}/api/views/:token`, async (c) => {
  const token = c.req.param("token");
  const ip = clientIp((k) => c.req.header(k));
  const id = (await store.slugs())[token] ?? token;
  // No body: somebody opened the gallery. With `moment`: they looked at that
  // one photo. Two different questions, counted separately -- see views.js.
  const body = await c.req.json().catch(() => ({}));
  const moment = typeof body?.moment === "string" ? body.moment : null;
  // Two reasons not to count somebody, and neither is their problem: they are
  // the owner looking at their own gallery, or their address has been busy.
  // Both still get the number -- an eye that vanishes reads as broken, and
  // the count is public either way.
  const who = identify(c);
  const mine = who && (await store.ownerOf(id)) === who.uid;
  if (mine || !viewLimit(ip)) {
    const n = moment ? (await store.momentViewsOf(id))[moment] ?? 0 : await store.viewsOf(id);
    return n === 0 && !(await store.ownerOf(id)) ? c.json({ error: "no such gallery" }, 404) : c.json({ views: n, counted: false });
  }
  const seen = await store.recordView(token, { ip, ua: c.req.header("user-agent") ?? "", moment });
  // `counted` is false for somebody already counted today, not just for the
  // owner and the rate limit -- it should mean what it says.
  return seen === null ? c.json({ error: "no such gallery" }, 404) : c.json({ views: seen.n, counted: seen.fresh });
});

app.use(`${BASE}/api/*`, async (c, next) => {
  const who = identify(c);
  if (!who) return c.json({ error: "not signed in" }, 401);
  if (!isAllowed(who.email)) return c.json({ error: "forbidden" }, 403);
  // Taking something away is always welcome.
  if (!["GET", "DELETE"].includes(c.req.method)) await room();
  c.set("who", who);
  c.set("lib", await libraryFor(who));
  if (c.req.path === UPLOAD || !(await store.isGuest(who.uid))) return next();
  // A journal is read whole and written whole, and a thick one fills a good part
  // of this process while that lasts. So guests take turns, once all of what they
  // say is here: one request at a time for each of them, and one for all of them
  // together, unless it is Google that has to answer.
  const asks = /\/(google|resolve-link|places\/search)$/.test(c.req.path), lane = `${asks ? "asks" : "words"}/${who.uid}`;
  const { signal } = c.req.raw;
  return atMost(8, lane, c, async () => {
    await c.req.text();
    return inTurn(lane, () => (signal.aborted ? c.body(null, 499) : asks ? next() : inTurn("guests", next)));
  });
});

// One at a time under each name, in the order they came.
const turns = new Map();
function inTurn(key, fn) {
  const turn = (turns.get(key) ?? Promise.resolve()).then(fn);
  const over = turn.catch(() => {}).then(() => { if (turns.get(key) === over) turns.delete(key); });
  turns.set(key, over);
  return turn;
}
// ...and no more than so many at once, from when they come in until the answer is
// out, which somebody can take as long over as they like: five minutes. The app
// sends one after another, and one that is told to wait tries again by itself.
const under = new Map();
async function atMost(most, key, c, fn) {
  const { outgoing } = c.env, n = under.get(key) ?? 0;
  // Hung up already, and it says so only once: counted now, it would stay counted.
  if (outgoing.closed) return c.body(null, 499);
  if (n >= most) throw Object.assign(new Error("The ones before it are still on their way."), { status: 503 });
  under.set(key, n + 1);
  const out = new Promise((r) => outgoing.once("close", r));
  try { return await fn(); }
  finally {
    const late = setTimeout(() => outgoing.destroy(), 300e3);
    out.then(() => { clearTimeout(late); if (under.get(key) > 1) under.set(key, under.get(key) - 1); else under.delete(key); });
  }
}
async function room(least = KEEP_FREE_GB) {
  const disk = await statfs(DATA_DIR).catch(() => null);
  if (disk && disk.bavail * disk.bsize < least * 1e9) throw noRoom();
}

const asked = { day: "", all: 0, by: new Map() };
async function mayAsk(uid) {
  if (!(await store.isGuest(uid))) return true;
  if (asked.day !== dayOf()) Object.assign(asked, { day: dayOf(), all: 0, by: new Map() });
  const n = asked.by.get(uid) ?? 0;
  if (n >= GUEST_LOOKUPS / 2 || asked.all >= GUEST_LOOKUPS) return false;
  asked.by.set(uid, n + 1); asked.all++;
  return true;
}
const enough = (c) => c.json({ error: "That was the last lookup for today. It works again tomorrow." }, 429);

const STR = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : null);
const NUM_OR_NULL = (v) => (v === null || v === "" ? null : Number.isFinite(+v) ? +v : undefined);
const IDS = (v) => (Array.isArray(v) ? [...new Set(v.filter((x) => typeof x === "string"))] : null);
// A Google Maps link for the exact place, or null to clear; undefined = invalid.
const LINK = (v) => (v === null || v === "" ? null : typeof v === "string" && v.trim().length <= 600 && isGoogleMapsUrl(v.trim()) ? v.trim() : undefined);
// A Google Place ID (photos pinned to one Google place share one pin), or null to unpin; undefined = invalid.
const PLACE_ID = (v) => (v === null || v === "" ? null : isPlaceId(String(v).trim()) ? String(v).trim() : undefined);
const MAX_TAGS = 30;
const cleanTags = (arr) => [...new Set(arr.map((t) => STR(t, 40)).filter(Boolean).map((t) => t.toLowerCase()))].slice(0, MAX_TAGS);
const withViews = (moments, views) => moments.map((m) => ({ ...m, views: views[m.id] ?? 0 }));
const withGalleries = (moments, galleries) => {
  const idx = new Map();
  for (const g of galleries) for (const id of g.momentIds ?? []) (idx.get(id) ?? idx.set(id, []).get(id)).push(g.id);
  return moments.map((m) => ({ ...m, galleries: idx.get(m.id) ?? [] }));
};
const galleryView = (g, views = {}) => ({ ...g, route: g.route === true, count: (g.momentIds ?? []).length, trackCount: (g.trackIds ?? []).length, views: views[g.id] ?? 0 });
// The counts live outside anyone's library (a view is recorded by a stranger,
// not by the owner), so they are fetched alongside rather than stored with it.
const galleryViews = (galleries) => store.views().then((v) => galleries.map((g) => galleryView(g, v)));

// ---- read ----------------------------------------------------------------
app.get(`${BASE}/api/library`, async (c) => {
  const lib = c.get("lib");
  const [moments, tracks, galleries] = await Promise.all([lib.moments(), lib.tracks(), lib.galleries()]);
  return c.json({ moments: withViews(withGalleries(moments, galleries), await store.momentViews()), tracks, galleries: await galleryViews(galleries) });
});
app.get(`${BASE}/api/moments`, async (c) => c.json(withViews(withGalleries(await c.get("lib").moments(), await c.get("lib").galleries()), await store.momentViews())));
app.get(`${BASE}/api/tracks`, async (c) => c.json(await c.get("lib").tracks()));
app.get(`${BASE}/api/galleries`, async (c) => c.json(await galleryViews(await c.get("lib").galleries())));

// ---- moments -------------------------------------------------------------
// Captions. The `captions` list is the truth, and `mirror` keeps the one-line
// fields in step with it. Reconciling needs the moment as it stands (editing
// the first line of a photo with three captions must not drop the other two),
// so this returns a function to apply where that moment is in hand.
function captionFields(patch) {
  if ("captions" in patch) {
    const v = validateCaptions(patch.captions);
    if (v.error) return { error: `captions: ${v.error}` };
    return { apply: () => mirror(v.captions) };
  }
  if (!("caption" in patch) && !("captionStyle" in patch)) return {};
  let style;
  if ("captionStyle" in patch) {
    if (patch.captionStyle === null) style = null;
    else {
      const v = validateStyle(patch.captionStyle);
      if (v.error) return { error: `captionStyle: ${v.error}` };
      style = v.style;
    }
  }
  const text = "caption" in patch ? (STR(patch.caption, MAX_CAPTION_TEXT) ?? "").trim() : undefined;
  return {
    apply: (m) => {
      const have = captionsOf(m);
      const first = have[0] ?? null;
      const t = text !== undefined ? text : (first?.text ?? "");
      const s = style !== undefined ? style : (first ? styleOf(first) : null);
      return mirror(t ? [{ text: t, ...normalizeStyle(s) }, ...have.slice(1)] : have.slice(1));
    },
  };
}

function momentPatch(patch, email) {
  const upd = {};
  if ("place" in patch) upd.place = STR(patch.place, 200) ?? "";
  if ("tags" in patch) {
    if (!Array.isArray(patch.tags)) return { error: "tags must be an array" };
    upd.tags = cleanTags(patch.tags);
  }
  if ("lat" in patch || "lng" in patch) {
    const lat = NUM_OR_NULL(patch.lat), lng = NUM_OR_NULL(patch.lng);
    if (lat === undefined || lng === undefined) return { error: "lat/lng must be numbers or null" };
    if ((lat === null) !== (lng === null)) return { error: "lat and lng go together" };
    if (lat !== null && (Math.abs(lat) > 90 || Math.abs(lng) > 180)) return { error: "coordinates out of range" };
    upd.lat = lat; upd.lng = lng;
  }
  if ("t" in patch) {
    if (!isLocalIso(patch.t)) return { error: "t must be ISO-8601 with an explicit offset, e.g. 2026-03-14T08:40:00+08:00" };
    upd.t = patch.t; upd.tz = "manual";
  }
  if ("mapsUrl" in patch) {
    const link = LINK(patch.mapsUrl);
    if (link === undefined) return { error: "mapsUrl must be a Google Maps link" };
    upd.mapsUrl = link;
  }
  if ("placeId" in patch) {
    const id = PLACE_ID(patch.placeId);
    if (id === undefined) return { error: "placeId must be a Google Place ID" };
    upd.placeId = id;
  }
  const caps = captionFields(patch);
  if (caps.error) return { error: caps.error };
  return { upd: { ...upd, editedBy: email, editedAt: new Date().toISOString() }, captions: caps.apply ?? null };
}

app.post(UPLOAD, async (c) => {
  const { uid } = c.get("who");
  // Guests stop while there is still a journal's worth of room for the owner.
  const least = KEEP_FREE_GB + ((await store.isGuest(uid)) ? JOURNAL_GB : 0);
  return atMost(6, `uploads/${uid}`, c, async () => {
    const sent = await receive(c.req.raw, INCOMING, { max: MAX_UPLOAD, room: () => room(least) });
    try { return await take(c, sent); } finally { await sent.done(); }
  });
});

async function take(c, { fields: body, files }) {
  const lib = c.get("lib"), who = c.get("who");
  if (files.length === 0) return c.json({ error: "no files" }, 400);
  // Optional annotations decided while the photo was still in the phone's
  // queue: caption, place, tags, galleries, and lat/lng or t only if the user
  // set them. Validated exactly like a PATCH, applied at creation.
  let meta = {};
  if (typeof body.meta === "string" && body.meta.trim()) {
    try { meta = JSON.parse(body.meta); } catch { return c.json({ error: "meta must be JSON" }, 400); }
  }
  const { upd = {}, error: metaError, captions: metaCaptions } = momentPatch(meta, who.email);
  if (metaError) return c.json({ error: `meta: ${metaError}` }, 400);
  delete upd.editedBy; delete upd.editedAt;
  // A photo captioned while it was still in the phone's queue arrives with them.
  Object.assign(upd, metaCaptions ? metaCaptions({}) : {});
  const mine = new Set((await lib.galleries()).map((g) => g.id));
  const wanted = new Set([
    ...(typeof body.gallery === "string" && TOKEN_RE.test(body.gallery) ? [body.gallery] : []),
    ...(Array.isArray(meta.galleries) ? meta.galleries.filter((g) => typeof g === "string" && TOKEN_RE.test(g)) : []),
  ].filter((g) => mine.has(g)));

  // What the device calls this upload. A duplicate that came up under the same
  // name is a try whose answer got lost, and not a photo that was here before.
  const uploadId = typeof body.uploadId === "string" ? body.uploadId.slice(0, 64) : "";

  const guest = await store.isGuest(who.uid), shelf = await store.shelf(who.uid);
  const created = [], duplicates = [], errors = [];
  for (const f of files) {
    // One photo and one video at a time, or this server is busy with nothing else.
    // The others wait their turn, on the disk. Guests wait for guests, and for one
    // of each: a file made to take a minute should keep nobody waiting for long.
    const kind = isVideo(f.name, f.type) ? "video" : "photo";
    await inTurn(`${who.uid}/${kind}`, () => inTurn(`${guest ? "guest" : "owner"}/${kind}`, async () => {
      // Only now: a phone that lost its line halfway through a video sends it again
      // while the first is still being made, waits for that one, and finds it here.
      const all = await lib.moments(), here = all.find((m) => m.id === f.id);
      if (here) return duplicates.push({ ...here, filename: f.name });
      let made;
      try {
        if (guest && all.length >= MOST.photos) throw full(`${MOST.photos} photos`);
        if (guest && wordsIn(all, await lib.galleries()) > MOST.words - 1e6) throw full(`${MOST.words / 1e6} MB of words`);
        if (guest && JOURNAL_GB && (await store.weight(who.uid)) > JOURNAL_GB * 1e9) throw full(`${JOURNAL_GB} GB`);
        made = await ingestMedia(f, { dataDir: DATA_DIR, email: who.email, uid: who.uid, shelf });
      } catch (e) { return errors.push({ filename: f.name, error: e.message }); }
      const moment = { ...made, ...upd, tz: upd.t ? "manual" : made.tz, ...(uploadId ? { uploadId } : {}) };
      await lib.updateMoments((list) => [...list, moment]);
      created.push(moment);
    }));
  }
  const touched = [...created.map((m) => m.id), ...duplicates.map((d) => d.id)];
  if (created.length) { const ids = new Set(created.map((m) => m.id)); enrichPlaces(lib, (m) => ids.has(m.id)); }
  if (wanted.size && touched.length) {
    await lib.updateGalleries((gs) => gs.map((g) => (wanted.has(g.id) ? { ...g, momentIds: [...new Set([...(g.momentIds ?? []), ...touched])], updatedAt: new Date().toISOString() } : g)));
    // New stops in a gallery that draws the walk need their hops routed.
    if ((await lib.galleries()).some((g) => wanted.has(g.id) && g.route === true)) enrichWalks(lib).catch(() => {});
  }
  return c.json({ created, duplicates, errors }, errors.length && !created.length ? 422 : 200);
}

// One lookup queue for the whole process: a new place is looked up right after
// it is saved, the rest (backfill, monthly refresh) trickles behind it. Never throws.
let placesQueue = Promise.resolve();
function enrichPlaces(lib, filter = () => true) {
  if (!PLACES_KEY) return Promise.resolve(0);
  const run = placesQueue.then(async () => {
    const all = await lib.moments();
    const todo = all.filter((m) => filter(m) && needsLookup(m));
    let n = 0;
    for (const m of todo) {
      let g;
      try {
        if (isPlaceId(m.placeId)) {
          // Pinned to a Google place: another photo on the same pin already
          // knows it (no request), else ask Google by id.
          const sibling = all.find((x) => x.id !== m.id && x.google?.placeId === m.placeId && !isStale(x.google));
          if (!sibling && !(await mayAsk(lib.uid))) break;
          g = sibling ? { ...sibling.google } : (await fetchPlaceDetails(m.placeId, { key: PLACES_KEY })) ?? { placeId: null, fetchedAt: new Date().toISOString() };
        } else {
          if (!(await mayAsk(lib.uid))) break;
          g = (await lookupPlace({ name: m.place, lat: m.lat, lng: m.lng }, { key: PLACES_KEY })) ?? { placeId: null, fetchedAt: new Date().toISOString() };
        }
        placesStatus.lastError = null;
      } catch (e) {
        placesStatus.lastError = e.message; console.error(`places ${m.id} (${m.place}): ${e.message}`);
        if (e.status === 400 || e.status === 403 || e.status === 429) break;   // key/API/quota trouble: the rest would fail the same way
        continue;
      }
      // A pinned photo without a name or spot of its own takes Google's.
      const fill = g.placeId && m.placeId ? { ...(!(m.place ?? "").trim() && g.name ? { place: g.name } : {}), ...(!Number.isFinite(m.lat) && Number.isFinite(g.lat) ? { lat: g.lat, lng: g.lng } : {}) } : {};
      const { lat: _l, lng: _g, address: _a, ...google } = g;
      // Only onto the place that was asked about. Renamed or moved while Google
      // was answering, it would wear the old place's stars, and look answered.
      const same = (x) => ["place", "lat", "lng", "placeId"].every((k) => (x[k] ?? null) === (m[k] ?? null));
      await lib.updateMoments((ms) => ms.map((x) => (x.id === m.id && same(x) ? { ...x, ...fill, google } : x)));
      n++; if (!(m.placeId && all.some((x) => x.id !== m.id && x.google?.placeId === m.placeId))) placesStatus.lookedUp++;
      await new Promise((r) => setTimeout(r, 150));
    }
    placesStatus.lastRunAt = new Date().toISOString();
    return n;
  });
  placesQueue = run.catch(() => {});
  return run;
}
// A changed name or spot invalidates what Google said about the old one.
const forgetGoogle = (m, upd) => ("place" in upd || "lat" in upd || "lng" in upd || "placeId" in upd ? (({ google, ...rest }) => rest)(m) : m);

app.patch(`${BASE}/api/moments/:id`, async (c) => {
  const lib = c.get("lib");
  const id = c.req.param("id");
  let patch; try { patch = await c.req.json(); } catch { return c.json({ error: "invalid json" }, 400); }
  const { upd, error, captions } = momentPatch(patch, c.get("who").email);
  if (error) return c.json({ error }, 400);
  let result = null;
  await lib.updateMoments((list) => list.map((m) => (m.id === id ? (result = { ...forgetGoogle(m, upd), ...upd, ...(captions ? captions(m) : {}) }) : m)));
  if (!result) return c.json({ error: "not found" }, 404);
  enrichPlaces(lib, (m) => m.id === id);
  return c.json(withGalleries([result], await lib.galleries())[0]);
});

// The creator's place search: Google Places when the server has a key.
app.get(`${BASE}/api/places/search`, async (c) => {
  if (!PLACES_KEY) return c.json({ error: "no Google Places key configured on the server" }, 409);
  const q = c.req.query("q") ?? "", lat = NUM_OR_NULL(c.req.query("lat")), lng = NUM_OR_NULL(c.req.query("lng"));
  if (!(await mayAsk(c.get("who").uid))) return enough(c);
  try {
    const places = await searchPlaces(q, { lat: Number.isFinite(lat) ? lat : null, lng: Number.isFinite(lng) ? lng : null }, { key: PLACES_KEY });
    placesStatus.lastError = null;
    return c.json({ places });
  } catch (e) { placesStatus.lastError = e.message; return c.json({ error: e.message }, e.status && e.status >= 400 && e.status < 600 ? e.status : 502); }
});

// Ask Google again about this one place, now.
app.post(`${BASE}/api/moments/:id/google`, async (c) => {
  const lib = c.get("lib");
  const id = c.req.param("id");
  if (!PLACES_KEY) return c.json({ error: "no Google Places key configured on the server" }, 409);
  let found = false;
  await lib.updateMoments((list) => list.map((m) => (m.id === id ? (found = true, (({ google, ...rest }) => rest)(m)) : m)));
  if (!found) return c.json({ error: "not found" }, 404);
  await enrichPlaces(lib, (m) => m.id === id);
  const m = (await lib.moments()).find((x) => x.id === id);
  return c.json({ ...withGalleries([m], await lib.galleries())[0], placesError: placesStatus.lastError });
});

// Bulk: tag a whole selection, set a place, in one atomic write.
app.patch(`${BASE}/api/moments`, async (c) => {
  const lib = c.get("lib");
  let body; try { body = await c.req.json(); } catch { return c.json({ error: "invalid json" }, 400); }
  const ids = IDS(body.ids);
  if (!ids?.length) return c.json({ error: "ids required" }, 400);
  const add = Array.isArray(body.addTags) ? cleanTags(body.addTags) : [];
  const remove = Array.isArray(body.removeTags) ? cleanTags(body.removeTags) : [];
  const place = "place" in body ? (STR(body.place, 200) ?? "") : undefined;
  // One location for the whole selection: how photos a phone stripped GPS from get placed.
  let loc;
  if ("lat" in body || "lng" in body) {
    const lat = NUM_OR_NULL(body.lat), lng = NUM_OR_NULL(body.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return c.json({ error: "lat and lng must both be numbers" }, 400);
    if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return c.json({ error: "coordinates out of range" }, 400);
    loc = { lat, lng };
  }
  // The exact Google Maps link, when the spot came from one. A new spot without
  // a link drops any old link: it would point at the previous place.
  let link;
  if ("mapsUrl" in body) { link = LINK(body.mapsUrl); if (link === undefined) return c.json({ error: "mapsUrl must be a Google Maps link" }, 400); }
  if (loc && link === undefined) link = null;
  // Pin the whole selection to one Google place: one pin, shared details.
  let pid;
  if ("placeId" in body) { pid = PLACE_ID(body.placeId); if (pid === undefined) return c.json({ error: "placeId must be a Google Place ID" }, 400); }
  if (loc && pid === undefined) pid = null;
  const set = new Set(ids); let n = 0;
  await lib.updateMoments((list) => list.map((m) => {
    if (!set.has(m.id)) return m;
    n++;
    const tags = [...new Set([...(m.tags ?? []).filter((t) => !remove.includes(t)), ...add])].slice(0, MAX_TAGS);
    const base = place !== undefined || loc || pid !== undefined ? (({ google, ...rest }) => rest)(m) : m;
    return { ...base, tags, ...(place !== undefined ? { place } : {}), ...(loc ?? {}), ...(link !== undefined ? { mapsUrl: link } : {}), ...(pid !== undefined ? { placeId: pid } : {}), editedBy: c.get("who").email, editedAt: new Date().toISOString() };
  }));
  if (place !== undefined || loc || pid !== undefined) enrichPlaces(lib, (m) => set.has(m.id));
  return c.json({ updated: n });
});

// A shared Google Maps link -> place name, coordinates, exact link. Short
// links need a redirect followed, which a browser cannot do cross-origin.
app.get(`${BASE}/api/resolve-link`, async (c) => {
  if (!(await mayAsk(c.get("who").uid))) return enough(c);
  try { return c.json(await resolveMapsLink(c.req.query("url") ?? "")); }
  catch (e) { return c.json({ error: e.message }, e.status ?? 500); }
});

// Removes the moment, its public derivatives and its gallery memberships. The
// ORIGINAL is deliberately kept: deleting from the journal must never destroy
// the only copy of a photo.
app.delete(`${BASE}/api/moments/:id`, async (c) => {
  const lib = c.get("lib");
  const id = c.req.param("id");
  let gone = null;
  await lib.updateMoments((list) => list.filter((m) => (m.id === id ? ((gone = m), false) : true)));
  if (!gone) return c.json({ error: "not found" }, 404);
  await lib.updateGalleries((gs) => gs.map((g) => ((g.momentIds ?? []).includes(id) ? { ...g, momentIds: g.momentIds.filter((x) => x !== id), updatedAt: new Date().toISOString() } : g)));
  const files = [gone.media?.src, gone.media?.medium, gone.media?.thumb, gone.media?.poster].filter((p) => p && p.startsWith("media/"));
  // ...and from where they were before they were moved (see Store.rehouse), which
  // goes on answering for a while.
  await store.removeFiles([...files, ...files.map((f) => `media/${lib.uid}/${path.basename(f)}`)]);
  return c.json({ deleted: id, originalKept: gone.media?.original ?? null });
});

// ---- galleries -----------------------------------------------------------
// The gallery's own name in the URL. Global, because it lives at the root of
// the site, so "taken" means taken by anybody. Absent or "" clears it back to
// the token URL, which never stops working either way.
function wantedSlug(body) {
  if (!("slug" in body)) return {};
  if (body.slug === null || body.slug === "") return { slug: null };
  const slug = cleanSlug(body.slug);
  const problem = slugProblem(slug);
  return problem ? { error: `slug: ${problem}` } : { slug };
}
// Asked where writes wait for each other, in the middle of the one that takes
// the name: two people can want the same new one in the same second.
async function claim(slug, exceptToken = null) {
  if (slug && (await store.slugTaken(slug, exceptToken))) throw Object.assign(new Error(`slug: “${slug}” is already somebody's gallery`), { status: 400 });
}

app.post(`${BASE}/api/galleries`, async (c) => {
  const lib = c.get("lib");
  let body; try { body = await c.req.json(); } catch { return c.json({ error: "invalid json" }, 400); }
  const title = STR(body.title, 120);
  if (!title) return c.json({ error: "title required" }, 400);
  const want = wantedSlug(body);
  if (want.error) return c.json({ error: want.error }, 400);
  const now = new Date().toISOString();
  const [known, knownTracks] = [new Set((await lib.moments()).map((m) => m.id)), new Set((await lib.tracks()).map((t) => t.id))];
  // Only the instance owner's home gallery is what "/" shows; for everyone else
  // `home` is a flag with no front page behind it (see Store.materialize).
  const wantsHome = body.home === true;
  const g = {
    id: token(), title, description: STR(body.description, 1000) ?? "", home: false,
    ...(want.slug ? { slug: want.slug } : {}),
    ...(body.route === true ? { route: true } : {}),
    momentIds: (IDS(body.momentIds) ?? []).filter((id) => known.has(id)), trackIds: (IDS(body.trackIds) ?? []).filter((id) => knownTracks.has(id)),
    createdAt: now, updatedAt: now, createdBy: c.get("who").email,
  };
  await lib.updateGalleries(async (gs) => {
    await claim(want.slug);
    if (wantsHome) gs = gs.map((x) => ({ ...x, home: false }));
    return [...gs, { ...g, home: wantsHome }];
  });
  if (g.route === true) enrichWalks(lib).catch(() => {});
  return c.json(galleryView({ ...g, home: wantsHome }), 201);
});

app.patch(`${BASE}/api/galleries/:id`, async (c) => {
  const lib = c.get("lib");
  const id = c.req.param("id");
  if (!TOKEN_RE.test(id)) return c.json({ error: "bad id" }, 400);
  let body; try { body = await c.req.json(); } catch { return c.json({ error: "invalid json" }, 400); }
  const [known, knownTracks] = [new Set((await lib.moments()).map((m) => m.id)), new Set((await lib.tracks()).map((t) => t.id))];
  const want = wantedSlug(body);
  if (want.error) return c.json({ error: want.error }, 400);
  let result = null, bad = null;
  await lib.updateGalleries(async (gs) => {
    if (!gs.some((g) => g.id === id)) return gs;
    await claim(want.slug, id);
    if (body.home === true) gs = gs.map((g) => ({ ...g, home: g.id === id }));
    return gs.map((g) => {
      if (g.id !== id) return g;
      const n = { ...g };
      if ("title" in body) { const t = STR(body.title, 120); if (!t) { bad = "title required"; return g; } n.title = t; }
      if ("description" in body) n.description = STR(body.description, 1000) ?? "";
      if ("slug" in want) { if (want.slug) n.slug = want.slug; else delete n.slug; }
    if (typeof body.route === "boolean") { if (body.route) n.route = true; else delete n.route; }
      if (body.home === false) n.home = false;
      let ms = new Set(n.momentIds ?? []), ts = new Set(n.trackIds ?? []);
      if (IDS(body.momentIds)) ms = new Set(IDS(body.momentIds));
      for (const x of IDS(body.add) ?? []) ms.add(x);
      for (const x of IDS(body.remove) ?? []) ms.delete(x);
      if (IDS(body.trackIds)) ts = new Set(IDS(body.trackIds));
      for (const x of IDS(body.addTracks) ?? []) ts.add(x);
      for (const x of IDS(body.removeTracks) ?? []) ts.delete(x);
      n.momentIds = [...ms].filter((x) => known.has(x));
      n.trackIds = [...ts].filter((x) => knownTracks.has(x));
      n.updatedAt = new Date().toISOString();
      return (result = n);
    });
  });
  if (bad) return c.json({ error: bad }, 400);
  // Ticking the box has to do something NOW. Left to the six-hourly sweep, a
  // creator turns the walk on and sees straight threads with no distances on
  // them for the rest of the afternoon. Not awaited: the routing is Google's
  // latency, not this request's.
  if (result?.route === true) enrichWalks(lib).catch(() => {});
  return result ? c.json((await galleryViews([result]))[0]) : c.json({ error: "not found" }, 404);
});

app.delete(`${BASE}/api/galleries/:id`, async (c) => {
  const lib = c.get("lib");
  const id = c.req.param("id");
  let found = false;
  await lib.updateGalleries((gs) => gs.filter((g) => (g.id === id ? ((found = true), false) : true)));
  return found ? c.json({ deleted: id }) : c.json({ error: "not found" }, 404);
});

// ---- UI ------------------------------------------------------------------
// In production Traefik only routes /creator to this process; the public site
// is nginx. Locally this also serves the public data and media so both UIs work.
app.get(BASE, (c) => c.redirect(`${BASE}/`));
// Bookmarks and the PWA people already installed still point at /admin.
app.all("/admin", (c) => c.redirect(`${BASE}/`, 301));
app.all("/admin/*", (c) => c.redirect(c.req.path.replace(/^\/admin/, BASE) + (new URL(c.req.url).search || ""), 301));
// How long a file is good for, said for every one of them. Told nothing, a
// browser goes by the file's age: 0.26.0's page was three months old, so good for
// nine days more, and the worker of 0.27.0 was handed it as its own.
const lasts = (c) => c.header("Cache-Control", c.req.path.startsWith(`${BASE}/assets/`) ? "public, max-age=31536000, immutable" : "no-cache");
app.use(`${BASE}/manifest.webmanifest`, async (c, next) => { await next(); c.res.headers.set("Content-Type", "application/manifest+json"); });
// The page says its own address in the picture it offers a chat, which is the
// one place an address has to be written out in full.
const page = async (c) => { lasts(c); return c.html((await readFile(path.join(UI_DIR, "index.html"), "utf8")).replaceAll("__SITE__", escapeHtml(redirectUriFor(c.req, PUBLIC_URL, "")))); };
app.get(`${BASE}/`, page);
app.use(`${BASE}/assets/*`, compress());   // the script is 80 KB that way, and 250 as it is
app.use(`${BASE}/*`, serveStatic({ root: UI_DIR, rewriteRequestPath: (p) => p.replace(new RegExp(`^${BASE}`), "") || "/", onFound: (_, c) => lasts(c) }));
app.get(`${BASE}/assets/*`, (c) => c.notFound());   // of another version: the page in its place would be kept as a script
app.get(`${BASE}/*`, page);
app.use("/media/*", serveStatic({ root: DATA_DIR }));
app.use("/data/*", serveStatic({ root: DATA_DIR }));

// Every journal on the volume, including the pre-0.21 one that still serves
// "/" until somebody signs in and adopts it.
async function libraries() {
  const legacy = await store.legacy();
  return [...(await store.users()).map((uid) => store.library(uid)), ...(legacy ? [legacy] : [])];
}

await rm(INCOMING, { recursive: true, force: true });   // what the last stop cut off
const how = await store.open(SEED_DIR);
// A data migration, not housekeeping: it has to be done before anything can
// read the library, or the first request races it (and, if that request is the
// one that adopts the old layout, wins). One that cannot be read is one person's
// trouble, and no reason to be closed to the others.
for (const lib of await libraries()) await dropLegacyPlaceIds(lib).catch((e) => console.error(`reading ${lib.uid}: ${e.message}`));
async function settle() {
  await store.reconcile();
  for (const uid of await store.users()) {
    // Whoever has a gallery open goes on seeing it: the old address still answers
    // for an hour.
    const leave = await store.rehouse(uid).catch((e) => { console.error(`moving the photos of ${uid}: ${e.message}`); return null; });
    if (leave) setTimeout(() => leave().catch((e) => console.error(`the old photos of ${uid}: ${e.message}`)), 3600e3).unref();
  }
}
// Every gallery is written again before the first request, and that takes a
// moment. With enough guests it would take minutes, and look like a server that
// never came up: then the rest is done with the door open.
await Promise.race([settle().catch((e) => console.error("settling:", e)), new Promise((r) => setTimeout(r, 20e3))]);
serve({ fetch: app.fetch, port: PORT, hostname: "0.0.0.0" }, () => {
  console.log(`itineris creator on :${PORT}  data=${DATA_DIR} (${how})  ui=${UI_DIR}  sign-in=${GOOGLE ? "google" : "proxy header"}`);
});

// Seeds before 0.9 carried their own `placeId` (an internal key like "chinatown");
// the field now means a Google Place ID. Drop anything that is not one.
async function dropLegacyPlaceIds(lib) {
  const bad = (m) => m.placeId !== undefined && m.placeId !== null && !isPlaceId(m.placeId);
  const legacy = (await lib.moments()).filter(bad);
  if (!legacy.length) return;
  await lib.updateMoments((ms) => ms.map((m) => (bad(m) ? (({ placeId, ...rest }) => rest)(m) : m)));
  console.log(`dropped ${legacy.length} legacy placeId field${legacy.length === 1 ? "" : "s"}`);
}

// Background housekeeping for every journal on the volume, one at a time.
// The walk between one stop and the next, for galleries that asked for it.
// Once per pair of points, ever: cached on the volume and shared by every
// gallery on it, so a viewer opening a gallery costs nothing and a hop is
// looked up once however many people see it -- or however often somebody ticks
// the box while the first round of asking is still under way.
const enrichWalks = (lib) => inTurn("walks", () => routeWalks(lib));
async function routeWalks(lib) {
  if (!PLACES_KEY) return 0;
  const [moments, galleries] = await Promise.all([lib.moments(), lib.galleries()]);
  const walking = galleries.filter((g) => g.route === true);
  if (!walking.length) return 0;
  const known = await store.walks();
  // One entry per hop, deduplicated: two galleries over the same stretch ask
  // Google once.
  const todo = new Map();
  for (const g of walking) for (const hop of hopsOf(g, moments)) if (!known[hop.key]) todo.set(hop.key, hop);
  if (!todo.size) return 0;
  const found = {};
  let n = 0;
  for (const hop of todo.values()) {
    // Far enough apart that nobody walked it: remember that rather than
    // asking Google for a walking route across a country.
    if (metresBetween(hop.from, hop.to) > MAX_WALK_M) { found[hop.key] = { m: null, p: null, at: new Date().toISOString() }; continue; }
    if (!(await mayAsk(lib.uid))) break;
    try {
      const w = await walkBetween(hop.from, hop.to, { key: PLACES_KEY });
      if (w) { found[hop.key] = w; if (w.m) n++; }
      walksStatus.lastError = null;
    } catch (e) {
      walksStatus.lastError = e.message; console.error(`walk ${hop.key}: ${e.message}`);
      if (e.status === 400 || e.status === 403 || e.status === 429) break;   // key/API/quota trouble: the rest would fail the same way
      continue;
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  await store.saveWalks(found);
  walksStatus.lookedUp += n;
  walksStatus.lastRunAt = new Date().toISOString();
  // The projections were written before these existed; write them again.
  if (Object.keys(found).length) await store.materialize(lib.uid);
  return n;
}

async function sweep() {
  for (const lib of await libraries()) {
    const quiet = await quietVideos(lib, DATA_DIR).catch((e) => { console.error("videos failed:", e); return 0; });
    if (quiet) console.log(`took what the camera had written out of ${quiet} video${quiet === 1 ? "" : "s"}`);
    // Photos uploaded before the phone-sized tier existed get one now.
    const n = await backfillMedium(lib, DATA_DIR).catch((e) => { console.error("backfill failed:", e); return 0; });
    if (n) console.log(`backfilled ${MEDIUM}px copies for ${n} photo${n === 1 ? "" : "s"}`);
    // Then what Google knows about every named place: new ones now, stale ones monthly.
    const p = await enrichPlaces(lib).catch(() => 0);
    if (p) console.log(`looked up ${p} place${p === 1 ? "" : "s"} on Google`);
    // Then, for galleries that asked to show the walk, how far each hop is.
    const w = await enrichWalks(lib).catch((e) => { console.error("walks failed:", e); return 0; });
    if (w) console.log(`routed ${w} walk${w === 1 ? "" : "s"} between stops`);
  }
}
sweep();
if (PLACES_KEY) setInterval(() => sweep().catch(() => {}), 6 * 3600e3).unref();
