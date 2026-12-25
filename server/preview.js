// What somebody sees before they open a link they were sent: a title, a line
// of words and a picture, instead of the same logo for every trip anyone
// shares. The words and the layout are here; server/card.js draws the picture.
//
// The viewer is one static page and nginx serves it for every gallery, so the
// tags cannot be in it. The creator writes them beside each published gallery
// and nginx puts them in on the way out (nginx/default.conf): no app server
// between a visitor and the page, and none needed for a chat to read it.
import { createHash } from "node:crypto";
import { factsOf } from "./facts.js";
import { isLoose, placeKey } from "./place.js";

// The size every chat app crops nothing off.
export const CARD = { w: 1200, h: 630, gap: 8 };
const TARGET = CARD.w / CARD.h;
const MOST = 5;   // any more and each is a stripe at the size a chat draws it
// One photo is a photo; four are a trip. Worth a little cropping, but only a
// little: past a third, whoever was standing there is probably what went.
const FEW = [0, 0.3, 0.15, 0.05];
const TOO_MUCH = 1 / 3;

const ratio = (m) => { const r = m.media.w / m.media.h; return Number.isFinite(r) && r > 0 ? r : 4 / 3; };

// The trip from end to end, not its first morning: one photo per place where
// there are places enough, and stills before videos, whose first frame is
// whatever the hand holding the phone was doing.
function candidates(moments) {
  const drawable = moments.filter((m) => pictureOf(m));
  const stills = drawable.filter((m) => m.media.type !== "video");
  const pool = stills.length ? stills : drawable;
  const seen = new Set();
  const places = pool.filter((m) => { const k = placeKey(m); if (isLoose(m) || seen.has(k)) return false; seen.add(k); return true; });
  return places.length >= 3 ? places : pool;
}

// Full-height columns: an upright photo has one to itself and two wide ones
// share one, so nothing is cropped to a shape it is not. Side by side at the
// card's height the columns come to some width, and the choice of photos is
// the one that comes closest to the card's own.
function columnsFor(photos) {
  const columns = [];
  let half = null;
  for (const m of photos) {
    if (ratio(m) <= 1.05) columns.push([m]);
    else if (half) { half.push(m); half = null; }
    else columns.push((half = [m]));
  }
  return columns;
}
const widthOf = (column) => 1 / column.reduce((sum, m) => sum + 1 / ratio(m), 0);

export function planCard(moments) {
  const pool = candidates(moments);
  if (!pool.length) return null;
  let best = null;
  for (let n = 1; n <= Math.min(pool.length, MOST); n++) {
    // Evenly through the trip, from a few different starting points: the same
    // spread, but another chance at shapes that sit well together.
    for (const start of [0, 0.25, 0.5, 0.75]) {
      const picks = Array.from({ length: n }, (_, i) => pool[Math.floor(((i + start) * pool.length) / n)]);
      const columns = columnsFor(picks);
      const across = columns.reduce((sum, c) => sum + widthOf(c), 0);
      const cropped = 1 - Math.min(across / TARGET, TARGET / across);
      const cost = cropped + (FEW[n] ?? 0);
      if (!best || cost < best.cost - 1e-9) best = { cost, cropped, columns, across };
    }
  }
  const tiles = best.cropped > TOO_MUCH ? [print(best.columns[0][0])] : wall(best);
  // Named by what is on it, so the same photos never get drawn twice and a
  // chat that kept the old picture is not shown it for a new address.
  const name = createHash("sha256").update(JSON.stringify([1, tiles])).digest("hex").slice(0, 10);
  return { name, ids: tiles.map((t) => t.id), tiles };
}

function wall({ columns, across }) {
  const { w, h, gap } = CARD;
  const room = w - gap * (columns.length - 1), tiles = [];
  let x = 0;
  columns.forEach((column, i) => {
    const wide = i === columns.length - 1 ? w - x : Math.round((room * widthOf(column)) / across);
    const tall = h - gap * (column.length - 1);
    let y = 0;
    column.forEach((m, j) => {
      const high = j === column.length - 1 ? h - y : Math.round((tall / ratio(m)) * widthOf(column));
      tiles.push({ id: m.id, x, y, w: wide, h: high, from: fileFor(m, wide, high) });
      y += high + gap;
    });
    x += wide + gap;
  });
  return tiles;
}

// A lone upright photo, or a panorama: whole, like a print left on the table.
function print(m) {
  const edge = 40, fit = Math.min((CARD.w - 2 * edge) / ratio(m), CARD.h - 2 * edge);
  const w = Math.round(fit * ratio(m)), h = Math.round(fit);
  return { id: m.id, x: Math.round((CARD.w - w) / 2), y: Math.round((CARD.h - h) / 2), w, h, from: fileFor(m, w, h) };
}

const pictureOf = ({ media }) => (media?.type === "video" ? media.poster ?? media.medium : media?.src);

// The phone-sized copy (960 along its long side, see ingest.js) unless it would
// have to be enlarged to fill its tile.
function fileFor(m, w, h) {
  const scale = 960 / Math.max(m.media.w, m.media.h);
  const fits = m.media.w * scale >= w && m.media.h * scale >= h;
  return m.media.medium && fits ? m.media.medium : pictureOf(m);
}

// Everything somebody typed goes through here. `<` in particular: nginx reads
// this file for its own directives, and a title must never be one.
export const escapeHtml = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const line = (s) => String(s ?? "").replace(/\s+/g, " ").trim();

// The site's own address is not known here and need not be configured: nginx
// writes in the one it was asked for.
const SITE = `<!--# echo var="site" -->`;

// `card` is a path under the site, or null while there is no picture to show.
export function previewHtml({ title, description, moments }, { path, card = null }) {
  const name = escapeHtml(line(title) || "itineris");
  // The year always: a message is read long after it was sent.
  const says = escapeHtml(line(description) || factsOf(moments, null));
  const tag = (key, content, by = "property") => `<meta ${by}="${key}" content="${content}" />`;
  return [
    `<title>${name}</title>`,
    says && tag("description", says, "name"),
    tag("og:type", "website"),
    tag("og:site_name", "itineris"),
    tag("og:title", name),
    says && tag("og:description", says),
    tag("og:url", SITE + path),
    ...(card ? [
      tag("og:image", `${SITE}/${card}`),
      tag("og:image:type", "image/jpeg"),
      tag("og:image:width", CARD.w),
      tag("og:image:height", CARD.h),
      tag("og:image:alt", `Photos from ${name}`),
    ] : []),
    tag("twitter:card", card ? "summary_large_image" : "summary", "name"),
  ].filter(Boolean).join("\n") + "\n";
}
