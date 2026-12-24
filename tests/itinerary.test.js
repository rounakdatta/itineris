import { describe, it, expect } from "vitest";
import { dayLabel, dateSpan, itineraryOf, countPlaces, startingPoint } from "../src/lib/itinerary.js";
import { walkKey } from "../server/route.js";
import { moments } from "./fixtures.js";

const on = (...ts) => ts.map((t, i) => ({ id: String(i), t }));
const today = new Date("2026-12-24T10:00:00Z");

describe("saying when a trip was", () => {
  it.each([
    [["2026-07-02T09:00:00+04:00"], "2 July"],
    [["2026-07-02T09:00:00+04:00", "2026-07-08T21:00:00+04:00"], "2–8 July"],
    [["2026-06-28T09:00:00+04:00", "2026-07-08T21:00:00+04:00"], "28 Jun – 8 Jul"],
    [["2025-07-02T09:00:00+04:00", "2025-07-08T21:00:00+04:00"], "2–8 July 2025"],
    [["2025-12-30T09:00:00+04:00", "2026-01-03T21:00:00+04:00"], "30 Dec 2025 – 3 Jan 2026"],
  ])("%j is %s", (ts, says) => expect(dateSpan(on(...ts), today)).toBe(says));
  it("is the day it was there, whatever day it is here", () => {
    // Half past midnight in Tokyo is still yesterday in London.
    expect(dateSpan(on("2026-04-05T00:30:00+09:00"), today)).toBe("5 April");
    expect(dayLabel("2026-07-02")).toBe("Thu 2 July");
  });
  it("in any order they were uploaded", () => {
    expect(dateSpan(on("2026-07-08T21:00:00+04:00", "2026-07-02T09:00:00+04:00"), today)).toBe("2–8 July");
    expect(dateSpan([], today)).toBe("");
  });
});

describe("the trip as a list", () => {
  const [a, b, c, d] = moments;
  const back = { ...a, id: "a2", t: "2026-03-14T20:00:00+08:00" };
  it("photos taken one after another in one place are one stop; going back later is another, with the same number", () => {
    const { visits } = itineraryOf([a, { ...a, id: "a1" }, b, back, c], { route: true });
    expect(visits.map((v) => [v.name, v.n, v.moments.length])).toEqual([["Chinatown", 1, 2], ["Maxwell", 2, 1], ["Chinatown", 1, 1], ["Merlion", 3, 1]]);
    // "11 stops" has to mean eleven places you could go to.
    expect(countPlaces(visits)).toBe(3);
  });
  it("numbers and distances only when the walk is drawn, and only a distance somebody measured", () => {
    const walks = { [walkKey(a, b)]: { m: 820, p: "" } };
    expect(itineraryOf(moments, { walks }).visits.every((v) => v.n === null && v.walk === "")).toBe(true);
    const drawn = itineraryOf(moments, { route: true, walks }).visits;
    expect(drawn[1].walk).toBe("0.8 km"); expect(drawn[2].walk).toBe("");
  });
  it("photos that belong nowhere come at the end, and never cut a visit in two", () => {
    const lost = { ...d, id: "x", t: "2026-03-14T08:50:00+08:00" };
    const { visits, loose } = itineraryOf([a, lost, { ...a, id: "a1", t: "2026-03-14T08:55:00+08:00" }, d]);
    expect(visits).toHaveLength(1); expect(visits[0].moments.map((m) => m.id)).toEqual(["a", "a1"]);
    expect(loose.map((m) => m.id)).toEqual(["x", "d"]);
  });
  it("one photo with no GPS does not lose the place its spot", () => {
    const { visits } = itineraryOf([{ ...a, id: "a0", lat: null, lng: null }, a]);
    expect(visits).toHaveLength(1); expect(visits[0].lat).toBe(a.lat);
  });
});

describe("where pressing play begins", () => {
  const order = on("1", "2", "3");
  it("the beginning, then where you left off, then the beginning again", () => {
    expect(startingPoint(order, new Set())).toEqual({ state: "fresh", id: "0" });
    expect(startingPoint(order, new Set(["0"]))).toEqual({ state: "partway", id: "1" });
    expect(startingPoint(order, new Set(["0", "1", "2"]))).toEqual({ state: "done", id: "0" });
    expect(startingPoint([], new Set())).toEqual({ state: "empty", id: null });
  });
  it("skipping about still leaves the first one missed", () => {
    expect(startingPoint(order, new Set(["2"]))).toEqual({ state: "partway", id: "0" });
  });
});
