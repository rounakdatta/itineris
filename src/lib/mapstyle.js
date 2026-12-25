// The map as part of the page: paper by day, the mark's ink by night, and quiet
// enough that the photographs are the only colour on it. Streets, parks, water
// and shop names all stay -- they are the reason for using a real map -- they
// just stop competing.
export const LAND = { day: "#f4f1ea", night: "#13202f" };

const T = {
  day: { land: LAND.day, built: "#efebe2", poi: "#ece8de", park: "#dfe7d3", water: "#c9dbe3", road: "#ffffff", kerb: "#e3ddd0", trunk: "#d9d2c4", rail: "#e2dccf", edge: "#d5cfc2", text: "#5e6b7a", halo: "#f8f6f1", street: "#8d8778", shop: "#8a8578", sea: "#6f8b99", icon: 25 },
  night: { land: LAND.night, built: "#162435", poi: "#172636", park: "#152e2f", water: "#0a131d", road: "#24374d", kerb: "#0f1a27", trunk: "#2e445d", rail: "#22344a", edge: "#2b3c50", text: "#93a5b8", halo: "#0f1a27", street: "#7a8ea5", shop: "#778a9f", sea: "#4d647c", icon: -35 },
};
export const palette = (night) => (night ? T.night : T.day);

// The walk between stops, and a run or a ride somebody recorded. The thread is
// the backpack's amber, taken dark enough by day to clear 3:1 on every ground
// it crosses. White shipped once and scored 1.1 against real tiles: the line
// was not faint, it was absent. tests/mapstyle.test.js holds it to the floor.
export const THREAD = {
  day: { ink: "#b45309", rim: "#fffaf0", track: "#122438" },
  night: { ink: "#fbad2f", rim: "#0f1a27", track: "#dfe6ee" },
};
// Every ground a line can cross: ours, and Google's own (sampled off a real
// screenshot), which is what a deployment with its own map id draws.
export const grounds = (night) => {
  const { land, built, poi, park, water, road, trunk } = palette(night);
  return { land, built, poi, park, water, road, trunk, ...(night ? {} : { googleLand: "#f0f0f0", googlePark: "#c8e1c8", googleWater: "#aad2e6" }) };
};
export const rgbOf = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const lin = (c) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const luma = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
export const contrast = (a, b) => { const [hi, lo] = [luma(rgbOf(a)), luma(rgbOf(b))].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };

// Google's own styling language. Only a map without a cloud map id accepts it
// (a map id brings its own style), and only a raster one.
export function googleStyles(night) {
  const c = palette(night), f = (featureType, elementType, ...stylers) => ({ ...(featureType && { featureType }), ...(elementType && { elementType }), stylers });
  return [
    f(null, "geometry", { color: c.land }),
    f(null, "labels.text.fill", { color: c.text }),
    f(null, "labels.text.stroke", { color: c.halo }, { weight: 3 }),
    f(null, "labels.icon", { saturation: -100 }, { lightness: c.icon }),
    f("administrative", "geometry.stroke", { color: c.edge }),
    f("administrative.land_parcel", null, { visibility: "off" }),
    f("landscape.man_made", "geometry", { color: c.built }),
    f("poi", "geometry", { color: c.poi }),
    f("poi", "labels.text.fill", { color: c.shop }),
    f("poi.park", "geometry", { color: c.park }),
    f("road", "geometry.fill", { color: c.road }),
    f("road", "geometry.stroke", { color: c.kerb }),
    f("road", "labels.text.fill", { color: c.street }),
    f("road.highway", "geometry.fill", { color: c.trunk }),
    f("road.highway", "geometry.stroke", { color: c.kerb }),
    f("transit.line", "geometry", { color: c.rail }),
    f("water", "geometry", { color: c.water }),
    f("water", "labels.text.fill", { color: c.sea }),
  ];
}

// The same palette over Carto's open style, for the map that needs no key. The
// layers keep their widths, zooms and order; only their colours change.
export const cartoStyle = (night) => `https://basemaps.cartocdn.com/gl/${night ? "dark-matter" : "positron"}-gl-style/style.json`;
export function repaint(style, night) {
  const c = palette(night);
  const fillOf = (id) => /water/.test(id) ? c.water : /park|wood|grass|green|cemetery|golf/.test(id) ? c.park : /building/.test(id) ? c.built : /landuse|landcover|aeroway|residential/.test(id) ? c.poi : null;
  const lineOf = (id) => /water/.test(id) ? c.water : /boundary/.test(id) ? c.edge : /rail/.test(id) ? c.rail : /case/.test(id) ? c.kerb : /mot|trunk/.test(id) ? c.trunk : /road|bridge|tunnel|path|service|minor|sec|pri|link|aeroway/.test(id) ? c.road : null;
  return {
    ...style,
    layers: (style.layers ?? []).map((l) => {
      const paint = { ...l.paint };
      if (l.type === "background") paint["background-color"] = c.land;
      if (l.type === "fill") { const v = fillOf(l.id); if (v) paint["fill-color"] = v; if ("fill-outline-color" in paint && v) paint["fill-outline-color"] = v; }
      if (l.type === "line") { const v = lineOf(l.id); if (v) paint["line-color"] = v; }
      if (l.type === "symbol") { paint["text-color"] = /water|sea|ocean|marine/.test(l.id) ? c.sea : /road|housenum/.test(l.id) ? c.street : /poi/.test(l.id) ? c.shop : c.text; paint["text-halo-color"] = c.halo; }
      return { ...l, paint };
    }),
  };
}

// Day or night, as the visitor's own device has it, and a call when it changes.
export function watchNight(fn, mm = globalThis.matchMedia) {
  const q = mm?.call(globalThis, "(prefers-color-scheme: dark)");
  if (!q) return { night: false, stop() {} };
  const on = (e) => fn(e.matches);
  q.addEventListener?.("change", on);
  return { night: q.matches === true, stop: () => q.removeEventListener?.("change", on) };
}
