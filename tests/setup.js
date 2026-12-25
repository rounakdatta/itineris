import "@testing-library/jest-dom/vitest";
import { vi, afterEach } from "vitest";
import { cleanup } from "@testing-library/svelte";

// Testing Library only auto-cleans when `afterEach` is a global; make it explicit
// so components from one test can never leak into the next.
afterEach(cleanup);

// MapLibre needs WebGL, which jsdom does not have. Components that import it
// get this stand-in; behaviour that depends on the real map is covered by the
// browser harness (scripts/e2e.mjs) instead.
vi.mock("maplibre-gl", () => {
  class Map {
    static instances = [];
    constructor(opts) { this.options = opts; this.handlers = {}; this.sources = {}; this.layers = []; this.styles = []; this.filters = {}; this.camera = []; this.removed = false; Map.instances.push(this); }
    getStyle() { return { sources: {} }; }
    on(ev, a, b) { const fn = b ?? a; (this.handlers[ev] ??= []).push(fn); if (ev === "load") queueMicrotask(() => fn()); return this; }
    fire(ev, e) { (this.handlers[ev] ?? []).forEach((f) => f(e)); }
    // A new style takes our sources and layers with it, as the real one does,
    // and announces itself later.
    setStyle(url, opts) { this.styles.push({ url, opts }); this.sources = {}; this.layers = []; queueMicrotask(() => this.fire("style.load")); }
    addControl() { return this; }
    addSource(id, src) { this.sources[id] = { data: src.data, setData: (d) => (this.sources[id].data = d) }; }
    getSource(id) { return this.sources[id]; }
    addLayer(l) { this.layers.push(l); }
    setFilter(id, f) { this.filters[id] = f; }
    flyTo(o) { this.camera.push(["flyTo", o]); }
    easeTo(o) { this.camera.push(["easeTo", o]); }
    fitBounds(b, o) { this.camera.push(["fitBounds", b, o]); }
    getZoom() { return 12; }
    getCanvas() { return { style: {} }; }
    remove() { this.removed = true; }
  }
  class NavigationControl {}
  class Marker {
    constructor(opts = {}) { this.el = opts.element ?? null; this.pos = null; this.handlers = {}; }
    setLngLat(p) { this.pos = Array.isArray(p) ? { lng: p[0], lat: p[1] } : p; if (this.el) this.el.at = this.pos; return this; }
    getLngLat() { return this.pos; }
    addTo(map) { if (this.el) map.options?.container?.append?.(this.el); return this; }
    remove() { this.el?.remove(); return this; }
    on(ev, fn) { (this.handlers[ev] ??= []).push(fn); return this; }
  }
  return { default: { Map, NavigationControl, Marker }, Map, NavigationControl, Marker };
});
vi.mock("maplibre-gl/dist/maplibre-gl.css", () => ({}));

// jsdom has no ResizeObserver, and Svelte's bind:clientWidth/clientHeight uses
// one. A no-op is the right shim rather than a fake that reports sizes: jsdom
// lays nothing out, so every measurement would be zero anyway, and code that
// measures its own frame should be tested for what it does when it cannot --
// which here is to fall back to the picture's orientation.
if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}
// jsdom has no window to scroll, and says so every time it is asked.
globalThis.scrollTo = () => {};
