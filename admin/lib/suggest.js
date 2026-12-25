// What to call a gallery before anybody has: the one place its photos share,
// else when they were taken. Both are facts off the photos, so the field is
// never filled with something that has to be corrected -- a country guessed
// from a time zone would be wrong for half the world.
import { dateSpan } from "../../src/lib/itinerary.js";

export function suggestTitle(moments, today = new Date()) {
  if (!moments.length) return "";
  const names = new Set(moments.map((m) => (m.place ?? "").trim() || m.google?.name || ""));
  const [only] = names;
  return names.size === 1 && only ? only : dateSpan(moments, today);
}

// The places in some photos, each once, in the order they were visited.
export function placesIn(moments) {
  const inOrder = [...moments].sort((a, b) => (a.t < b.t ? -1 : 1));
  return [...new Set(inOrder.map((m) => (m.place ?? "").trim()).filter(Boolean))];
}
