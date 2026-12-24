import { describe, it, expect, vi } from "vitest";
import { THREAD, LAND, grounds, contrast, googleStyles, repaint, watchNight } from "../src/lib/mapstyle.js";

describe("the thread has to be visible on the maps that actually exist", () => {
  // It shipped white once: perfect on the dark style the harness drew, and a
  // contrast ratio of 1.1 -- nothing at all -- on the tiles production served.
  const FLOOR = 3.0;   // WCAG's floor for a graphical object
  it.each([["day", false], ["night", true]])("by %s it clears the floor on every ground it can cross", (name, night) => {
    for (const [what, ground] of Object.entries(grounds(night))) {
      const c = contrast(THREAD[name].ink, ground);
      expect(c, `${THREAD[name].ink} on ${what} is ${c.toFixed(2)}`).toBeGreaterThanOrEqual(FLOOR);
      const t = contrast(THREAD[name].track, ground);
      expect(t, `a recorded route on ${what} is ${t.toFixed(2)}`).toBeGreaterThanOrEqual(FLOOR);
    }
  });
  it("...and white, which is what shipped, does not", () => {
    expect(contrast("#ffffff", LAND.day)).toBeLessThan(1.3);
  });
  it("one amber could not have done both: the night's is lost on paper", () => {
    expect(contrast(THREAD.night.ink, LAND.day)).toBeLessThan(FLOOR);
  });
});

describe("the colours of the map", () => {
  it("Google's streets, parks, water and shop names are recoloured, never switched off", () => {
    for (const night of [false, true]) {
      const off = googleStyles(night).filter((s) => s.stylers.some((x) => x.visibility === "off")).map((s) => s.featureType);
      expect(off).toEqual(["administrative.land_parcel"]);
    }
    expect(JSON.stringify(googleStyles(true))).not.toBe(JSON.stringify(googleStyles(false)));
  });
  it("the open style keeps its layers, widths and zooms; only paint changes", () => {
    const style = { version: 8, sources: { c: {} }, layers: [
      { id: "background", type: "background", paint: { "background-color": "#000" } },
      { id: "water", type: "fill", minzoom: 3, paint: { "fill-color": "#111" } },
      { id: "road_mot_fill_noramp", type: "line", paint: { "line-color": "#222", "line-width": 4 } },
      { id: "place_town", type: "symbol", layout: { "text-field": "{name}" }, paint: { "text-color": "#333" } },
    ] };
    const out = repaint(style, false);
    expect(out.layers.map((l) => l.id)).toEqual(style.layers.map((l) => l.id));
    expect(out.layers[0].paint["background-color"]).toBe(LAND.day);
    expect(out.layers[1]).toMatchObject({ minzoom: 3 }); expect(out.layers[1].paint["fill-color"]).toBe(grounds(false).water);
    expect(out.layers[2].paint).toEqual({ "line-color": grounds(false).trunk, "line-width": 4 });
    expect(out.layers[3].layout).toEqual({ "text-field": "{name}" });
    expect(style.layers[1].paint["fill-color"]).toBe("#111");        // and what was handed in is left alone
  });
  it("night follows the device, and stops asking when told", () => {
    const q = { matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }, heard = vi.fn();
    const w = watchNight(heard, () => q);
    expect(w.night).toBe(true);
    q.addEventListener.mock.calls[0][1]({ matches: false }); expect(heard).toHaveBeenCalledWith(false);
    w.stop(); expect(q.removeEventListener).toHaveBeenCalled();
    expect(watchNight(heard, undefined).night).toBe(false);
  });
});
