// What somebody sees who was sent a link: on a phone first, then at a desk.
import path from "node:path";
import { placeKey, hasCoords } from "../../server/place.js";
import { prettyDistance } from "../../server/route.js";
import { itineraryOf } from "../../src/lib/itinerary.js";
import { THREAD } from "../../src/lib/mapstyle.js";
import { setNetwork, sleep } from "../browser.mjs";
import { band } from "../lib/pixels.mjs";
import { DEMO } from "../lib/world.mjs";

const CONTROLS = ".chrome a, .chrome button, .corner button, .dock .sign, .dock .stops, .maplibregl-ctrl-bottom-right, .maplibregl-ctrl-bottom-left";
const handedOver = (p) => p.until(() => !document.querySelector(".story.handoff") && !document.querySelector(".handoff-veil"));
// A tap as soon as nothing is in its way: which photo it landed on, and which
// it was a frame later. All in one breath: between asking, tapping and looking,
// a busy machine can let a photo's five seconds run out, twice.
const tapAcross = (p, x) => p.ask(async (at) => {
  const frame = () => new Promise(requestAnimationFrame);
  // The board has gone and the photo has grown back. On a busy machine the first
  // can be a frame or two ahead of the second.
  while (document.querySelector(".story.handoff, .handoff-veil") || document.querySelector(".story").getBoundingClientRect().width < innerWidth) await frame();
  const was = location.hash, el = document.elementFromPoint(at, 450), o = { bubbles: true, cancelable: true, clientX: at, clientY: 450, pointerId: 1, pointerType: "touch", isPrimary: true };
  el.dispatchEvent(new PointerEvent("pointerdown", o)); el.dispatchEvent(new PointerEvent("pointerup", o));
  await frame();
  return { was, now: location.hash, waits: !!document.querySelector(".handoff-veil") };
}, x);
const beside = (hash, by) => `#m/m${String(+hash.slice(4) + by).padStart(3, "0")}`;
const onward = (p) => p.swipe([300, 450], [70, 455]);
const pinOf = (moments, place) => `.gpin[data-place="${placeKey(moments.find((m) => m.place === place))}"]`;

export async function link({ ok, start }) {
  const w = await start(), p = await w.visit("/", ".tick");
  ok("the trip's name is the page's heading", (await p.text("h1 .title")) === "Singapore, March 2026", await p.text("h1"));
  ok("...with when it was and how many places", /^14–18 March( 2026)?\s*·\s*13 places$/.test(await p.text(".when")), await p.text(".when"));
  ok("one amber sign on the page, and it says where to begin", (await p.texts(".sign")).join() === "Start");
  ok("every photo is in the strip", (await p.count(".tick")) === 20);
  ok("the filter says how much each half holds", /Spots\s*17/.test(await p.text("nav.bar")) && /Activities\s*7/.test(await p.text("nav.bar")), await p.text("nav.bar"));
  ok("every trip invites the next one", (await p.text(".mine")) === "Make my own" && (await p.attr(".mine", "href")) === "/creator/");
  ok("no zoom buttons where a pinch does it", !(await p.has('[aria-label="Zoom in"]')));
  ok("no way back to the whole trip while all of it is showing", !(await p.has(".whole")));
  // The seed puts every photo somewhere. The ring round the mark is earned only
  // by photos that belong nowhere; see `nowhere`.
  ok("the mark is a mark", !(await p.has(".mine-story")));
  await p.shot("1-phone", { map: true });
  ok("nothing lies on anything else, the map's credits included", !(await p.untidy(CONTROLS)), await p.untidy(CONTROLS));

  // The itinerary, over the map.
  await p.press(".stops");
  ok("the count of places opens the itinerary", await p.seen(".sheet[role=dialog]"));
  ok("...every day, and every stop in the order it happened: one place gone back to is two stops", (await p.count(".sheet h2")) === 5 && (await p.count(".sheet .stop")) === 14, `${await p.count(".sheet h2")} days, ${await p.count(".sheet .stop")} stops`);
  await p.shot("2-itinerary");
  await p.back();
  ok("Back puts it away and stays on the trip", (await p.gone(".sheet")) && (await p.has(".tick")));
  await p.press(".stops"); await p.press('.sheet [data-shot="m007"]');
  ok("a photo in it opens there and then", (await p.seen(".story")) && (await p.hash()) === "#m/m007", await p.hash());
  await p.back();
  ok("Back from that photo is back in the itinerary", (await p.gone(".story")) && (await p.has(".sheet")));
  await p.press(".sheet h3 button", "Siloso Beach");
  ok("a stop's name puts the list away and takes the map there", (await p.gone(".sheet")) && (await p.seen(".whole")));
  await p.shot("3-one-place", { map: true });
  ok("...still nothing on anything", !(await p.untidy(CONTROLS)), await p.untidy(CONTROLS));
  await p.press(".whole");
  ok("...and one press brings the whole trip back", await p.gone(".whole"));
  await p.back();
  ok("Back then leaves the trip: nothing was left behind to walk through", !(await p.page.url()).startsWith(w.site), p.page.url());

  await p.go(`${w.site}/`, ".tick");
  await p.press("nav.bar .chip", "Activities");
  ok("a filter narrows the strip to the runs and the rides", await p.until(() => document.querySelectorAll(".tick").length === 4) && (await p.attr("nav.bar .chip.on", "aria-pressed")) === "true");
  await p.shot("4-activities", { map: true });
  await p.press("nav.bar .chip", "Activities");
  ok("...and pressed again gives the rest back", await p.until(() => document.querySelectorAll(".tick").length === 20));

  // A cold load: a link opened from a chat, not a hash changed on a running page.
  await p.go("about:blank"); await p.go(`${w.site}/#m/m010`, ".story");
  ok("a link to one photo opens that photo, its address intact", (await p.hash()) === "#m/m010" && /Marina Bay Sands/.test(await p.text(".story header")), await p.text(".story header"));
  await p.key("Escape");
  await p.go("about:blank"); await p.go(`${w.site}/#wall`, ".tick");
  ok("a link from when there was a wall opens the trip, and tidies its address", await p.until(() => location.hash === "") && !(await p.has(".wall")));
}

export async function dead({ ok, start, expect }) {
  expect(/nope-not-real|status of 404/);
  const w = await start();
  for (const size of [{ w: 390, h: 844 }, { w: 1440, h: 900, touch: false, dpr: 1 }]) {
    const p = await w.visit("/g/nope-not-real", ".card", size);
    ok(`${size.w}: a link that leads nowhere says so, and what to do instead`, /doesn't point to a gallery any more/.test(await p.text(".card h1")) && (await p.attr(".card .sign", "href")) === "/creator/", await p.text(".card h1"));
    ok("...with no map of the world behind it", !(await p.has(".map")));
    await p.shot(`${size.w}`);
  }
}

export async function story({ ok, start }) {
  const w = await start();
  await w.context.overridePermissions(w.site, ["clipboard-read", "clipboard-write", "clipboard-sanitized-write"]);
  const p = await w.visit("/", ".tick");
  await p.press('.tick[data-id="m003"]');
  ok("one press on a photo opens it, and the address says which", (await p.seen(".story")) && (await p.hash()) === "#m/m003", await p.hash());
  await p.key(" ");   // held, while we look around
  const head = await p.text(".story header");
  ok("it says where, when and how it was rated", /^Maxwell Food Centre\s*4\.4★\s*Sat 14 March\s*12:10/.test(head), head);
  ok("...and the place leads to Google Maps", await p.page.$eval(".story header a.place", (a) => a.target === "_blank" && /google\.com\/maps/.test(a.href)));
  ok("the thumbnail stands in at once and the photo arrives over it", (await p.has(".story img.placeholder")) && (await p.seen(".story img.media.loaded", 15000)));
  ok("held is held, and says so", (await p.hash()) === "#m/m003" && /1 \/ 1 · paused/.test(await p.text(".story .hint")), await p.text(".story .hint"));
  await p.shot("1-photo");
  ok("and nothing of the map comes through it", !(await p.through(".story")), await p.through(".story"));
  await p.press(".story .pass button");
  ok("one press shares this very photo", await p.until(async () => (await navigator.clipboard.readText()) === location.href) && /Link copied/.test(await p.text(".story .pass")), await p.ask(() => navigator.clipboard.readText()));
  await onward(p);
  ok("a swipe is the next photo", (await p.hash()) === "#m/m004", await p.hash());
  let tap = await tapAcross(p, 40);
  ok("a tap on the left third goes back, there and then: that is not the next stop", tap.now === beside(tap.was, -1) && !tap.waits, JSON.stringify(tap));
  tap = await tapAcross(p, 300);
  ok("...and anywhere else goes on", tap.now === beside(tap.was, 1), JSON.stringify(tap));
  await p.back();
  ok("the phone's own Back closes it", (await p.gone(".story")) && (await p.hash()) === "");
  await sleep(400);
  await p.press(".tick.on"); await p.seen(".story"); await sleep(300);
  await p.swipe([200, 380], [205, 640]);
  ok("so does pulling it down", (await p.gone(".story")) && (await p.hash()) === "");
  ok("the way in now carries on from where this phone left off", await p.until(() => document.querySelector(".sign")?.textContent.trim() === "Continue"), await p.text(".sign"));

  // A story is one place's, whatever else happened between its photos: Gardens
  // by the Bay (10:20, 13:00) sits inside Marina Bay Sands (07:05, 19:50).
  await p.go(`${w.site}/#m/m008`, ".story");
  ok("one place, one story: its own two photos and nobody else's", (await p.count(".story .bars .bar")) === 2 && /^1 \/ 2/.test(await p.text(".story .hint")), await p.text(".story .hint"));
  await onward(p);
  ok("...and then the second of them", (await p.hash()) === "#m/m009", await p.hash());

  await p.go("about:blank"); await p.go(`${w.site}/#m/m010`, ".story .cap-host .cap");
  await sleep(700);
  const caps = await p.ask(() => {
    const f = document.querySelector(".story").getBoundingClientRect();
    return [...document.querySelectorAll(".story .cap-host .cap")].map((c) => { const s = getComputedStyle(c), r = c.getBoundingClientRect(), m = new DOMMatrixReadOnly(s.transform); return { text: c.textContent, y: +((r.top + r.height / 2 - f.top) / f.height).toFixed(2), turn: +((Math.atan2(m.b, m.a) * 180) / Math.PI).toFixed(1), face: s.fontFamily, bg: s.backgroundColor }; });
  });
  ok("a photo wears both its captions, where they were put and as they were dressed", caps.length === 2 && /Spectra/.test(caps[0].text) && Math.abs(caps[0].y - 0.86) < 0.03 && /twice a night/.test(caps[1].text) && Math.abs(caps[1].y - 0.2) < 0.03 && Math.abs(caps[1].turn + 7) < 0.5 && /Cinzel/.test(caps[1].face) && caps[1].bg === "rgba(8, 9, 12, 0.66)", JSON.stringify(caps));
  await p.shot("2-captions");

  // The end of the trip is when somebody most wants to pass it on.
  await p.go("about:blank"); await p.go(`${w.site}/#m/m020`, ".story"); await sleep(300);
  await p.key("ArrowRight");
  ok("after the last photo the map comes back, and the sign says Share", (await p.gone(".story")) && await p.until(() => document.querySelector(".sign")?.textContent.includes("Share")), await p.text(".sign"));
  await p.press(".go .sign");
  ok("...and it shares the trip, not the photo it ended on", await p.until(async () => (await navigator.clipboard.readText()) === `${location.origin}/`), await p.ask(() => navigator.clipboard.readText()));
  await p.shot("3-the-end", { map: true });
}

// The photo's full copy takes ages on 1.5 KB/s. Its thumbnail, already on the
// device, stands in at once; something says the rest is coming; the clock does
// not run until it has. Never a dark screen.
export async function slow({ ok, start }) {
  const w = await start(), p = await w.visit("/", ".tick");
  await p.page.waitForFunction(() => { const i = document.querySelector('.tick[data-id="m013"] img'); i?.scrollIntoView(); return i && i.complete && i.naturalWidth > 0; }, { timeout: 15000 });
  await setNetwork(p.page.browser(), p.page, { offline: false, latency: 300, downloadThroughput: 1500, uploadThroughput: 1500 }, w.site);
  await p.press('.tick[data-id="m013"]'); await p.seen(".story");
  const fills = () => p.ask(() => [...document.querySelectorAll(".story .fill")].map((f) => f.style.width).filter((v) => v !== "0%" && v !== "100%"));
  ok("the thumbnail is there, sharp, before the photo is", await p.until(() => { const i = document.querySelector(".story img.placeholder"); return !!i && i.complete && i.naturalWidth > 0 && getComputedStyle(i).opacity === "1"; }, 3000));
  await sleep(1200);
  ok("the photo is still on its way, and that is said", !(await p.has(".story img.media.loaded")) && (await p.has('.story .loading[role="status"]')));
  ok("the clock waits for it", (await fills()).length === 0, JSON.stringify(await fills()));
  await p.shot("1-waiting");
  await setNetwork(p.page.browser(), p.page, { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }, w.site);
  ok("it fades in when it lands", await p.seen(".story img.media.loaded", 20000));
  ok("...and the clock starts", await p.until(() => [...document.querySelectorAll(".story .fill")].some((f) => { const v = parseFloat(f.style.width); return v > 0 && v < 100; })));
}

// Whether a picture fills the frame or is shown whole is decided by how much
// filling would throw away, against the frame actually on the screen.
export async function shapes({ ok, start }) {
  const w = await start();
  const fit = (p) => p.ask(() => {
    const el = document.querySelector(".story .media"), r = el.getBoundingClientRect(), f = document.querySelector(".story").getBoundingClientRect(), round = (n) => +n.toFixed(1);
    return { whole: el.classList.contains("contain"), backdrop: !!document.querySelector(".story img.backdrop"), w: round(r.width), h: round(r.height), fw: round(f.width), fh: round(f.height), ratio: round((r.width / r.height) * 100) / 100 };
  });
  const p = await w.visit("/", ".tick");
  for (const [id, shape, whole, ratio] of [["m010", "9:16, straight off a phone", false], ["m013", "3:4", true, 0.75], ["m008", "square", true, 1], ["m005", "4:3 on its side", true, 1.33]]) {
    await p.go(`${w.site}/#m/${id}`, ".story .media"); await p.seen(".story .media.loaded", 15000); await sleep(400);
    const f = await fit(p);
    if (whole) ok(`${shape}: shown whole, the element being the picture and not a hole round it`, f.whole && f.backdrop && Math.abs(f.ratio - ratio) < 0.02 && f.w <= f.fw + 1 && f.h < f.fh - 2, JSON.stringify(f));
    else ok(`${shape}: fills the frame, with nothing blurred behind it`, !f.whole && !f.backdrop && f.w >= f.fw - 1 && f.h >= f.fh - 1, JSON.stringify(f));
    const png = await p.shot(id);
    if (id === "m005") {
      const photo = await band(png, [0.1, 0.42, 0.9, 0.58]), above = await band(png, [0.1, 0.22, 0.9, 0.3]);
      ok("...the middle of the screen is the sharp, bright photo", photo.contrast > 4 && photo.luma > 100, JSON.stringify(photo));
      ok("...and above it is a dim blur of the same photo, not a slab of grey", above.contrast < 2 && above.luma < 90, JSON.stringify(above));
    }
  }
  await p.page.setViewport({ width: 844, height: 390, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await p.go(`${w.site}/#m/m010`, ".story .media.loaded"); await sleep(400);
  const side = await fit(p);
  ok("the phone on its side: an upright photo is shown whole, top to bottom", side.whole && Math.abs(side.h - side.fh) < 2, JSON.stringify(side));
  await p.shot("on-its-side");
  const d = await w.visit("/#m/m010", ".story .media.loaded", { w: 1440, h: 900, touch: false, dpr: 1 }); await sleep(400);
  const desk = await fit(d);
  ok("at a desk it lies clear of every edge, like a print", desk.whole && desk.h < desk.fh - 40 && desk.h > desk.fh * 0.85, JSON.stringify(desk));
  await d.shot("desk");
}

// The walk is the gallery's own choice, and off until it is made.
export async function walk({ ok, start, note }) {
  const w = await start(), p = await w.visit("/", ".tick");
  const said = () => p.ask(() => { const { legs, stops } = document.querySelector(".map").dataset; return { legs: +legs, stops: +stops }; });
  const ground = async () => (await p.page.screenshot({ clip: { x: 0, y: 120, width: 390, height: 360 }, encoding: "base64" }));
  await p.shot("1-without", { map: true });
  ok("a gallery that did not ask for the walk has no line and no numbers", JSON.stringify(await said()) === '{"legs":0,"stops":0}', JSON.stringify(await said()));
  const bare = await ground();

  await w.api("PATCH", `galleries/${DEMO}`, { route: true });
  await p.reload(".tick"); await p.page.waitForSelector('.map[data-idle="1"]', { timeout: 20000 });
  const { walks } = await w.published();
  ok("asked for but not yet measured, it is drawn and claims no distance", (await said()).legs === 13 && walks === undefined && (await p.count(".leg")) === 0, JSON.stringify(await said()));
  let painted = false;   // WebGL paints on its own time
  for (let i = 0; i < 30 && !painted; i++) { painted = (await ground()) !== bare; if (!painted) await sleep(200); }
  ok("...and it really is painted, on the map that needs no key", painted);

  const hops = await w.walked();
  note(`${hops.length} hops: ${hops.map((h) => prettyDistance(h.m)).join(" ")}`);
  await p.reload(".leg");
  ok("measured, it says how far each walk was", JSON.stringify((await p.texts(".leg")).sort()) === JSON.stringify(hops.map((h) => prettyDistance(h.m)).sort()), (await p.texts(".leg")).join(" "));
  ok("every place wears one number, however often it was gone back to", (await said()).stops === 13 && (await p.texts(".gpin .n.on")).map(Number).sort((a, b) => a - b).join() === "1,2,3,4,5,6,7,8,9,10,11,12,13", (await p.texts(".gpin .n.on")).join());
  await p.shot("2-walked", { map: true });
  // The earlier stop lies on top, and a number under it was left half showing.
  const n = await p.ask(() => {
    const pins = [...document.querySelectorAll(".gpin")].map((e) => { const r = e.querySelector(".ring").getBoundingClientRect(), n = e.querySelector(".n"); return { n: +n.textContent, side: n.dataset.side, x: r.left + r.width / 2, y: r.top + r.height / 2, r: r.width / 2, box: n.getBoundingClientRect() }; });
    const behind = (p, left) => pins.some((q) => q.n < p.n && [0.25, 0.5, 0.75].some((fx) => [0.25, 0.5, 0.75].some((fy) => Math.hypot(left + fx * p.box.width - q.x, p.box.top + fy * p.box.height - q.y) < q.r)));
    const shown = pins.filter((p) => p.side !== "none");
    return { shown: shown.length, cut: shown.filter((p) => behind(p, p.box.left)).map((p) => p.n), wouldBe: pins.filter((p) => behind(p, p.x + 29 - p.box.width)).map((p) => p.n), said: document.querySelector(".map").dataset.numbers };
  });
  ok("no number is half behind somebody else's photo, though left where they were some would be", n.shown > 0 && !n.cut.length && n.wouldBe.length > 0 && n.said === `${n.shown}/13`, JSON.stringify(n));
  ok("...the same numbers the strip and the itinerary use", (await p.text('.tick[data-id="m007"] .n')) === (await p.text(".gpin[data-place='g:ChIJseedmbs'] .n")), `${await p.text('.tick[data-id="m007"] .n')}`);
  await p.press(".stops");
  const plan = itineraryOf((await w.published()).moments, { route: true, walks: (await w.published()).walks });
  ok("...where every stop but the first says how far it was from the last", (await p.texts(".sheet .walk")).join() === plan.visits.slice(1).map((v) => v.walk).join(), (await p.texts(".sheet .walk")).join(" "));
  await p.shot("3-itinerary");
  // Thirteen pins, stacked in the order of the walk, on the map that does not
  // fence them in: they lay on this list, and on the photographs.
  ok("...with no pin lying on it", !(await p.through(".sheet")), await p.through(".sheet"));
  await p.back();
  await p.press("nav.bar .chip", "Activities");
  const few = await said();
  ok("narrowing the trip threads what is left, with no line to a pin that is gone", await p.until((n) => +document.querySelector(".map").dataset.legs < n, 3000, hops.length) && (await said()).stops < 13, JSON.stringify(few));
}

// Google's map, which is the one production runs. The script is a stand-in
// (lib/gmaps-stub.js): no key and no network, but the geometry is real.
export async function google({ ok, start }) {
  const w = await start({ google: true }), p = await w.visit("/", '.map[data-engine="google"] .gpin');
  const { moments } = await w.published(), at = (place) => pinOf(moments, place);
  const places = new Map(moments.filter(hasCoords).map((m) => [placeKey(m), m]));
  const settled = () => p.until(() => document.querySelector(".map").dataset.idle === "1" && /^\d+\/\d+$/.test(document.querySelector(".map").dataset.labels ?? ""));
  const names = () => p.ask(() => {
    const view = document.querySelector(".map").getBoundingClientRect();
    const on = [...document.querySelectorAll(".gpin .label")].filter((e) => !e.classList.contains("crowded")).map((e) => ({ e, r: e.getBoundingClientRect() })).filter(({ r }) => r.right > view.left && r.left < view.right && r.bottom > view.top && r.top < view.bottom);
    const cover = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
    let clash = 0, buried = 0, over = 0;
    on.forEach((a, i) => { for (const b of on.slice(i + 1)) if (cover(a.r, b.r) > 1) clash++; });
    for (const { e, r } of on) {
      for (const ring of document.querySelectorAll(".gpin .ring")) if (!e.parentElement.contains(ring) && cover(r, ring.getBoundingClientRect()) / (r.width * r.height) > 0.05) { buried++; break; }
      if (r.left < view.left - 1 || r.right > view.right + 1) over++;
    }
    return { showing: on.map(({ e }) => e.querySelector(".nm").textContent), clash, buried, over, says: document.querySelector(".map").dataset.labels };
  });
  await settled();
  ok("a configured key brings Google's map, and asks for nothing it does not use", p.asked.length === 1 && p.asked[0].includes("key=e2e-fake-key") && !/marker/.test(p.asked[0]), p.asked.join(" "));
  ok("one pin a place, each of them a photo", (await p.count(".gpin")) === places.size && (await p.page.$$eval(".gpin .ring img", (is) => is.every((i) => /^\/media\//.test(i.getAttribute("src"))))), `${await p.count(".gpin")} for ${places.size}`);
  ok("...standing where its photo was taken", await p.ask((want) => {
    const { map } = window.__gmaps, view = map.el.getBoundingClientRect(), size = 256 * 2 ** map.zoom;
    const px = ({ lat, lng }) => { const s = Math.sin((lat * Math.PI) / 180); return { x: (0.5 + lng / 360 - map.at.x) * size + view.width / 2 + view.left, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI) - map.at.y) * size + view.height / 2 + view.top }; };
    return want.every(([key, m]) => { const r = document.querySelector(`.gpin[data-place="${key}"] .ring`).getBoundingClientRect(), q = px(m); return Math.hypot(r.left + r.width / 2 - q.x, r.top + r.height / 2 - q.y) < 3; });
  }, [...places].map(([k, m]) => [k, { lat: m.lat, lng: m.lng }])));
  ok("the whole trip is on the screen, clear of what lies on the map", await p.ask(() => {
    const top = Math.max(...[...document.querySelectorAll(".chrome a, .chrome button")].map((e) => e.getBoundingClientRect().bottom)), map = document.querySelector(".map").getBoundingClientRect();
    return [...document.querySelectorAll(".gpin .ring")].every((e) => { const r = e.getBoundingClientRect(); return r.top >= top && r.bottom <= map.bottom && r.left >= 0 && r.right <= innerWidth; });
  }));
  ok("a pin wears the place's name, and Google's rating where there is one", (await p.text(`${at("Maxwell Food Centre")} .label`)) === "Maxwell Food Centre4.4★" && (await p.text(`${at("Tiong Bahru")} .label`)) === "Tiong Bahru", await p.text(`${at("Maxwell Food Centre")} .label`));
  // How many photos are there is a number nobody asked for, in the first place
  // the eye lands. A pin's number is which stop it was, and only with the walk.
  ok("no pin says a number that means nothing", (await p.texts(".gpin .ring .n")).every((t) => t === ""));

  // From this far away the places round the bay are a few pixels apart.
  const far = await names();
  await p.shot("1-whole-trip");
  ok("from far away the names thin out until none lies on another or behind a photo", far.clash === 0 && far.buried === 0 && far.over === 0 && far.showing.length >= 3, JSON.stringify(far));
  ok("...which is a decision it made and reports, not one it never got to", +far.says.split("/")[0] < +far.says.split("/")[1], far.says);
  ok("...and never a photo: that is the thing you press", (await p.count(".gpin .ring")) === places.size);
  await p.ask(() => { const { map } = window.__gmaps; map.panTo({ lat: 1.2822, lng: 103.857 }); map.setZoom(15); }); await sleep(700);
  const near = await names();
  ok("closer in, there is room for them again", ["Marina Bay Sands", "Gardens by the Bay", "Lau Pa Sat"].every((n) => near.showing.some((s) => s === n)) && !(far.showing.includes("Marina Bay Sands") && far.showing.includes("Gardens by the Bay")) && near.clash === 0, `${far.showing.join(", ")} -> ${near.showing.join(", ")}`);
  await p.shot("2-closer");
  await p.reload(".gpin"); await settled();
  await p.press('.tick[data-id="m003"]'); await p.seen(".story"); await p.key("Escape"); await p.gone(".story"); await sleep(700);
  const picked = await names();
  ok("the place just looked at is named even in the thick of it, and the others make way for it", picked.showing.includes("Maxwell Food Centre") && !far.showing.includes("Maxwell Food Centre") && picked.clash === 0, picked.showing.join(", "));

  // A finger on the map: from then on it is theirs, with a way back.
  await p.reload(".gpin"); await settled();
  const home = await p.ask(() => ({ ...window.__gmaps.map.at, z: window.__gmaps.map.zoom }));
  await p.swipe([200, 520], [90, 560]);
  ok("dragging the map moves it, and offers the way back", (await p.seen(".whole")) && await p.ask((h) => Math.abs(window.__gmaps.map.at.x - h.x) * 256 * 2 ** h.z > 60, home));
  await p.press(".whole");
  ok("...which is back exactly", await p.until((h) => Math.hypot(window.__gmaps.map.at.x - h.x, window.__gmaps.map.at.y - h.y) < 1e-9 && window.__gmaps.map.zoom === h.z, 3000, home));

  // By one of its photos, even: a hand on a map lands on whatever is there.
  const pin = await p.ask((s) => { const r = document.querySelector(s).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }, `${at("Siloso Beach")} .ring`);
  await p.swipe(pin, [pin[0] + 120, pin[1] - 40]);
  ok("...even when it is one of the photos the finger lands on, which is not a press", (await p.seen(".whole")) && !(await p.has(".story")));
  await p.press(".whole"); await p.gone(".whole"); await sleep(200);

  await p.press(`${at("Siloso Beach")} .ring`);
  ok("one press on a pin and its story is open", (await p.seen(".story")) && /^Siloso Beach/.test(await p.text(".story header")), await p.text(".story header"));
  await p.key("Escape"); await p.gone(".story"); await sleep(300);
  const quiet = () => p.page.$$eval(".gpin:has(.ring.seen) .nm", (ns) => ns.map((n) => n.textContent).sort().join());
  ok("one of its two photos watched: the ring is still bright", (await quiet()) === "Maxwell Food Centre", await quiet());
  await p.press(`${at("Siloso Beach")} .ring`); await p.seen(".story"); await p.key("ArrowRight"); await sleep(200); await p.key("Escape"); await p.gone(".story");
  ok("both watched: that ring goes quiet and no other", (await quiet()) === "Maxwell Food Centre,Siloso Beach", await quiet());
  ok("closing a story brings the whole trip back", await p.until((h) => Math.hypot(window.__gmaps.map.at.x - h.x, window.__gmaps.map.at.y - h.y) < 1e-9, 3000, home));
  await sleep(300);
  const label = (await names()).showing[0];
  await p.press(".gpin .label:not(.crowded)", label);
  ok("the name opens the same story as the photo", (await p.seen(".story")) && (await p.text(".story header")).startsWith(label), label);
  await p.key("Escape"); await p.gone(".story");
  ok("the map ends where the strip begins, and the strip inside the window", await p.ask(() => { const b = (s) => document.querySelector(s).getBoundingClientRect(); return Math.abs(b(".map").bottom - b(".dock").top) <= 24 && b(".tick").bottom <= innerHeight; }), await p.ask(() => { const b = (s) => document.querySelector(s).getBoundingClientRect(); return `map ${b(".map").bottom}, dock ${b(".dock").top}, tick ${b(".tick").bottom}, window ${innerHeight}`; }));

  // The walk, on this map.
  const hops = await w.walked();
  await p.reload(".leg"); await settled();
  const lines = await p.ask(() => window.__gmaps.lines.filter((l) => l.map && l.o.strokeOpacity === 0).map(({ o }) => ({ points: o.path.length, dot: o.icons[0].icon, every: o.icons[0].repeat, z: o.zIndex, press: o.clickable })));
  ok("a line for every hop, along the streets and not across them", lines.length === hops.length && lines.every((l) => l.points > 2), `${lines.length} of ${hops.length}`);
  // It shipped once in white, at a contrast of 1.1 on these tiles: not faint, absent.
  ok("...in dots of the one colour measured against this ground", lines.every((l) => l.dot.fillColor === THREAD.day.ink && l.dot.scale < 3 && /px$/.test(l.every)), JSON.stringify(lines[0]));
  ok("...under the pins and out of a finger's way", lines.every((l) => l.z === 0 && l.press === false));
  ok("...saying the walk and not the gap", JSON.stringify((await p.texts(".leg")).sort()) === JSON.stringify(hops.map((h) => prettyDistance(h.m)).sort()), (await p.texts(".leg")).join(" "));
  await p.shot("3-walked");
  await w.api("PATCH", `galleries/${DEMO}`, { route: false });
  await p.reload(".gpin"); await settled();
  ok("switched off, every line, distance and number goes with it", (await p.ask(() => window.__gmaps.lines.filter((l) => l.map && l.o.strokeOpacity === 0).length)) === 0 && !(await p.has(".leg")) && (await p.texts(".gpin .ring .n")).every((t) => t === ""));

  // What lies under the tiles shows at every pan and zoom until the new ones are
  // in: a light sheet there is a flash in the dark.
  const under = (q) => q.ask(() => {
    const { ground, el } = window.__gmaps.map, rgba = (e) => getComputedStyle(e).backgroundColor.match(/[\d.]+/g).map(Number);
    const own = rgba(ground), [r, g, b] = own[3] === 0 ? rgba(el) : own;
    return Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b);
  });
  const inked = () => JSON.stringify(window.__gmaps.map.opts.styles).includes("#13202f");
  const night = await w.visit("/", '.map[data-engine="google"] .gpin', { dark: true });
  ok("after dark the map goes dark with the page", (await night.ask(inked)) && (await under(night)) < 60, `luma ${await under(night)} under the tiles`);
  await night.shot("4-night");
  const day = await under(p); await p.front();
  await p.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
  ok("...and one that is already open turns with the device, down to what is under the tiles", day > 200 && (await p.until(inked)) && (await under(p)) < 60, `luma ${day}, then ${await under(p)}`);

  // Google unreachable: the same trip on the other map.
  const other = await w.context.newPage(); await other.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await other.setRequestInterception(true); other.on("request", (r) => (/googleapis/.test(r.url()) ? r.abort() : r.continue()));
  await other.goto(`${w.site}/`, { waitUntil: "domcontentloaded" });
  ok("when Google does not answer, the open map stands in", await other.waitForSelector(".map:not([data-engine]) .gpin", { timeout: 20000 }).then(() => true, () => false));
}

// The moment between two places. It was built to show the map travelling, and
// for a long time an opaque black sheet lay over the map while it did.
export async function next({ ok, start }) {
  const w = await start({ google: true }), hops = await w.walked(), { moments } = await w.published();
  const crossing = async (p, from, to) => {
    await p.seen(".story.handoff"); await sleep(750);   // the print has stepped back, the map has arrived
    return p.ask(async (a, b) => {
      await Promise.all(document.querySelector(".story").getAnimations().map((m) => m.finished.catch(() => {})));   // a busy machine is still at it
      const box = (s) => { const r = document.querySelector(s).getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom }; };
      return { seen: document.querySelector(`${b} .ring`).classList.contains("seen"), said: [...document.querySelectorAll(".leg")].filter((e) => e.checkVisibility()).length, hash: location.hash, bars: document.querySelectorAll(".story .bars .bar").length, hint: document.querySelector(".story .hint").textContent.trim(), board: document.querySelector(".board").textContent.replace(/\s+/g, " ").trim(), print: box(".story"), sign: box(".board"), from: box(`${a} .ring`), to: box(`${b} .ring`), W: innerWidth, H: innerHeight, legs: document.querySelector(".map").dataset.legs, walker: !!document.querySelector(".map .walker") };
    }, pinOf(moments, from), pinOf(moments, to));
  };
  const clearOf = (c) => { const top = Math.max(c.print.b, c.sign.b); return [c.from, c.to].every((r) => r.t >= top - 2 && r.b <= c.H && r.l >= 0 && r.r <= c.W); };
  for (const [name, size, step] of [["phone", {}, onward], ["desk", { w: 1440, h: 900, touch: false, dpr: 1 }, (p) => p.press(".story .turn.on")]]) {
    const p = await w.visit("/#m/m002", ".story .media", size); await sleep(700);
    const dark = await band(await p.page.screenshot(), [0.35, 0.6, 0.98, 0.95]);
    // What has to fade out frame by frame waits for a page that is busy drawing a
    // map; the print does not, and lay there between two black bars.
    await p.ask(() => { const d = document.querySelector(".story"), look = () => { if (d.classList.contains("handoff")) window.__round = getComputedStyle(d).backgroundColor; else requestAnimationFrame(look); }; look(); });
    await step(p);
    const c = await crossing(p, "Chinatown", "Maxwell Food Centre");
    const png = await p.page.screenshot({ path: path.join(w.dir, "..", "shots", `next-${name}.png`) });
    ok(`${name}: past the last photo of one place comes the first of the next`, c.hash === "#m/m003" && c.bars === 1 && /^1 \/ 1/.test(c.hint), JSON.stringify([c.hash, c.bars, c.hint]));
    ok("...announced by a signboard: where to, and how far the walk was", c.board === `Next stop Maxwell Food Centre ${prettyDistance(hops[0].m)}`, c.board);
    ok("...the photo having stepped back to a print", c.print.b - c.print.t < c.H * 0.5 && c.print.t >= 0, JSON.stringify(c.print));
    const round = await p.ask(() => window.__round);
    ok("...with none of the viewer's black round it, from the first frame on", round === "rgba(0, 0, 0, 0)", round);
    const lit = await band(png, [0.35, 0.6, 0.98, 0.95]);
    ok("...and the map is there to be seen, not behind a black sheet", lit.luma > 150 && dark.luma < 120, `luma ${dark.luma} under the story, ${lit.luma} now`);
    ok("...with both ends of the walk on it, clear of the print and the board, and only that walk", clearOf(c) && c.legs === "1", JSON.stringify(c));
    ok("...and somebody on their way along it", c.walker);
    ok("the place ahead still wears a bright ring, and how far it is is said once", !c.seen && c.said === 0, JSON.stringify([c.seen, c.said]));
    ok("it passes on its own, and the story plays on", (await handedOver(p)) && !(await p.has(".walker")) && (await p.hash()) === "#m/m003" && await p.until(() => [...document.querySelectorAll(".story .fill")].some((f) => parseFloat(f.style.width) > 0)));
    await p.ask(() => localStorage.clear());   // the next one has not been here
    await p.page.close();
  }
  // They went from Gardens by the Bay back to Marina Bay Sands, and only then
  // out to East Coast Park. The story goes by place, so it crosses straight
  // over: a walk nobody took, which has no length and no line.
  const p = await w.visit("/#m/m009", ".story .media"); await sleep(500); await onward(p);
  const c = await crossing(p, "Gardens by the Bay", "East Coast Park");
  ok("between two places nobody walked between, it claims no walk", c.board === "Next stop East Coast Park" && c.legs === "0" && !c.walker, c.board);
  ok("...and still shows where both of them are", clearOf(c), JSON.stringify(c));
}

export async function desk({ ok, start }) {
  const w = await start({ google: true }); await w.walked();
  await w.context.overridePermissions(w.site, ["clipboard-read", "clipboard-write", "clipboard-sanitized-write"]);
  const p = await w.visit("/", ".gpin", { w: 1440, h: 900, touch: false, dpr: 1 });
  const { moments } = await w.published(), at = (place) => pinOf(moments, place);
  ok("the itinerary stands beside the map: heading, description, days and stops", (await p.text(".panel h1 .title")) === "Singapore, March 2026" && /hawker centres/.test(await p.text(".panel .about")) && (await p.count(".panel .stop")) === 14, await p.text(".panel .about"));
  ok("...and no strip: it would say the same thing twice", !(await p.has(".dock")));
  const controls = ".panel .sign, .panel .share button, .panel .chip, .corner button, .chrome a, .chrome button";
  await p.shot("1-1440", { map: true });
  ok("nothing lies on anything else", !(await p.untidy(controls)), await p.untidy(controls));
  await p.page.hover(`.panel .stop[data-place="${placeKey(moments.find((m) => m.place === "Tiong Bahru"))}"]`);
  ok("pointing at a stop makes its pin answer", await p.seen(`${at("Tiong Bahru")}.near`));
  await p.press(".panel h3 button", "Botanic Gardens");
  ok("pressing its name takes the map there", await p.until((s) => { const r = document.querySelector(`${s} .ring`).getBoundingClientRect(), m = document.querySelector(".map").getBoundingClientRect(); return Math.hypot(r.left + r.width / 2 - m.left - m.width / 2, r.top + r.height / 2 - m.top - m.height / 2) < 4 && window.__gmaps.map.zoom >= 15; }, 4000, at("Botanic Gardens")));
  await p.shot("2-one-place", { map: true });
  const z = await p.ask(() => window.__gmaps.map.zoom);
  await p.press('[aria-label="Zoom in"]');
  ok("a mouse has buttons to zoom with", (await p.ask(() => window.__gmaps.map.zoom)) === z + 1);
  // The pin moves with the map under the cursor, so letting go is a click on it.
  const m = p.page.mouse, [x, y] = await p.ask((s) => { const r = document.querySelector(s).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }, `${at("Botanic Gardens")} .ring`);
  await m.move(x, y); await m.down(); await m.move(x + 60, y + 30, { steps: 6 }); await m.up(); await sleep(300);
  ok("dragging the map by a photo is not pressing the photo", !(await p.has(".story")) && await p.ask((s, at) => Math.abs(document.querySelector(s).getBoundingClientRect().left - at) > 30, `${at("Botanic Gardens")} .ring`, x - 28));
  await p.press(".whole"); await p.gone(".whole");
  await p.press(".panel .share button", "Share");
  ok("Share puts the link on the clipboard and says so", await p.until(async () => (await navigator.clipboard.readText()) === `${location.origin}/`) && /Copied/.test(await p.text(".panel .share .words")));

  await p.press(".panel .go .sign");
  ok("Start opens the first photo", (await p.seen(".story .media.loaded", 15000)) && (await p.hash()) === "#m/m001", await p.hash());
  await p.key(" ");
  await p.shot("3-photo");
  const inside = ".story .turn, .story header a, .story header button";
  ok("...with everything on it in reach and in the window", !(await p.untidy(inside)), await p.untidy(inside));
  await p.press(".story .turn.on"); ok("a button goes on", (await p.hash()) === "#m/m002", await p.hash());
  await p.press(".story .turn.back"); ok("...and back", (await p.hash()) === "#m/m001", await p.hash());
  await p.key("ArrowRight"); ok("so do the arrow keys", (await p.hash()) === "#m/m002", await p.hash());
  await p.key("Escape");
  ok("Escape closes it, and the hand is back on the button that opened it", (await p.gone(".story")) && await p.ask(() => document.activeElement?.closest(".go") !== null));

  // Turned, narrowed, widened: one map all along, never a new one to pay for.
  await p.ask(() => { document.querySelector(".map").dataset.mine = "1"; });
  for (const [width, height] of [[1920, 1080], [900, 700], [1024, 768], [390, 844], [1440, 900]]) {
    await p.page.setViewport({ width, height, deviceScaleFactor: 1 }); await sleep(500);
    const beside = width >= 900;
    ok(`${width} by ${height}: ${beside ? "the panel" : "the dock"}, and nothing out of place`, (await p.has(beside ? ".panel" : ".dock")) && !(await p.untidy(beside ? controls : CONTROLS)), await p.untidy(beside ? controls : CONTROLS));
    await p.shot(`4-${width}`, { map: true });
  }
  ok("...and it was one map the whole time", (await p.attr(".map", "data-mine")) === "1" && p.asked.length === 1, `${p.asked.length} loads`);
}

export async function counts({ ok, start }) {
  const w = await start(), p = await w.visit("/", ".tick");
  // The number belongs to the photo: somebody in front of one picture is not
  // asking how many opened the link, and a gallery's total tells its owner
  // nothing about which picture people stopped on.
  ok("no count over the gallery", !(await p.has(".views")));
  await p.press('.tick[data-id="m008"]');
  ok("the photo you are looking at carries its own", await p.seen(".story footer .views", 10000));
  ok("...a real number, whole on hover and read aloud as views", (await p.text(".story .n-views")) === "1" && (await p.attr(".story footer .views", "title")) === "1 view" && /view$/.test(await p.text(".story footer .views")), await p.attr(".story footer .views", "title"));
  await p.shot("1-one-view");
  await p.key("ArrowRight");
  ok("the next photo counts for itself", await p.until(() => location.hash === "#m/m009" && document.querySelector(".story .n-views")?.textContent === "1"));
  const again = await w.visit("/#m/m008", ".story");
  ok("the same person the same day is still one view", await again.until(() => document.querySelector(".story .n-views")?.textContent === "1"), await again.text(".story .n-views"));
  const seen = (await w.photos()).filter((m) => m.views > 0).map((m) => m.id).sort();
  ok("whoever's trip it is sees which photos were looked at", seen.join() === "m008,m009", seen.join());
}

export async function here({ ok, start }) {
  const w = await start({ google: true }), p = await w.visit("/", ".gpin");
  const find = '[aria-label="Show my location"]';
  await w.context.overridePermissions(w.site, ["geolocation"]);
  await p.page.setGeolocation({ latitude: 1.3521, longitude: 103.8198, accuracy: 18 });
  ok("nobody is asked where they are until they press the button", (await p.has(find)) && (await p.attr(".map", "data-me")) === "0");
  await p.press(find);
  ok("then they are on the map, and the map has gone there", (await p.seen(".mepin", 12000)) && await p.until(() => { const c = window.__gmaps.map.getCenter(); return Math.abs(c.lat() - 1.3521) < 1e-6 && Math.abs(c.lng() - 103.8198) < 1e-6; }));
  ok("...with how sure the phone is drawn round them", await p.ask(() => window.__gmaps.circles.some((c) => c.map && c.o.radius === 18)));
  await p.shot("1-found");
  await p.press('[aria-label="Hide my location"]');
  ok("pressed again, it is taken off and forgotten", (await p.gone(".mepin")) && (await p.has(find)) && await p.ask(() => window.__gmaps.circles.every((c) => !c.map)));
  // Two answers a phone gives instead of a place. Neither may leave the button hanging.
  await w.context.clearPermissionOverrides();
  const q = await w.visit("/", ".gpin");
  await q.page.evaluate(() => { navigator.geolocation.watchPosition = (_, no) => { setTimeout(() => no({ code: 1 }), 20); return 1; }; navigator.geolocation.getCurrentPosition = (_, no) => setTimeout(() => no({ code: 1 }), 20); });
  await q.press(find);
  ok("refused, it says so in a word and stands ready to be asked again", await q.until(() => /^Location is blocked$/.test(document.querySelector(".chrome .note")?.textContent ?? "")) && (await q.has(find)), await q.text(".chrome .note"));
  await q.shot("2-refused");
  ok("...with the note on nothing", !(await q.untidy(`${CONTROLS}, .chrome .note`)), await q.untidy(`${CONTROLS}, .chrome .note`));
}
