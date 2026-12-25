// Google's streets and shop names, drawn in our colours. One of the two engines
// TripMap can drive; the other is maplibre.js and answers to the same names.
import { loadGoogleMaps, onAuthFailure, watchMapErrors } from "../gmaps.js";
import { googleStyles, THREAD } from "../mapstyle.js";

// Where the map has to look for `at` to land `lift` px below its middle.
export function lifted(at, zoom, lift) {
  if (!lift) return { lat: at.lat, lng: at.lng };
  const size = 256 * 2 ** zoom, s = Math.sin((at.lat * Math.PI) / 180);
  const y = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * size - lift;
  const n = Math.PI * (1 - (2 * y) / size);
  return { lat: (Math.atan(Math.sinh(n)) * 180) / Math.PI, lng: at.lng };
}

export async function googleEngine({ container, config, night, onBare, onIdle, onBusy, onFail }) {
  // Billing off, key restricted to another site, API not enabled: Google says
  // so once in the console and leaves a grey overlay. We would rather draw MapLibre.
  const unwatch = watchMapErrors(onFail);
  let g, map;
  try {
    g = await loadGoogleMaps({ key: config.googleMapsApiKey });
    const { Map: GMap } = await g.importLibrary("maps");
    map = new GMap(container, {
      // A neutral start; the first fit takes it to the photos.
      center: { lat: 15, lng: 20 }, zoom: 2,
      // Our colours are inline styles, which only a raster map without a cloud
      // map id accepts. A deployment that sets one is asking for its own look.
      ...(config.googleMapsMapId ? { mapId: config.googleMapsMapId } : { renderingType: "RASTER", styles: googleStyles(night) }),
      // Google takes this once, and a device can go dark with the page open. So its
      // sheet is glass: what shows until the tiles are in is the page's own colour.
      backgroundColor: "transparent",
      disableDefaultUI: true,
      gestureHandling: "greedy",
      clickableIcons: true,      // Google's own place labels stay tappable: that IS the point of Google Maps
      keyboardShortcuts: false,
    });
  } catch (e) { unwatch(); throw e; }
  onAuthFailure(() => onFail(new Error("Google Maps refused this API key")));
  // A tap on one of Google's own places (e.placeId) opens Google's card, so
  // that one is not ours to answer.
  map.addListener("click", (e) => { if (!e?.placeId) onBare(); });
  map.addListener("idle", onIdle);
  map.addListener("dragstart", onBusy);
  map.addListener("zoom_changed", onBusy);

  // An element standing on a coordinate. OverlayView rather than
  // AdvancedMarkerElement, which insists on a map id, and a map id refuses styles.
  class Standing extends g.OverlayView {
    constructor(el, at, z) { super(); this.el = el; this.at = at; el.style.position = "absolute"; el.style.zIndex = z; this.setMap(map); }
    onAdd() { this.getPanes().overlayMouseTarget.append(this.el); g.OverlayView.preventMapHitsFrom?.(this.el); }
    draw() {
      const p = this.getProjection()?.fromLatLngToDivPixel(new g.LatLng(this.at.lat, this.at.lng));
      if (p) { this.el.style.left = `${Math.round(p.x)}px`; this.el.style.top = `${Math.round(p.y)}px`; }
    }
    onRemove() { this.el.remove(); }
  }
  function mount(el, at, z = 0) {
    const s = new Standing(el, at, z);
    return { remove: () => s.setMap(null), raise: (v) => { el.style.zIndex = v; }, moveTo: (to) => { s.at = to; s.draw(); } };
  }

  // Lines, kept by id so a changed selection only touches what changed.
  const drawn = new Map();
  const latLng = ([lng, lat]) => ({ lat, lng });
  const dots = () => {
    const c = night ? THREAD.night : THREAD.day;
    // A dotted polyline in the Maps API is an invisible line wearing repeated
    // symbols; there is no dash array.
    return [{ icon: { path: g.SymbolPath.CIRCLE, scale: 2.2, fillColor: c.ink, fillOpacity: 1, strokeColor: c.rim, strokeOpacity: 0.9, strokeWeight: 1.1 }, offset: "0", repeat: "10px" }];
  };
  const solid = () => ({ strokeColor: night ? THREAD.night.track : THREAD.day.track, strokeOpacity: 0.8, strokeWeight: 3.5 });
  function lines(legs, tracks) {
    const want = new Set([...legs.map((l) => l.id), ...tracks.map((t) => t.id)]);
    for (const [id, l] of drawn) if (!want.has(id)) { l.line.setMap(null); drawn.delete(id); }
    for (const l of legs) if (!drawn.has(l.id)) drawn.set(l.id, { leg: true, line: new g.Polyline({ path: l.path.map(latLng), strokeOpacity: 0, icons: dots(), clickable: false, zIndex: 0, map }) });
    for (const t of tracks) if (!drawn.has(t.id)) drawn.set(t.id, { line: new g.Polyline({ path: t.geometry.map(latLng), ...solid(), clickable: false, zIndex: 0, map }) });
  }

  let me = null;
  function accuracy(at, metres) {
    if (!at) { me?.setMap(null); me = null; return; }
    me ??= new g.Circle({ map, center: at, radius: metres, strokeWeight: 0, fillColor: "#2f7bff", fillOpacity: 0.14, clickable: false });
    me.setCenter(at); me.setRadius(metres);
  }

  return {
    mount, lines, accuracy,
    fit: (box, padding) => map.fitBounds(new g.LatLngBounds({ lat: box[1], lng: box[0] }, { lat: box[3], lng: box[2] }), padding),
    goTo(at, { zoom = 15, lift = 0 } = {}) {
      const z = Math.max(map.getZoom(), zoom);
      map.panTo(lifted(at, z, lift));
      if (map.getZoom() < z) map.setZoom(z);
    },
    zoomBy: (d) => map.setZoom(map.getZoom() + d),
    setNight(n) {
      night = n;
      if (!config.googleMapsMapId) map.setOptions({ styles: googleStyles(n) });
      for (const l of drawn.values()) l.line.setOptions(l.leg ? { icons: dots() } : solid());
    },
    destroy() { unwatch(); accuracy(null); for (const l of drawn.values()) l.line.setMap(null); drawn.clear(); },
  };
}
