import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { pinLayer, placeLabels } from "../src/lib/pins.js";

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

describe("what a pin looks like", () => {
  // Both apps wear pins.css beside a stylesheet of their own. The creator's had
  // a `.chip` too, with `max-width: 100%`, and a pin is a point: every place on
  // the sign-in page's map was named in four pixels. jsdom lays nothing out, so
  // no test of the pins could have noticed.
  const classes = (selector) => [...selector.matchAll(/\.([a-z][\w-]*)/gi)].map((m) => m[1]);
  const selectors = (file) => readFileSync(file, "utf8").replace(/\/\*[^]*?\*\//g, "").match(/[^{}]+(?=\{)/g).filter((s) => !s.trim().startsWith("@")).flatMap((s) => s.split(",")).map((s) => s.trim());
  const pins = new Set(selectors("src/pins.css").flatMap(classes));
  it.each(["admin/admin.css", "src/app.css", "src/theme.css"])("%s has no say in it", (file) => {
    const meddling = selectors(file).filter((s) => { const last = classes(s.split(/[\s>+~]+/).pop()); return last.length && last.every((c) => pins.has(c)); });
    expect(meddling).toEqual([]);
  });
});

describe("the pins, on a map that says where they are", () => {
  // jsdom lays nothing out, so each one is told its spot and its name's size.
  const frames = () => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(ok, 0))));
  const heap = Array.from({ length: 9 }, (_, i) => ({ key: `p${i}`, name: `Place ${i}`, lat: 1, lng: 2, moments: [{ id: `m${i}` }], first: { id: `m${i}`, media: { src: "media/a.webp" } } }));
  function stand(groups) {
    const container = document.body.appendChild(document.createElement("div"));
    container.getBoundingClientRect = () => ({ left: 0, top: 0, right: 400, bottom: 600 });
    const opened = [];
    const layer = pinLayer({ container, open: (id) => opened.push(id), mount(el) {
      const i = +el.dataset.place.slice(1), x = 200 + (i % 3) * 6, y = 300 + Math.floor(i / 3) * 6;
      el.querySelector(".ring").getBoundingClientRect = () => ({ left: x - 23, top: y - 23, width: 46, height: 46 });
      Object.defineProperties(el.querySelector(".label"), { offsetWidth: { value: 110 }, offsetHeight: { value: 20 } });
      container.append(el);
      return { raise() {}, remove: () => el.remove() };
    } });
    layer.show(groups, { seen: () => false });
    return { container, layer, opened, label: (key) => container.querySelector(`[data-place="${key}"] .label`) };
  }
  it("the one somebody has chosen is always named, however crowded it is there", async () => {
    // Its name used to stay hidden behind a neighbour's: the map flew to a
    // photo and did not say which place it had flown to.
    const { container, layer, label } = stand(heap); await frames();
    const lost = heap.map((g) => g.key).filter((k) => label(k).classList.contains("crowded"));
    expect(lost.length).toBeGreaterThan(0);                      // or there is nothing to win back
    for (const key of lost) {
      layer.mark(key, null); await frames();
      expect(label(key)).not.toHaveClass("crowded");
    }
    layer.mark(null, lost[0]); await frames();                   // pointed at from the itinerary counts too
    expect(label(lost[0])).not.toHaveClass("crowded");
    expect(container.dataset.labels).toMatch(/^\d\/9$/);
    layer.clear(); container.remove();
  });
  it("is one stop for a keyboard and one thing to hear, stars included", () => {
    const { container, layer } = stand([{ ...heap[0], google: { rating: 4.42 } }]);
    const [ring, label] = container.querySelectorAll("button");
    expect(ring).toHaveAccessibleName("Open story: Place 0, 4.4 stars on Google");
    expect(ring.tabIndex).toBe(0); expect(label.tabIndex).toBe(-1); expect(label).toHaveAttribute("aria-hidden", "true");
    expect(label).toHaveTextContent("Place 04.4★");
    layer.clear(); container.remove();
  });
});
