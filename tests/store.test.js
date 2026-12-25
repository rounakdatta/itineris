// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { access, mkdir, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { MOST, Store } from "../server/store.js";

it("housekeeping that began before the first sign-in does not bring the old library back", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "itineris-store-")), old = path.join(dir, "library", "moments.json"), uid = "a".repeat(16);
  try {
    await mkdir(path.dirname(old), { recursive: true });
    await writeFile(old, JSON.stringify([{ id: "m1", t: "2026-03-14T08:40:00+08:00", media: {} }]));
    const store = new Store(dir); await store.init();
    const sweeping = await store.legacy();
    await store.adopt(uid, "t@example.com");
    await sweeping.updateMoments((ms) => ms.map((m) => ({ ...m, place: "Maxwell" })));
    await expect(access(old)).rejects.toThrow();
    expect(JSON.parse(await readFile(path.join(dir, "users", uid, "moments.json"), "utf8"))).toHaveLength(1);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

describe("two people on one server", () => {
  const [ada, bob] = ["a".repeat(16), "b".repeat(16)];
  const made = (id, more = {}) => ({ id, title: id, momentIds: [], trackIds: [], ...more });
  let dir, store;
  const shown = async (name) => JSON.parse(await readFile(path.join(dir, "data", "galleries", `${name}.json`), "utf8")).title;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "itineris-store-"));
    store = new Store(dir); await store.init();
    await store.adopt(ada, "ada@example.com"); await store.adopt(bob, "bob@example.com");
    await store.library(ada).updateGalleries(() => [made("adatoken1234", { slug: "ada-eats", home: true })]);
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it("a name is taken by the gallery that has it, and by the token of any gallery there is", async () => {
    expect(await store.slugTaken("ada-eats")).toBe(true);
    expect(await store.slugTaken("ada-eats", "adatoken1234")).toBe(false);
    expect(await store.slugTaken("adatoken1234")).toBe(true);
    expect(await store.slugTaken("bob-eats")).toBe(false);
  });

  // What was given out before that was asked. It is on the disk of whoever runs
  // this, and has to come right by itself.
  it("a gallery called after somebody else's is shown under its own address and never at theirs", async () => {
    await writeFile(path.join(dir, "users", bob, "galleries.json"), JSON.stringify([made("bobtoken1234", { slug: "adatoken1234" }), made("bobtoken5678", { slug: "ada-eats" })]));
    await writeFile(path.join(dir, "library", "slugs.json"), JSON.stringify({ "ada-eats": "adatoken1234", adatoken1234: "bobtoken1234" }));
    await writeFile(path.join(dir, "data", "galleries", "adatoken1234.json"), JSON.stringify(made("bobtoken1234")));
    store = new Store(dir); await store.init();
    for (const at of ["adatoken1234", "ada-eats"]) expect(await shown(at)).toBe("adatoken1234");
    for (const at of ["bobtoken1234", "bobtoken5678"]) expect(await shown(at)).toBe(at);
    expect(await store.slugs()).toEqual({ "ada-eats": "adatoken1234" });
    await store.library(bob).updateGalleries(() => []);
    expect(await shown("adatoken1234")).toBe("adatoken1234");
  });

  it("a guest's journal has an end, and the owner's has none", async () => {
    const many = (who, n, more) => store.library(who).updateGalleries(() => Array.from({ length: n }, (_, i) => made(`${who[0]}gallery${i}`, more)));
    await expect(many(bob, MOST.galleries + 1)).rejects.toMatchObject({ status: 413 });
    expect(await store.library(bob).galleries()).toEqual([]);
    await many(ada, MOST.galleries + 1);
    expect(await store.library(ada).galleries()).toHaveLength(MOST.galleries + 1);
  });

  // Every write publishes all of it again. Long captions in many galleries came to
  // hundreds of megabytes, and everybody waited while they were written.
  it("...counted in words, once for the journal and again for every gallery a photo is in", async () => {
    const said = (who, caption) => store.library(who).updateMoments(() => [{ id: "x", t: "2026-03-14T08:40:00+08:00", caption, media: {} }]);
    const put = (who, n) => store.library(who).updateGalleries(() => Array.from({ length: n }, (_, i) => made(`${who[0]}gallery${i}`, { momentIds: ["x"] })));
    // A third of what fits, though it is a sixth as many letters.
    const third = "é".repeat(MOST.words / 6);
    await said(bob, third); await put(bob, 1);
    await expect(put(bob, 2)).rejects.toMatchObject({ status: 413, message: "This journal is full: 8 MB of words is the most it holds." });
    expect(await store.library(bob).galleries()).toHaveLength(1);
    await expect(said(bob, third + third)).rejects.toMatchObject({ status: 413 });
    // The owner's goes on, and anybody's that is over already can always say less.
    await said(ada, third); await put(ada, 4);
    await writeFile(path.join(dir, "users", bob, "galleries.json"), JSON.stringify(Array.from({ length: 5 }, (_, i) => made(`bgallery${i}`, { momentIds: ["x"] }))));
    await put(bob, 4);
    await expect(put(bob, 5)).rejects.toMatchObject({ status: 413 });
  });

  it("whatever is done for everybody is done for the owner first", async () => {
    expect(await store.users()).toEqual([ada, bob]);
    await writeFile(path.join(dir, "library", "instance.json"), JSON.stringify({ owner: bob }));
    expect(await new Store(dir).users()).toEqual([bob, ada]);
  });

  it("the owner waits for one guest at most, however many are in line", async () => {
    const order = [], write = (who, what) => store.library(who).updateMoments((ms) => { order.push(what); return ms; });
    await Promise.all([...["b1", "b2", "b3", "b4"].map((x) => write(bob, x)), new Promise((r) => setTimeout(r)).then(() => write(ada, "ada"))]);
    expect(order.indexOf("ada")).toBeLessThan(2);
    expect(order.filter((x) => x !== "ada")).toEqual(["b1", "b2", "b3", "b4"]);
  });

  it("only what changed is written again, and what is not there is", async () => {
    const file = (name) => path.join(dir, "data", "galleries", `${name}.json`), touched = async (name) => (await stat(file(name))).mtimeMs;
    await store.library(ada).updateMoments(() => [{ id: "x", t: "2026-03-14T08:40:00+08:00", media: {} }]);
    await store.library(ada).updateGalleries((gs) => [{ ...gs[0], momentIds: ["x"] }, made("adatoken5678")]);
    for (const name of ["adatoken1234", "ada-eats", "adatoken5678"]) await utimes(file(name), 1, 1);
    for (const s of [store, new Store(dir)]) {   // by who wrote them, and by one that finds them there
      await s.library(ada).updateMoments((ms) => ms);
      expect([await touched("adatoken1234"), await touched("adatoken5678")]).toEqual([1000, 1000]);
    }
    await store.library(ada).updateMoments((ms) => ms.map((m) => ({ ...m, place: "Maxwell" })));
    expect(await touched("adatoken5678")).toBe(1000);
    for (const name of ["adatoken1234", "ada-eats"]) expect(JSON.parse(await readFile(file(name), "utf8")).moments[0].place).toBe("Maxwell");
    await rm(file("adatoken5678"));
    await new Store(dir).init();
    expect(await shown("adatoken5678")).toBe("adatoken5678");
  });

  it("the folder of somebody's photos says nothing about who they are, and stays the same", async () => {
    const shelf = await store.shelf(ada);
    expect(shelf).toMatch(/^[0-9a-f]{16}$/);
    expect([ada, await store.shelf(bob)]).not.toContain(shelf);
    expect(await new Store(dir).shelf(ada)).toBe(shelf);
    const elsewhere = await mkdtemp(path.join(os.tmpdir(), "itineris-store-"));
    try { const other = new Store(elsewhere); await other.init(); expect(await other.shelf(ada)).not.toBe(shelf); } finally { await rm(elsewhere, { recursive: true, force: true }); }
  });

  it("photos from before they had one move there, and are at both until the old address is let go", async () => {
    const at = (folder) => ({ type: "photo", src: `media/${folder}/x-1600.webp`, thumb: `media/${folder}/x-400.webp`, original: `originals/${ada}/x.jpg`, w: 3, h: 4 });
    const there = (rel) => access(path.join(dir, rel)).then(() => true, () => false);
    const said = async () => JSON.parse(await readFile(path.join(dir, "data", "galleries", "adatoken1234.json"), "utf8")).moments[0].media;
    await mkdir(path.join(dir, "media", ada), { recursive: true });
    for (const f of ["x-1600.webp", "x-400.webp", "deleted-1600.webp"]) await writeFile(path.join(dir, "media", ada, f), f);
    await store.library(ada).updateMoments(() => [{ id: "x", t: "2026-03-14T08:40:00+08:00", media: at(ada) }, { id: "seed", t: "2026-03-14T08:50:00+08:00", media: { src: "media/seed.svg" } }]);
    await store.library(ada).updateGalleries((gs) => gs.map((g) => ({ ...g, momentIds: ["x"] })));
    expect((await said()).src).toContain(ada);

    const shelf = await store.shelf(ada);
    await store.rehouse(ada);                      // the server went down before the hour was over
    const leave = await store.rehouse(ada);        // ...and does it again
    const [x, seed] = await store.library(ada).moments();
    expect(x.media).toEqual(at(shelf)); expect(seed.media).toEqual({ src: "media/seed.svg" });
    expect(await said()).toMatchObject({ src: at(shelf).src, thumb: at(shelf).thumb });
    for (const folder of [ada, shelf]) expect(await there(at(folder).src)).toBe(true);
    expect(await readdir(path.join(dir, "media", shelf))).toEqual(["x-1600.webp", "x-400.webp"]);   // what is gone does not come along

    await leave();
    expect([await there(at(ada).src), await there(at(shelf).src)]).toEqual([false, true]);
    expect([await store.rehouse(ada), await store.rehouse(bob)]).toEqual([null, null]);
  });

  it("one journal that cannot be published does not keep the server from starting", async () => {
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    await writeFile(path.join(dir, "users", ada, "galleries.json"), "{ cut sh");
    await store.library(bob).updateGalleries(() => [made("bobtoken1234")]);
    await rm(path.join(dir, "data", "galleries", "bobtoken1234.json"));
    await new Store(dir).init();
    expect(await readdir(path.join(dir, "data", "galleries"))).toContain("bobtoken1234.json");
    expect(await shown("adatoken1234")).toBe("adatoken1234");
    expect(said).toHaveBeenCalledTimes(1);
    said.mockRestore();
  });
});
