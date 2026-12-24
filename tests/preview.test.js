// @vitest-environment node
// What a link says for itself before anybody opens it. The words and the layout
// are sums; the drawing and nginx's half are in scripts/test-previews.mjs.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { CARD, planCard, previewHtml } from "../server/preview.js";
import { CardQueue } from "../server/card.js";
import { factsOf } from "../server/facts.js";
import { Store } from "../server/store.js";

const TALL = [1200, 1600], WIDE = [1600, 1200], PANO = [1600, 400];
const photo = (i, [w, h] = TALL, over = {}) => ({
  id: `m${String(i).padStart(2, "0")}`, t: `2026-07-0${1 + Math.floor(i / 10)}T${String(8 + (i % 10)).padStart(2, "0")}:00:00+04:00`,
  place: `Place ${i}`, lat: 25 + i / 100, lng: 55, caption: "", tags: [], media: { type: "photo", src: `media/u/${i}-1600.webp`, medium: `media/u/${i}-960.webp`, w, h }, ...over,
});
const trip = (...shapes) => shapes.map((s, i) => photo(i, s));
const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
// How much of each photo its tile leaves out.
const lost = (moments, { tiles }) => tiles.map((t) => { const m = moments.find((x) => x.id === t.id).media, r = m.w / m.h, k = t.w / t.h; return 1 - Math.min(r / k, k / r); });

describe("the picture on a shared link", () => {
  const shapes = { "all upright": Array(12).fill(TALL), "all wide": Array(12).fill(WIDE), "one of each": [TALL, WIDE], "two upright": [TALL, TALL], "two wide": [WIDE, WIDE], "one wide": [WIDE], "a long mixed trip": Array.from({ length: 42 }, (_, i) => (i % 3 ? TALL : WIDE)) };
  it.each(Object.entries(shapes))("%s: fills the card, overlaps nothing, and nobody loses more than a third of a photo", (_, list) => {
    const moments = trip(...list), { tiles, ids } = planCard(moments);
    for (const t of tiles) { expect(t.x).toBeGreaterThanOrEqual(0); expect(t.y).toBeGreaterThanOrEqual(0); expect(t.x + t.w).toBeLessThanOrEqual(CARD.w); expect(t.y + t.h).toBeLessThanOrEqual(CARD.h); }
    tiles.forEach((a, i) => tiles.slice(i + 1).forEach((b) => expect(overlaps(a, b)).toBe(false)));
    // All of it is photograph but the gutters between them.
    expect(tiles.reduce((sum, t) => sum + t.w * t.h, 0)).toBeGreaterThan(CARD.w * CARD.h * 0.96);
    expect(Math.max(...lost(moments, { tiles }))).toBeLessThanOrEqual(1 / 3 + 0.02);
    expect(new Set(ids).size).toBe(ids.length);
  });
  it.each([["one upright", [TALL]], ["one panorama", [PANO]]])("%s: whole, with paper round it, rather than two thirds cut away", (_, list) => {
    const moments = trip(...list), plan = planCard(moments), [t] = plan.tiles;
    expect(lost(moments, plan)[0]).toBeLessThan(0.01);
    expect(Math.abs(t.x * 2 + t.w - CARD.w)).toBeLessThanOrEqual(1); expect(Math.abs(t.y * 2 + t.h - CARD.h)).toBeLessThanOrEqual(1);
  });
  it("shows the whole trip and not its first morning", () => {
    const { ids } = planCard(shapes["a long mixed trip"].map((s, i) => photo(i, s)));
    const at = ids.map((id) => +id.slice(1)).sort((a, b) => a - b);
    expect(at.length).toBeGreaterThanOrEqual(3);
    expect(at[0]).toBeLessThan(14); expect(at.at(-1)).toBeGreaterThanOrEqual(28);
  });
  it("different places before more of the same one", () => {
    // Thirty photos of one lunch, and three other places.
    const moments = [...Array.from({ length: 30 }, (_, i) => photo(i, TALL, { place: "Lunch" })), photo(30), photo(31), photo(32)];
    const of = new Map(moments.map((m) => [m.id, m.place]));
    const { ids } = planCard(moments);
    expect(new Set(ids.map((id) => of.get(id))).size).toBe(ids.length);
  });
  it("a still before a video's first frame, and a video's frame before nothing", () => {
    const clip = (i) => photo(i, WIDE, { media: { type: "video", src: `media/u/${i}.mp4`, poster: `media/u/${i}-1600.webp`, medium: `media/u/${i}-960.webp`, w: 1920, h: 1080 } });
    expect(planCard([clip(0), photo(1, WIDE), clip(2)]).ids).toEqual(["m01"]);
    expect(planCard([clip(0)]).tiles[0].from).toMatch(/\.webp$/);
    expect(planCard([])).toBeNull();
    expect(planCard([photo(0, WIDE, { media: { type: "video", src: "media/u/a.mp4", w: 1920, h: 1080 } })])).toBeNull();
  });
  it("is named by what is on it, and reads the small copy where that is enough", () => {
    const moments = trip(TALL, WIDE, TALL, TALL), plan = planCard(moments);
    expect(planCard(moments).name).toBe(plan.name);
    expect(planCard(moments.slice(1)).name).not.toBe(plan.name);
    expect(plan.tiles.map((t) => t.from).every((f) => f.endsWith("-960.webp"))).toBe(true);
    expect(planCard(trip(WIDE)).tiles[0].from).toMatch(/-1600\.webp$/);   // 1200 across, and the small one is 960
  });
});

describe("the words", () => {
  const rome = { title: "A day in Rome", description: "", moments: [photo(0), photo(1), photo(1, WIDE, { id: "v", media: { type: "video", src: "a.mp4", w: 9, h: 16 } })] };
  it("theirs if they wrote any, else when it was and how much there is", () => {
    const ms = rome.moments;
    expect(factsOf(ms, null)).toBe("1 July 2026, 2 places, 2 photos, 1 video");
    expect(previewHtml(rome, { path: "/rome" })).toContain(`content="1 July 2026, 2 places, 2 photos, 1 video"`);
    const said = previewHtml({ ...rome, description: "Cold stone,\n  warm light." }, { path: "/rome" });
    expect(said).toContain(`<meta property="og:description" content="Cold stone, warm light." />`);
    expect(said).not.toContain("2 places");
  });
  it("a photo that belongs nowhere is a photo and not a place", () => {
    expect(factsOf([photo(0), photo(1, TALL, { place: "", lat: null, lng: null })], null)).toBe("1 July 2026, 1 place, 2 photos");
  });
  it("nothing anybody types can be a tag, or an instruction to nginx", () => {
    const html = previewHtml({ title: `"><script>alert(1)</script><!--# include virtual="/x" -->`, description: `<!--# echo var="document_root" --> & 'so'`, moments: [] }, { path: "/x", card: "data/previews/x.jpg" });
    expect(html).not.toContain("<script");
    // The only directives are ours, and each is the site's address.
    expect([...html.matchAll(/<!--#(.*?)-->/g)].map((m) => m[1].trim())).toEqual([`echo var="site"`, `echo var="site"`]);
    expect(html).toContain("&#60;script&#62;");
  });
  it("offers no picture until there is one", () => {
    expect(previewHtml(rome, { path: "/rome" })).not.toContain("og:image");
    expect(previewHtml(rome, { path: "/rome" })).toContain(`content="summary"`);
    expect(previewHtml(rome, { path: "/rome", card: "data/previews/a.jpg" })).toContain(`content="summary_large_image"`);
  });
});

describe("drawing them", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  // Each drawing takes a second, and says what it drew.
  function studio({ fail = [] } = {}) {
    const drew = []; let at = 0, most = 0;
    const queue = new CardQueue({ quiet: 5000, done: async (token, plan) => { drew.push(`${token}:${plan.name}`); }, draw: async (plan) => {
      most = Math.max(most, ++at); await new Promise((r) => setTimeout(r, 1000)); at--;
      if (fail.includes(plan.name)) throw new Error("no such file");
      return Buffer.from("");
    } });
    return { queue, drew, most: () => most };
  }
  it("a new gallery's straight away; forty changes to it once, when they stop", async () => {
    const { queue, drew } = studio();
    queue.want("rome", { name: "0" }, { first: true });
    await vi.advanceTimersByTimeAsync(1000); expect(drew).toEqual(["rome:0"]);
    for (let i = 1; i <= 40; i++) { queue.want("rome", { name: String(i) }); await vi.advanceTimersByTimeAsync(400); }
    expect(drew).toEqual(["rome:0"]);
    await vi.advanceTimersByTimeAsync(7000); expect(drew).toEqual(["rome:0", "rome:40"]);
  });
  it("one at a time, a new gallery ahead of a change to an old one", async () => {
    const { queue, drew, most } = studio();
    queue.want("old", { name: "b" }); queue.want("x", { name: "a" }, { first: true }); queue.want("y", { name: "a" }, { first: true });
    await vi.advanceTimersByTimeAsync(9000);
    expect(drew).toEqual(["x:a", "y:a", "old:b"]); expect(most()).toBe(1);
  });
  it("one that cannot be drawn is not the end of it, and one nobody wants any more is not drawn", async () => {
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    const { queue, drew } = studio({ fail: ["bad"] });
    queue.want("x", { name: "bad" }, { first: true }); queue.want("y", { name: "ok" }, { first: true }); queue.want("z", { name: "gone" }, { first: true });
    queue.forget("z");
    await vi.advanceTimersByTimeAsync(5000);
    expect(drew).toEqual(["y:ok"]); expect(said).toHaveBeenCalledWith("card for x: no such file");
    said.mockRestore();
  });
});

describe("kept beside the gallery", () => {
  let dir, store, hold;
  const files = async () => (await readdir(path.join(dir, "data/previews"))).sort();
  const told = (name) => readFile(path.join(dir, "data/previews", `${name}.html`), "utf8");
  const pictured = async (name) => (await told(name)).match(/og:image" content="<!--# echo var="site" -->\/(\S+)"/)?.[1] ?? null;
  async function open() {
    hold = Promise.resolve();
    store = new Store(dir, { cards: (done) => new CardQueue({ quiet: 0, done, draw: async (plan) => { await hold; return Buffer.from(plan.ids.join()); } }) });
    await store.init("");
    return store.library("0123456789abcdef");
  }
  const make = (lib, over = {}) => lib.updateGalleries(() => [{ id: "abcdefghjkmn", title: "Rome", momentIds: ["m00", "m01", "m02", "m03"], ...over }]);
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "itineris-store-"));
    const lib = await open();
    await store.adopt("0123456789abcdef", "a@example.com");
    await lib.updateMoments(() => trip(TALL, WIDE, TALL, TALL));
  });
  afterEach(async () => { await store.cards.idle(); await store.serialize(() => {}); await rm(dir, { recursive: true, force: true }); });
  const lib = () => store.library("0123456789abcdef");

  it("described at once, pictured a moment later, at every address it has", async () => {
    let go; hold = new Promise((r) => (go = r));
    await make(lib(), { slug: "rome", home: true });
    expect(await files()).toEqual(["_home.html", "abcdefghjkmn.html", "rome.html"]);
    expect(await told("rome")).toContain(`og:title" content="Rome"`); expect(await pictured("rome")).toBeNull();
    go(); await store.cards.idle();
    const file = await pictured("rome");
    expect(file).toMatch(/^data\/previews\/abcdefghjkmn-[0-9a-f]{10}\.jpg$/);
    expect([await pictured("abcdefghjkmn"), await pictured("_home")]).toEqual([file, file]);
    expect((await readFile(path.join(dir, file), "utf8")).split(",").length).toBeGreaterThan(1);
  });
  it("a photo taken out is off the picture before the write is answered", async () => {
    await make(lib()); await store.cards.idle();
    const before = await pictured("abcdefghjkmn"), shown = (await readFile(path.join(dir, before), "utf8")).split(",");
    let go; hold = new Promise((r) => (go = r));
    await make(lib(), { momentIds: ["m00", "m01", "m02", "m03"].filter((id) => id !== shown[0]) });
    expect(await pictured("abcdefghjkmn")).toBeNull(); expect(await files()).toEqual(["abcdefghjkmn.html"]);
    go(); await store.cards.idle();
    expect(await readFile(path.join(dir, await pictured("abcdefghjkmn")), "utf8")).not.toContain(shown[0]);
  });
  it("...even when the picture with it was still being drawn", async () => {
    let go; hold = new Promise((r) => (go = r));
    await make(lib());
    await make(lib(), { momentIds: ["m03"] });
    go(); await store.cards.idle();
    expect(await readFile(path.join(dir, await pictured("abcdefghjkmn")), "utf8")).toBe("m03");
    expect(await files()).toHaveLength(2);
  });
  it("a gallery deleted while its picture was being drawn stays deleted", async () => {
    let go; hold = new Promise((r) => (go = r));
    await make(lib(), { slug: "rome", home: true });
    await lib().updateGalleries(() => []);
    go(); await store.cards.idle();
    expect(await files()).toEqual([]);
    expect(JSON.parse(await readFile(path.join(dir, "library/cards.json"), "utf8"))).toEqual({});
  });
  it("a name given up stops being described; the first link does not", async () => {
    await make(lib(), { slug: "rome" }); await store.cards.idle();
    await make(lib(), { slug: "roma" });
    expect((await files()).filter((f) => f.endsWith(".html"))).toEqual(["abcdefghjkmn.html", "roma.html"]);
    expect(await told("abcdefghjkmn")).toContain(`og:url" content="<!--# echo var="site" -->/roma"`);
  });
  it("a restart keeps the pictures it has, draws the ones it is missing, and clears what is nobody's", async () => {
    await make(lib()); await store.cards.idle();
    const file = await pictured("abcdefghjkmn");
    await writeFile(path.join(dir, "data/previews/someoneelse-0123456789.jpg"), "x"); await writeFile(path.join(dir, "data/previews/someoneelse.html"), "x");
    await open(); await store.cards.idle();
    expect(await files()).toEqual(["abcdefghjkmn.html", path.basename(file)].sort());
    await rm(path.join(dir, file));                      // a volume brought back without it
    await open(); await store.cards.idle();
    expect(await files()).toEqual(["abcdefghjkmn.html", path.basename(file)].sort());
    expect(await pictured("abcdefghjkmn")).toBe(file);
  });
  // 0.26 knows nothing of these pictures. Gone back to for a day, it deletes a
  // gallery and leaves its picture where anybody with the address can see it.
  it("one deleted while an older version was running takes its picture with it at the next start", async () => {
    await make(lib(), { slug: "rome" }); await store.cards.idle();
    expect(await files()).toHaveLength(3);
    for (const [f, left] of [["users/0123456789abcdef/galleries.json", []], ["library/owners.json", {}], ["library/slugs.json", {}]]) {
      await readFile(path.join(dir, f)); await writeFile(path.join(dir, f), JSON.stringify(left));
    }
    await open(); await store.cards.idle();
    expect(await files()).toEqual([]);
    expect(JSON.parse(await readFile(path.join(dir, "library/cards.json"), "utf8"))).toEqual({});
  });
  it("with nothing to draw it, a gallery is still described", async () => {
    store = new Store(dir); await store.init(""); await make(lib());
    expect(await told("abcdefghjkmn")).toContain("Rome"); expect(await pictured("abcdefghjkmn")).toBeNull();
    store = { cards: { idle() {} }, serialize() {} };
  });
});
