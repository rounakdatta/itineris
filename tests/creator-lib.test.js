// @vitest-environment node
// The creator's own small sums: the order photos stand in, what a trip is
// called before anybody has called it anything, and what was in a drop.
import { describe, it, expect } from "vitest";
import { around, between, contactSheet, daysOf, shapeOf, wallOrder } from "../admin/lib/wall.js";
import { placesIn, suggestTitle } from "../admin/lib/suggest.js";
import { filesIn, usable } from "../admin/lib/files.js";

const at = (id, t, more = {}) => ({ id, t: `2026-${t}:00+08:00`, ...more });
const wide = { media: { w: 1600, h: 900 } }, tall = { media: { w: 900, h: 1600 } };

describe("the wall", () => {
  const ms = [at("c", "03-15T07:00"), at("a", "03-14T09:00", { place: "Chinatown" }), at("b", "03-14T18:00", { place: "Merlion" }), at("a2", "03-14T09:00", { place: "Chinatown" })];
  it("newest day first, and inside a day the way it happened", () => {
    expect(daysOf(ms).map((d) => [d.key, d.items.map((m) => m.id), d.places])).toEqual([
      ["2026-03-15", ["c"], []],
      ["2026-03-14", ["a", "a2", "b"], ["Chinatown", "Merlion"]],
    ]);
    // The editor steps through them in the order the eye does.
    expect(wallOrder(ms).map((m) => m.id)).toEqual(["c", "a", "a2", "b"]);
  });
  it("a shift-click takes everything between, whichever end it started from", () => {
    const order = wallOrder(ms);
    expect(between(order, "c", "a2")).toEqual(["c", "a", "a2"]);
    expect(between(order, "b", "a")).toEqual(["a", "a2", "b"]);
    expect(between(order, "gone", "b")).toEqual(["b"]);        // it was filtered away since
  });
  it("a photo with no place borrows from the ones either side of it, on the same trip", () => {
    const here = { lat: 1.28, lng: 103.84 }, lost = { lat: null, lng: null };
    const trip = [at("bay", "03-16T21:00", here), at("lost", "03-17T09:00", lost), at("zoo", "03-14T09:00", here), at("fort", "03-18T10:00", here), at("rome", "06-02T10:00", { lat: 41.9, lng: 12.5 })];
    const ends = (m) => { const { prev, next } = around(trip, m); return [prev?.id ?? null, next?.id ?? null]; };
    expect(ends(trip[1])).toEqual(["bay", "fort"]);
    expect(ends(at("queued", "03-17T09:30", lost))).toEqual(["bay", "fort"]);            // not in the library yet, the same answer
    expect(ends(trip[0])).toEqual(["zoo", "fort"]);                                      // never itself
    // Three months on is not "the next photo", it is another holiday. This
    // offered Rome as the place of a photo taken in Singapore.
    expect(ends(trip[3])).toEqual(["bay", null]);
    expect(ends(at("home", "04-20T10:00", lost))).toEqual([null, null]);
  });
  it("a photo that never said its shape stands upright, like most of them", () => {
    expect(shapeOf({ w: 1600, h: 900 })).toBeCloseTo(1.78);
    expect(shapeOf({ w: 0, h: 0 })).toBe(0.75); expect(shapeOf(undefined)).toBe(0.75);
  });
});

describe("a contact sheet", () => {
  const many = (n, shape) => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, ...shape }));
  const across = (row) => row.photos.reduce((s, m) => s + shapeOf(m.media), 0);
  it("covers the whole trip, not the first morning of it", () => {
    const rows = contactSheet(many(60, tall));
    const at = rows.flatMap((r) => r.photos.map((m) => +m.id.slice(1)));
    expect(at[0]).toBe(0); expect(at.at(-1)).toBeGreaterThan(50);
    expect(at).toEqual([...at].sort((a, b) => a - b));         // still in order
    expect(new Set(at).size).toBe(at.length);
  });
  it("its rows come out about as long as each other, whatever the shapes", () => {
    // Every third one is wide, and the nine an even spread lands on are nearly
    // all upright: sized off the average, this came out as one thin row.
    for (const every of [2, 3, 4, 7]) {
      const rows = contactSheet(many(40, tall).map((m, i) => (i % every ? m : { ...m, ...wide })));
      expect(rows).toHaveLength(2);
      expect(Math.abs(across(rows[0]) - across(rows[1]))).toBeLessThan(1.8);   // within one photo
      expect(rows.map((r) => r.gap)).toEqual([0, 0]);
    }
  });
  it("two photos stay two photos, rather than growing to fill the page", () => {
    const rows = contactSheet(many(2, tall));
    expect(rows).toHaveLength(1);
    expect(rows[0].photos).toHaveLength(2);
    expect(rows[0].gap).toBeGreaterThan(across(rows[0]));
    expect(contactSheet([])).toEqual([]);
  });
});

describe("what to call it", () => {
  const today = new Date("2026-12-01T12:00:00Z");
  it("the one place they share, else when it was", () => {
    expect(suggestTitle([at("a", "03-14T09:00", { place: "Chinatown" }), at("b", "03-14T10:00", { place: "Chinatown" })], today)).toBe("Chinatown");
    expect(suggestTitle([at("a", "03-14T09:00", { place: "Chinatown" }), at("b", "03-16T10:00", { place: "Merlion" })], today)).toBe("14–16 March");
    // One of them has no place, so "Chinatown" would be a guess about it.
    expect(suggestTitle([at("a", "03-14T09:00", { place: "Chinatown" }), at("b", "03-14T10:00", { place: "" })], today)).toBe("14 March");
    expect(suggestTitle([], today)).toBe("");
  });
  it("lists places once each, in the order they were visited", () => {
    expect(placesIn([at("b", "03-16T10:00", { place: "Merlion" }), at("a", "03-14T09:00", { place: " Chinatown " }), at("c", "03-17T10:00", { place: "Chinatown" }), at("d", "03-17T11:00")])).toEqual(["Chinatown", "Merlion"]);
  });
});

describe("what was dropped", () => {
  const f = (name, type = "") => ({ name, type });
  const file = (name, type) => ({ isFile: true, file: (ok) => ok(f(name, type)) });
  // The browser hands a directory over a hundred entries at a time.
  const dir = (...kids) => ({ isDirectory: true, createReader: () => { let at = 0; return { readEntries: (ok) => { const some = kids.slice(at, at + 100); at += 100; ok(some); } }; } });
  const drop = (...entries) => ({ files: entries.map((e) => f(e.isDirectory ? "Rome" : "loose")), items: entries.map((e) => ({ webkitGetAsEntry: () => e })) });
  it("photos and videos, by what they are or, when nobody says, by their name", () => {
    expect(usable([f("a", "image/jpeg"), f("IMG_1.HEIC"), f("clip.MOV"), f("notes.txt", "text/plain"), f("Rome")]).map((x) => x.name)).toEqual(["a", "IMG_1.HEIC", "clip.MOV"]);
  });
  it("a folder is opened, all the way down and past the first hundred", async () => {
    // It used to arrive as one nameless file that was not a photo, and the
    // page did nothing at all with it.
    const day = Array.from({ length: 130 }, (_, i) => file(`${i}.jpg`, "image/jpeg"));
    const got = await filesIn(drop(dir(dir(...day), file(".DS_Store"), file("cover.png", "image/png"))));
    expect(got).toHaveLength(131);
    expect(got.map((x) => x.name)).toContain("129.jpg");
    expect(got.map((x) => x.name)).not.toContain(".DS_Store");
  });
  it("loose files need no opening", async () => {
    expect((await filesIn({ files: [f("a.jpg", "image/jpeg")], items: [{ webkitGetAsEntry: () => file("a.jpg", "image/jpeg") }] })).map((x) => x.name)).toEqual(["a.jpg"]);
    expect(await filesIn(null)).toEqual([]);
  });
});
