import { describe, it, expect, beforeEach, vi } from "vitest";
import { render } from "@testing-library/svelte";
import { tick } from "svelte";
import maplibregl from "maplibre-gl";

// Just enough of google.maps for the Google engine: what it constructs and calls.
class FakeMap {
  static all = [];
  constructor(el, opts) { this.el = el; this.opts = { ...opts }; this.zoom = opts.zoom; this.h = {}; this.camera = []; FakeMap.all.push(this); }
  addListener(ev, fn) { (this.h[ev] ??= []).push(fn); }
  fire(ev, e) { (this.h[ev] ?? []).forEach((f) => f(e)); }
  setOptions(o) { Object.assign(this.opts, o); }
  fitBounds(b, pad) { this.camera.push(["fit", b, pad]); }
  panTo(c) { this.camera.push(["go", c]); }
  setZoom(z) { this.zoom = z; } getZoom() { return this.zoom; }
}
class FakeOverlay {
  setMap(m) { this.map = m; if (m) { this.onAdd(); this.draw(); } else this.onRemove(); }
  getPanes() { return { overlayMouseTarget: this.map.el }; }
  getProjection() { return { fromLatLngToDivPixel: (p) => { this.el.at = { lat: p.lat, lng: p.lng }; return { x: 0, y: 0 }; } }; }
  static preventMapHitsFrom() {}
}
class FakeLine { static all = []; constructor(o) { this.o = { ...o }; this.map = o.map; FakeLine.all.push(this); } setMap(m) { this.map = m; } setOptions(o) { Object.assign(this.o, o); } }
class FakeCircle { static all = []; constructor(o) { Object.assign(this, o); FakeCircle.all.push(this); } setCenter(c) { this.center = c; } setRadius(r) { this.radius = r; } setMap(m) { this.map = m; } }
const G = {
  importLibrary: async () => ({ Map: FakeMap }), OverlayView: FakeOverlay, Polyline: FakeLine, Circle: FakeCircle, SymbolPath: { CIRCLE: 0 },
  LatLng: class { constructor(lat, lng) { this.lat = lat; this.lng = lng; } }, LatLngBounds: class { constructor(sw, ne) { this.sw = sw; this.ne = ne; } },
};
let load, mapError = null;
vi.mock("../src/lib/gmaps.js", () => ({ loadGoogleMaps: (...a) => load(...a), onAuthFailure: vi.fn(), watchMapErrors: (fn) => { mapError = fn; return () => { mapError = null; }; } }));

import TripMap from "../src/components/TripMap.svelte";
import { trip } from "../src/lib/trip.svelte.js";
import { here } from "../src/lib/here.svelte.js";
import { resetSeen, markSeen } from "../src/lib/seen.svelte.js";
import { walkKey } from "../server/route.js";
import { moments, tracks } from "./fixtures.js";

const flush = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => { await flush(); await tick(); await flush(); await tick(); };
const click = (el) => el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
const night = { matches: false, on: [] };

beforeEach(() => {
  FakeMap.all.length = FakeLine.all.length = FakeCircle.all.length = maplibregl.Map.instances.length = 0;
  load = async () => G; here.stop(); resetSeen(); night.matches = false; night.on.length = 0;
  vi.stubGlobal("matchMedia", (q) => ({ matches: /color-scheme: dark/.test(q) ? night.matches : false, addEventListener: (_, fn) => { if (/color-scheme/.test(q)) night.on.push(fn); }, removeEventListener() {} }));
  Object.assign(trip, { moments: structuredClone(moments), tracks: structuredClone(tracks), status: "ready", galleryId: "g1", facets: [], focusId: null, storyIndex: -1, view: "map", route: false, walks: {}, handoff: false, handoffClear: 0, nearKey: null, away: false, cameFrom: null });
});

// The two engines are read through one pair of eyes, because the point is that
// nobody looking at the page should be able to tell which one is drawing.
const ENGINES = {
  google: {
    config: { googleMapsApiKey: "k", googleMapsMapId: "" },
    map: () => FakeMap.all[0],
    fits: () => FakeMap.all[0].camera.filter((c) => c[0] === "fit").map(([, b, pad]) => ({ box: [b.sw.lng, b.sw.lat, b.ne.lng, b.ne.lat], pad })),
    trips: () => FakeMap.all[0].camera.filter((c) => c[0] === "go").map(([, c]) => c),
    bare: () => FakeMap.all[0].fire("click", {}),
    threads: () => FakeLine.all.filter((l) => l.map && l.o.icons).map((l) => l.o.path.map((p) => [p.lng, p.lat])),
    routes: () => FakeLine.all.filter((l) => l.map && !l.o.icons).length,
    ink: () => FakeLine.all.find((l) => l.map && l.o.icons).o.icons[0].icon.fillColor,
    halo: () => FakeCircle.all.find((c) => c.map) ?? null,
  },
  maplibre: {
    config: {},
    map: () => maplibregl.Map.instances[0],
    fits: () => maplibregl.Map.instances[0].camera.filter((c) => c[0] === "fitBounds").map(([, b, o]) => ({ box: b.flat(), pad: o.padding })),
    trips: () => maplibregl.Map.instances[0].camera.filter((c) => c[0] === "flyTo").map(([, o]) => ({ lng: o.center[0], lat: o.center[1] })),
    bare: () => maplibregl.Map.instances[0].fire("click", {}),
    threads: () => maplibregl.Map.instances[0].sources.legs.data.features.map((f) => f.geometry.coordinates),
    routes: () => maplibregl.Map.instances[0].sources.tracks.data.features.length,
    ink: () => maplibregl.Map.instances[0].layers.find((l) => l.id === "legs-line").paint["line-color"],
    halo: () => (maplibregl.Map.instances[0].sources.me.data.features.length ? {} : null),
  },
};

describe.each(Object.entries(ENGINES))("the map, drawn by %s", (engine, on) => {
  const draw = async (props = {}) => { const r = render(TripMap, { props: { engine, config: on.config, ...props } }); await settle(); return r; };
  const pins = () => [...document.querySelectorAll(".gpin")];
  const pin = (name) => pins().find((p) => p.querySelector(".nm")?.textContent === name);
  const names = () => pins().map((p) => p.querySelector(".nm")?.textContent ?? null);
  const numbers = () => pins().map((p) => p.querySelector(".n").textContent);

  it("stands one pin per place, named and rated, on the spot", async () => {
    trip.moments = [...trip.moments.map((m) => (m.id === "b" ? { ...m, google: { placeId: "ChIJmax", rating: 4.4 } } : m)), { ...structuredClone(moments[0]), id: "a2", t: "2026-03-14T09:10:00+08:00" }];
    await draw();
    expect(names()).toEqual(["Chinatown", "Maxwell", "Merlion"]);   // a and a2 share Chinatown; d has no GPS
    expect(pin("Chinatown").at).toEqual({ lat: 1.28, lng: 103.84 });
    expect(pin("Chinatown").querySelector(".ring img").getAttribute("src")).toBe("/media/a-t.webp");
    expect(pin("Chinatown").querySelector(".label").textContent).toBe("Chinatown");
    expect(pin("Maxwell").querySelector(".label").textContent).toBe("Maxwell4.4★");
    expect(on.routes()).toBe(2);
  });
  it("puts no number on a pin when the walk is not drawn", async () => {
    // A number on a pin has to MEAN something. "How many photos are here" is a
    // count nobody asked for, in the first place the eye lands.
    const { container } = await draw();
    expect(numbers()).toEqual(["", "", ""]);
    expect(container.querySelector(".map").dataset.stops).toBe("0");
    expect(on.threads()).toEqual([]);
  });
  it("numbers the stops in order when it is, renumbers what a filter leaves, and takes them off again", async () => {
    trip.route = true;
    const { container } = await draw();
    expect(names().map((n, i) => [n, numbers()[i]])).toEqual([["Chinatown", "1"], ["Maxwell", "2"], ["Merlion", "3"]]);
    expect(on.threads()).toHaveLength(2);
    trip.moments = trip.moments.filter((m) => m.place !== "Chinatown"); await settle();
    expect(names().map((n, i) => [n, numbers()[i]])).toEqual([["Maxwell", "1"], ["Merlion", "2"]]);
    expect(on.threads()).toHaveLength(1);
    expect(container.querySelector(".map").dataset.legs).toBe("1");
    trip.route = false; await settle();
    expect(numbers()).toEqual(["", ""]); expect(on.threads()).toEqual([]);
  });
  it("a tap on a photo or on its name opens the story at once; bare map puts it down", async () => {
    await draw();
    click(pin("Maxwell").querySelector(".label")); await tick();
    expect(trip.storyOpen).toBe(true); expect(trip.storyMoment.id).toBe("b"); expect(trip.focusId).toBe("b");
    expect(pin("Maxwell")).toHaveClass("on"); expect(+pin("Maxwell").style.zIndex).toBe(1000);
    expect(on.trips().at(-1)).toMatchObject({ lat: 1.2803 });
    trip.closeStory(); await tick();
    click(pin("Chinatown").querySelector(".ring")); await tick();
    expect(trip.storyMoment.id).toBe("a");
    trip.closeStory(); on.bare(); await tick();
    expect(trip.focusId).toBeNull(); expect(document.querySelector(".gpin.on")).toBeNull();
  });
  it("a photo with a spot but no name has a pin without a label", async () => {
    trip.moments = [{ ...structuredClone(moments[0]), id: "e", place: "" }]; trip.tracks = [];
    await draw();
    expect(pins()).toHaveLength(1); expect(pins()[0].querySelector(".label")).toBeNull();
    click(pins()[0].querySelector(".ring")); await tick();
    expect(trip.storyMoment.id).toBe("e");
  });
  it("the ring goes quiet once every photo behind it has been seen", async () => {
    trip.moments = [...trip.moments, { ...structuredClone(moments[0]), id: "a2" }];
    await draw();
    const ring = pin("Chinatown").querySelector(".ring");
    markSeen("a"); await tick(); expect(ring).not.toHaveClass("seen");
    markSeen("a2"); await tick(); expect(ring).toHaveClass("seen");
    expect(pin("Maxwell").querySelector(".ring")).not.toHaveClass("seen");
  });
  it("a filter takes places away and brings them back", async () => {
    await draw();
    trip.facets = ["activities"]; await settle(); expect(names()).toEqual(["Merlion"]);
    trip.facets = ["spots"]; await settle(); expect(names().sort()).toEqual(["Chinatown", "Maxwell"]); expect(on.routes()).toBe(0);
    trip.facets = []; await settle(); expect(pins()).toHaveLength(3); expect(on.routes()).toBe(2);
  });
  it("frames the whole trip: when the photos arrive late, when the gallery changes, and when a story closes", async () => {
    Object.assign(trip, { moments: [], tracks: [], status: "loading", galleryId: null });
    await draw();
    expect(on.fits()).toHaveLength(0);                       // nothing to frame yet, and no error
    Object.assign(trip, { moments: structuredClone(moments), tracks: structuredClone(tracks), status: "ready", galleryId: "g1" }); await settle();
    const first = on.fits().length; expect(first).toBeGreaterThan(0);
    trip.galleryId = "g2"; await settle(); expect(on.fits().length).toBeGreaterThan(first);
    // Opening a story takes the camera to that pin. Nothing used to bring it
    // back, and the rest of the trip was left off screen.
    const before = on.fits().length;
    trip.openStory("b"); await settle(); expect(on.fits()).toHaveLength(before);
    trip.closeStory(); await settle(); expect(on.fits().length).toBeGreaterThan(before);
    expect(trip.away).toBe(false);
  });
  it("shows one place's street, not its roof", async () => {
    trip.moments = [structuredClone(moments[0])]; trip.tracks = [];
    const { container } = render(TripMap, { props: { engine, config: on.config } });
    Object.defineProperties(container.querySelector(".map"), { clientWidth: { value: 1000 }, clientHeight: { value: 800 } });
    await settle();
    const { box } = on.fits().at(-1);
    const metres = (box[3] - box[1]) * 110540;
    expect(metres).toBeGreaterThan(1200); expect(metres).toBeLessThan(2400);   // about what 700px show at street level
    expect((box[1] + box[3]) / 2).toBeCloseTo(1.28, 5);
  });
  it("there is a way back to the whole trip as soon as there is somewhere to come back from", async () => {
    const { component } = await draw();
    expect(trip.away).toBe(false);
    component.zoomBy(1); await tick(); expect(trip.away).toBe(true);
    trip.focus("c"); await tick();
    const before = on.fits().length;
    component.whole(); await tick();
    expect(trip.away).toBe(false); expect(trip.focusId).toBeNull(); expect(on.fits().length).toBeGreaterThan(before);
  });
  it("a stop pointed at in the itinerary answers on the map, without moving it", async () => {
    await draw();
    const moves = on.trips().length;
    trip.nearKey = "maxwell"; await tick();
    expect(pin("Maxwell")).toHaveClass("near"); expect(on.trips()).toHaveLength(moves);
    trip.nearKey = null; await tick(); expect(document.querySelector(".gpin.near")).toBeNull();
  });
  it("Next stop: the one leg being walked, both its ends, and somebody walking it", async () => {
    const [a, b] = moments;
    trip.route = true; trip.walks = { [walkKey(a, b)]: { m: 820, p: "_ibE_seK_seK_seK" } };
    const { container } = await draw();
    trip.openStory("a"); await settle();
    trip.step(1); trip.handoffClear = 200; trip.handoff = true; await settle();
    expect(container.querySelector(".map")).toHaveClass("travel");
    expect(on.threads()).toHaveLength(1);
    expect(pin("Maxwell")).toHaveClass("on"); expect(pin("Chinatown")).toHaveClass("near");
    expect(on.fits().at(-1).pad.top).toBeGreaterThan(200);     // clear of the print and its board
    expect(document.querySelector(".walker .mark.walking")).not.toBeNull();
    trip.handoff = false; await settle();
    expect(document.querySelector(".walker")).toBeNull(); expect(on.threads()).toHaveLength(2);
  });
  it("between two places nobody walked between directly, it draws no thread and sends nobody", async () => {
    // Chinatown, Maxwell, back to Chinatown, then the Merlion: the story goes
    // from Maxwell to the Merlion, the trip never did.
    trip.moments = [...trip.moments, { ...structuredClone(moments[0]), id: "a2", t: "2026-03-14T20:00:00+08:00" }]; trip.route = true;
    await draw();
    trip.openStory("b"); trip.step(1); trip.handoff = true; await settle();
    expect(trip.storyMoment.id).toBe("c");
    expect(on.threads()).toEqual([]); expect(document.querySelector(".walker")).toBeNull();
    expect(pin("Merlion")).toHaveClass("on"); expect(pin("Maxwell")).toHaveClass("near");
  });
  it("when the visitor asks, a dot follows them and the camera goes there once", async () => {
    await draw();
    expect(document.querySelector(".mepin")).toBeNull();
    Object.assign(here, { status: "on", lat: 1.4, lng: 103.7, accuracy: 25, fixes: 1 }); await tick();
    expect(document.querySelector(".mepin").at).toEqual({ lat: 1.4, lng: 103.7 }); expect(on.halo()).not.toBeNull();
    const moves = on.trips().length; expect(on.trips().at(-1)).toMatchObject({ lat: 1.4 });
    here.lat = 1.41; here.fixes = 2; await tick();
    expect(document.querySelector(".mepin").at).toEqual({ lat: 1.41, lng: 103.7 }); expect(on.trips()).toHaveLength(moves);
    here.stop(); await tick();
    expect(document.querySelector(".mepin")).toBeNull(); expect(on.halo()).toBeNull();
  });
  it("goes dark when the visitor's device does, thread and all", async () => {
    trip.route = true; await draw();
    const day = on.ink();
    night.on.forEach((fn) => fn({ matches: true })); await settle();
    expect(on.ink()).not.toBe(day);
    expect(on.threads()).toHaveLength(2);        // and still says everything it said
  });
  it("starts from nowhere in particular", async () => {
    await draw();
    expect((on.map().opts ?? on.map().options).zoom).toBeLessThan(3);
  });
});

it("closed before its map arrived, it does not trip over what the map says afterwards", async () => {
  // A trip nobody gave a place starts one and turns into the photo wall.
  let say, land; const destroy = vi.fn();
  const { unmount } = render(TripMap, { props: { make: (hooks) => { say = hooks; return new Promise((done) => { land = () => done({ destroy }); }); } } });
  unmount();
  expect(() => { say.onBusy(); say.onIdle(); }).not.toThrow();
  land(); await settle();
  expect(destroy).toHaveBeenCalledTimes(1);
});

describe("Google's own terms", () => {
  const go = async (config = ENGINES.google.config, onFail = vi.fn()) => { const r = render(TripMap, { props: { engine: "google", config, onFail } }); await settle(); return { ...r, onFail }; };
  it("our colours go on as inline styles, which a cloud map id would refuse", async () => {
    await go();
    expect(FakeMap.all[0].opts).toMatchObject({ renderingType: "RASTER", disableDefaultUI: true, clickableIcons: true, gestureHandling: "greedy" });
    expect(FakeMap.all[0].opts.mapId).toBeUndefined(); expect(FakeMap.all[0].opts.styles.length).toBeGreaterThan(5);
  });
  it("...and a deployment that sets one gets its own look", async () => {
    await go({ googleMapsApiKey: "k", googleMapsMapId: "theirs" });
    expect(FakeMap.all[0].opts.mapId).toBe("theirs"); expect(FakeMap.all[0].opts.styles).toBeUndefined();
  });
  it("a tap on one of Google's own places is Google's to answer", async () => {
    await go(); trip.focus("a"); await tick();
    FakeMap.all[0].fire("click", { placeId: "ChIJ" }); expect(trip.focusId).toBe("a");
  });
  it("a fatal error of Google's (billing off, wrong referrer) hands over once", async () => {
    const { onFail, unmount } = await go();
    mapError(new Error("Google Maps: BillingNotEnabledMapError")); mapError(new Error("Google Maps: BillingNotEnabledMapError"));
    expect(onFail).toHaveBeenCalledTimes(1); expect(onFail.mock.calls[0][0].message).toMatch(/BillingNotEnabled/);
    unmount(); expect(mapError).toBeNull();
  });
  it("a script that will not load says so instead of leaving a blank map", async () => {
    load = async () => { throw new Error("Google Maps refused this API key"); };
    const { onFail } = await go();
    expect(onFail).toHaveBeenCalledTimes(1); expect(onFail.mock.calls[0][0].message).toMatch(/refused/); expect(FakeMap.all).toHaveLength(0);
  });
});
