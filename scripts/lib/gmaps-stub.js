// A stand-in for https://maps.googleapis.com/maps/api/js, handed to the browser
// by the suites in place of the real script (no key, no network, nothing to pay).
//
// The ground is a plain grid, but the geometry is real: Web Mercator, a camera
// that fits, pans, zooms and can be dragged, and overlays that ride on it. An
// earlier one laid the pins out in rows, which proved they could be tapped and
// nothing about where they stood. Here a pin is where its photo was taken,
// places crowd each other when the map is far away, and "the map went there" is
// something to measure. It proves our side of the contract, not Google's.
//
// window.__gmaps holds the map and every line and circle drawn on it.
function standIn() {
  const S = 256, world = (z) => S * 2 ** z;
  const lng = (p) => (typeof p.lng === "function" ? p.lng() : p.lng), lat = (p) => (typeof p.lat === "function" ? p.lat() : p.lat);
  const project = (p) => { const s = Math.sin((lat(p) * Math.PI) / 180); return { x: 0.5 + lng(p) / 360, y: 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI) }; };
  const unproject = ({ x, y }) => ({ lat: (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI, lng: (x - 0.5) * 360 });
  const drawn = (window.__gmaps = { map: null, lines: [], circles: [] });

  class LatLng { constructor(a, b) { this.a = a; this.b = b; } lat() { return this.a; } lng() { return this.b; } }
  class LatLngBounds { constructor(sw, ne) { this.sw = sw; this.ne = ne; } }

  class GMap {
    constructor(el, opts) {
      Object.assign(this, { el, opts: { ...opts }, zoom: opts.zoom, at: project(opts.center), heard: {}, overlays: new Set() });
      this.pane = document.createElement("div");
      this.pane.style.cssText = "position:absolute;left:50%;top:50%;width:0;height:0";
      // The colour asked for lies on a sheet of Google's own, under the tiles.
      this.ground = document.createElement("div");
      Object.assign(this.ground.style, { position: "absolute", inset: "0", pointerEvents: "none", backgroundColor: opts.backgroundColor, backgroundImage: "linear-gradient(#8883 1px, transparent 1px), linear-gradient(90deg, #8883 1px, transparent 1px)", backgroundSize: "64px 64px" });
      Object.assign(el.style, { overflow: "hidden", touchAction: "none" });
      if (getComputedStyle(el).position === "static") el.style.position = "relative";
      el.append(this.ground, this.pane);
      this.from = this.at;
      el.addEventListener("click", () => this.moved || this.fire("click", {}));
      el.addEventListener("pointerdown", (e) => { this.held = { x: e.clientX, y: e.clientY }; this.moved = false; });
      addEventListener("pointermove", (e) => {
        if (!this.held) return;
        const dx = e.clientX - this.held.x, dy = e.clientY - this.held.y;
        if (!this.moved && Math.hypot(dx, dy) < 6) return;
        if (!this.moved) { this.moved = true; this.fire("dragstart"); }
        this.held = { x: e.clientX, y: e.clientY };
        this.look({ x: this.at.x - dx / world(this.zoom), y: this.at.y - dy / world(this.zoom) });
      });
      addEventListener("pointerup", () => { this.held = null; });
      drawn.map = this;
      this.rest();
    }
    addListener(ev, fn) { (this.heard[ev] ??= []).push(fn); return { remove: () => { this.heard[ev] = this.heard[ev].filter((f) => f !== fn); } }; }
    fire(ev, e) { for (const f of this.heard[ev] ?? []) f(e); }
    rest() { clearTimeout(this.t); this.t = setTimeout(() => this.fire("idle"), 30); }
    // Google slides the pane under a pan and only asks overlays to draw again
    // when the zoom changes; one that waits for draw() to move would be wrong.
    look(at) {
      this.at = at;
      const w = world(this.zoom), x = (this.from.x - at.x) * w, y = (this.from.y - at.y) * w;
      this.pane.style.transform = `translate(${x}px, ${y}px)`;
      this.ground.style.backgroundPosition = `${x}px ${y}px`;
      this.rest();
    }
    place(at, zoom) {
      const zoomed = zoom !== this.zoom;
      this.zoom = zoom; this.from = at; this.look(at);
      for (const o of this.overlays) if (o.added) o.draw();
      if (zoomed) this.fire("zoom_changed");
    }
    panTo(p) { this.look(project(p)); }
    setCenter(p) { this.look(project(p)); }
    getCenter() { const c = unproject(this.at); return new LatLng(c.lat, c.lng); }
    getZoom() { return this.zoom; }
    setZoom(z) { this.place(this.at, Math.max(0, Math.min(21, z))); }
    // The background is the one thing Google takes when the map is made and never
    // again. This one used to take it, and hid a night map lying on a white sheet.
    setOptions({ backgroundColor, ...o }) { Object.assign(this.opts, o); }
    // Whole zoom levels, as a raster map does it.
    fitBounds(b, pad = 0) {
      const p = typeof pad === "number" ? { top: pad, right: pad, bottom: pad, left: pad } : { top: 0, right: 0, bottom: 0, left: 0, ...pad };
      const a = project(b.sw), c = project(b.ne), w = this.el.clientWidth - p.left - p.right, h = this.el.clientHeight - p.top - p.bottom;
      const room = Math.min(w / Math.max(1e-9, c.x - a.x), h / Math.max(1e-9, a.y - c.y));
      const z = Math.max(0, Math.min(21, Math.floor(Math.log2(Math.max(1, room) / S))));
      this.place({ x: (a.x + c.x) / 2 + (p.right - p.left) / 2 / world(z), y: (a.y + c.y) / 2 + (p.bottom - p.top) / 2 / world(z) }, z);
    }
  }

  class OverlayView {
    // Clicks only: a map can still be dragged by whatever stands on it.
    static preventMapHitsFrom(el) { el.addEventListener("click", (e) => e.stopPropagation()); }
    // Not at once: Google adds an overlay when its projection is ready.
    setMap(map) {
      const old = this.map; this.map = map;
      if (old && this.added) { this.added = false; old.overlays.delete(this); this.onRemove(); }
      if (map) setTimeout(() => { if (this.map !== map || this.added) return; map.overlays.add(this); this.added = true; this.onAdd(); this.draw(); }, 0);
    }
    getMap() { return this.map; }
    getPanes() { return { overlayMouseTarget: this.map.pane, overlayLayer: this.map.pane, floatPane: this.map.pane }; }
    getProjection() { const m = this.map, w = world(m.zoom); return { fromLatLngToDivPixel: (p) => { const q = project(p); return { x: (q.x - m.from.x) * w, y: (q.y - m.from.y) * w }; } }; }
  }

  // Recorded, so a test can ask what was drawn between which points, with which
  // symbols, and whether it was taken away again. Painting it is Google's job.
  const Shape = (list) => class { constructor(o) { this.o = { ...o }; this.map = o.map ?? null; list.push(this); } setMap(m) { this.map = m; } setOptions(o) { Object.assign(this.o, o); } setCenter(c) { this.o.center = c; } setRadius(r) { this.o.radius = r; } };
  const maps = { Map: GMap, OverlayView, LatLng, LatLngBounds, Polyline: Shape(drawn.lines), Circle: Shape(drawn.circles), SymbolPath: { CIRCLE: 0 }, importLibrary: async () => maps };
  window.google = { maps };
  window[new URL(document.currentScript.src).searchParams.get("callback")]?.();
}

export const GMAPS_STUB = `(${standIn})();`;

// Hands it over, and keeps everything else of Google's out of the suite.
export async function withGoogle(page) {
  const asked = [];
  await page.setRequestInterception(true);
  page.on("request", (r) => {
    const u = r.url();
    if (u.startsWith("https://maps.googleapis.com/maps/api/js")) { asked.push(u); return r.respond({ status: 200, contentType: "application/javascript", body: GMAPS_STUB }); }
    return /^https:\/\/[^/]*(googleapis|gstatic|google)\.com\//.test(u) ? r.abort() : r.continue();
  });
  return asked;
}
