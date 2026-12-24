import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import { pinLayer, placeLabels, placeNumbers } from "../src/lib/pins.js";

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
  it("the chosen place is named even in a heap, and nobody else's name lies on it", () => {
    // It used to be left to the stylesheet to show a chosen name that had been
    // given no room. It did, on top of the ones that had.
    const heap = Array.from({ length: 9 }, (_, i) => place(`p${i}`, 200 + (i % 3) * 9, 300 + Math.floor(i / 3) * 9));
    const boxOf = ({ at, w, h, rank }, side) => {
      const r = rank > 1 ? 28 : 23, x = side === "right" ? at.x + r + 5 : side === "left" ? at.x - r - 5 - w : at.x - w / 2, y = side === "below" ? at.y + r + 3 : side === "above" ? at.y - r - 3 - h : at.y - h / 2;
      return { left: x, right: x + w, top: y, bottom: y + h };
    };
    const lost = heap.map((i) => i.key).filter((k) => placeLabels(heap, view).get(k) === null);
    expect(lost.length).toBeGreaterThan(0);
    for (const key of lost) {
      const items = heap.map((i) => (i.key === key ? { ...i, rank: 2 } : i)), sides = placeLabels(items, view);
      expect(sides.get(key), key).not.toBeNull();
      const boxes = items.filter((i) => sides.get(i.key)).map((i) => boxOf(i, sides.get(i.key)));
      boxes.forEach((a, n) => { for (const b of boxes.slice(n + 1)) expect(a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top).toBe(false); });
    }
  });
  it("a name keeps clear of a neighbour's number, not only of its photo", () => {
    // "Little India" stood clear of the photo beside it and lost its L to the "10".
    const a = place("a", 200, 300), b = place("b", 134, 335);
    const [n] = placeNumbers([{ ...b, w: 23, h: 19, top: 390 }]).values();
    const walls = [place("c", 200, 345), place("d", 262, 300)].map((p) => ({ ...p, w: 0, h: 0 }));
    expect(placeLabels([a, ...walls], view).get("a")).toBe("left");
    expect(placeLabels([a, ...walls], view, [n]).get("a")).toBe("above");
    // Its own number is not in its way: the two are drawn as one thing.
    const [own] = placeNumbers([{ ...a, w: 19, h: 19, top: 399 }]).values();
    expect(placeLabels([a], view, [own]).get("a")).toBe("below");
  });
  it("answers the same whatever order it is asked in, so nothing flickers", () => {
    const items = [place("a", 200, 300), place("b", 210, 306), place("c", 190, 312), place("d", 205, 290)];
    const once = placeLabels(items, view), again = placeLabels([...items].reverse(), view);
    for (const i of items) expect(again.get(i.key)).toBe(once.get(i.key));
  });
});

describe("numbering the stops", () => {
  // Stop 1 lies on stop 2, which lies on stop 3: a trip is read forwards.
  const stop = (n, x, y, over = {}) => ({ key: `s${n}`, at: { x, y }, w: n > 9 ? 23 : 19, h: 19, rank: 1, top: 400 - n, ...over });
  const where = (...stops) => Object.fromEntries([...placeNumbers(stops)].map(([k, spot]) => [k, spot?.side ?? null]));

  it("with room, every number is on the right", () => {
    expect(where(stop(1, 100, 100), stop(2, 200, 100), stop(3, 100, 260))).toEqual({ s1: "right", s2: "right", s3: "right" });
  });
  it("one a photo would cut in half stands on the left instead", () => {
    // Up and to the right of it, which is the way to the previous stop on half
    // of all walks. The "8" on a real trip was a pair of feet.
    expect(where(stop(7, 128, 76), stop(8, 100, 120))).toEqual({ s7: "right", s8: "left" });
  });
  it("and one that would be cut on both sides is not drawn, rather than half drawn", () => {
    expect(where(stop(1, 100, 100), stop(2, 103, 104))).toEqual({ s1: "right", s2: null });
  });
  it("only what lies on top is in the way: the photo underneath gives up its corner", () => {
    expect(where(stop(7, 100, 120), stop(8, 128, 76)).s7).toBe("right");
  });
  it("a number is not put under another number", () => {
    // Clear of the photo on top of it, and still behind that photo's "1".
    expect(where(stop(1, 100, 100), stop(2, 110, 84)).s2).toBe("left");
    expect(where(stop(1, 100, 100, { w: 0, h: 0 }), stop(2, 110, 84)).s2).toBe("right");
  });
  it("the chosen stop comes to the top of the pile, and its number with it", () => {
    const heap = [stop(1, 100, 100), stop(2, 103, 104)];
    expect(where(heap[0], { ...heap[1], rank: 2, top: 1000 }).s2).toBe("right");
  });
  it("answers the same whatever order it is asked in", () => {
    const heap = Array.from({ length: 8 }, (_, i) => stop(i + 1, 200 + (i % 3) * 21, 300 + Math.floor(i / 3) * 17));
    expect(where(...[...heap].reverse())).toEqual(where(...heap));
  });
});

describe("pressing a pin", () => {
  const open = vi.fn();
  const pin = () => {
    open.mockClear(); document.body.innerHTML = "<div></div>";
    const container = document.body.firstChild;
    const pins = pinLayer({ container, open, mount: (el) => { container.append(el); return { remove: () => el.remove(), raise() {} }; } });
    const m = { id: "m1", media: { thumb: "/t.webp" } };
    pins.show([{ key: "a", name: "Lau Pa Sat", lat: 1, lng: 2, first: m, moments: [m] }], { order: null, seen: () => false });
    return container.querySelector(".ring");
  };
  const at = (type, el, x, y, detail = 1) => el.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, detail }));

  it("opens its story, by hand or by keyboard", () => {
    const ring = pin();
    at("pointerdown", ring, 100, 100); at("click", ring, 102, 101);
    expect(open).toHaveBeenCalledWith("m1");
    ring.click();   // Enter: no detail, and no place on the screen
    expect(open).toHaveBeenCalledTimes(2);
  });
  it("but dragging the map by it does not", () => {
    const ring = pin();
    // The pin moves with the map, so the button comes up on the pin it went down on.
    at("pointerdown", ring, 100, 100); at("click", ring, 160, 130);
    expect(open).not.toHaveBeenCalled();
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
  function stand(groups, { order = null } = {}) {
    const container = document.body.appendChild(document.createElement("div"));
    container.getBoundingClientRect = () => ({ left: 0, top: 0, right: 400, bottom: 600 });
    const opened = [];
    const layer = pinLayer({ container, open: (id) => opened.push(id), mount(el) {
      const i = +el.dataset.place.slice(1), x = 200 + (i % 3) * 6, y = 300 + Math.floor(i / 3) * 6;
      el.querySelector(".ring").getBoundingClientRect = () => ({ left: x - 23, top: y - 23, width: 46, height: 46 });
      Object.defineProperties(el.querySelector(".label"), { offsetWidth: { value: 110 }, offsetHeight: { value: 20 } });
      Object.defineProperties(el.querySelector(".n"), { offsetWidth: { value: 19 }, offsetHeight: { value: 19 } });
      container.append(el);
      return { raise() {}, remove: () => el.remove() };
    } });
    layer.show(groups, { order, seen: () => false });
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
  it("a stop's number moves out from under the photo on top of it, on the page too", async () => {
    // Places 0, 1 and 2 stand six pixels apart; 0 is the first stop, and on top.
    const { container, layer } = stand(heap.slice(0, 2), { order: new Map([["p0", 1], ["p1", 2]]) }); await frames();
    const n = (key) => container.querySelector(`[data-place="${key}"] .n`);
    expect([n("p0").textContent, n("p0").dataset.side]).toEqual(["1", "right"]);
    expect([n("p1").textContent, n("p1").dataset.side]).toEqual(["2", "none"]);
    expect(container.dataset.numbers).toBe("1/2");
    layer.mark("p1", null); await frames();          // chosen: it comes to the top
    expect(n("p1").dataset.side).toBe("right");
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
