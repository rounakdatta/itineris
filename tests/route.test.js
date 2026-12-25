import { describe, it, expect } from "vitest";
import { metresBetween, prettyDistance, stopsOf, legsOf, stopOrder, pointAlong } from "../server/route.js";

const at = (t, place, lat, lng) => ({ id: `m${t}`, t: `2026-03-14T${t}:00+08:00`, place, lat, lng, tags: [], media: {} });

describe("how far it was", () => {
  it("measures a short walk the way a map would", () => {
    // Maxwell Food Centre to Chinatown Complex: about 400 m along Smith Street.
    expect(metresBetween({ lat: 1.2803, lng: 103.8447 }, { lat: 1.2836, lng: 103.8434 })).toBeCloseTo(392, -1);
  });
  it("...and a long one, across enough latitude to catch a flat-earth formula", () => {
    // Singapore to Bengaluru, ~3150 km.
    const d = metresBetween({ lat: 1.3521, lng: 103.8198 }, { lat: 12.9716, lng: 77.5946 });
    expect(d / 1000).toBeGreaterThan(3100);
    expect(d / 1000).toBeLessThan(3200);
  });
  it("is zero between a place and itself, and unbothered by nothing", () => {
    expect(metresBetween({ lat: 1.3, lng: 103.8 }, { lat: 1.3, lng: 103.8 })).toBe(0);
    expect(metresBetween(null, { lat: 1, lng: 1 })).toBe(0);
  });
});

describe("saying it the way a person would", () => {
  it("uses kilometres for a walk, which is how people say it", () => {
    expect(prettyDistance(400)).toBe("0.4 km");
    expect(prettyDistance(1250)).toBe("1.3 km");
    expect(prettyDistance(9940)).toBe("9.9 km");
  });
  it("drops to metres under a hundred, where a decimal kilometre is uglier and vaguer", () => {
    expect(prettyDistance(80)).toBe("80 m");
    expect(prettyDistance(12)).toBe("10 m");
  });
  it("drops the decimal past ten kilometres, where it is noise", () => {
    expect(prettyDistance(23400)).toBe("23 km");
    expect(prettyDistance(3150000)).toBe("3150 km");
  });
  it("says nothing about nonsense", () => {
    for (const bad of [NaN, undefined, -5]) expect(prettyDistance(bad)).toBe("");
  });
});

describe("the stops, in the order they happened", () => {
  const trip = [
    at("12", "Lunch", 1.2836, 103.8434),
    at("09", "Maxwell", 1.2803, 103.8447),
    at("10", "Maxwell", 1.2803, 103.8447),      // same place again
    at("15", "Barrage", 1.2805, 103.8712),
    { ...at("16", "", 0, 0), lat: null, lng: null },   // no location: not a stop
  ];
  it("follows time, not the order they happen to be listed in", () => {
    expect(stopsOf(trip).map((s) => s.name)).toEqual(["Maxwell", "Lunch", "Barrage"]);
  });
  it("collapses staying put, but not coming back", () => {
    const there_and_back = [at("09", "A", 1.28, 103.84), at("10", "B", 1.29, 103.85), at("11", "A", 1.28, 103.84)];
    expect(stopsOf(there_and_back).map((s) => s.name)).toEqual(["A", "B", "A"]);
  });
  it("ignores photos with no location, which belong to no stop", () => {
    expect(stopsOf(trip).every((s) => Number.isFinite(s.lat))).toBe(true);
  });
});

describe("the legs between them", () => {
  const trip = [at("09", "Maxwell", 1.2803, 103.8447), at("12", "Lunch", 1.2836, 103.8434), at("15", "Barrage", 1.2805, 103.8712)];
  it("is one leg per hop, in the order they were walked", () => {
    const legs = legsOf(trip);
    expect(legs).toHaveLength(2);
    expect(legs[0].from.name).toBe("Maxwell");
    expect(legs[0].to.name).toBe("Lunch");
  });
  it("...carrying no distance until the walk has actually been routed", () => {
    // It used to label every leg with the distance between the two POINTS,
    // which is displacement. On a street grid the real walk is routinely a
    // third longer, and a number that is confidently wrong is worse than no
    // number. See tests/walk.test.js for the routed case.
    for (const leg of legsOf(trip)) {
      expect(leg.label).toBe("");
      expect(leg.routed).toBe(false);
    }
  });
  it("puts the label halfway along, where the thread is", () => {
    const [leg] = legsOf(trip);
    expect(leg.mid.lat).toBeCloseTo((1.2803 + 1.2836) / 2, 6);
    expect(leg.mid.lng).toBeCloseTo((103.8447 + 103.8434) / 2, 6);
  });
  it("draws nothing for a trip that never left, or one with a single stop", () => {
    expect(legsOf([at("09", "A", 1.28, 103.84)])).toEqual([]);
    expect(legsOf([])).toEqual([]);
    // Two names that resolve to the same spot would be a dot on a dot
    // labelled "0 m".
    expect(legsOf([at("09", "A", 1.28, 103.84), at("10", "B", 1.28, 103.84)])).toEqual([]);
  });
  it("gives each leg a stable id, so a redraw does not rebuild the map", () => {
    expect(legsOf(trip).map((l) => l.id)).toEqual(legsOf(trip).map((l) => l.id));
    expect(new Set(legsOf(trip).map((l) => l.id)).size).toBe(2);
  });
});

describe("somebody walking a leg", () => {
  // Two sides of a block: 100 m along, then 300 m up.
  const path = [[0, 0], [0.0009, 0], [0.0009, 0.0027]];
  it("is where the distance walked says, not part way along the straight line", () => {
    expect(pointAlong(path, 0)).toEqual({ lat: 0, lng: 0 });
    expect(pointAlong(path, 1)).toEqual({ lat: 0.0027, lng: 0.0009 });
    const quarter = pointAlong(path, 0.25);
    expect(quarter.lng).toBeCloseTo(0.0009, 5); expect(quarter.lat).toBeCloseTo(0, 5);   // just at the corner
    const half = pointAlong(path, 0.5);
    expect(half.lng).toBeCloseTo(0.0009, 6); expect(half.lat).toBeCloseTo(0.0009, 5);
  });
  it("never leaves the path, whatever it is asked", () => {
    expect(pointAlong(path, -3)).toEqual({ lat: 0, lng: 0 });
    expect(pointAlong(path, 9)).toEqual({ lat: 0.0027, lng: 0.0009 });
    expect(pointAlong([], 0.5)).toEqual({ lat: 0, lng: 0 });
  });
});

describe("numbering the places in the order they were reached", () => {
  const at = (t, place, lat, lng) => ({ id: `m${t}`, t: `2026-03-14T${t}:00+08:00`, place, lat, lng, tags: [], media: {} });

  it("numbers from one, by time, not by the order they happen to be listed in", () => {
    const trip = [at("15", "Barrage", 1.2805, 103.8712), at("09", "Maxwell", 1.2803, 103.8447), at("12", "Lunch", 1.2836, 103.8434)];
    expect([...stopOrder(trip).entries()]).toEqual([["maxwell", 1], ["lunch", 2], ["barrage", 3]]);
  });
  it("gives a place visited twice its FIRST number, because it is one pin", () => {
    // A badge reading "1 and 4" is not something anybody wants; the thread
    // already shows the return.
    const back = [at("09", "A", 1.28, 103.84), at("10", "B", 1.29, 103.85), at("11", "A", 1.28, 103.84), at("12", "C", 1.30, 103.86)];
    expect([...stopOrder(back).entries()]).toEqual([["a", 1], ["b", 2], ["c", 3]]);
  });
  it("ignores photos with no location, which are at no stop at all", () => {
    const mixed = [at("09", "A", 1.28, 103.84), { ...at("10", "", 0, 0), lat: null, lng: null }, at("11", "B", 1.29, 103.85)];
    expect([...stopOrder(mixed).values()]).toEqual([1, 2]);
  });
  it("renumbers when the selection narrows, so the badges match the threads", () => {
    const all = [at("09", "A", 1.28, 103.84), at("10", "B", 1.29, 103.85), at("11", "C", 1.30, 103.86)];
    expect(stopOrder(all.filter((m) => m.place !== "A")).get("c")).toBe(2);
  });
  it("says nothing about a trip that never went anywhere", () => {
    expect(stopOrder([]).size).toBe(0);
  });
});
