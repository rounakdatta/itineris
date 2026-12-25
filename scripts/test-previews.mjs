// What a link says before anybody opens it, asked the way a chat asks: fetch
// the page, run nothing, read the tags, fetch the picture. A real nginx with
// the image's own config in front of a real creator, because the tags are only
// ever put together on the way out (see /__preview in nginx/default.conf).
import { spawn } from "node:child_process";
import { get } from "node:http";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { serveLikeProduction } from "./lib/nginx.mjs";

const SCRATCH = mkdtempSync(path.join(process.env.SCRATCH ?? tmpdir(), "itineris-previews-"));
const PORT = 4351, CREATOR = 4352, API = `http://127.0.0.1:${CREATOR}/creator/api`;
const H = { "remote-email": "previews@example.com" }, JH = { ...H, "content-type": "application/json" };
let fail = 0;
const ok = (name, cond, extra = "") => { console.log(`${cond ? "  ok  " : "  FAIL"}  ${name}${extra ? "  " + extra : ""}`); if (!cond) fail++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 15000) => { const t0 = Date.now(); let v; while (Date.now() - t0 < ms) { v = await fn(); if (v) return v; await sleep(100); } return v; };
const api = async (method, p, body) => { const r = await fetch(API + p, { method, headers: JH, body: body && JSON.stringify(body) }); return r.json(); };

const unescape = (s) => s.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n));
// Everything a chat would take from a page, and the page.
// (Not fetch: it will not say it is somebody else's host.)
async function told(url, headers = {}) {
  const r = await new Promise((done, failed) => get(url, { headers }, (res) => { let html = ""; res.setEncoding("utf8").on("data", (d) => (html += d)).on("end", () => done({ status: res.statusCode, html })); }).on("error", failed));
  const { html } = r, tags = {};
  for (const [, key, , value] of html.matchAll(/<meta (?:property|name)="([^"]+)" content=(["'])(.*?)\2/g)) (tags[key] ??= []).push(unescape(value));
  const one = (k) => tags[k]?.[0];
  return { status: r.status, html, tags, titles: [...html.matchAll(/<title>(.*?)<\/title>/g)].map((m) => unescape(m[1])), title: one("og:title"), says: one("og:description"), url: one("og:url"), image: one("og:image"), card: one("twitter:card") };
}

const dataDir = path.join(SCRATCH, "data"), previews = path.join(dataDir, "data/previews");
const creator = spawn(process.execPath, ["server/index.js"], { stdio: ["ignore", "ignore", "inherit"], env: { ...process.env, ITINERIS_PORT: String(CREATOR), ITINERIS_DATA_DIR: dataDir, ITINERIS_SEED_DIR: "", ITINERIS_CREATOR_UI_DIR: "dist-admin" } });
let nginx;
try {
  if (!(await until(() => fetch(`http://127.0.0.1:${CREATOR}/creator/healthz`).then((r) => r.ok, () => false)))) throw new Error("the creator did not start");
  nginx = await serveLikeProduction({ dir: path.join(SCRATCH, "nginx"), dataDir, port: PORT, creator: CREATOR });
  const at = (p) => nginx.url + p;

  // --- nobody has shared anything yet -----------------------------------------
  const site = await told(at("/"));
  ok("a site with no galleries describes itself", site.title === "Put your trip on the map" && site.titles.join() === "itineris", `${site.title} / ${site.titles}`);
  ok("...with a picture, by its full address", site.image === at("/og-card.jpg"), site.image);
  const generic = await fetch(site.image), size = await sharp(Buffer.from(await generic.arrayBuffer())).metadata().catch(() => ({}));
  ok("...that is there, and the size it says", size.width === 1200 && size.height === 630 && size.format === "jpeg", JSON.stringify([size.format, size.width, size.height]));
  ok("...and nothing is left of how it was put together", !/<!--#|an error occurred/.test(site.html));

  // --- a gallery ---------------------------------------------------------------
  const photo = (w, h, colour) => sharp({ create: { width: w, height: h, channels: 3, background: colour } }).jpeg().toBuffer();
  const fd = new FormData();
  const RED = { r: 200, g: 30, b: 30 }, shots = [[900, 1200, RED], [1600, 1200, "#1e8c3c"], [900, 1200, "#2850c8"], [1600, 900, "#e6be28"]];
  for (const [i, [w, h, c]] of shots.entries()) fd.append("files", new Blob([await photo(w, h, c)], { type: "image/jpeg" }), `${i}.jpg`);
  const { created } = await (await fetch(`${API}/upload`, { method: "POST", headers: H, body: fd })).json();
  for (const [i, m] of created.entries()) await api("PATCH", `/moments/${m.id}`, { t: `2026-03-1${4 + (i >> 1)}T1${i}:00:00+01:00`, place: `Place ${i}`, lat: 41.9 + i / 100, lng: 12.5 });
  const EVIL = `Rome & "home" <!--# include virtual="/data/galleries/" --><script>`;
  const g = await api("POST", "/galleries", { title: EVIL, momentIds: created.map((m) => m.id) });

  const first = await until(async () => { const t = await told(at(`/g/${g.id}`)); return t.image?.includes(g.id) && t; });
  ok("a gallery's link has its own name", first?.title === EVIL, first?.title);
  ok("...once: the site's own tags are gone", first.titles.length === 1 && Object.entries(first.tags).every(([k, v]) => v.length === 1 || k === "theme-color"), Object.entries(first.tags).filter(([, v]) => v.length > 1).map(([k]) => k).join());
  ok("...which is words and never an instruction, whatever is in it", !/<!--#|<script>(?!<)/.test(first.html.replace(/<script type="module".*?<\/script>/g, "")));
  ok("with nothing said about it, it says when and how much", first.says === "14–15 March 2026, 4 places, 4 photos", first.says);
  ok("...and is still the page itself", first.status === 200 && first.html.includes('<div id="app">') && first.html.includes("/assets/index-"));
  const jpeg = await fetch(first.image), bytes = Buffer.from(await jpeg.arrayBuffer()), card = await sharp(bytes).metadata();
  ok("the picture is a real one, the size it says", jpeg.headers.get("content-type") === "image/jpeg" && card.width === 1200 && card.height === 630 && first.card === "summary_large_image", `${card.width}x${card.height} ${Math.round(bytes.length / 1024)} KB`);
  const px = await sharp(bytes).resize(120, 63, { fit: "fill" }).raw().toBuffer();
  const near = (c) => { let n = 0; for (let i = 0; i < px.length; i += 3) if (Math.abs(px[i] - c.r) + Math.abs(px[i + 1] - c.g) + Math.abs(px[i + 2] - c.b) < 60) n++; return n / (px.length / 3); };
  ok("...made of the gallery's own photos", near(RED) > 0.1, `${Math.round(near(RED) * 100)}% of it is the red one`);

  // --- where it can be reached -------------------------------------------------
  const secure = await told(at(`/g/${g.id}?utm_source=x`), { "x-forwarded-proto": "https", host: "trips.example" });
  ok("addresses are the ones the visitor used", secure.url === `https://trips.example/g/${g.id}` && secure.image.startsWith("https://trips.example/data/previews/"), secure.url);
  await api("PATCH", `/galleries/${g.id}`, { title: "A day in Rome", description: "Cold stone,\nwarm light.", slug: "rome", home: true });
  const pretty = await told(at("/rome")), token = await told(at(`/g/${g.id}`)), front = await told(at("/"));
  ok("its own name has the same preview", pretty.title === "A day in Rome" && pretty.url === at("/rome"), pretty.url);
  ok("...in the words somebody wrote", pretty.says === "Cold stone, warm light.", pretty.says);
  ok("...and the first link still works, and points at the name", token.title === "A day in Rome" && token.url === at("/rome"));
  ok("the front page is described as what is on it", front.title === "A day in Rome" && front.url === at("/"), front.url);
  ok("an address nobody has says what the site is", (await told(at("/nobody-has-this"))).title === "Put your trip on the map");
  ok("the tags themselves are not a page", (await fetch(at("/__preview"))).status === 404);

  // --- what changes, and what must not linger -----------------------------------
  const old = pretty.image;
  await api("PATCH", `/galleries/${g.id}`, { momentIds: created.filter((m) => m.id !== created[0].id).map((m) => m.id) });
  ok("a photo taken out is off the picture before the answer comes back", (await fetch(old)).status === 404 && (await told(at("/rome"))).image !== old);
  const next = await until(async () => { const t = await told(at("/rome")); return t.image?.includes(g.id) && t; });
  const again = await sharp(Buffer.from(await (await fetch(next.image)).arrayBuffer())).resize(120, 63, { fit: "fill" }).raw().toBuffer(); px.set(again);
  ok("...and there is a new one without it", next.image !== old && near(RED) === 0, next.image);

  await api("DELETE", `/galleries/${g.id}`);
  const goneNow = await Promise.all([`/g/${g.id}`, "/rome", "/"].map((p) => told(at(p))));
  ok("a deleted gallery is not described anywhere", goneNow.every((t) => t.title === "Put your trip on the map"), goneNow.map((t) => t.title).join(" | "));
  ok("...and leaves nothing behind", readdirSync(previews).length === 0 && (await fetch(next.image)).status === 404, readdirSync(previews).join(" "));

  // --- the creator's own page, which "Make my own" sends people to --------------
  const make = await told(at("/creator/"));
  ok("the creator's page has a preview too, by its full address", make.title === "Put your trip on the map" && make.image === at("/og-card.jpg"), make.image);
} finally {
  nginx?.kill(); creator.kill();
  rmSync(SCRATCH, { recursive: true, force: true });
}
console.log(fail ? `\n${fail} FAILED` : "\nall passed");
process.exit(fail ? 1 : 0);
