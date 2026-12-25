// One service worker, two apps. Strategies:
//   navigation  network first (2s, and 2 more for what a new page runs), so a
//               release is what the very next visit shows; else the kept shell,
//               offline and on a 1 KB/s link alike. A page left open while a new
//               version arrives offers a reload
//   shell       hashed assets: the version's own cache first, then the shared
//               asset cache, then the network (stored for next time)
//   data        network first (12s), else the last copy, marked X-Itineris-Cache
//   media       cache first (content-hashed, immutable)
//   tiles       cache first under a normalized key (Carto round-robins hosts)
// Non-GET requests are never touched: uploads and edits speak to the server or
// fail visibly, and the admin's queue handles the failing.
//
// Installing precaches only the small shell; heavy vendor chunks live in a
// shared asset cache and are carried over from the previous version on
// activate, so an update never has to re-download a megabyte to take over.
import { classify, normalizeTileKey } from "./strategies.js";

export function installSw(sw, { app, version, precache, keep = precache, indexUrl, scope, dataPrefixes = [], apiPaths = [], asksFirst = null }) {
  const SHELLS = `itineris-${app}-shell-`, LIVE = `${SHELLS}live-`, SHELL = LIVE + version;
  const ASSETS = `itineris-${app}-assets`;
  const DATA = `itineris-${app}-data`;
  const MEDIA = "itineris-media";
  const TILES = "itineris-tiles";
  const origin = sw.location.origin;
  const keepUrls = new Set(keep.map((p) => new URL(p, origin).href));
  const precached = new Set(precache.map((p) => new URL(p, origin).href));
  // What an older version may hand down: kept, and not something this version
  // just fetched fresh itself (its index.html, above all, must never be stale).
  const inherit = (url) => keepUrls.has(url) && !precached.has(url);

  // A file with its hash in its name can come out of the browser's own cache. The
  // page cannot: a browser that had seen it lately handed 0.27.0 the page of
  // 0.26.0 to keep, and that is what the creator then showed on every visit,
  // reloaded or not, with nothing to press.
  const anew = (u) => (u.includes("/assets/") ? u : new Request(new URL(u, origin), { cache: "reload" }));
  let began = NaN;
  sw.addEventListener("install", (e) => {
    began = Date.now();
    e.waitUntil(caches.open(SHELL).then((c) => c.addAll(precache.map(anew))).then(() => sw.skipWaiting()));
  });

  sw.addEventListener("activate", (e) => {
    e.waitUntil((async () => {
      const assets = await caches.open(ASSETS), old = (await caches.keys()).filter((k) => k.startsWith(SHELLS) && k !== SHELL);
      for (const k of old) {
        // Carry over what this version still uses (the MapLibre chunk, typically).
        const shell = await caches.open(k);
        for (const req of await shell.keys()) {
          if (inherit(req.url) && !(await assets.match(req))) {
            const res = await shell.match(req);
            if (res) await assets.put(req, res);
          }
        }
        await caches.delete(k);
      }
      for (const req of await assets.keys()) if (!inherit(req.url)) await assets.delete(req);
      await sw.clients.claim();
      if (old.some((k) => !k.startsWith(LIVE))) await moveOn();
    })());
  });

  // Up to 0.27.0 a page came off the device before the network was asked, so a
  // release was seen one visit late, by one app on one address at a time. Whoever
  // has just opened such a page is taken to this version; a few seconds on they
  // are in the middle of something, and the page itself offers a reload. This can
  // go once nobody has a copy that old.
  async function moveOn() {
    const open = (await sw.clients.matchAll({ type: "window" })).filter((w) => kindOf(w.url) === "navigation");
    if (!((await openFor(open)) < (asksFirst ? 5_000 : 10_000))) return;
    for (const w of open) w.navigate(w.url).catch(() => {});   // not awaited: that page waits for this worker to be done here
  }
  // A worker is not told when a page was opened, only when it was sent for itself,
  // which a page does on opening and every hour after. That will not do for the
  // creator, where somebody may have typed what is not saved yet. But what its
  // page asks the server first is kept with the time on it, and so is the page
  // this version came with: between the two is how old the one was by then.
  async function openFor(windows) {
    const since = Date.now() - began;
    if (!asksFirst) return since;
    if (windows.length > 1 || !windows.every((w) => w.focused)) return Infinity;   // or away, choosing photos
    const at = async (url, cacheName) => Date.parse((await caches.match(url, { cacheName }))?.headers.get("date"));
    return since + (await at(indexUrl, SHELL)) - (await at(asksFirst, DATA));
  }

  const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), ms))]);
  const marked = (res) => { const h = new Headers(res.headers); h.set("X-Itineris-Cache", "fallback"); return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h }); };
  const offline = () => new Response("", { status: 503, statusText: "offline" });

  const held = async (req) => (await caches.match(req, { cacheName: SHELL })) ?? (await caches.match(req, { cacheName: ASSETS }));
  const hold = (req, res) => caches.open(ASSETS).then((c) => c.put(req, res)).catch(() => {});   // if there is room for it

  // What the server says now, if it is here within two seconds, and what it runs
  // within two more: that is on the device already, but for the first visit after
  // a release, and a page without it is a white one. Failing that, the page that
  // is kept, which has all of its own. A server between two versions (502, 503)
  // has nothing to show either.
  //
  // Asked for anew, and not as the browser put it: for a tab brought back, or the
  // way back, it would settle for the page in its own cache, however old.
  async function navigation(req) {
    const live = fetch(req.url, { cache: "no-cache", redirect: "manual" });
    try {
      const res = await withTimeout(live, 2000);
      if (res.ok) await withTimeout(bring(res.clone()), 2000);
      if (res.status < 500) return res;
    } catch { /* no network, or not enough of it */ }
    return (await caches.match(indexUrl, { cacheName: SHELL })) ?? live.catch(() => new Response("offline", { status: 503 }));
  }
  async function bring(page) {
    const runs = [...(await page.text()).matchAll(/(?:src|href)="([^"]*\/assets\/[^"]+\.(?:js|css))"/g)].map((m) => m[1]);
    await Promise.all(runs.map(async (file) => {
      if (await held(file)) return;
      const res = await fetch(file);
      if (!res.ok) throw new Error(`${file}: ${res.status}`);
      // All of it here is what counts. A phone with no room left cannot hold it,
      // nor take a newer worker, and would be shown the old page from then on.
      await res.clone().blob();
      await hold(file, res);
    }));
  }
  async function shellAsset(req) {
    const hit = await held(req);
    if (hit) return hit;
    try {
      const res = await fetch(req);
      if (res.ok) hold(req, res.clone());
      return res;
    } catch { return offline(); }
  }
  async function networkFirst(req, cacheName, ms) {
    const c = await caches.open(cacheName);
    try {
      const res = await withTimeout(fetch(req), ms);
      if (res.ok) c.put(req, res.clone());
      return res;
    } catch {
      const hit = await c.match(req);
      return hit ? marked(hit) : offline();
    }
  }
  async function cacheFirst(req, cacheName, key = req) {
    const c = await caches.open(cacheName);
    const hit = await c.match(key);
    if (hit) return hit;
    try {
      const res = await fetch(req);
      if (res.ok) c.put(key, res.clone());
      return res;
    } catch { return offline(); }
  }

  const kindOf = (url) => classify(url, { origin, scope, dataPrefixes, apiPaths });
  sw.addEventListener("fetch", (e) => {
    const req = e.request;
    if (req.method !== "GET") return;
    const kind = kindOf(req.url);
    if (req.mode === "navigate") { if (kind === "navigation" || kind === "data") e.respondWith(navigation(req)); return; }
    if (kind === "shell") e.respondWith(shellAsset(req));
    else if (kind === "data") e.respondWith(networkFirst(req, DATA, 12000));
    else if (kind === "media") e.respondWith(cacheFirst(req, MEDIA));
    else if (kind === "tiles") e.respondWith(cacheFirst(req, TILES, normalizeTileKey(req.url)));
  });
}
