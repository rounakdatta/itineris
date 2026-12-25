// When a trip was and how much of it there is, in as few words as are still
// true. The viewer's title page, the creator's cards and the preview a chat
// shows all say it the same way because they all ask here.
//
// No node imports on purpose, same rule as server/slug.js: both apps bundle it.
import { isLoose, placeKey } from "./place.js";

// Dates are the photo's own local day, sliced off the stored time and formatted
// in UTC, so neither the reader's timezone nor the server's can move them.
const dayOf = (iso) => iso.slice(0, 10);
export const sayDay = (key, opts) => new Date(`${key}T00:00:00Z`).toLocaleDateString("en-GB", { ...opts, timeZone: "UTC" });

// "2–8 July": the year only when it is not this one, and both years when the
// trip crossed one. `today: null` always says the year, for words that will
// still be read when it is over.
export function dateSpan(moments, today = new Date()) {
  const keys = moments.map((m) => dayOf(m.t)).sort();
  if (!keys.length) return "";
  const a = keys[0], b = keys[keys.length - 1];
  const thisYear = today ? String(today.getFullYear()) : null;
  const year = b.slice(0, 4) === thisYear ? "" : ` ${b.slice(0, 4)}`;
  if (a === b) return sayDay(a, { day: "numeric", month: "long" }) + year;
  if (a.slice(0, 7) === b.slice(0, 7)) return `${+a.slice(8)}–${sayDay(b, { day: "numeric", month: "long" })}${year}`;
  const short = (k) => sayDay(k, { day: "numeric", month: "short" });
  if (a.slice(0, 4) === b.slice(0, 4)) return `${short(a)} – ${short(b)}${year}`;
  return `${short(a)} ${a.slice(0, 4)} – ${short(b)} ${b.slice(0, 4)}`;
}

const count = (n, one) => (n ? `${n} ${one}${n === 1 ? "" : "s"}` : "");

// "14–16 March 2026, 9 places, 40 photos, 2 videos".
export function factsOf(moments, today = new Date()) {
  const videos = moments.filter((m) => m.media?.type === "video").length;
  const places = new Set(moments.filter((m) => !isLoose(m)).map(placeKey)).size;
  return [dateSpan(moments, today), count(places, "place"), count(moments.length - videos, "photo"), count(videos, "video")].filter(Boolean).join(", ");
}
