// The map on the sign-in page: a drawing of one part of one city, answering to
// the same names as the two real ones.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { drawnEngine, frameOf, hold } from "../src/lib/engines/drawn.js";

const view = { w: 400, h: 600 };
// Where a point of the sheet is on the screen.
const seen = (c, p) => ({ x: (p.x - c.x) * c.k + view.w / 2, y: (p.y - c.y) * c.k + view.h / 2 });

describe("its camera", () => {
  const sheet = { w: 1000, h: 800 };
  const edges = (c) => [seen(c, { x: 0, y: 0 }), seen(c, { x: sheet.w, y: sheet.h })];
  it("never shows past the edge of the drawing, because there is nothing there", () => {
    for (const to of [{ x: -500, y: 5000, k: 2 }, { x: 5000, y: -5, k: 1.2 }, { x: 500, y: 400, k: 0.01 }]) {
      const [a, b] = edges(hold(to, sheet, view));
      expect(a.x).toBeLessThanOrEqual(1e-6); expect(a.y).toBeLessThanOrEqual(1e-6);
      expect(b.x).toBeGreaterThanOrEqual(view.w - 1e-6); expect(b.y).toBeGreaterThanOrEqual(view.h - 1e-6);
    }
  });
  it("goes exactly where it is sent when that is allowed", () => {
    expect(hold({ x: 400, y: 420, k: 2 }, sheet, view)).toEqual({ x: 400, y: 420, k: 2 });
  });
  it("frames a trip inside what the controls leave free, and as large as that allows", () => {
    const p = { top: 100, right: 20, bottom: 200, left: 60 }, a = { x: 100, y: 100 }, b = { x: 300, y: 260 };
    const c = frameOf(a, b, p, view), tl = seen(c, a), br = seen(c, b);
    expect(tl.x).toBeCloseTo(p.left); expect(br.x).toBeCloseTo(view.w - p.right);           // width is what runs out first
    expect(tl.y).toBeGreaterThanOrEqual(p.top); expect(br.y).toBeLessThanOrEqual(view.h - p.bottom);
    expect((tl.y + br.y) / 2).toBeCloseTo((p.top + view.h - p.bottom) / 2);                 // and it sits in the middle of the rest
  });
});

describe("the drawing", () => {
  const sheet = { w: 1000, h: 1000, west: 12, north: 42, kx: 10_000, ky: 10_000, minor: "M0 0L1 1", names: [["Trastevere", 41.95, 12.05, 0, 3]] };
  let container;
  beforeEach(() => {
    container = document.body.appendChild(document.createElement("div"));
    Object.defineProperties(container, { clientWidth: { value: view.w }, clientHeight: { value: view.h } });
    vi.stubGlobal("matchMedia", () => ({ matches: true }));                                  // no gliding: arrive at once
    return () => { container.remove(); vi.unstubAllGlobals(); };
  });
  const make = (o = {}) => drawnEngine({ container, config: { sheet }, night: false, ...o });
  const spot = { lat: 41.95, lng: 12.05 };                                                   // the middle of the sheet

  it("what stands on it stays on its street when the camera moves", async () => {
    const engine = await make(), pin = document.createElement("div");
    const stand = engine.mount(pin, spot, 3);
    const at = () => pin.style.translate.split(" ").map(parseFloat);
    expect(at()).toEqual([200, 300]); expect(pin.style.zIndex).toBe("3");
    engine.fit([12.02, 41.94, 12.06, 41.98], { top: 0, right: 0, bottom: 0, left: 0 });
    expect(at()).not.toEqual([200, 300]);
    expect(at()).toEqual(Object.values(engine.pixel(spot)).map((v) => +v.toFixed(1)));
    engine.goTo(spot, { lift: 50 });
    expect(at()[0]).toBeCloseTo(200, 0); expect(at()[1]).toBeCloseTo(350, 0);                // lifted clear of what covers the top
    stand.moveTo({ lat: 41.96, lng: 12.05 }); expect(at()[1]).toBeLessThan(350);
    stand.remove(); expect(pin.isConnected).toBe(false);
  });
  it("draws the walk as dots over a rim, and takes it off again", async () => {
    const engine = await make(), path = [[12.02, 41.98], [12.05, 41.95]];
    engine.lines([{ path }], [{ geometry: path }]);
    const drawn = () => [...container.querySelectorAll("[stroke-dasharray]")];
    expect(drawn()).toHaveLength(2); expect(drawn()[0].getAttribute("d")).toBe("M200.0 200.0L500.0 500.0");
    expect(container.querySelectorAll("path[vector-effect]")).toHaveLength(3);
    engine.lines([], []);
    expect(drawn()).toHaveLength(0);
  });
  it("letters a street only from close enough to read it", async () => {
    const engine = await make(), name = container.querySelector("text");
    expect(name.textContent).toBe("Trastevere"); expect(name.style.display).toBe("none");
    engine.zoomBy(3); expect(name.style.display).toBe("");
  });
  it("wears the night, says when it is bare ground that was pressed, and leaves nothing behind", async () => {
    const onBare = vi.fn(), engine = await make({ onBare });
    const day = container.style.background;
    engine.setNight(true); expect(container.style.background).not.toBe(day);
    container.querySelector("svg").dispatchEvent(new MouseEvent("click")); expect(onBare).toHaveBeenCalledTimes(1);
    engine.mount(document.createElement("div"), spot);
    engine.destroy(); expect(container.children).toHaveLength(0);
  });
});
