// The map that needs no key and can be kept for offline: Carto's open streets,
// repainted in the same colours. Answers to the same names as google.js.
import { cartoStyle, repaint, THREAD } from "../mapstyle.js";

const EMPTY = { type: "FeatureCollection", features: [] };
const line = (id, coordinates) => ({ type: "Feature", id, properties: {}, geometry: { type: "LineString", coordinates } });
// How sure the browser is, as a shape: a circle of that many metres.
const around = ({ lat, lng }, m) => Array.from({ length: 49 }, (_, i) => {
  const a = (i / 48) * 2 * Math.PI;
  return [lng + (m * Math.cos(a)) / (111320 * Math.cos((lat * Math.PI) / 180)), lat + (m * Math.sin(a)) / 110540];
});

export async function maplibreEngine({ container, night, onBare, onIdle, onBusy }) {
  // MapLibre is ~1 MB; it is loaded here, not at startup, so the itinerary, the
  // strip and the stories render while it is still on its way over a slow link.
  const [{ default: gl }] = await Promise.all([import("maplibre-gl"), import("maplibre-gl/dist/maplibre-gl.css")]);
  // Never a particular city: a gallery with no locations must not look like one.
  // No turning or tilting: two fingers do it by accident, and there is no
  // compass here to undo it with.
  const map = new gl.Map({ container, center: [20, 15], zoom: 1.2, attributionControl: { compact: false }, dragRotate: false, touchPitch: false });
  map.touchZoomRotate?.disableRotation();

  const data = { legs: EMPTY, tracks: EMPTY, me: EMPTY };
  const push = (id) => map.getSource(id)?.setData(data[id]);
  // Everything we draw sits in the style, so a new style (day to night) has to
  // be dressed again from what we last knew.
  function dress() {
    const c = night ? THREAD.night : THREAD.day;
    for (const id of Object.keys(data)) if (!map.getSource(id)) map.addSource(id, { type: "geojson", data: data[id] });
    const round = { "line-cap": "round", "line-join": "round" };
    map.addLayer({ id: "me-accuracy", type: "fill", source: "me", paint: { "fill-color": "#2f7bff", "fill-opacity": 0.14 } });
    map.addLayer({ id: "tracks-line", type: "line", source: "tracks", layout: round, paint: { "line-color": c.track, "line-width": 3.5, "line-opacity": 0.8 } });
    // A dash length is a multiple of the LINE WIDTH, so the rim needs its own
    // dash to put its gaps in the same place as the dots it goes round.
    const W = 3.4, RIM = 5.4, GAP = 10;
    map.addLayer({ id: "legs-rim", type: "line", source: "legs", layout: round, paint: { "line-color": c.rim, "line-opacity": 0.9, "line-width": RIM, "line-dasharray": [0, GAP / RIM] } });
    map.addLayer({ id: "legs-line", type: "line", source: "legs", layout: round, paint: { "line-color": c.ink, "line-width": W, "line-dasharray": [0, GAP / W] } });
  }
  map.on("style.load", dress);
  map.on("click", onBare);
  map.on("idle", onIdle);
  map.on("movestart", onBusy);
  map.on("dataloading", onBusy);
  const wear = () => { const at = night; map.setStyle(cartoStyle(at), { diff: false, transformStyle: (_, next) => repaint(next, at) }); };
  wear();

  let fitted = false;
  return {
    mount(el, at, z = 0) {
      el.style.zIndex = z;
      const m = new gl.Marker({ element: el, anchor: "center" }).setLngLat([at.lng, at.lat]).addTo(map);
      return { remove: () => m.remove(), raise: (v) => { el.style.zIndex = v; }, moveTo: (to) => m.setLngLat([to.lng, to.lat]) };
    },
    lines(legs, tracks) {
      data.legs = { ...EMPTY, features: legs.map((l) => line(l.id, l.path)) };
      data.tracks = { ...EMPTY, features: tracks.map((t) => line(t.id, t.geometry)) };
      push("legs"); push("tracks");
    },
    accuracy(at, metres) {
      data.me = at ? { ...EMPTY, features: [{ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [around(at, metres)] } }] } : EMPTY;
      push("me");
    },
    fit(box, padding) {
      // The first one is where the page starts, not a journey from space.
      map.fitBounds([[box[0], box[1]], [box[2], box[3]]], { padding, duration: fitted ? 900 : 0 });
      fitted = true;
    },
    goTo: (at, { zoom = 15, lift = 0 } = {}) => map.flyTo({ center: [at.lng, at.lat], zoom: Math.max(map.getZoom(), zoom - 0.5), offset: [0, lift], speed: 0.9, curve: 1.4, essential: true }),
    zoomBy: (d) => map.easeTo({ zoom: map.getZoom() + d, duration: 250 }),
    setNight(n) { night = n; wear(); },
    destroy: () => map.remove(),
  };
}
