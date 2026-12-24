// What somebody said about a photo, and getting it to the server. The sheet has
// closed by then, so from here on these words are nobody else's to lose.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { carry, merge, minus, over } from "../admin/lib/said.js";
import { Edits } from "../admin/lib/edits.js";
import { no, gate } from "./creator-server.js";

describe("what was said", () => {
  const spot = { lat: 1, lng: 2, mapsUrl: null, placeId: null };
  it("said again, the later word counts, gallery by gallery", () => {
    expect(merge({ place: "Rome", tags: ["a"], into: { g1: true, g2: false } }, { place: "Roma", into: { g2: true } })).toEqual({ place: "Roma", tags: ["a"], into: { g1: true, g2: true } });
    expect(merge(undefined, { place: "Rome" })).toEqual({ place: "Rome" });
  });
  it("what is left once some of it has been heard, and what was said again since is", () => {
    expect(minus({ place: "Roma", tags: ["a"], into: { g1: true, g2: true } }, { place: "Rome", tags: ["a"], into: { g1: true, g2: false } })).toEqual({ place: "Roma", into: { g2: true } });
    expect(minus({ place: "Rome", into: { g1: true } }, { place: "Rome", into: { g1: true } })).toEqual({});
    expect(minus(undefined, undefined)).toEqual({});
    // Half a spot is no spot: the server would refuse a latitude on its own.
    expect(minus({ spot: { ...spot, lng: 3 } }, { spot })).toEqual({ spot: { ...spot, lng: 3 } });
  });
  it("laid over the photo, it is the photo as it will be", () => {
    const m = { id: "a", caption: "Old", captionStyle: { font: "retro" }, place: "Rome", google: { rating: 4 }, galleries: ["g1", "g2"], tags: ["a"] };
    expect(over(m, undefined)).toBe(m);
    expect(over(m, { captions: [{ text: "New", font: "clean" }], into: { g1: false, g3: true, g2: true } })).toMatchObject({ caption: "New", captionStyle: { font: "clean" }, galleries: ["g2", "g3"], google: { rating: 4 } });
    expect(over(m, { captions: [] })).toMatchObject({ caption: "", captionStyle: null });
    // Stars belong to a place and not to a photo.
    expect(over(m, { place: "Naples" })).toMatchObject({ place: "Naples", google: null });
    expect(over(m, { spot })).toMatchObject({ lat: 1, lng: 2, google: null });
  });
  it("two people's changes to one list are both kept", () => {
    expect(carry(["food"], ["food", "night"], ["food", "run"])).toEqual(["food", "run", "night"]);
    expect(carry(["food", "run"], ["run"], ["food", "run", "night"])).toEqual(["run", "night"]);
    expect(carry([], ["night"], ["night"])).toEqual(["night"]);
  });
});

describe("words on their way to the server", () => {
  let api, online, stops;
  const make = (account = "t@example.com") => { const e = new Edits({ api, online: () => online }); e.heard = []; e.onHeard = (...a) => e.heard.push(a); stops.push(e.start(account)); e.flush(); return e; };
  const kept = () => Object.keys(localStorage).filter((k) => k.startsWith("itineris-said/"));
  beforeEach(() => { localStorage.clear(); online = true; stops = []; api = { patch: vi.fn(async (id, b) => ({ id, ...b })), patchGallery: vi.fn(async () => ({})) }; });
  afterEach(() => { for (const stop of stops) stop(); vi.useRealTimers(); });

  it("go one part at a time, and nothing stays behind", async () => {
    const e = make();
    await e.say("a", { place: "Rome", spot: { lat: 1, lng: 2, mapsUrl: null, placeId: null }, into: { g1: true, g2: false } });
    expect(api.patch.mock.calls).toEqual([["a", { place: "Rome", lat: 1, lng: 2, mapsUrl: null, placeId: null }]]);
    expect(api.patchGallery.mock.calls).toEqual([["g1", { add: ["a"] }], ["g2", { remove: ["a"] }]]);
    expect(e.snapshot()).toEqual({ said: {}, blocked: false, failing: false, refused: null, unkept: false });
    expect(kept()).toEqual([]);
    expect(e.heard.map(([id, part]) => [id, Object.keys(part)])).toEqual([["a", ["place", "spot"]], ["a", ["into"]], ["a", ["into"]]]);
  });

  it("nobody there: kept on the device, and said again until somebody is", async () => {
    vi.useFakeTimers();
    api.patch.mockRejectedValue(no());
    const e = make();
    await e.say("a", { place: "Rome" }); await e.say("b", { place: "Naples" });
    expect(e.snapshot()).toMatchObject({ failing: true, said: { a: { place: "Rome" }, b: { place: "Naples" } } });
    expect(kept()).toHaveLength(1);
    api.patch.mockClear(); api.patch.mockResolvedValue({});
    await vi.advanceTimersByTimeAsync(10_000);
    expect(api.patch.mock.calls.map(([id]) => id).sort()).toEqual(["a", "b"]);
    expect(e.snapshot()).toMatchObject({ failing: false, said: {} });
  });

  it("survive the page being closed", async () => {
    online = false;
    make().say("a", { captions: [{ text: "Kaya toast" }] });
    expect(api.patch).not.toHaveBeenCalled();
    online = true;
    const later = make();
    await vi.waitFor(() => expect(api.patch).toHaveBeenCalledWith("a", { captions: [{ text: "Kaya toast" }] }));
    await vi.waitFor(() => expect(later.said).toEqual({}));
    expect(kept()).toEqual([]);
  });

  it("are one person's: somebody else signing in here does not send them", async () => {
    online = false; make("a@example.com").say("a", { place: "Rome" });
    online = true; await make("b@example.com").flush();
    expect(api.patch).not.toHaveBeenCalled();
    expect(kept()).toEqual(["itineris-said/a@example.com"]);
  });

  it("said while the last ones are on their way, they follow, and only they do", async () => {
    const first = gate(); api.patch.mockImplementationOnce(async () => { await first.until; return {}; });
    const e = make();
    const going = e.say("a", { place: "Rome", tags: ["food"] });
    e.say("a", { place: "Roma" });
    first.open(); await going;
    expect(api.patch.mock.calls).toEqual([["a", { place: "Rome", tags: ["food"] }], ["a", { place: "Roma" }]]);
    expect(e.said).toEqual({});
  });

  it("whoever has to go after them can wait for them, started or not", async () => {
    const first = gate(); api.patch.mockImplementation(async () => { await first.until; return {}; });
    const e = make(); let done = false;
    e.say("a", { place: "Rome" }); e.say("b", { place: "Naples" });
    const all = e.flush().then(() => (done = true));
    await new Promise((r) => setTimeout(r, 20)); expect(done).toBe(false);
    first.open(); await all;
    expect(api.patch.mock.calls.map(([id]) => id)).toEqual(["a", "b"]); expect(e.said).toEqual({});
    await e.flush();                             // nothing to say is no wait at all
  });

  it("thought better of while the words were on their way, it is never put in", async () => {
    const first = gate(); api.patch.mockImplementationOnce(async () => { await first.until; return {}; });
    const e = make();
    const going = e.say("a", { place: "Rome", into: { friends: true } });
    e.say("a", { into: { friends: false } });
    first.open(); await going;
    expect(api.patchGallery.mock.calls).toEqual([["friends", { remove: ["a"] }]]);
  });

  it("whoever would be overwritten by them is told why they are not up", async () => {
    // Several photos are tagged at once, and an older list of tags for one of
    // them goes up a minute later.
    api.patch.mockRejectedValue(no("busy", 503));
    const e = make();
    await e.say("a", { tags: ["night"] });
    await expect(e.settle(["a", "b"])).rejects.toThrow("busy");
    await e.settle(["b"]);                       // nothing is waiting about this one
    online = false; await expect(e.settle(["a"])).rejects.toThrow("busy");
    online = true; api.patch.mockResolvedValue({}); await e.settle(["a", "b"]);
    // What the server will not have is not coming back to overwrite anything.
    api.patch.mockRejectedValue(no("t must be a time", 400));
    await e.say("a", { t: "x" }); await e.settle(["a"]);
    online = false; e.say("b", { place: "Naples" }); await expect(e.settle(["b"])).rejects.toThrow();
  });

  it("a tab left open does not say old words again", async () => {
    // Both heard "Rome" while the server was away. One of them has it heard, and
    // then changed; the other wakes up a minute later with "Rome" still in hand.
    api.patch.mockRejectedValue(no());
    const here = make(), there = make();
    await here.say("a", { place: "Rome" }); await there.flush();
    expect(there.said).toEqual({ a: { place: "Rome" } });
    api.patch.mockReset(); api.patch.mockResolvedValue({});
    await here.retryNow(); await here.say("a", { place: "Roma" });
    await there.retryNow();
    expect(api.patch.mock.calls.map(([, b]) => b.place)).toEqual(["Rome", "Roma"]);
  });

  it("signed out, they wait for a sign-in and ask for nothing until then", async () => {
    api.patch.mockRejectedValue(no("Signed out.", 401));
    const e = make();
    await e.say("a", { place: "Rome" }); await e.say("b", { place: "Naples" });
    expect(e.blocked).toBe(true); expect(api.patch).toHaveBeenCalledTimes(1);
    api.patch.mockResolvedValue({});
    await e.retryNow();
    expect(e.snapshot()).toMatchObject({ blocked: false, said: {} });
  });

  it("refused, it is told once and does not hold up the others", async () => {
    api.patch.mockImplementation(async (id) => { if (id === "a") throw no("t must be a time", 400); return {}; });
    const e = make();
    await e.say("a", { t: "x" }); await e.say("b", { place: "Naples" });
    expect(e.snapshot()).toMatchObject({ refused: { id: "a", why: "t must be a time" }, said: { a: { t: "x" } } });
    expect(Object.keys(e.said)).toEqual(["a"]);
    e.forget("a");
    expect(e.snapshot()).toMatchObject({ refused: null, said: {} });
  });

  it("one photo the server chokes on does not hold up the others", async () => {
    api.patch.mockImplementation(async (id) => { if (id === "a") throw no("boom", 500); return {}; });
    const e = make();
    await e.say("a", { place: "Rome" }); await e.say("b", { place: "Naples" });
    expect(Object.keys(e.said)).toEqual(["a"]); expect(e.snapshot().failing).toBe(true);
  });

  it("about something that is not there any more, there is nobody left to tell", async () => {
    api.patchGallery.mockRejectedValue(no("not found", 404));
    const e = make();
    await e.say("a", { place: "Rome", into: { gone: true } });
    expect(e.snapshot()).toMatchObject({ said: {}, refused: null, failing: false });
  });

  it("an entry that says nothing is let go of, not asked about for ever", async () => {
    localStorage.setItem("itineris-said/t@example.com", JSON.stringify({ a: {}, b: { into: {} }, c: null, e: { into: null }, d: { place: "Rome" } }));
    const e = make();
    await vi.waitFor(() => expect(e.said).toEqual({}));
    expect(api.patch.mock.calls).toEqual([["d", { place: "Rome" }]]); expect(kept()).toEqual([]);
  });

  it("no room on the device: this page still has them, and still sends them", async () => {
    const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("full", "QuotaExceededError"); });
    try {
      api.patch.mockRejectedValueOnce(no());
      const e = make();
      await e.say("a", { place: "Rome" });
      expect(e.said).toEqual({ a: { place: "Rome" } });
      expect(e.snapshot().unkept).toBe(true);        // and does not say that the device does
      await e.retryNow();
      expect(api.patch).toHaveBeenLastCalledWith("a", { place: "Rome" }); expect(e.said).toEqual({});
    } finally { full.mockRestore(); }
  });
});
