// A map that is only a drawing: one part of one city as a few path strings, in
// the same colours as the real ones and answering to the same names. It needs
// no key, no tiles and nobody else's server, so a page can put a trip in front
// of a stranger without asking anything of anyone. It knows the sheet it was
// given and nothing beyond it, so the camera never leaves that sheet.
//
// `config.sheet`: { w, h } in its own units, { west, north, kx, ky } to place a
// coordinate on it, path strings: park, old, water, minor, mid, major, and the
// `names` a map of it would letter: [text, lat, lng, degrees, how close first].
import { palette, THREAD } from "../mapstyle.js";

const NS = "http://www.w3.org/2000/svg";
const svgEl = (tag, attrs = {}) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };
const between = (v, lo, hi) => (lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, v)));

// The camera is the point in the middle of the screen and how many pixels one
// unit takes. Kept apart from the DOM so what it may do can be tested.
export function hold({ x, y, k }, { w, h }, view) {
  const z = Math.max(k, view.w / w, view.h / h);
  return { k: z, x: between(x, view.w / 2 / z, w - view.w / 2 / z), y: between(y, view.h / 2 / z, h - view.h / 2 / z) };
}
export function frameOf(a, b, p, view) {
  const k = Math.min((view.w - p.left - p.right) / Math.max(1e-6, b.x - a.x), (view.h - p.top - p.bottom) / Math.max(1e-6, b.y - a.y));
  return { k, x: (a.x + b.x) / 2 - (p.left - p.right) / 2 / k, y: (a.y + b.y) / 2 - (p.top - p.bottom) / 2 / k };
}

export async function drawnEngine({ container, config, night, onBare, onIdle, onBusy }) {
  const { sheet } = config;
  const plane = ({ lat, lng }) => ({ x: (lng - sheet.west) * sheet.kx, y: (sheet.north - lat) * sheet.ky });
  const d = (path) => path.map(([lng, lat], i) => { const p = plane({ lat, lng }); return `${i ? "L" : "M"}${p.x.toFixed(1)} ${p.y.toFixed(1)}`; }).join("");

  const svg = svgEl("svg", { width: "100%", height: "100%", "aria-hidden": "true", style: "position:absolute;inset:0;display:block" });
  const ground = svgEl("g", { "fill-rule": "evenodd" });
  for (const k of ["park", "old", "water"]) ground.append(svgEl("path", { d: sheet[k] ?? "", style: `fill:var(--${k})` }));
  // Kerbs first, then the roads over them, so a junction is a junction and not
  // one road lying across another.
  const roads = svgEl("g", { fill: "none", "stroke-linejoin": "round", "stroke-linecap": "round" });
  for (const [k, width, ink] of [["minor", 5, "road"], ["mid", 9, "kerb"], ["major", 12, "kerb"], ["mid", 7, "road"], ["major", 9, "trunk"]]) roads.append(svgEl("path", { d: sheet[k] ?? "", "stroke-width": width, style: `stroke:var(--${ink})` }));
  const drawn = svgEl("g", { fill: "none", "stroke-linejoin": "round", "stroke-linecap": "round" });
  const names = (sheet.names ?? []).map(([text, lat, lng, turn = 0, from = 0, wet = false]) => {
    const p = plane({ lat, lng });
    const e = svgEl("text", { transform: `translate(${p.x.toFixed(1)} ${p.y.toFixed(1)}) rotate(${turn})`, "text-anchor": "middle", "dominant-baseline": "central", style: `fill:var(--${wet ? "sea" : "shop"});font:italic 400 calc(16px * var(--u)) var(--serif);letter-spacing:.06em` });
    e.textContent = text;
    return { e, from };
  });
  svg.append(ground, roads, ...names.map((n) => n.e), drawn);
  container.prepend(svg);

  function wear() {
    const c = palette(night), t = night ? THREAD.night : THREAD.day;
    container.style.background = c.land;
    for (const [k, v] of Object.entries({ park: c.park, old: c.poi, water: c.water, road: c.road, kerb: c.kerb, trunk: c.trunk, shop: c.shop, sea: c.sea, thread: t.ink, rim: t.rim, track: t.track })) svg.style.setProperty(`--${k}`, v);
  }
  wear();

  const view = () => ({ w: container.clientWidth || 1, h: container.clientHeight || 1 });
  const metres = 111320 * Math.cos((sheet.north * Math.PI) / 180) / sheet.kx;   // to one unit
  const marks = new Set();
  let cam = hold({ x: sheet.w / 2, y: sheet.h / 2, k: 0 }, sheet, view()), raf = 0, fitted = false, gone = false;
  const pixel = (at) => { const p = plane(at), v = view(); return { x: (p.x - cam.x) * cam.k + v.w / 2, y: (p.y - cam.y) * cam.k + v.h / 2 }; };
  const place = (m) => { const p = pixel(m.at); m.el.style.translate = `${p.x.toFixed(1)}px ${p.y.toFixed(1)}px`; };
  function draw() {
    const v = view();
    svg.setAttribute("viewBox", `${cam.x - v.w / 2 / cam.k} ${cam.y - v.h / 2 / cam.k} ${v.w / cam.k} ${v.h / cam.k}`);
    svg.style.setProperty("--u", 1 / cam.k);     // lettering keeps its size on the screen
    for (const n of names) n.e.style.display = cam.k >= n.from ? "" : "none";
    for (const m of marks) place(m);
  }
  function move(to, ms) {
    cancelAnimationFrame(raf);
    const from = cam, end = hold(to, sheet, view());
    if (!ms || matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) { cam = end; draw(); raf = requestAnimationFrame(() => { if (!gone) onIdle?.(); }); return; }
    onBusy?.();
    let t0 = null;
    const step = (now) => {
      t0 ??= now;
      const t = Math.min(1, (now - t0) / ms), e = 1 - (1 - t) ** 3;
      cam = { k: from.k * (end.k / from.k) ** e, x: from.x + (end.x - from.x) * e, y: from.y + (end.y - from.y) * e };
      draw();
      if (t < 1) raf = requestAnimationFrame(step); else onIdle?.();
    };
    raf = requestAnimationFrame(step);
  }
  draw();
  const ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => { cam = hold(cam, sheet, view()); draw(); }) : null;
  ro?.observe(container);
  svg.addEventListener("click", () => onBare?.());

  return {
    pixel,
    mount(el, at, z = 0) {
      const m = { el, at };
      Object.assign(el.style, { position: "absolute", left: 0, top: 0, zIndex: z });
      marks.add(m); container.append(el); place(m);
      return { remove() { marks.delete(m); el.remove(); }, raise(v) { el.style.zIndex = v; }, moveTo(to) { m.at = to; place(m); } };
    },
    lines(legs, tracks) {
      // Widths and dots in screen pixels, the way the other two maps draw them.
      const line = (path, width, ink, dots) => svgEl("path", { d: d(path), "vector-effect": "non-scaling-stroke", "stroke-width": width, style: `stroke:var(--${ink})`, ...(dots && { "stroke-dasharray": "0 10" }) });
      drawn.replaceChildren(...tracks.map((t) => line(t.geometry, 3.5, "track")), ...legs.map((l) => line(l.path, 5.4, "rim", true)), ...legs.map((l) => line(l.path, 3.4, "thread", true)));
    },
    accuracy() { /* nobody is ever here */ },
    fit([w, s, e, n], padding) { move(frameOf(plane({ lng: w, lat: n }), plane({ lng: e, lat: s }), padding, view()), fitted ? 900 : 0); fitted = true; },
    goTo(at, { zoom = 15, lift = 0 } = {}) {
      const k = Math.max(cam.k, (metres * 512 * 2 ** (zoom - 0.5)) / (40075016 * Math.cos((at.lat * Math.PI) / 180))), p = plane(at);
      move({ k, x: p.x, y: p.y - lift / k }, 900);
    },
    zoomBy(by) { move({ ...cam, k: cam.k * 2 ** by }, 250); },
    setNight(n) { night = n; wear(); },
    destroy() { gone = true; cancelAnimationFrame(raf); ro?.disconnect(); svg.remove(); for (const m of marks) m.el.remove(); marks.clear(); },
  };
}
