import { describe, it, expect } from "vitest";
import { placeLabels } from "../src/lib/pins.js";

const view = { left: 0, top: 0, right: 400, bottom: 600 };
const place = (key, x, y, over = {}) => ({ key, at: { x, y }, w: 110, h: 20, ring: true, rank: 1, weight: 1, ...over });
const kept = (sides) => [...sides].filter(([, s]) => s).map(([k]) => k);

describe("lettering the map", () => {
  it("with room, every place is named, under its photo", () => {
    const sides = placeLabels([place("a", 100, 100), place("b", 300, 300), place("c", 100, 500)], view);
    expect([...sides.values()]).toEqual(["below", "below", "below"]);
  });
  it("a neighbour underneath moves the name to one side rather than losing it", () => {
    const sides = placeLabels([place("a", 120, 200), place("b", 120, 240)], view);
    expect(sides.get("a")).toBe("right"); expect(sides.get("b")).toBe("below");
  });
  it("too many in one spot, and some go without: no two names are ever on top of each other", () => {
    const heap = Array.from({ length: 9 }, (_, i) => place(`p${i}`, 200 + (i % 3) * 6, 300 + Math.floor(i / 3) * 6));
    const sides = placeLabels(heap, view);
    expect(kept(sides).length).toBeGreaterThan(0);
    // The contrast is the test: a version that decides nothing keeps all nine.
    expect(kept(sides).length).toBeLessThan(9);
  });
  it("a name is never behind somebody else's photo, not even by its first letter", () => {
    const sides = placeLabels([place("a", 200, 300, { weight: 5 }), place("b", 232, 330)], view);
    // Under "a" the name would run into b's ring at (232, 330).
    expect(sides.get("a")).not.toBe("below"); expect(sides.get("a")).not.toBeNull();
  });
  it("nor half off the edge", () => {
    expect(placeLabels([place("a", 30, 300)], view).get("a")).toBe("right");
    expect(placeLabels([place("a", 370, 300)], view).get("a")).toBe("left");
    expect(placeLabels([place("a", 200, 585)], view).get("a")).toBe("right");
  });
  it("a distance gives way to a name, and stays when it is in nobody's way", () => {
    const far = { key: "leg:1", w: 44, h: 16, ring: false, rank: 0, weight: 0 };
    expect(placeLabels([{ ...far, at: { x: 200, y: 140 } }, place("a", 200, 100)], view).get("leg:1")).toBeNull();
    expect(placeLabels([{ ...far, at: { x: 200, y: 340 } }, place("a", 200, 100)], view).get("leg:1")).not.toBeNull();
  });
  it("answers the same whatever order it is asked in, so nothing flickers", () => {
    const items = [place("a", 200, 300), place("b", 210, 306), place("c", 190, 312), place("d", 205, 290)];
    const once = placeLabels(items, view), again = placeLabels([...items].reverse(), view);
    for (const i of items) expect(again.get(i.key)).toBe(once.get(i.key));
  });
});
