// Everything production is, on this machine, and new every time it is asked
// for: the creator's server with a disk of its own, nginx in front of the built
// site, the edge that says who is signed in, and a browser that has never been
// here. Nothing a part of the suite does can reach another part, so any one of
// them can be run alone and none of them has to be run in order.
import { spawn } from "node:child_process";
import { mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { sleep, swipe, watch } from "../browser.mjs";
import { walkKey, metresBetween, stopsOf } from "../../server/route.js";
import { startAuthProxy } from "./authproxy.mjs";
import { withGoogle } from "./gmaps-stub.js";
import { serveLikeProduction } from "./nginx.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const SITE = 4331, SERVER = 4332, EDGE = 4333;
export const WHO = "e2e@example.com", DEMO = "sg2026demo";

export async function world({ browser, dir, shots, problems, seed = true, google = false, env = {} }) {
  const disk = path.join(dir, "disk");
  rmSync(dir, { recursive: true, force: true }); mkdirSync(disk, { recursive: true });
  const log = openSync(path.join(dir, "server.log"), "w"), server = `http://127.0.0.1:${SERVER}`, desk = `http://127.0.0.1:${EDGE}`;
  const child = spawn(process.execPath, ["server/index.js"], { cwd: ROOT, stdio: ["ignore", log, log],
    env: { ...process.env, ITINERIS_PORT: String(SERVER), ITINERIS_DATA_DIR: disk, ITINERIS_SEED_DIR: seed ? "seed" : "", ITINERIS_CREATOR_UI_DIR: "dist-admin", ...env } });
  for (let i = 0; i < 200; i++) { try { if ((await fetch(`${server}/creator/healthz`)).ok) break; } catch { /* starting */ } await sleep(50); }
  const edge = await startAuthProxy({ port: EDGE, target: SERVER, email: WHO });
  const nginx = await serveLikeProduction({ dir: path.join(dir, "nginx"), dataDir: disk, port: SITE, creator: SERVER, config: google ? { googleMapsApiKey: "e2e-fake-key" } : null });
  const context = await browser.createBrowserContext();
  const stage = { page: null };   // the tab in front: a browser draws no other, and a finger can reach no other

  // Whoever is signed in, talking to the server without the page.
  const api = async (method, url, body) => (await fetch(`${desk}/creator/api/${url}`, { method, ...(body && { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) })).json();
  const w = {
    dir, disk, site: nginx.url, desk, server, edge, nginx, context, api,
    photos: () => api("GET", "moments"),
    // One photo as the server has it, as soon as it has heard that much: the page
    // does not wait for it, so neither does whoever is reading this.
    async told(id, fn, ms = 8000) {
      let m;
      for (const end = Date.now() + ms; Date.now() < end; await sleep(60)) { m = (await w.photos()).find((x) => x.id === id); if (m && fn(m)) break; }
      return m;
    },
    galleries: () => api("GET", "galleries"),
    published: async (id = DEMO) => (await fetch(`${nginx.url}/data/galleries/${id}.json`)).json(),
    async open(url, until, { w: width = 390, h: height = 844, touch = true, dark = false, dpr = 2 } = {}) {
      const page = await context.newPage();
      page.setDefaultTimeout(15000);
      await page.setViewport({ width, height, deviceScaleFactor: dpr, isMobile: touch, hasTouch: touch });
      if (dark) await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
      watch(page, problems);
      stage.page = page;
      const p = hands(page, { touch, shots, stage });
      if (google) p.asked = await withGoogle(page);
      await p.go(url, until);
      return p;
    },
    // As a visitor, and as the person whose trip it is.
    visit: (at, until, size) => w.open(`${nginx.url}${at}`, until, size),
    create: (until = ".cell", size) => w.open(`${desk}/creator/`, until, size),
    // The demo trip asks for its walk, and somebody has measured it: every hop
    // an L, a third longer than the crow flies, so that following the streets
    // and saying how far it was are both things a test can see.
    async walked(id = DEMO) {
      await api("PATCH", `galleries/${id}`, { route: true });
      const stops = stopsOf((await w.published(id)).moments), hops = stops.slice(1).map((b, i) => ({ a: stops[i], b, m: Math.round(metresBetween(stops[i], b) * 1.35) }));
      const walks = Object.fromEntries(hops.map(({ a, b, m }) => [walkKey(a, b), { m, p: encode([[a.lat, a.lng], [a.lat, b.lng], [b.lat, b.lng]]), at: new Date().toISOString() }]));
      writeFileSync(path.join(disk, "library/walks.json"), JSON.stringify(walks));
      await api("PATCH", `galleries/${id}`, { route: true });   // any change publishes what was found
      return hops;
    },
    async close() { await context.close().catch(() => {}); nginx.kill(); child.kill(); await edge.close(); },
  };
  return w;
}

// Google's encoded polyline, the way its server would send it.
function encode(points) {
  let last = [0, 0], out = "";
  const chunk = (v) => { let x = v < 0 ? ~(v << 1) : v << 1, s = ""; while (x >= 32) { s += String.fromCharCode((32 | (x & 31)) + 63); x >>= 5; } return s + String.fromCharCode(x + 63); };
  for (const p of points) { const at = p.map((d) => Math.round(d * 1e5)); out += chunk(at[0] - last[0]) + chunk(at[1] - last[1]); last = at; }
  return out;
}

// A person at that page. Presses are real ones, a finger on a phone and a
// button at a desk, and land where a person would aim; something lying on top
// of a control is a fault, so it is an error here and not a click that worked.
export function hands(page, { touch, shots, stage }) {
  const p = {
    page,
    async front() { if (stage.page !== page) { stage.page = page; await page.bringToFront(); await sleep(150); } },
    text: (sel) => page.$eval(sel, (e) => e.textContent.replace(/\s+/g, " ").trim()).catch(() => null),
    texts: (sel) => page.$$eval(sel, (es) => es.map((e) => e.textContent.replace(/\s+/g, " ").trim())),
    count: (sel) => page.$$eval(sel, (es) => es.length),
    has: async (sel) => (await page.$(sel)) !== null,
    attr: (sel, name) => page.$eval(sel, (e, n) => e.getAttribute(n), name).catch(() => null),
    ask: (fn, ...args) => page.evaluate(fn, ...args),
    hash: () => page.evaluate(() => location.hash),
    // True as soon as it is, false if it never was.
    async until(fn, ms = 8000, ...args) {
      for (const end = Date.now() + ms; Date.now() < end; await sleep(60)) { try { if (await page.evaluate(fn, ...args)) return true; } catch { /* between two pages */ } }
      return false;
    },
    gone: (sel, ms) => p.until((s) => !document.querySelector(s), ms, sel),
    seen: (sel, ms) => p.until((s) => !!document.querySelector(s)?.getClientRects().length, ms, sel),
    async go(url, until) { await p.front(); await page.goto(url, { waitUntil: "domcontentloaded" }); if (until) await page.waitForSelector(until, { timeout: 20000 }); },
    async reload(until) { await p.front(); await page.reload({ waitUntil: "domcontentloaded" }); if (until) await page.waitForSelector(until, { timeout: 20000 }); },
    async back() { await p.front(); await page.goBack(); await sleep(250); },
    async key(k) { await p.front(); await page.keyboard.press(k); await sleep(80); },
    // The control matching `sel` that is called `words`, by its label or its text.
    async press(sel, words = "") {
      await p.front();
      const box = page.waitForFunction((s, t) => [...document.querySelectorAll(s)].find((e) => e.getClientRects().length && ((e.getAttribute("aria-label") ?? "").startsWith(t) || e.textContent.trim().startsWith(t))), { timeout: 8000 }, sel, words)
        .catch(async () => { throw new Error(`no ${sel} called “${words}”; there is ${JSON.stringify((await p.texts(sel)).slice(0, 12))}`); });
      const el = (await box).asElement();
      let under = null;
      for (let i = 0; i < 30; i++) {
        under = await el.evaluate((e, first) => {
          const lies = () => {
            const r = e.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            return hit && (e.contains(hit) || hit.closest("label")?.contains(e)) ? "" : hit ? `<${hit.tagName.toLowerCase()} class="${hit.className?.baseVal ?? hit.className}">` : "the edge of the window";
          };
          // Scrolled to only if it cannot be reached, as a person would.
          if (!first || !lies()) return lies();
          e.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
          return lies();
        }, i === 0);
        if (!under) break;
        await sleep(100);
      }
      if (under) throw new Error(`${sel} “${words}” is under ${under}`);
      if (touch) await el.tap(); else await el.click();
      await sleep(120);
      return el;
    },
    async fill(sel, value) { await p.press(sel); await page.$eval(sel, (e) => e.select?.()); if (value) await page.keyboard.type(value); else await page.keyboard.press("Backspace"); },
    swipe: async (from, to) => { await p.front(); await swipe(page, from, to); await sleep(120); },
    // Screenshots taken the moment a layout changes can catch a stale tile in
    // headless Chromium; let it settle, and let the map finish.
    async shot(name, { map = false } = {}) {
      await p.front();
      if (map) await page.waitForSelector('.map[data-idle="1"]', { timeout: 20000 }).catch(() => {});
      await sleep(400);
      const file = `${shots}-${name}.png`;
      await page.screenshot({ path: file });
      return readFileSync(file);
    },
    // What of the page behind it comes through this one, if anything does.
    through: (sel) => page.evaluate((s) => {
      const el = document.querySelector(s), r = el.getBoundingClientRect();
      for (let y = r.top + 6; y < Math.min(r.bottom, innerHeight); y += 14) for (let x = r.left + 6; x < Math.min(r.right, innerWidth); x += 14) {
        const hit = document.elementFromPoint(x, y);
        if (hit && !el.contains(hit)) return `<${hit.tagName.toLowerCase()} class="${hit.className?.baseVal ?? hit.className}"> at ${Math.round(x)},${Math.round(y)}`;
      }
      return "";
    }, sel),
    // Which of these controls lie on one another, hang off the window, or are
    // cut short; and whether the page can be pushed sideways.
    untidy: (sel) => page.evaluate((s) => {
      const out = [], W = innerWidth, H = innerHeight, name = (e) => (e.getAttribute("aria-label") || e.textContent.trim() || e.className).slice(0, 30);
      if (document.documentElement.scrollWidth > W) out.push(`the page is ${document.documentElement.scrollWidth} wide in ${W}`);
      const all = [...document.querySelectorAll(s)].filter((e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true })).map((e) => ({ e, r: e.getBoundingClientRect() })).filter(({ r }) => r.width && r.height);
      if (!all.length) out.push(`nothing matches ${s}`);
      for (const { e, r } of all) if (r.left < -1 || r.right > W + 1 || r.top < -1 || r.bottom > H + 1) out.push(`${name(e)} is off the window`);
      all.forEach((a, i) => { for (const b of all.slice(i + 1)) if (!a.e.contains(b.e) && !b.e.contains(a.e) && Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left) > 1 && Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top) > 1) out.push(`${name(a.e)} on ${name(b.e)}`); });
      return out.join("; ");
    }, sel),
  };
  return p;
}
