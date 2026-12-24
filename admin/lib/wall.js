// The order photos stand in on the wall, which is also the order the editor
// steps through them: newest day first, because what you just took is what you
// came to work on, and inside a day the way it happened.
import { dayKey } from "./api.js";
import { placesIn } from "./suggest.js";

export const byTime = (a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : a.id < b.id ? -1 : 1);

export function daysOf(moments) {
  const days = new Map();
  for (const m of [...moments].sort(byTime)) {
    const key = dayKey(m.t);
    if (!days.has(key)) days.set(key, []);
    days.get(key).push(m);
  }
  return [...days].sort(([a], [b]) => (a < b ? 1 : -1)).map(([key, items]) => ({ key, items, places: placesIn(items) }));
}
export const wallOrder = (moments) => daysOf(moments).flatMap((d) => d.items);

// Everything between two photos, both ends included: a shift-click.
export function between(order, a, b) {
  const i = order.findIndex((m) => m.id === a), j = order.findIndex((m) => m.id === b);
  if (i < 0 || j < 0) return [b];
  return order.slice(Math.min(i, j), Math.max(i, j) + 1).map((m) => m.id);
}

// The photos on the map taken just before this one and just after: nearly
// always where it was taken too. Further off than a long weekend it is another
// trip, and no guess is better than the wrong city.
const SAME_TRIP = 3 * 864e5;
export function around(moments, m) {
  const near = moments.filter((x) => x.id !== m.id && Number.isFinite(x.lat) && Number.isFinite(x.lng) && Math.abs(Date.parse(x.t) - Date.parse(m.t)) <= SAME_TRIP).sort(byTime);
  return { prev: near.filter((x) => byTime(x, m) < 0).at(-1) ?? null, next: near.find((x) => byTime(x, m) > 0) ?? null };
}

// Width over height, for a photo that has said. Three by four until it does.
export const shapeOf = (media) => (media?.w > 0 && media?.h > 0 ? media.w / media.h : 0.75);

// A few photos from every part of a trip, in `rows` rows that each fill the
// width: whole, in order, about `wide` times as wide as they are high. Too few
// to fill a row leave the rest of it empty (`gap`) rather than growing huge.
const across = (list) => list.reduce((s, m) => s + shapeOf(m.media), 0);
export function contactSheet(photos, { rows = 2, wide = 4.4 } = {}) {
  if (!photos.length) return [];
  const evenly = (n) => Array.from({ length: n }, (_, i) => photos[Math.floor((i * photos.length) / n)]);
  // As many as it takes, measured on the ones picked: the average shape of a
  // whole trip says nothing about which nine of it these turn out to be.
  let n = 1;
  while (n < photos.length && across(evenly(n)) < rows * wide) n += 1;
  const some = evenly(n), total = across(some);
  const lines = Math.max(1, Math.min(rows, Math.round(total / wide)));
  const out = Array.from({ length: lines }, () => []);
  let run = 0;
  for (const m of some) {
    const w = shapeOf(m.media);
    out[Math.min(lines - 1, Math.floor(((run + w / 2) / total) * lines))].push(m);
    run += w;
  }
  return out.filter((r) => r.length).map((r) => ({ photos: r, gap: Math.max(0, wide * 0.8 - across(r)) }));
}
