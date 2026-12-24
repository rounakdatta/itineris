// The trip as a list you could read out: when it was, which stops it made and
// how far apart they were. Pure functions over the published moments, so the
// panel, the phone's sheet and the tests all agree on what happened.
import { dayKey } from "./data.js";
import { sayDay } from "../../server/facts.js";
export { dateSpan } from "../../server/facts.js";
import { hasCoords, isLoose, placeKey } from "../../server/place.js";
import { prettyDistance, stopOrder, walkKey } from "../../server/route.js";

// "Thu 2 July": a day as somebody would say it.
export const dayLabel = (key) => `${sayDay(key, { weekday: "short" })} ${sayDay(key, { day: "numeric", month: "long" })}`;

// One entry per VISIT: photos taken one after another at the same place are one
// stop, and coming back later is another, because that is what happened. A
// second visit wears the place's first number, the one on its pin.
//
// Photos that belong nowhere are not stops. They come back separately, for the
// end of the list, rather than cutting a visit in two wherever one was taken.
export function itineraryOf(moments, { route = false, walks = {} } = {}) {
  const order = route ? stopOrder(moments) : new Map();
  const visits = [], loose = [];
  for (const m of moments) {
    if (isLoose(m)) { loose.push(m); continue; }
    const key = placeKey(m);
    let v = visits[visits.length - 1];
    if (!v || v.key !== key) {
      v = { id: `${key}@${m.id}`, key, name: (m.place ?? "").trim(), n: order.get(key) ?? null, day: dayKey(m.t), at: m.t, moments: [], google: null, lat: null, lng: null, walk: "" };
      visits.push(v);
    }
    v.moments.push(m);
    if (!v.google && m.google?.placeId) v.google = m.google;
    if (v.lat === null && hasCoords(m)) { v.lat = m.lat; v.lng = m.lng; }
  }
  // How far it was from the stop before, when somebody measured the walk. An
  // unmeasured hop says nothing (see server/route.js).
  if (route) {
    let prev = null;
    for (const v of visits) {
      if (v.lat === null) continue;
      if (prev) v.walk = prettyDistance(walks?.[walkKey(prev, v)]?.m ?? NaN);
      prev = v;
    }
  }
  return { visits, loose };
}

// How many different places that is, which is what "11 stops" has to mean: a
// café gone back to twice is one place you could visit.
export const countPlaces = (visits) => new Set(visits.map((v) => v.key)).size;

// Where pressing play should begin, given what this device has already seen.
// `order` is the story's own order. Part way through means the first photo not
// seen yet; all or nothing means the beginning.
export function startingPoint(order, seen) {
  if (!order.length) return { state: "empty", id: null };
  const next = order.find((m) => !seen.has(m.id));
  if (!next) return { state: "done", id: order[0].id };
  const begun = order.some((m) => seen.has(m.id));
  return { state: begun ? "partway" : "fresh", id: begun ? next.id : order[0].id };
}
