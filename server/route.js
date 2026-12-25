// The walk between places: a dotted thread from one stop to the next, with how
// far it actually was.
//
// "How far" means the WALK, not the gap. The first version of this drew a
// straight line and labelled it with the distance between the two points,
// which is displacement, not distance -- on a street grid the real walk is
// routinely a third longer, and a number that is confidently wrong is worse
// than no number. Walking routes are fetched once, server-side, and published
// with the gallery (see server/walk.js); this module is the geometry both map
// engines share.
//
// Until a leg has been routed it still draws -- the sequence is worth showing
// -- as a straight thread with NO distance on it. An unrouted leg says
// nothing rather than something untrue.

import { hasCoords, placeKey } from "./place.js";

const R = 6371008.8;   // mean Earth radius, metres
const rad = (d) => (d * Math.PI) / 180;

// Great-circle distance in metres. Haversine rather than equirectangular
// because a trip can cross a lot of latitude and being wrong about a flight is
// as bad as being wrong about a walk.
export function metresBetween(a, b) {
  if (!a || !b) return 0;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

// "0.4 km" -- kilometres to one decimal, which is how people say a walk. Metres
// only under 100, where "0.1 km" would be both uglier and less precise, and
// whole kilometres over ten, where the decimal is noise.
export function prettyDistance(metres) {
  const m = Number(metres);
  if (!Number.isFinite(m) || m < 0) return "";
  if (m < 100) return `${Math.round(m / 10) * 10} m`;
  const km = m / 1000;
  return km < 10 ? `${km.toFixed(1)} km` : `${Math.round(km)} km`;
}

// The stops in the order they were visited, one entry per place, consecutive
// repeats collapsed -- going A, B, A is three stops and two legs, because that
// is what happened.
export function stopsOf(moments) {
  const placed = moments.filter(hasCoords).slice().sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : 0));
  const stops = [];
  for (const m of placed) {
    const key = placeKey(m);
    const last = stops[stops.length - 1];
    if (last && last.key === key) continue;
    stops.push({ key, lat: m.lat, lng: m.lng, name: (m.place ?? "").trim(), at: m.t });
  }
  return stops;
}

// The cache key for one hop. Five decimals is about a metre -- close enough
// that two photos at the same doorway share a lookup, far enough that two ends
// of a street do not.
const round5 = (n) => Math.round(n * 1e5) / 1e5;
export const walkKey = (from, to) => `${round5(from.lat)},${round5(from.lng)}>${round5(to.lat)},${round5(to.lng)}`;

// Google's encoded polyline, back into coordinates. Published encoded because
// a routed walk is a hundred points and a gallery is a dozen walks: the string
// is a tenth of the size, and the decoder is twenty lines.
export function decodePolyline(encoded) {
  const out = [];
  if (typeof encoded !== "string" || !encoded) return out;
  let i = 0, lat = 0, lng = 0;
  while (i < encoded.length) {
    for (const axis of [0, 1]) {
      let result = 0, shift = 0, b;
      do {
        b = encoded.charCodeAt(i++) - 63;
        if (Number.isNaN(b)) return out;
        result |= (b & 0x1f) << shift;
        shift += 5;
      } while (b >= 0x20);
      const d = result & 1 ? ~(result >> 1) : result >> 1;
      if (axis === 0) lat += d; else lng += d;
    }
    out.push([lng / 1e5, lat / 1e5]);
  }
  return out;
}

// The places in the order they were first reached, numbered from one.
//
// A place visited twice keeps its FIRST number: the pin is one pin, and "this
// was the third stop" is a thing you can say about a place, while "this was
// the third and the seventh" is not something anybody wants on a badge. The
// thread still shows the return trip.
//
// Computed over whatever is currently shown, so narrowing the selection
// renumbers the stops to match the threads that remain.
export function stopOrder(moments) {
  const order = new Map();
  const placed = moments.filter(hasCoords).slice().sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : 0));
  for (const m of placed) {
    const key = placeKey(m);
    if (!order.has(key)) order.set(key, order.size + 1);
  }
  return order;
}

// A leg per hop. Zero-length hops are dropped: two places that resolve to the
// same spot would draw a dot on a dot and label it "0 m".
//
// `walks` is what the server managed to route, keyed by walkKey. A leg with a
// walk follows the streets and says how far that was; a leg without one is a
// straight thread and says nothing.
export function legsOf(moments, walks = {}) {
  const stops = stopsOf(moments);
  const legs = [];
  for (let i = 1; i < stops.length; i++) {
    const from = stops[i - 1], to = stops[i];
    if (!(metresBetween(from, to) > 1)) continue;
    const walk = walks?.[walkKey(from, to)] ?? null;
    const path = walk?.p ? decodePolyline(walk.p) : null;
    const routed = !!(walk && Number.isFinite(walk.m) && path && path.length > 1);
    legs.push({
      id: `${from.key}→${to.key}#${i}`,
      from, to,
      routed,
      metres: routed ? walk.m : metresBetween(from, to),
      // Only a routed leg carries a number. Displacement labelled as distance
      // is the thing this replaced.
      label: routed ? prettyDistance(walk.m) : "",
      path: routed ? path : [[from.lng, from.lat], [to.lng, to.lat]],
      mid: routed ? midOf(path) : { lat: (from.lat + to.lat) / 2, lng: (from.lng + to.lng) / 2 },
    });
  }
  return legs;
}

// A point some share of the way ALONG the path, by distance walked. Halfway is
// where a leg's distance is written, which is not the middle of the straight
// line: on a dog-leg route that lands in a block the walk never went near.
export function pointAlong(path, share) {
  if (!path?.length) return { lat: 0, lng: 0 };
  const seg = [];
  let total = 0;
  for (let i = 1; i < path.length; i++) {
    const d = metresBetween({ lat: path[i - 1][1], lng: path[i - 1][0] }, { lat: path[i][1], lng: path[i][0] });
    seg.push(d); total += d;
  }
  const want = total * Math.min(1, Math.max(0, share));
  let run = 0;
  for (let i = 0; i < seg.length; i++) {
    if (run + seg[i] >= want) {
      const f = seg[i] > 0 ? (want - run) / seg[i] : 0;
      const a = path[i], b = path[i + 1];
      return { lat: a[1] + (b[1] - a[1]) * f, lng: a[0] + (b[0] - a[0]) * f };
    }
    run += seg[i];
  }
  const last = path[path.length - 1];
  return { lat: last[1], lng: last[0] };
}
export const midOf = (path) => pointAlong(path, 0.5);
