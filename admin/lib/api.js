import { dayLabel as sayDay } from "../../src/lib/itinerary.js";

// Where the creator app lives. It was /admin behind tinyauth; it is /creator
// and signs people in itself.
export const BASE = "/creator";

// Every answer comes through here. `status` is who said no, which decides
// whether asking again could help: 0 is nobody, because the line is down or the
// server is. The browser's own words for that are "Failed to fetch".
const no = (message, status) => Object.assign(new Error(message), { status });
export const DOWN = "The server is not answering.";
const J = async (asked) => {
  let r;
  try { r = await asked; } catch { throw no(DOWN, 0); }
  if (r.status === 401) throw no("Signed out. Sign in again to continue.", 401);
  const said = await r.json().catch(() => null);
  // Not in the server's words: a café's wifi, or whatever stands in front of the
  // server while it starts. Its "404 page not found" is not about the photo.
  if (said === null) throw no(DOWN, r.status >= 500 ? r.status : 0);
  if (!r.ok) throw no(said.error ?? (r.status >= 500 ? DOWN : `The server said no (${r.status}).`), r.status);
  return said;
};
const json = (method, body) => ({ method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
// The most the server takes in one go (MAX_UPLOAD there). Past it the answer is
// known, and nobody should send a long video over a hotel's wifi to be told.
const MOST = 200 * 1024 * 1024;
const words = (text) => { try { return JSON.parse(text).error; } catch { return null; } };
// Words go up one after another, so one that hangs must not hold up the rest.
const soon = (init) => ({ ...init, signal: AbortSignal.timeout?.(20_000) });

export const api = {
  // Answers without a session too: { signedIn: false, signInUrl } is how the
  // app knows to show the sign-in screen rather than an error.
  me: () => J(fetch(`${BASE}/api/me`)),
  signOut: () => J(fetch(`${BASE}/auth/signout`, { method: "POST" })),
  library: () => J(fetch("/creator/api/library")),
  // Same, plus whether the service worker served a saved copy (we are offline,
  // or the server is unreachable even though the browser thinks it is online).
  libraryWithMeta: async () => { const asked = fetch("/creator/api/library"); return { body: await J(asked), fromCache: (await asked).headers.get("x-itineris-cache") === "fallback" }; },
  patch: (id, body) => J(fetch(`/creator/api/moments/${id}`, soon(json("PATCH", body)))),
  bulk: (ids, body) => J(fetch("/creator/api/moments", json("PATCH", { ids, ...body }))),
  resolveLink: (url) => J(fetch(`/creator/api/resolve-link?url=${encodeURIComponent(url)}`)),
  refreshGoogle: (id) => J(fetch(`/creator/api/moments/${id}/google`, { method: "POST" })),
  searchPlaces: (q, bias) => J(fetch(`/creator/api/places/search?q=${encodeURIComponent(q)}${bias && Number.isFinite(bias.lat) && Number.isFinite(bias.lng) ? `&lat=${bias.lat}&lng=${bias.lng}` : ""}`)),
  remove: (id) => J(fetch(`/creator/api/moments/${id}`, { method: "DELETE" })),
  createGallery: (body) => J(fetch("/creator/api/galleries", json("POST", body))),
  patchGallery: (id, body) => J(fetch(`/creator/api/galleries/${id}`, soon(json("PATCH", body)))),
  removeGallery: (id) => J(fetch(`/creator/api/galleries/${id}`, { method: "DELETE" })),
  // One file per request, with progress. Rejects with {status} so the queue can
  // tell "signed out" (401) and "server down" (5xx, network) from "this file was
  // refused" (a JSON body with errors), which is the difference between retrying
  // forever and asking the user.
  uploadOne: (item, onProgress) =>
    item.file.size > MOST ? Promise.resolve({ error: "This is over 200 MB, and that is the most that fits." }) : new Promise((resolve, reject) => {
      const fd = new FormData();
      fd.append("files", item.file, item.name);
      fd.append("meta", JSON.stringify(item.metaForServer ?? {}));
      fd.append("uploadId", item.id);
      const x = new XMLHttpRequest();
      x.open("POST", "/creator/api/upload");
      // A video is transcoded before the server answers: give it the time (the queue retries; the server dedups).
      x.timeout = (item.type ?? "").startsWith("video/") ? 20 * 60_000 : 180_000;
      x.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
      const fail = (message, status) => reject(Object.assign(new Error(message), { status }));
      x.onload = () => {
        if (x.status === 401 || x.status === 403) return fail("signed out", x.status);
        if (x.status >= 500) return fail(words(x.responseText) ?? `server error ${x.status}`, x.status);
        try { resolve(JSON.parse(x.responseText)); }
        catch { /^\s*</.test(x.responseText) ? fail("signed out", 401) : fail(`unexpected response ${x.status}`, x.status || 0); }
      };
      x.onerror = () => fail("network error", 0);
      x.ontimeout = () => fail("timed out", 0);
      x.onabort = () => fail("aborted", 0);
      x.send(fd);
    }),
};

export const dayKey = (iso) => iso.slice(0, 10);
export const clockOf = (iso) => iso.slice(11, 16);
// The day as the trip itself says it, with the year only when it is not this
// one: a library of this year's photos should not repeat it down the page.
export function dayLabel(key, now = new Date()) {
  if (Number.isNaN(+new Date(`${key}T00:00:00Z`))) return key;
  return `${sayDay(key)}${key.slice(0, 4) === String(now.getFullYear()) ? "" : ` ${key.slice(0, 4)}`}`;
}
export const mediaUrl = (rel) => `/${rel}`;
// A still for any moment. A video's `src` is the .mp4 itself, which an <img>
// cannot draw -- it has to be one of the poster tiers. Everything that shows a
// moment as a picture goes through here so that can only be got right once.
export const stillUrl = (media, tier = "medium") => {
  const m = media ?? {};
  const rel = tier === "thumb"
    ? (m.thumb ?? m.medium ?? m.poster ?? m.src)
    : (m.medium ?? m.poster ?? m.thumb ?? m.src);
  return rel ? mediaUrl(rel) : "";
};
// The prettiest URL this gallery has: its own name if it has one, else the
// token. Both keep working -- a link already shared must never stop resolving.
export const galleryPath = (g) => (typeof g === "string" ? `/g/${g}` : g?.slug ? `/${g.slug}` : `/g/${g?.id}`);
export const galleryUrl = (g) => `${location.origin}${galleryPath(g)}`;
export const storyUrl = (gallery, momentId) => `${location.origin}${gallery ? galleryPath(gallery) : "/"}#m/${momentId}`;

// "2026-03-14T08:40:12+08:00" -> { local: "2026-03-14T08:40", seconds: ":12", offset: "+08:00" }
export function splitIso(t) {
  const m = (t ?? "").match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(:\d{2})?([+-]\d{2}:\d{2})$/);
  return m ? { local: m[1], seconds: m[2] ?? ":00", offset: m[3] } : { local: "", seconds: ":00", offset: "+00:00" };
}
export const joinIso = ({ local, seconds = ":00", offset }) => `${local}${seconds}${offset}`;
export const OFFSETS = ["-10:00", "-08:00", "-07:00", "-06:00", "-05:00", "-04:00", "-03:00", "+00:00", "+01:00", "+02:00", "+03:00", "+04:00", "+05:00", "+05:30", "+07:00", "+08:00", "+09:00", "+10:00", "+11:00", "+12:00"];
