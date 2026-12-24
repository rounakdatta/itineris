// What somebody has said about a photo. Only what they changed: a photo saved
// whole puts back whatever this page last knew about the rest of it.
//
//   { captions, place, tags, t,               as the server takes them
//     spot: { lat, lng, mapsUrl, placeId },   one thing, so it is said as one
//     into: { [gallery id]: true | false } }  put in it, or taken out
//
// The same words do for a photo still on its way up (outbox.js) and for one
// that is there (edits.js), so nobody has to care which it is.
import { mirror } from "../../server/caption.js";

export const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export const some = (o) => !!o && Object.keys(o).length > 0;

// Said, and then said again: the later word counts.
export function merge(said, more) {
  const into = { ...said?.into, ...more?.into };
  return { ...said, ...more, ...(some(into) ? { into } : {}) };
}

// What is left of it, once that much has been heard.
export function minus(said, heard) {
  const rest = (a = {}, b = {}) => Object.fromEntries(Object.entries(a).filter(([k, v]) => !same(v, b[k])));
  const { into, ...left } = { ...rest(said, heard), into: rest(said?.into, heard?.into) };
  return some(into) ? { ...left, into } : left;
}

// The photo, with that said about it.
export function over(m, said) {
  if (!said) return m;
  const { into, spot, captions, ...rest } = said, was = m.galleries ?? [];
  return {
    ...m, ...rest, ...spot, ...(captions ? mirror(captions) : {}),
    // The stars were the last place's. The server forgets them too, and asks.
    ...(spot || "place" in rest ? { google: null } : {}),
    galleries: into ? [...was.filter((g) => into[g] !== false), ...Object.keys(into).filter((g) => into[g] && !was.includes(g))] : was,
  };
}

// Two people's changes to one list: what was put in and taken out here, done
// to the list as it is now.
export const carry = (was, mine, now) => [...now.filter((x) => mine.includes(x) || !was.includes(x)), ...mine.filter((x) => !was.includes(x) && !now.includes(x))];
