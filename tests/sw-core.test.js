import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { installSw } from "../src/sw/core.js";

const origin = "https://itineris.taptappers.club";
const abs = (u) => (typeof u === "string" ? new URL(u, origin).href : u.url);

// Just enough of the Cache API for the worker's code paths.
class FakeCache {
  constructor() { this.map = new Map(); }
  async add(u) { const r = await fetch(u); if (!r.ok) throw new Error(`add ${abs(u)}`); await this.put(u, r); }
  async addAll(urls) { for (const u of urls) await this.add(u); }
  async put(req, res) { this.map.set(abs(req), res); }
  async match(req) { const r = this.map.get(abs(req)); return r ? r.clone() : undefined; }
  async keys() { return [...this.map.keys()].map((url) => ({ url })); }
  async delete(req) { return this.map.delete(abs(req)); }
}
class FakeCaches {
  constructor() { this.stores = new Map(); }
  async open(n) { if (!this.stores.has(n)) this.stores.set(n, new FakeCache()); return this.stores.get(n); }
  async keys() { return [...this.stores.keys()]; }
  async delete(n) { return this.stores.delete(n); }
  async match(req, { cacheName } = {}) { for (const n of cacheName ? [cacheName] : this.stores.keys()) { const hit = await this.stores.get(n)?.match(req); if (hit) return hit; } return undefined; }
}

let caches, fetched, reloaded, anew, network, sw, handlers, pending, open;
const boot = (opts) => {
  handlers = {}; pending = [];
  sw = { location: { origin }, addEventListener: (t, fn) => (handlers[t] = fn), skipWaiting: vi.fn(async () => {}), clients: { claim: vi.fn(async () => {}), matchAll: async () => open } };
  installSw(sw, { app: "viewer", indexUrl: "/index.html", scope: "/", dataPrefixes: ["/data/"], ...opts });
};
const fire = async (type, event = {}) => { handlers[type]({ waitUntil: (p) => pending.push(p), ...event }); await Promise.all(pending); pending = []; };
const request = async (url, extra = {}) => { let out = null; handlers.fetch({ request: { url: abs(url), method: "GET", mode: "cors", ...extra }, respondWith: (p) => (out = p) }); return out ? await out : null; };
const body = (r) => r.text();

beforeEach(() => {
  caches = new FakeCaches(); fetched = []; reloaded = []; anew = []; open = [];
  network = (url) => new Response(`net:${new URL(url).pathname}`, { status: 200 });
  vi.stubGlobal("caches", caches);
  vi.stubGlobal("fetch", vi.fn(async (req, how) => { const url = abs(req), at = new URL(url).pathname; fetched.push(at); if (req.cache === "reload") reloaded.push(at); if (how?.cache === "no-cache") anew.push(at); return network(url); }));
});

describe("worker: install and update", () => {
  it("precaches only the light shell, never the heavy chunk", async () => {
    boot({ version: "v2", precache: ["/index.html", "/assets/index-2.js"], keep: ["/index.html", "/assets/index-2.js", "/assets/maplibre-x.js"] });
    await fire("install");
    expect(fetched).toEqual(["/index.html", "/assets/index-2.js"]);
    expect([...caches.stores.get("itineris-viewer-shell-live-v2").map.keys()]).toEqual([`${origin}/index.html`, `${origin}/assets/index-2.js`]);
    expect(sw.skipWaiting).toHaveBeenCalled();
  });
  it("the page it keeps is the server's, never one the browser had put by", async () => {
    // The creator's page used to go out with a date and no word on how long it
    // lasts. A browser that had met it lately gave the new version the old one's,
    // and that is what it then showed, for good.
    boot({ version: "v2", precache: ["/index.html", "/manifest.webmanifest", "/assets/index-2.js"] });
    await fire("install");
    expect(reloaded).toEqual(["/index.html", "/manifest.webmanifest"]);   // a name with a hash in it can come from anywhere
  });
  it("on activate, carries the still-used chunk over from the previous version and drops the rest", async () => {
    const v1 = await caches.open("itineris-viewer-shell-v1");
    await v1.put("/index.html", new Response("old index")); await v1.put("/assets/index-1.js", new Response("old app")); await v1.put("/assets/maplibre-x.js", new Response("maplibre"));
    (await caches.open("itineris-viewer-assets")).put("/assets/stale-y.js", new Response("stale"));
    boot({ version: "v2", precache: ["/index.html", "/assets/index-2.js"], keep: ["/index.html", "/assets/index-2.js", "/assets/maplibre-x.js"] });
    await fire("install"); await fire("activate");
    expect(await caches.keys()).toEqual(["itineris-viewer-assets", "itineris-viewer-shell-live-v2"]);
    const assets = caches.stores.get("itineris-viewer-assets");
    expect([...assets.map.keys()]).toEqual([`${origin}/assets/maplibre-x.js`]);   // not the old index.html, not the old app
    expect(await body(await assets.match("/assets/maplibre-x.js"))).toBe("maplibre");
    expect(await body(await caches.match("/index.html", { cacheName: "itineris-viewer-shell-live-v2" }))).toBe("net:/index.html");   // the new page, never the old one
    expect(fetched).not.toContain("/assets/maplibre-x.js");     // it did not have to be downloaded again
    expect(sw.clients.claim).toHaveBeenCalled();
  });
});

describe("worker: taking over from a version that showed its own page first", () => {
  const window = (at) => ({ url: `${origin}${at}`, focused: true, navigate: vi.fn(async () => {}) });
  const moved = () => open.filter((w) => w.navigate.mock.calls.length).map((w) => w.navigate.mock.calls[0][0].slice(origin.length));
  const over = async (opts, took = 0) => {
    boot(opts); await fire("install");
    if (took) { const then = Date.now() + took; vi.spyOn(Date, "now").mockReturnValue(then); }
    try { await fire("activate"); } finally { vi.restoreAllMocks(); }
  };
  const viewer = { version: "v2", precache: ["/index.html"] };

  it("whoever has a trip open in it is taken to this one, and nobody else is touched", async () => {
    await caches.open("itineris-viewer-shell-b79291e5c892");
    open = [window("/g/abc123abc123"), window("/my-trip#4"), window("/creator/")];
    await over(viewer);
    expect(moved()).toEqual(["/g/abc123abc123", "/my-trip#4"]);
  });
  it("not when it took so long that they are in the middle of something", async () => {
    await caches.open("itineris-viewer-shell-b79291e5c892");
    open = [window("/g/abc123abc123")];
    await over(viewer, 12_000);
    expect(moved()).toEqual([]);
  });
  it("only that once: after that a release is there without it", async () => {
    await caches.open("itineris-viewer-shell-live-v1");
    open = [window("/g/abc123abc123")];
    await over(viewer);
    expect(moved()).toEqual([]);
  });
  it("a browser that cannot do it does without", async () => {
    await caches.open("itineris-viewer-shell-b79291e5c892");
    open = [window("/g/abc123abc123"), window("/")];
    open[0].navigate.mockRejectedValue(new Error("NotSupportedError"));   // Safari before 16
    await over(viewer);
    expect(moved()).toEqual(["/g/abc123abc123", "/"]);        // tried, and no harm done to the next
  });

  // In the creator there may be a caption half typed.
  const creator = { app: "creator", version: "v2", precache: ["/creator/index.html"], indexUrl: "/creator/index.html", scope: "/creator/", dataPrefixes: [], apiPaths: ["/creator/api/me"], asksFirst: "/creator/api/me" };
  const dated = (s) => new Response("x", { headers: { date: new Date(Date.now() - s * 1000).toUTCString() } });
  it.each([
    ["opened two seconds ago, and moved on", 2, ["/creator/"], ["/creator/"]],
    ["opened five minutes ago, and left alone", 300, ["/creator/"], []],
    ["two of them open, and both left alone", 2, ["/creator/", "/creator/?from=share"], []],
    ["photos being chosen for it, and left alone", 2, ["/creator/"], [], false],
    ["nothing to tell how long it has been open, and left alone", null, ["/creator/"], []],
  ])("the creator: %s", async (_, ago, at, expected, focused = true) => {
    network = () => dated(0);
    await caches.open("itineris-creator-shell-e5c5300c0c78");
    if (ago !== null) await (await caches.open("itineris-creator-data")).put("/creator/api/me", dated(ago));
    open = at.map((a) => ({ ...window(a), focused }));
    await over(creator);
    expect(moved()).toEqual(expected);
  });
  it("the creator: opened just now on a line that took its time, and left alone", async () => {
    network = () => dated(0);
    await caches.open("itineris-creator-shell-e5c5300c0c78");
    await (await caches.open("itineris-creator-data")).put("/creator/api/me", dated(2));
    open = [window("/creator/")];
    await over(creator, 4000);
    expect(moved()).toEqual([]);
  });
});

describe("worker: serving", () => {
  beforeEach(async () => {
    boot({ version: "v2", precache: ["/index.html", "/assets/index-2.js"], keep: ["/index.html", "/assets/index-2.js", "/assets/maplibre-x.js"] });
    await fire("install"); await fire("activate"); fetched = [];
  });
  const visit = async (at = "/g/abc123abc123") => body(await request(at, { mode: "navigate" }));
  it("a page is what the server says now, so a release is there on the very next visit", async () => {
    network = () => new Response("the next version");
    expect(await visit()).toBe("the next version");
    expect(anew).toEqual(["/g/abc123abc123"]);                // and not what the browser has put by, which a tab brought back would get
  });
  describe("the first visit after a release, whose page runs what is not here yet", () => {
    const next = '<script type="module" crossorigin src="/assets/index-3.js"></script><link rel="stylesheet" href="/assets/index-3.css">';
    const later = (ms, r) => new Promise((done) => setTimeout(() => done(r), ms));
    const shown = async (ms) => { let html = null; visit().then((t) => (html = t)); await vi.advanceTimersByTimeAsync(ms); return html; };
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it("waits for that, so that it opens whole", async () => {
      network = (url) => (/index-3/.test(url) ? later(1200, new Response("code")) : new Response(next));
      expect(await shown(1100)).toBeNull();
      await vi.advanceTimersByTimeAsync(200);
      expect(await shown(0)).toBe(next);
      fetched = [];
      expect(await body(await request("/assets/index-3.js"))).toBe("code");
      expect(fetched).toEqual([]);                            // here now, and not asked for twice
    });
    it("is the page that is kept when the line is too weak for it, and not a white one", async () => {
      network = (url) => (/index-3/.test(url) ? later(60_000, new Response("code")) : new Response(next));
      expect(await shown(1900)).toBeNull();
      expect(await shown(2100)).toBe("net:/index.html");
    });
    it("...or when the server has the page and not the script, being halfway from one version to the other", async () => {
      network = (url) => (/index-3/.test(url) ? new Response("not found", { status: 404 }) : new Response(next));
      expect(await shown(10)).toBe("net:/index.html");
    });
    it("...or when it broke off on the way", async () => {
      network = (url) => new Response(/index-3/.test(url) ? new ReadableStream({ pull(c) { c.error(new TypeError("network error")); } }) : next);
      expect(await shown(10)).toBe("net:/index.html");
    });
    it("a phone with no room left to keep it shows it all the same", async () => {
      // It cannot take a newer worker either: whatever this one shows it is what
      // it will be looking at until somebody makes room.
      (await caches.open("itineris-viewer-assets")).put = async () => { throw new DOMException("Quota exceeded.", "QuotaExceededError"); };
      network = (url) => new Response(/index-3/.test(url) ? "code" : next);
      expect(await shown(10)).toBe(next);
      expect(await body(await request("/assets/index-3.js"))).toBe("code");
    });
  });
  it("with no network it is the page that is kept, whichever was asked for", async () => {
    network = () => { throw new TypeError("Failed to fetch"); };
    expect(await visit()).toBe("net:/index.html");
    expect(await visit("/some-trip")).toBe("net:/index.html");
  });
  it("and on a line too slow to wait for, after two seconds", async () => {
    vi.useFakeTimers();
    try {
      network = () => new Promise((done) => setTimeout(() => done(new Response("at last")), 60_000));
      let shown = null; visit().then((t) => (shown = t));
      await vi.advanceTimersByTimeAsync(1900); expect(shown).toBeNull();
      await vi.advanceTimersByTimeAsync(200); expect(shown).toBe("net:/index.html");
    } finally { vi.useRealTimers(); }
  });
  it("with nothing kept there is nothing to do but wait", async () => {
    await caches.delete("itineris-viewer-shell-live-v2");       // the phone needed the room
    vi.useFakeTimers();
    try {
      network = () => new Promise((done) => setTimeout(() => done(new Response("at last")), 5000));
      let shown = null; visit().then((t) => (shown = t));
      await vi.advanceTimersByTimeAsync(5100); expect(shown).toBe("at last");
    } finally { vi.useRealTimers(); }
  });
  it("a server between two versions is not shown to anybody; what it does say is", async () => {
    network = () => new Response("Bad gateway", { status: 502 });
    expect(await visit()).toBe("net:/index.html");
    network = () => new Response("not here", { status: 404 });
    expect(await visit()).toBe("not here");
    network = () => ({ status: 0, type: "opaqueredirect", text: async () => "elsewhere" });   // the browser follows it
    expect(await visit()).toBe("elsewhere");
  });
  it("hashed assets missing from the shell cache are fetched once and kept in the shared asset cache", async () => {
    expect(await body(await request("/assets/maplibre-x.js"))).toBe("net:/assets/maplibre-x.js");
    expect(await body(await request("/assets/maplibre-x.js"))).toBe("net:/assets/maplibre-x.js");
    expect(fetched).toEqual(["/assets/maplibre-x.js"]);
    expect(await caches.stores.get("itineris-viewer-assets").match("/assets/maplibre-x.js")).toBeTruthy();
  });
  it("data is network first, and the last copy is served marked when the network is gone", async () => {
    expect(await body(await request("/data/home.json"))).toBe("net:/data/home.json");
    network = () => { throw new TypeError("Failed to fetch"); };
    const res = await request("/data/home.json");
    expect(await body(res)).toBe("net:/data/home.json");
    expect(res.headers.get("X-Itineris-Cache")).toBe("fallback");
    expect((await request("/data/galleries/never.json")).status).toBe(503);
  });
  it("photos and tiles are cache first; tiles share one key across Carto's hosts", async () => {
    await request("/media/p1-960.webp"); await request("/media/p1-960.webp");
    await request("https://tiles-b.basemaps.cartocdn.com/v/1/2/3.mvt"); await request("https://tiles-d.basemaps.cartocdn.com/v/1/2/3.mvt");
    expect(fetched).toEqual(["/media/p1-960.webp", "/v/1/2/3.mvt"]);
  });
  it("leaves uploads, edits and other sites alone", async () => {
    expect(await request("/creator/api/upload", { method: "POST" })).toBeNull();
    expect(await request("https://example.com/x")).toBeNull();
  });
});
