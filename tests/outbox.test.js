// @vitest-environment node
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../admin/lib/exif.js", () => ({
  readExif: vi.fn(async () => ({ dateTimeOriginal: "2026:03:14 08:40:12", offset: "+08:00", lat: 1.28, lng: 103.84 })),
  exifToIso: () => "2026-03-14T08:40:12+08:00",
}));
vi.mock("../admin/lib/thumbs.js", () => ({ makeThumb: vi.fn(async () => null) }));
import { Outbox, backoff, metaToSend } from "../admin/lib/outbox.js";

// Plain objects stand in for File: the mocked exif/thumb readers never touch bytes.
const file = (name = "a.jpg") => ({ name, type: "image/jpeg", size: 3 });
const created = () => ({ created: [{ id: "p1" }], duplicates: [], errors: [] });
const netErr = () => Object.assign(new Error("network error"), { status: 0 });
// Said about one of them (see said.js), as the sheet does.
const one = (id, said) => (it) => it.id === id && said;
// An upload that lands when it is let go.
const slow = (answer = created) => { const u = vi.fn(() => new Promise((ok, no) => { u.land = () => ok(answer()); u.fail = () => no(netErr()); })); return u; };
const stored = async () => { const ob = make(vi.fn()); await ob.init(); return ob.items; };

let now, online, made;
const make = (upload) => { const ob = new Outbox({ upload, now: () => now, isOnline: () => online }); made.push(ob); return ob; };
beforeEach(() => { globalThis.indexedDB = new IDBFactory(); now = 1_000_000; online = true; made = []; });
// Left running, one woke up in the next test and put its photo on that one's device.
afterEach(() => { for (const ob of made) ob.stop(); });

describe("Outbox", () => {
  it("queues instantly while offline and uploads once online", async () => {
    const upload = vi.fn(async () => created());
    const ob = make(upload); await ob.init();
    online = false;
    await ob.add([file("a.jpg"), file("b.jpg")]);
    expect(ob.items.map((i) => i.state)).toEqual(["waiting", "waiting"]);
    expect(upload).not.toHaveBeenCalled();
    const done = []; ob.onUploaded = (_r, it) => done.push(it.name);
    online = true; await ob.flush();
    expect(upload).toHaveBeenCalledTimes(2);
    expect(ob.items).toEqual([]);
    expect(done).toEqual(["a.jpg", "b.jpg"]);
  });

  it("a network failure backs off and is retried, then succeeds", async () => {
    const upload = vi.fn().mockRejectedValueOnce(netErr()).mockResolvedValueOnce(created());
    const ob = make(upload); await ob.init();
    await ob.add([file()]); await ob.idle();      // add() kicks a flush: the first attempt fails
    const it = ob.items[0];
    expect(it.state).toBe("waiting"); expect(it.attempts).toBe(1); expect(it.error).toMatch(/network/);
    expect(it.nextAt).toBeGreaterThan(now + 1500); expect(it.nextAt).toBeLessThan(now + 2500);
    await ob.flush();                             // too early: nothing happens
    expect(upload).toHaveBeenCalledTimes(1);
    now += 3000; await ob.flush();
    expect(upload).toHaveBeenCalledTimes(2); expect(ob.items).toEqual([]);
  });

  it("keeps trying: backoff grows and is capped, never gives up", () => {
    expect(backoff(1)).toBeGreaterThan(1600); expect(backoff(1)).toBeLessThan(2400);
    expect(backoff(4)).toBeGreaterThan(backoff(1));
    expect(backoff(30)).toBeLessThanOrEqual(5 * 60_000 * 1.15);
  });

  it("a 401 pauses the whole queue until the user signs in (retryNow)", async () => {
    const upload = vi.fn().mockRejectedValueOnce(Object.assign(new Error("signed out"), { status: 401 })).mockResolvedValue(created());
    const ob = make(upload); await ob.init();
    await ob.add([file("a.jpg"), file("b.jpg")]); await ob.idle();
    expect(ob.blocked).toBe(true);
    expect(ob.items.map((i) => i.state)).toEqual(["waiting", "waiting"]);
    expect(upload).toHaveBeenCalledTimes(1);      // stopped at the first 401
    await ob.flush();
    expect(upload).toHaveBeenCalledTimes(1);      // blocked: no more attempts
    await ob.retryNow();
    expect(ob.blocked).toBe(false); expect(ob.items).toEqual([]); expect(upload).toHaveBeenCalledTimes(3);
  });

  it("a file the server refuses is parked, not retried, until the user asks", async () => {
    const upload = vi.fn().mockResolvedValueOnce({ created: [], duplicates: [], errors: [{ error: "unsupported image format" }] }).mockResolvedValueOnce(created());
    const ob = make(upload); await ob.init();
    await ob.add([file()]); await ob.idle();
    expect(ob.items[0].state).toBe("rejected"); expect(ob.items[0].error).toMatch(/unsupported/);
    now += 60_000; await ob.flush();
    expect(upload).toHaveBeenCalledTimes(1);
    await ob.retryNow();
    expect(ob.items).toEqual([]);
  });

  it("a duplicate (retry after a lost response) counts as success", async () => {
    const ob = make(vi.fn(async () => ({ created: [], duplicates: [{ id: "p1" }], errors: [] }))); await ob.init();
    await ob.add([file()]); await ob.idle();
    expect(ob.items).toEqual([]);
  });

  it("survives a restart: items, edits and a stuck 'uploading' state", async () => {
    online = false;
    const ob = make(vi.fn()); await ob.init();
    const [id] = await ob.add([file("keep.jpg")]);
    // A Proxy (what Svelte $state hands us) must not reach IndexedDB.
    await ob.say(one(id, new Proxy({ captions: [{ text: "from the queue" }], tags: ["food"] }, {})));
    ob.items[0].state = "uploading"; await ob.say(one(id, {}));     // persist the mid-upload state
    const again = make(vi.fn()); await again.init();
    expect(again.items.length).toBe(1);
    expect(again.items[0].meta.caption).toBe("from the queue");
    expect(again.items[0].state).toBe("waiting");                   // normalised on load
  });

  it("remove drops an item from the queue and the store", async () => {
    online = false;
    const ob = make(vi.fn()); await ob.init();
    const [a, b] = await ob.add([file("a.jpg"), file("b.jpg")]);
    await ob.remove(a);
    expect(ob.items.map((i) => i.id)).toEqual([b]);
    const again = make(vi.fn()); await again.init();
    expect(again.items.map((i) => i.id)).toEqual([b]);
  });

  it("subscribers get a snapshot immediately and on every change", async () => {
    online = false;
    const ob = make(vi.fn()); await ob.init();
    const seen = []; ob.subscribe((s) => seen.push(s.items.length));
    await ob.add([file()]);
    expect(seen[0]).toBe(0); expect(seen.at(-1)).toBe(1);
  });

  it("only user-set fields travel to the server", () => {
    const item = { meta: { caption: "", place: "", tags: [], galleries: [], lat: 1.28, lng: 103.84, t: "2026-03-14T08:40:12+08:00", locEdited: false, timeEdited: false } };
    expect(metaToSend(item)).toEqual({});                                     // server derives time/GPS from the file
    item.meta = { ...item.meta, caption: "hi", tags: ["food"], galleries: ["g1"], locEdited: true, timeEdited: true };
    expect(metaToSend(item)).toEqual({ caption: "hi", tags: ["food"], galleries: ["g1"], lat: 1.28, lng: 103.84, t: "2026-03-14T08:40:12+08:00" });
    // Taken off the map by hand. Left out, the server would read the spot from
    // the file again and put it back.
    item.meta = { ...item.meta, lat: null, lng: null };
    expect(metaToSend(item)).toMatchObject({ lat: null, lng: null });
  });

  it("each photo shows up, and sets off, as soon as it has been read", async () => {
    // Nothing used to appear until the last of the batch had been read, which
    // for forty photos off a phone is many seconds of looking broken.
    const { readExif } = await import("../admin/lib/exif.js");
    let second; readExif.mockImplementationOnce(async () => ({})).mockImplementationOnce(() => new Promise((ok) => { second = () => ok({}); }));
    const upload = vi.fn(async () => created());
    const ob = make(upload); await ob.init();
    const seen = []; ob.subscribe((s) => seen.push([s.items.length, s.reading]));
    const all = ob.add([file("a.jpg"), file("b.jpg")]);
    await vi.waitFor(() => expect(upload).toHaveBeenCalledTimes(1));   // the first is on its way...
    expect(ob.reading).toBe(1);                                        // ...while the second is still being read
    expect(seen).toContainEqual([0, 2]); expect(seen).toContainEqual([1, 1]);
    second(); await all; await ob.idle();
    expect(ob.reading).toBe(0); expect(upload).toHaveBeenCalledTimes(2);
  });

  it("no room on the device for one of them: it says so, and the rest still go", async () => {
    const upload = vi.fn(async () => created());
    const ob = make(upload); await ob.init();
    // A function cannot be stored, which is how the store refuses it here.
    const bad = { ...file("huge.mov"), thumb: () => {} };
    await expect(ob.add([file("a.jpg"), bad, file("c.jpg")])).rejects.toThrow(/One of those could not be kept on this device/);
    await ob.idle();
    expect(upload.mock.calls.map(([it]) => it.name)).toEqual(["a.jpg", "c.jpg"]);
    expect(ob.reading).toBe(0);
  });

  it("what is said while a photo is on its way up is handed over when it lands", async () => {
    // The request has left already, and the queue forgets the photo the moment
    // it lands.
    const upload = slow(), ob = make(upload); await ob.init();
    const gone = []; ob.onUploaded = (_res, it, unheard) => gone.push([it.name, unheard, ob.items.length]);
    const [id] = await ob.add([file("a.jpg")], { galleries: ["g1"] });
    await ob.say(one(id, { place: "Before it left" }));                 // no: it left as soon as it had been read
    await vi.waitFor(() => expect(upload.land).toBeTruthy());
    await ob.say(one(id, { captions: [{ text: "Kaya toast" }], into: { g1: false, g2: true } }));
    upload.land(); await ob.idle();
    // Taking something out counts as saying it.
    expect(gone).toEqual([["a.jpg", { place: "Before it left", captions: [{ text: "Kaya toast" }], into: { g1: false, g2: true } }, 0]]);
    // ...and writing it down did not bring the photo back from the dead.
    expect(await stored()).toEqual([]);
    // One nobody touched has nothing to add: nothing needs sending twice.
    upload.land = null; await ob.add([file("b.jpg")]); await vi.waitFor(() => expect(upload.land).toBeTruthy()); upload.land(); await ob.idle();
    expect(gone.at(-1)).toEqual(["b.jpg", {}, 0]);
  });

  it("what it left with is not said twice, and what was said before a failed try goes with the next", async () => {
    const upload = slow(), ob = make(upload); await ob.init(); online = false;
    const gone = []; ob.onUploaded = (_res, _it, unheard) => gone.push(unheard);
    const [id] = await ob.add([file("a.jpg")]);
    await ob.say(one(id, { place: "Rome", tags: ["food"] }));
    online = true; ob.flush(); await vi.waitFor(() => expect(upload.fail).toBeTruthy());
    await ob.say(one(id, { place: "Roma" })); upload.fail(); await ob.idle();
    upload.land = null; now += 5000; ob.flush(); await vi.waitFor(() => expect(upload.land).toBeTruthy());
    expect(metaToSend(upload.mock.calls.at(-1)[0])).toEqual({ place: "Roma", tags: ["food"] });
    await ob.say(one(id, { tags: [] })); upload.land(); await ob.idle();
    expect(gone).toEqual([{ tags: [] }]);
  });

  it("here already: it keeps what it says, and is told only where it goes", async () => {
    // A photo added twice. What is written on the one in the library is worth
    // more than what a whole batch was just told.
    const upload = slow(() => ({ created: [], duplicates: [{ id: "p1" }], errors: [] })), ob = make(upload); await ob.init();
    const gone = []; ob.onUploaded = (_res, _it, unheard) => gone.push(unheard);
    const [id] = await ob.add([file()], { galleries: ["g1"] }); await vi.waitFor(() => expect(upload.land).toBeTruthy());
    await ob.say(one(id, { place: "The lot's place", into: { g1: false } })); upload.land(); await ob.idle();
    expect(gone).toEqual([{ into: { g1: false } }]);
  });

  it("...unless it is this very one, from a try whose answer got lost", async () => {
    const upload = slow(() => ({ created: [], duplicates: [{ id: "p1" }], errors: [] })), ob = make(upload); await ob.init();
    const [id] = await ob.add([file()]); await vi.waitFor(() => expect(upload.land).toBeTruthy());
    await ob.say(one(id, { place: "Rome" }));                            // and here the page dies
    const again = make(upload); await again.init(); upload.land = null;
    const gone = []; again.onUploaded = (_res, _it, unheard) => gone.push(unheard);
    again.flush(); await vi.waitFor(() => expect(upload.land).toBeTruthy()); upload.land(); await again.idle();
    expect(gone).toEqual([{ place: "Rome" }]);
  });

  it("...or a try that 0.26 made, which did not write down that it had", async () => {
    const upload = slow(() => ({ created: [], duplicates: [{ id: "p1" }], errors: [] }));
    online = false; const before = make(upload); await before.init(); const [id] = await before.add([file()]);
    const [{ tried, said, ...old }] = await stored();   // eslint-disable-line no-unused-vars
    const db = await new Promise((ok) => { const r = indexedDB.open("itineris-admin", 1); r.onsuccess = () => ok(r.result); });
    await new Promise((ok) => { const t = db.transaction("outbox", "readwrite"); t.objectStore("outbox").put({ ...old, attempts: 1 }); t.oncomplete = ok; }); db.close();
    online = true; const ob = make(upload); await ob.init();
    await ob.say(one(id, { place: "Rome" }));
    const heard = []; ob.onUploaded = (_res, _it, unheard) => heard.push(unheard);
    ob.flush(); await vi.waitFor(() => expect(upload.land).toBeTruthy()); upload.land(); await ob.idle();
    expect(heard).toEqual([{ place: "Rome" }]);
  });
  it("all of them means the ones still being read as well", async () => {
    // Told one after another, a gallery made of "all of these" went without
    // every photo that was still being read off the device.
    const { readExif } = await import("../admin/lib/exif.js");
    let second; readExif.mockImplementationOnce(async () => ({})).mockImplementationOnce(() => new Promise((ok) => { second = () => ok({}); }));
    const ob = make(vi.fn()); await ob.init(); online = false;
    const all = ob.add([file("a.jpg"), file("b.jpg")]);
    await vi.waitFor(() => expect(second).toBeTruthy());
    await ob.say(({ meta }) => !meta.galleries.length && { into: { g1: true } });
    second(); await all;
    await ob.add([file("c.jpg")]);                                       // the next batch has not been told anything
    expect(ob.items.map((i) => i.meta.galleries)).toEqual([["g1"], ["g1"], []]);
    expect(Object.fromEntries((await stored()).map((i) => [i.name, i.meta.galleries]))).toEqual({ "a.jpg": ["g1"], "b.jpg": ["g1"], "c.jpg": [] });
  });

  it("taken out halfway up, it stays out: here, on the device, and for whoever hears of it", async () => {
    const upload = slow(), ob = make(upload); await ob.init();
    const gone = []; ob.onUploaded = (_res, it) => gone.push([it.name, it.gone]);
    const [a] = await ob.add([file("a.jpg")]); await vi.waitFor(() => expect(upload.land).toBeTruthy());
    await ob.remove(a); upload.land(); await ob.idle();
    expect(gone).toEqual([["a.jpg", true]]);
    // The try that fails used to write it back to the device.
    upload.fail = null; const [b] = await ob.add([file("b.jpg")]); await vi.waitFor(() => expect(upload.fail).toBeTruthy());
    await ob.remove(b); upload.fail(); await ob.idle();
    expect(ob.items).toEqual([]); expect(await stored()).toEqual([]);
  });

  it("stopped, it lets the one on its way get there and starts nothing else", async () => {
    const upload = slow(), ob = make(upload); await ob.start(new EventTarget());
    const [, b] = await ob.add([file("a.jpg"), file("b.jpg")]); await vi.waitFor(() => expect(upload.land).toBeTruthy());
    ob.stop(); upload.land(); await ob.idle(); await ob.flush();
    expect(upload).toHaveBeenCalledTimes(1);
    expect((await stored()).map((i) => i.id)).toEqual([b]);              // and that one waits for the next visit
  });

  it("schedules a wake-up for the earliest backoff", async () => {
    const spy = vi.spyOn(globalThis, "setTimeout");
    const ob = make(vi.fn().mockRejectedValue(netErr())); await ob.init();
    await ob.add([file()]); await ob.idle();
    const delays = spy.mock.calls.map((c) => c[1]).filter((d) => d > 250);
    expect(delays.length).toBeGreaterThan(0); expect(Math.min(...delays)).toBeLessThan(2500);
    spy.mockRestore(); clearTimeout(ob.timer);
  });
});

describe("Outbox: a place for the whole batch", () => {
  it("photos added at a shared place carry it -- over EXIF -- and it travels to the server", async () => {
    const ob = make(vi.fn(async () => created())); await ob.init(); online = false;
    await ob.add([file("a.jpg")], { location: { lat: 24.471235, lng: 54.371235, name: "Zahrat Lebnan", mapsUrl: "https://maps.google.com/?cid=5", placeId: "ChIJzahrat" } });
    const it = ob.items[0];
    expect(it.meta).toMatchObject({ lat: 24.471235, lng: 54.371235, place: "Zahrat Lebnan", mapsUrl: "https://maps.google.com/?cid=5", placeId: "ChIJzahrat", locEdited: true });
    expect(metaToSend(it)).toEqual({ place: "Zahrat Lebnan", lat: 24.471235, lng: 54.371235, mapsUrl: "https://maps.google.com/?cid=5", placeId: "ChIJzahrat" });
    await ob.add([file("b.jpg")]);
    expect(ob.items[1].meta).toMatchObject({ lat: 1.28, lng: 103.84, mapsUrl: null, locEdited: false });   // EXIF, as before
  });
});
