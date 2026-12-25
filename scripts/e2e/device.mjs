// What belongs to the device and not to any page: what it keeps for when there
// is no network, what the site hands it to keep, and what a hand does to a
// photo on it.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { setOffline, sleep } from "../browser.mjs";
import { DEMO } from "../lib/world.mjs";

// Everything looked at is kept, without a button, and a new version takes over
// without a megabyte of map to download first: that failed on a real phone,
// where the worker never finished installing on a slow link and the old site
// went on being served.
export async function offline({ ok, start, expect }) {
  expect(/ERR_INTERNET_DISCONNECTED|ERR_CONNECTION_REFUSED|ERR_FAILED|http 503|status of 503/);
  const w = await start(), p = await w.visit("/", ".tick");
  const kept = (cache) => p.ask(async (n) => (await (await caches.open(n)).keys()).map((r) => new URL(r.url).pathname), cache);
  const shells = () => p.ask(async () => (await caches.keys()).filter((n) => n.startsWith("itineris-viewer-shell-")));
  await p.ask(() => navigator.serviceWorker.ready);
  await p.reload(".tick"); await p.page.waitForSelector('.map[data-idle="1"]', { timeout: 30000 });
  const map = (u) => /maplibre-/.test(u);
  ok("the map's code is kept once used, apart from the site's own", (await kept("itineris-viewer-assets")).some(map) && !(await kept((await shells())[0])).some(map), (await kept("itineris-viewer-assets")).join());

  // A tab left open while a release comes out is told; whoever opens the page
  // after one is simply shown it. For a long time they were not: the page came
  // off the device first, and what was new turned up a visit late.
  const stamp = () => p.attr('meta[name="itineris-version"]', "content");
  w.nginx.release("2.0.0");
  await p.ask(() => navigator.serviceWorker.getRegistration().then((r) => r.update()));
  ok("a page left open is offered the new version once it is ready", await p.seen("#itineris-update", 20000), await p.text("#itineris-update"));
  ok("...with the old one cleared away, and the map not fetched again", (await shells()).join() === "itineris-viewer-shell-live-e2e2.0.0" && (await kept("itineris-viewer-assets")).some(map), (await shells()).join());
  await p.shot("1-a-new-version");
  const bad = await p.untidy("#itineris-update, .dock .sign, .chrome a, .chrome button");
  ok("...lying on nothing", !bad, bad);
  await p.press("#itineris-update"); await p.page.waitForSelector(".tick");
  ok("one press and it is the new one, with nothing left to say", (await stamp()) === "2.0.0" && await p.gone("#itineris-update"), await stamp());
  w.nginx.release("3.0.0");
  await p.reload(".tick");
  ok("the first visit after a release shows it", (await stamp()) === "3.0.0", await stamp());
  const caughtUp = await p.until(async () => (await caches.keys()).filter((n) => n.startsWith("itineris-viewer-shell-")).join() === "itineris-viewer-shell-live-e2e3.0.0" && navigator.serviceWorker.controller?.state === "activated", 20000);
  await sleep(400);   // time enough to be told
  ok("...and nobody is told to reload what is new already", caughtUp && !(await p.has("#itineris-update")), (await shells()).join());

  // One photo looked at while there is a network, and then there is none.
  await p.press(".tick"); await p.page.waitForSelector(".story img.media.loaded");
  await p.key("Escape"); await p.gone(".story"); await p.page.waitForSelector('.map[data-idle="1"]', { timeout: 30000 });
  await setOffline(w.context.browser(), p.page, true, w.site); w.nginx.kill();
  await p.reload(".tick");
  ok("with no network at all the trip opens, whole", (await p.text("h1 .title")) === "Singapore, March 2026" && (await p.count(".tick")) === 20);
  ok("...from the worker's copy and not by luck", (await p.ask(() => fetch("/data/home.json").then((r) => r.headers.get("x-itineris-cache")))) === "fallback");
  ok("...and says so, in a word", await p.until(() => /^(Offline|Saved copy)$/.test(document.querySelector(".chrome .note, .chrome .state, .chrome [role=status]")?.textContent.trim() ?? "")), await p.ask(() => document.querySelector(".chrome")?.textContent.replace(/\s+/g, " ").trim()));
  ok("...its photographs in the strip", await p.until(() => { const im = [...document.querySelectorAll(".tick img")].filter((i) => i.getBoundingClientRect().left < innerWidth); return im.length > 2 && im.every((i) => i.complete && i.naturalWidth > 0); }));
  ok("...and its map underneath", await p.until(() => document.querySelector('.map[data-idle="1"]') !== null, 30000));
  await p.shot("2-offline");
  await p.press(".tick");
  ok("the photo that was looked at is still there to look at", await p.until(() => { const i = document.querySelector(".story img.media.loaded"); return !!i && i.naturalWidth > 0; }));
  await p.key("Escape");
  await setOffline(w.context.browser(), p.page, false, w.site); await w.nginx.start();
}

export async function served({ ok, start }) {
  const w = await start(), get = (at) => fetch(`${w.site}${at}`), html = await (await get("/")).text();
  const type = (r) => (r.headers.get("content-type") ?? "").split(";")[0];
  // Every picture the page, the home screen or a chat might ask for, and it is one.
  const icons = ["/mark-96.png", "/favicon.ico", "/favicon-16.png", "/favicon-32.png", "/icon-192.png", "/icon-512.png", "/icon-maskable-512.png", "/apple-touch-icon.png", "/og-card.jpg"];
  const got = await Promise.all(icons.map(async (at) => { const r = await get(at); return `${at} ${r.status} ${type(r)} ${(await r.arrayBuffer()).byteLength}`; }));
  ok("the mark in every size it is asked for", got.every((s) => / 200 image\/(png|jpeg|x-icon|vnd\.microsoft\.icon) [1-9]/.test(s)), got.filter((s) => !/ 200 image/.test(s)).join(" | "));
  const card = await get("/og-card.jpg").then((r) => r.arrayBuffer());
  ok("...the card for a chat light enough for the strictest of them", card.byteLength < 300 * 1024, `${Math.round(card.byteLength / 1024)} KB`);
  const r = await get("/manifest.webmanifest"), manifest = await r.json();
  ok("the home screen gets an icon for its circle and a colour that is ours", type(r) === "application/manifest+json" && manifest.icons.some((i) => i.purpose === "maskable" && i.sizes === "512x512") && manifest.icons.every((i) => icons.includes(i.src)) && html.includes(`content="${manifest.theme_color}"`), manifest.theme_color);
  const links = [...html.matchAll(/<link rel="(?:icon|apple-touch-icon)" href="([^"]+)"/g)].map((m) => m[1]);
  ok("the page names nothing it does not have", links.length >= 3 && links.every((l) => icons.includes(l)), links.join());
  const stamped = html.match(/name="itineris-version" content="([^"]+)"/)?.[1] ?? "";
  const p = await w.visit("/", ".tick");
  ok("which build it is can be read off the page, and the running app agrees", /^\d+\.\d+\.\d+$/.test(stamped) && (await p.attr("main", "data-app-version")) === stamped, `${stamped} ${await p.attr("main", "data-app-version")}`);
  ok("what is published says nothing about whoever published it", !/uploadedBy|editedBy|filename|camera|original|example\.com/.test(JSON.stringify(await w.published())));
  const reach = await Promise.all(["/library/moments.json", "/data/moments.json", "/originals/", "/users/", "/data/previews/"].map(async (at) => { const x = await get(at); return `${at} ${x.status} ${/uploadedBy|editedBy/.test(await x.text()) ? "PRIVATE" : ""}`; }));
  ok("the library itself cannot be reached at all", reach.every((s) => !s.includes("PRIVATE")) && / 404 /.test(reach[1]), reach.join(" | "));
}

// The one gesture that shares a frame with four others: tap to go on, swipe to
// change photo, drag down to put away, hold to pause. Every touch goes through
// the renderer's own input path (touch-action, pointer capture, synthesis),
// because an event made by hand passes against code no finger could work.
export async function pinch({ ok, start, note }) {
  const w = await start(), MID = { x: 195, y: 420 };
  // A new tab for every photo opened. After two fingers and a page load, Chrome
  // stops passing touches on to any page at all, a plain text file included.
  let p = null, cdp = null;
  const open = async (id, media = "img.media.loaded") => { await p?.page.close(); p = await w.visit(`/#m/${id}`, `.story ${media}`); cdp = await p.page.createCDPSession(); await sleep(400); };
  const touch = (type, pts) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: pts.map((t, i) => ({ x: Math.round(t.x), y: Math.round(t.y), id: i + 1, radiusX: 12, radiusY: 12, force: 1 })) });
  // Two fingers about a midpoint, in steps, the way a hand moves. Gives back
  // the letting go, so that the middle of it can be looked at.
  async function spread(from, to, steps = 10) {
    const at = (d) => [{ x: MID.x - d / 2, y: MID.y }, { x: MID.x + d / 2, y: MID.y }];
    await touch("touchStart", at(from));
    for (let i = 1; i <= steps; i++) { await touch("touchMove", at(from + (to - from) * (i / steps))); await sleep(16); }
    // The last of it is drawn a frame after it is sent, and a slow machine was
    // looked at in between.
    await p.ask(() => new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn))));
    return async () => { await touch("touchEnd", []); await sleep(340); };
  }
  const zoomIn = async (to = 300) => (await spread(80, to))();
  const drag = async (a, b, steps = 8) => {
    await touch("touchStart", [a]);
    for (let i = 1; i <= steps; i++) { await touch("touchMove", [{ x: a.x + ((b.x - a.x) * i) / steps, y: a.y + ((b.y - a.y) * i) / steps }]); await sleep(16); }
    await touch("touchEnd", []); await sleep(340);
  };
  const tap = async (at) => { await touch("touchStart", [at]); await sleep(40); await touch("touchEnd", []); await sleep(340); };
  const frame = () => p.ask(() => {
    const el = document.querySelector(".story"); if (!el) return null;
    const s = getComputedStyle(el), m = new DOMMatrixReadOnly(getComputedStyle(el.querySelector(".media")).transform);
    return { z: +s.getPropertyValue("--z"), x: parseFloat(s.getPropertyValue("--zx")), y: parseFloat(s.getPropertyValue("--zy")), zoomed: el.classList.contains("zoomed"), pinching: el.classList.contains("pinching"), drawn: [m.a, m.e, m.f].map((v) => +v.toFixed(2)).join() };
  });
  // The same, once it has stopped easing: how long that takes is the machine's
  // business, and a busy one was caught halfway.
  const rest = async () => { await p.until(() => document.querySelector(".story .media").getAnimations().every((a) => a.playState !== "running"), 3000); return frame(); };
  // How far a photo this size may be moved before its edge shows.
  const room = () => p.ask(() => {
    const el = document.querySelector(".story"), r = el.getBoundingClientRect(), i = el.querySelector("img.media"), z = +getComputedStyle(el).getPropertyValue("--z");
    const k = (i.classList.contains("contain") ? Math.min : Math.max)(r.width / i.naturalWidth, r.height / i.naturalHeight) * z;
    return { x: Math.max(0, (i.naturalWidth * k - r.width) / 2), y: Math.max(0, (i.naturalHeight * k - r.height) / 2) };
  });
  // How much of the bars has been filled: the clock itself, and not a guess at it.
  const clock = () => p.ask(() => [...document.querySelectorAll(".story .bar .fill")].reduce((a, e) => a + (parseFloat(e.style.width) || 0), 0));

  await open("m001");
  ok("a photo nobody has touched is drawn as it is", (await frame()).drawn === "1,0,0", (await frame()).drawn);
  const letGo = await spread(80, 300), during = await frame();
  ok("two fingers spreading bring it closer, with nothing easing behind them", during.z > 1.5 && +during.drawn.split(",")[0] > 1.5 && during.pinching, JSON.stringify(during));
  await p.shot("1-closer");
  await letGo();
  const held = await frame();
  ok("let go, it stays", Math.abs(held.z - during.z) < 0.01 && held.zoomed && !held.pinching, `${held.z}`);
  const still = await clock(); await sleep(1300);
  ok("...and so does the clock: nothing moves on under somebody looking closely", Math.abs((await clock()) - still) < 1, `${still.toFixed(1)}% then ${(await clock()).toFixed(1)}%`);
  await drag({ x: 300, y: 420 }, { x: 60, y: 420 });
  ok("a sideways drag moves the photo, not on to the next one", (await p.hash()) === "#m/m001" && Math.abs((await frame()).x - held.x) > 20, `${held.x} then ${(await frame()).x}`);
  await drag({ x: 195, y: 300 }, { x: 195, y: 760 });
  ok("...a downward one moves it too, and does not put it away", (await frame())?.zoomed);
  await p.shot("2-moved");
  for (let i = 0; i < 6; i++) await drag({ x: 40, y: 420 }, { x: 360, y: 420 }, 4);
  ok("...as far as its edge and never past it", Math.abs((await frame()).x) <= (await room()).x + 1.5, `${(await frame()).x} of ${(await room()).x.toFixed(1)}`);
  const shows = await p.ask(() => Object.fromEntries([".bars", "footer", ".close"].map((s) => [s, +getComputedStyle(document.querySelector(`.story ${s}`)).opacity])));
  ok("the rest gets out of the way, except the way out", shows[".bars"] === 0 && shows.footer === 0 && shows[".close"] > 0.6, JSON.stringify(shows));
  await tap(MID);
  ok("a tap brings it back exactly as it was, on the same photo", (await rest()).drawn === "1,0,0" && !(await frame()).zoomed && (await p.hash()) === "#m/m001", JSON.stringify(await frame()));
  const on = await clock(); await sleep(900);
  ok("...and the clock goes on from where it stopped", on >= still - 1 && (await clock()) > on + 5, `${still.toFixed(1)}% then ${on.toFixed(1)}% then ${(await clock()).toFixed(1)}%`);
  await zoomIn(); await (await spread(300, 60))();
  ok("closed again by two fingers, it settles square and no smaller", (await rest()).z === 1 && (await frame()).drawn === "1,0,0", JSON.stringify(await frame()));
  await tap({ x: 320, y: 420 });
  ok("then a tap is a tap again", (await p.hash()) === "#m/m002", await p.hash());
  await zoomIn(); await p.key("ArrowRight"); await p.until(() => !document.querySelector(".story.handoff"));
  ok("the next photo starts as it is, whatever was done to the last", (await p.hash()) === "#m/m003" && !(await rest()).zoomed && (await frame()).drawn === "1,0,0", JSON.stringify(await frame()));
  await zoomIn(); await p.press(".story .close");
  ok("the cross closes it from anywhere", await p.gone(".story"));

  await open("m005");
  ok("a photo lying down is shown whole", await p.has(".story .media.contain"));
  await drag({ x: 195, y: 300 }, { x: 195, y: 700 });
  ok("...and pulling it down puts it away", await p.gone(".story"));
  await open("m005"); await zoomIn(320); await drag({ x: 195, y: 250 }, { x: 195, y: 780 }, 6);
  ok("...but not when it is close: there it only goes as far as its edge", (await frame())?.zoomed && Math.abs((await frame()).y) <= (await room()).y + 1.5, `${(await frame())?.y} of ${(await room()).y.toFixed(1)}`);
  await p.shot("3-lying-down");
  await p.key("Escape"); await sleep(320);
  ok("Escape undoes one thing at a time", (await p.has(".story")) && !(await frame()).zoomed);
  await p.key("Escape"); ok("...and then the next", await p.gone(".story"));

  // A trackpad has no fingers: its pinch arrives as a wheel with ctrl held.
  await open("m001");
  const wheel = (ctrlKey) => p.ask((c) => { const el = document.querySelector(".story"); el.dispatchEvent(new WheelEvent("wheel", { deltaY: -240, ctrlKey: c, clientX: innerWidth / 2, clientY: innerHeight / 2, bubbles: true, cancelable: true })); }, ctrlKey);
  await wheel(false); await sleep(200);
  ok("a scroll over a photo is only a scroll", (await frame()).z === 1);
  await wheel(true); await sleep(300);
  ok("...and a trackpad's pinch is a pinch", (await frame()).zoomed, `${(await frame()).z}`);

  try { execFileSync("ffmpeg", ["-version"], { stdio: "ignore" }); } catch { note("the video was skipped: no ffmpeg on the PATH"); return; }
  const clip = path.join(w.dir, "clip.mp4"), form = new FormData();
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=duration=25:size=360x640:rate=15", "-c:v", "libx264", "-pix_fmt", "yuv420p", clip], { stdio: "ignore" });
  form.append("files", new Blob([readFileSync(clip)], { type: "video/mp4" }), "clip.mp4"); form.append("meta", JSON.stringify({ t: "2026-03-14T14:00:00+08:00", galleries: [DEMO] }));
  const id = (await (await fetch(`${w.desk}/creator/api/upload`, { method: "POST", body: form })).json()).created?.[0]?.id;
  await w.api("PATCH", `galleries/${DEMO}`, { add: [id] });
  await open(id, "video.media"); await p.until(() => document.querySelector("video.media")?.currentTime > 0.2); await zoomIn();
  const v = await p.ask(() => { const e = document.querySelector("video.media"); return { by: +new DOMMatrixReadOnly(getComputedStyle(e).transform).a.toFixed(2), playing: !e.paused }; });
  ok("a video comes closer the same way, and plays on", v.by > 1.5 && v.playing, JSON.stringify(v));
  await tap(MID);
  ok("...and goes back the same way", (await rest()).drawn === "1,0,0" && (await p.hash()) === `#m/${id}`);
}
