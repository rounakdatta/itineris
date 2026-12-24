// What stands on the map: a photo for every place, its name lettered beside it
// the way a map letters things, and how far it was between two stops. Plain DOM,
// and the same DOM on both engines: each one only has to say how an element is
// put at a coordinate (`mount`), so the fallback map is the same map.
import "../pins.css";
import { mediaUrl } from "./data.js";

const el = (tag, cls, props = {}) => Object.assign(document.createElement(tag), { className: cls, ...props });

// One place. The photo sits in a story ring, bright until every photo behind it
// has been seen on this device; the name opens the same story.
function makePin(group, open) {
  const root = el("div", "gpin"); root.dataset.place = group.key;
  const rating = Number.isFinite(group.google?.rating) ? group.google.rating.toFixed(1) : null;
  const ring = el("button", "ring", { type: "button" });
  ring.setAttribute("aria-label", `Open story: ${group.name || group.first.caption || "photo"}${rating ? `, ${rating} stars on Google` : ""}`);
  ring.append(el("img", "", { src: mediaUrl(group.first.media.thumb ?? group.first.media.src), alt: "", draggable: false, decoding: "async" }));
  // The badge is WHICH STOP this was, and only when the gallery draws the
  // walk -- a number that means something in the sequence you are looking at.
  // It used to be how many photos are at this place, which reads as an
  // unexplained "5" next to a "3" next to a "7": a count nobody asked for,
  // in the one place on the screen the eye goes first.
  const n = el("span", "n"); ring.append(n);
  root.append(ring);
  let label = null;
  if (group.name || rating) {
    // A second way to press the same thing, for a hand. The photo has said the
    // name and the stars already, so a keyboard stops once per place, not twice.
    label = el("button", "label", { type: "button", tabIndex: -1 });
    label.setAttribute("aria-hidden", "true");
    if (group.name) label.append(el("span", "nm", { textContent: group.name }));
    if (rating) { const b = el("b", "", { textContent: rating }); b.append(el("i", "", { textContent: "★" })); label.append(b); }
    root.append(label);
  }
  const go = (e) => { e.stopPropagation(); open(group.first.id); };
  ring.addEventListener("click", go); label?.addEventListener("click", go);
  return { el: root, ring, label, n, group, sig: sigOf(group) };
}
const sigOf = (group) => group.moments.map((m) => m.id).join(",");

const AIR = 3;           // px of clear map between two labels
const GRAZED = 0.03;     // how much of a name may be behind somebody else's photo: a corner, never its first letter
const SIDES = ["below", "right", "left", "above"];
const R = 23;            // the ring's radius, matching pins.css

const rectAt = (side, c, w, h) => {
  const x = side === "right" ? c.x + R + 5 : side === "left" ? c.x - R - 5 - w : c.x - w / 2;
  const y = side === "below" ? c.y + R + 3 : side === "above" ? c.y - R - 3 - h : c.y - h / 2;
  return { left: x, top: y, right: x + w, bottom: y + h, w, h };
};
const touches = (a, b) => a.left < b.right + AIR && a.right > b.left - AIR && a.top < b.bottom + AIR && a.bottom > b.top - AIR;
const share = (a, b) => {
  const w = Math.min(a.right, b.right) - Math.max(a.left, b.left), h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return w > 0 && h > 0 ? (w * h) / (a.w * a.h) : 0;
};

// Where every label goes, in screen pixels: under its photo if there is room,
// else to one side, else above, else nowhere. A dense trip puts several places
// within a few hundred metres, and three half-readable names are worse than
// one readable one. Only ever the label: the photo is the thing you tap.
//
// Pure, so the rules can be tested without a map. `items` arrive in any order;
// the chosen place picks its spot first, then the most-photographed one, then
// the one nearest the middle, then the key, so the answer is the same on every
// redraw and never flickers between two equally good ones.
export function placeLabels(items, view) {
  const mid = { x: (view.left + view.right) / 2, y: (view.top + view.bottom) / 2 };
  const rings = items.filter((i) => i.ring).map((i) => ({ key: i.key, left: i.at.x - R, right: i.at.x + R, top: i.at.y - R, bottom: i.at.y + R }));
  const order = [...items].sort((a, b) => b.rank - a.rank || b.weight - a.weight
    || Math.hypot(a.at.x - mid.x, a.at.y - mid.y) - Math.hypot(b.at.x - mid.x, b.at.y - mid.y) || (a.key < b.key ? -1 : 1));
  const kept = [], sides = new Map();
  for (const it of order) {
    const tries = it.ring ? SIDES.map((s) => [s, rectAt(s, it.at, it.w, it.h)])
      : [["below", { left: it.at.x - it.w / 2, right: it.at.x + it.w / 2, top: it.at.y - it.h / 2, bottom: it.at.y + it.h / 2, w: it.w, h: it.h }]];
    const fits = tries.find(([, r]) => r.left >= view.left && r.right <= view.right && r.top >= view.top && r.bottom <= view.bottom
      && !kept.some((k) => touches(r, k)) && !rings.some((g) => g.key !== it.key && share(r, g) >= GRAZED));
    sides.set(it.key, fits?.[0] ?? null);
    if (fits) kept.push(fits[1]);
  }
  return sides;
}

export function pinLayer({ container, mount, open }) {
  const pins = new Map();   // place key -> pin
  const tags = new Map();   // leg id -> { el, handle }
  let raf = 0, timer = 0, gone = false;

  // The selection -> pins. A place whose photos changed is rebuilt; one that
  // merely left the selection is taken down and put back as it was.
  function show(groups, { order, seen }) {
    const want = new Set(groups.map((g) => g.key));
    for (const g of groups) {
      let p = pins.get(g.key);
      if (p && p.sig !== sigOf(g)) { p.handle?.remove(); pins.delete(g.key); p = null; }
      if (!p) { p = makePin(g, open); pins.set(g.key, p); }
      p.group = g;
      const nth = order?.get(g.key);
      // Numbered only when the walk is drawn: without a thread joining them,
      // "1, 2, 3" on scattered pins is a sequence nobody can follow.
      p.n.textContent = nth ? String(nth) : ""; p.n.classList.toggle("on", !!nth);
      p.ring.classList.toggle("seen", seen(g.moments));
      // Where photos overlap, the earlier stop lies on top: you read a trip forwards.
      p.z = nth ? Math.max(2, 400 - nth) : 1;
      p.handle ??= mount(p.el, { lat: g.lat, lng: g.lng }, p.z);
    }
    for (const [key, p] of pins) if (!want.has(key) && p.handle) { p.handle.remove(); p.handle = null; }
    settle();
  }

  // How far each leg was, halfway along it. Below the names in every argument
  // over space: a name is what somebody is looking for, a distance is a nicety.
  function measure(legs) {
    const want = new Set(legs.filter((l) => l.label).map((l) => l.id));
    for (const [id, t] of tags) if (!want.has(id)) { t.handle.remove(); tags.delete(id); }
    for (const l of legs) {
      if (!l.label || tags.has(l.id)) continue;
      const tag = el("span", "leg", { textContent: l.label });
      tags.set(l.id, { el: tag, handle: mount(tag, l.mid, 0) });
    }
    settle();
  }

  // Which place is chosen (its story is open, or just was) and which one the
  // itinerary is pointing at.
  function mark(focusKey, nearKey) {
    let moved = false;
    for (const [key, p] of pins) {
      const on = key === focusKey, near = key === nearKey;
      moved ||= p.chosen !== (on || near); p.chosen = on || near;
      p.el.classList.toggle("on", on); p.el.classList.toggle("near", near);
      p.handle?.raise(on ? 1000 : near ? 900 : p.z);
    }
    if (moved) settle();
  }

  // Lettering. Elements are mounted by the engine on its own schedule, so there
  // is a window after a redraw where they exist and have no size yet. Measuring
  // then quietly decides that no label overlaps any other, which is how the
  // first version of this shipped doing nothing at all on the real map while
  // passing against the stub. So: retry until something can be measured, and
  // say what was decided.
  function letter() {
    if (gone || !container?.isConnected) return true;
    const view = container.getBoundingClientRect();
    const live = [];
    for (const [key, p] of pins) {
      if (!p.label?.isConnected) continue;
      const r = p.ring.getBoundingClientRect();
      live.push({ key, node: p.label, ring: true, rank: p.chosen ? 2 : 1, weight: p.group.moments.length, at: { x: r.left + r.width / 2, y: r.top + r.height / 2 }, w: p.label.offsetWidth, h: p.label.offsetHeight });
    }
    for (const [id, t] of tags) {
      if (!t.el.isConnected) continue;
      const r = t.el.getBoundingClientRect();
      live.push({ key: `leg:${id}`, node: t.el, ring: false, rank: 0, weight: 0, at: { x: r.left + r.width / 2, y: r.top + r.height / 2 }, w: t.el.offsetWidth, h: t.el.offsetHeight });
    }
    const sized = live.filter((l) => l.w > 0 && l.h > 0);
    const sides = placeLabels(sized, view);
    for (const l of sized) {
      const side = sides.get(l.key);
      l.node.classList.toggle("crowded", !side);
      if (l.ring) l.node.dataset.side = side ?? "below";
    }
    // Readable from outside, so "it decided nothing overlaps" can never again
    // be confused with "it never measured anything".
    container.dataset.labels = `${[...sides.values()].filter(Boolean).length}/${live.length}`;
    return sized.length > 0 || live.length === 0;
  }
  function settle(tries = 8) {
    cancelAnimationFrame(raf); clearTimeout(timer);
    raf = requestAnimationFrame(() => requestAnimationFrame(() => { if (!letter() && tries > 0) timer = setTimeout(() => settle(tries - 1), 150); }));
  }

  function clear() {
    gone = true; cancelAnimationFrame(raf); clearTimeout(timer);
    for (const p of pins.values()) p.handle?.remove();
    for (const t of tags.values()) t.handle.remove();
    pins.clear(); tags.clear();
  }
  return { show, measure, mark, settle, clear };
}
