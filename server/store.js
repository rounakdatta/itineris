import { readFile, writeFile, rename, mkdir, cp, link, unlink, access, readdir, rm, stat } from "node:fs/promises";
import { createHash, createHmac, randomBytes } from "node:crypto";
import path from "node:path";
import { countView, visitorKey, dayOf, newSalt } from "./views.js";
import { stopsOf, walkKey } from "./route.js";
import { planCard, previewHtml } from "./preview.js";

// ---------------------------------------------------------------------------
// Layout under the data dir. Only data/ and media/ are ever served publicly.
//
//   users/<uid>/moments.json    one person's moments, private (uploader, filename…)
//   users/<uid>/tracks.json     their tracks
//   users/<uid>/galleries.json  their curated subsets: which moments/tracks, title, home
//   library/owners.json         gallery token -> uid, so one person's galleries
//                               can be published and pruned without touching anyone else's
//   library/slugs.json          pretty name -> token, global because the pretty
//                               name lives at the root of the site (/singaporeeats)
//   library/instance.json       { owner } -- whose home gallery "/" shows
//   data/home.json              { gallery } -> what "/" shows; absent = landing page
//   data/galleries/<id>.json    one public projection per gallery, any owner
//   data/previews/<id>.html     what a chat is told about its link, and
//   data/previews/<id>-*.jpg    the picture it shows (see server/preview.js)
//   library/cards.json          gallery token -> which photos are on that picture
//   media/<shelf>/              content-hashed derivatives (public by obscurity),
//                               under a name that says nothing (see Store.shelf)
//   originals/<uid>/            never served
//   incoming/                   uploads on their way in, never served
//
// Uploads are therefore private until placed in a gallery, a photo can sit in
// many galleries, and every gallery URL is an unguessable token.
//
// Gallery tokens are global, so `/g/<token>` means the same thing whoever made
// it; everything else is per person. Media is filed per person as well --
// two people who upload the same photo would otherwise share one derivative,
// and the first to delete it would break the other's gallery.
//
// Before 0.21 there was one library at library/moments.json, because there was
// one person behind tinyauth. `adopt()` hands that to whoever signs in first.
// ---------------------------------------------------------------------------

const exists = (p) => access(p).then(() => true, () => false);
const readJson = async (p, fallback) => {
  try { return JSON.parse(await readFile(p, "utf8")); }
  catch (e) { if (e.code === "ENOENT") return fallback; throw e; }
};
async function replaceFile(p, bytes) {
  await mkdir(path.dirname(p), { recursive: true });
  const tmp = `${p}.tmp`;
  await writeFile(tmp, bytes);
  await rename(tmp, p);
}
const text = (data) => JSON.stringify(data, null, 2) + "\n";
const atomicWrite = (p, data) => replaceFile(p, text(data));
const sumOf = (bytes) => createHash("sha1").update(bytes).digest("base64");
const gone = (p) => unlink(p).catch(() => {});
const byT = (a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : 0);

// Gallery ids double as share URLs, so they are random: 12 chars from a
// 32-symbol alphabet (no l/1/0 look-alikes) is 60 bits, unguessable in practice.
const ALPHABET = "abcdefghijkmnopqrstuvwxyz23456789";
export function token(n = 12) {
  const bytes = randomBytes(n);
  let s = "";
  for (let i = 0; i < n; i++) s += ALPHABET[bytes[i] % ALPHABET.length];
  return s;
}
export const TOKEN_RE = /^[a-z0-9-]{4,40}$/;
export const UID_RE = /^[0-9a-f]{16}$/;
// The single-tenant library from before 0.21, standing in as a person until
// somebody signs in and adopts it. Deliberately not a valid uid, so it can
// never collide with a real one or turn up in users().
export const LEGACY = "legacy";
// Every gallery answers to its token as well as to its name, and the two are
// published side by side: a name that is somebody's token would be written over
// their gallery.
const taken = (slug, token, slugs, owners) => (!!slugs[slug] && slugs[slug] !== token) || !!owners[slug];
// The preview of "/" itself. Not a name any gallery could have.
const FRONT = "_home";

// The most a guest's journal holds, which is anybody's but the owner's: sign-in
// is open to everyone. No trip comes near it, and past it one person slows the
// server down for all the others, because every write publishes all of their
// galleries again and everybody else's waits for that. `words` is all of what is
// written about their photos, in bytes: once for the journal, and once more for
// every gallery a photo is in.
export const MOST = { photos: 5000, galleries: 100, words: 8e6 };
export const full = (what) => Object.assign(new Error(`This journal is full: ${what} is the most it holds.`), { status: 413 });
export function wordsIn(moments, galleries) {
  const about = new Map(moments.map((m) => [m.id, Buffer.byteLength(JSON.stringify(m))]));
  let n = 0;
  for (const size of about.values()) n += size;
  for (const g of galleries) for (const id of g.momentIds ?? []) n += about.get(id) ?? 0;
  return n;
}

// The public shape of a moment. Whitelist, never blacklist: a new private field
// on the library record must be added here on purpose before it can leak.
export const pub = (m) => ({
  id: m.id, t: m.t, tz: m.tz ?? "exif",
  lat: Number.isFinite(m.lat) ? m.lat : null, lng: Number.isFinite(m.lng) ? m.lng : null,
  place: m.place ?? "", caption: m.caption ?? "", tags: m.tags ?? [],
  ...(m.mapsUrl ? { mapsUrl: m.mapsUrl } : {}),
  ...(m.captionStyle ? { captionStyle: m.captionStyle } : {}),
  ...(m.captions?.length ? { captions: m.captions } : {}),
  // What Google says about the place, looked up server-side (see places.js).
  ...(m.google?.placeId ? { google: { placeId: m.google.placeId, rating: m.google.rating ?? null, ratingCount: m.google.ratingCount ?? null, type: m.google.type ?? null, mapsUri: m.google.mapsUri ?? null } } : {}),
  media: {
    type: m.media?.type ?? "photo", src: m.media?.src, w: m.media?.w, h: m.media?.h,
    ...(m.media?.medium ? { medium: m.media.medium } : {}),
    ...(m.media?.thumb ? { thumb: m.media.thumb } : {}),
    ...(m.media?.poster ? { poster: m.media.poster } : {}),
    ...(Number.isFinite(m.media?.duration) ? { duration: m.media.duration } : {}),
  },
});

// Which hops a gallery needs routed. Exported because the sweep asks the same
// question before it goes to Google, and both sides must agree on the key.
export function hopsOf(g, moments) {
  if (g.route !== true) return [];
  const ms = new Set(g.momentIds ?? []);
  const stops = stopsOf(moments.filter((m) => ms.has(m.id)));
  const hops = [];
  for (let i = 1; i < stops.length; i++) hops.push({ key: walkKey(stops[i - 1], stops[i]), from: stops[i - 1], to: stops[i] });
  return hops;
}

export function materializeGallery(g, moments, tracks, walks = {}) {
  const ms = new Set(g.momentIds ?? []), ts = new Set(g.trackIds ?? []);
  const mine = {};
  for (const hop of hopsOf(g, moments)) if (walks[hop.key]) mine[hop.key] = walks[hop.key];
  return {
    id: g.id, title: g.title, description: g.description ?? "", updatedAt: g.updatedAt ?? g.createdAt ?? null,
    // Only when it is on: a projection should say what is true, not carry a
    // false for every option that exists.
    ...(g.route === true ? { route: true } : {}),
    // Only the hops this gallery walks, and only the ones already looked up --
    // a leg with no walk draws straight and says nothing.
    ...(Object.keys(mine).length ? { walks: mine } : {}),
    moments: moments.filter((m) => ms.has(m.id)).map(pub).sort(byT),
    tracks: tracks.filter((t) => ts.has(t.id)),
  };
}

// One person's journal. Every route works through one of these, so there is no
// path in the API that can reach somebody else's photos by construction.
export class Library {
  constructor(store, uid) {
    this.store = store;
    this.uid = uid;
    this.dir = uid === LEGACY ? path.join(store.dir, "library") : path.join(store.dir, "users", uid);
    this.paths = {
      moments: path.join(this.dir, "moments.json"),
      tracks: path.join(this.dir, "tracks.json"),
      galleries: path.join(this.dir, "galleries.json"),
    };
  }

  async ensure() {
    if (await exists(this.paths.moments)) return this;
    await mkdir(this.dir, { recursive: true });
    for (const p of [this.paths.moments, this.paths.tracks, this.paths.galleries]) {
      if (!(await exists(p))) await atomicWrite(p, []);
    }
    return this;
  }

  moments() { return readJson(this.paths.moments, []); }
  tracks() { return readJson(this.paths.tracks, []); }
  galleries() { return readJson(this.paths.galleries, []); }

  // Every write goes through the store's one queue and ends with a
  // rematerialisation, so the public files always reflect the library and
  // never interleave -- with other writes of this person's OR anyone else's.
  #run(fn) {
    return this.store.serializeFor(this.uid, async () => {
      // Housekeeping can start on the old library and still be at it when
      // somebody signs in and it becomes theirs. Written now, it would be back.
      if (this.uid === LEGACY && !(await exists(this.paths.moments))) return [];
      const r = await fn();
      // `locked`: we are already inside the queue. Asking materialize to take
      // it again waits for a turn that cannot come until we return -- which is
      // a deadlock, and the request simply never answers.
      await this.store.materialize(this.uid, { locked: true });
      return r;
    });
  }
  // Never less than it holds already, so there is always a way back down.
  async #fits(had, next) {
    if (!(await this.store.isGuest(this.uid))) return;
    if (next.galleries.length > Math.max(MOST.galleries, had.galleries.length)) throw full(`${MOST.galleries} galleries`);
    const words = wordsIn(next.moments, next.galleries);
    if (words > MOST.words && words > wordsIn(had.moments, had.galleries)) throw full(`${MOST.words / 1e6} MB of words`);
  }
  updateMoments(fn) {
    return this.#run(async () => {
      const had = await this.moments(), next = await fn(had), galleries = await this.galleries();
      await this.#fits({ moments: had, galleries }, { moments: next, galleries });
      next.sort(byT);
      await atomicWrite(this.paths.moments, next);
      return next;
    });
  }
  updateGalleries(fn) {
    return this.#run(async () => {
      const had = await this.galleries(), next = await fn(had), moments = await this.moments();
      await this.#fits({ moments, galleries: had }, { moments, galleries: next });
      await atomicWrite(this.paths.galleries, next);
      return next;
    });
  }
}

export class Store {
  // `cards(done)` makes the queue that draws the pictures (see server/card.js).
  // Left out, links are still described, in words only.
  constructor(dataDir, { cards = null } = {}) {
    this.dir = dataDir;
    this.cards = cards?.((...drawn) => this.#hang(...drawn)) ?? null;
    this.told = new Map();   // public file -> the sum of what it says
    this.paths = {
      users: path.join(dataDir, "users"),
      owners: path.join(dataDir, "library", "owners.json"),
      slugs: path.join(dataDir, "library", "slugs.json"),
      views: path.join(dataDir, "library", "views.json"),
      walks: path.join(dataDir, "library", "walks.json"),
      instance: path.join(dataDir, "library", "instance.json"),
      home: path.join(dataDir, "data", "home.json"),
      pubGalleries: path.join(dataDir, "data", "galleries"),
      previews: path.join(dataDir, "data", "previews"),
      cards: path.join(dataDir, "library", "cards.json"),
      legacyLibrary: path.join(dataDir, "library"),
      legacyMomentsV1: path.join(dataDir, "library", "moments.json"),
      legacyTracksV1: path.join(dataDir, "library", "tracks.json"),
      legacyGalleriesV1: path.join(dataDir, "library", "galleries.json"),
      legacyMoments: path.join(dataDir, "data", "moments.json"),
      legacyTracks: path.join(dataDir, "data", "tracks.json"),
    };
    this.queue = this.guests = Promise.resolve();
    this.owner = null;
  }

  // One writer at a time across every library on the volume.
  serialize(fn) {
    const run = this.queue.then(fn);
    this.queue = run.catch(() => {});
    return run;
  }
  // ...and guests line up among themselves before that, so that the owner never
  // waits for more than one of them.
  serializeFor(uid, fn) {
    if (uid === LEGACY || uid === this.owner) return this.serialize(fn);
    const run = this.guests.then(() => this.serialize(fn));
    this.guests = run.catch(() => {});
    return run;
  }

  // Returns how the volume was brought up: existing | migrated | seeded | empty.
  async open(seedDir) {
    for (const d of ["library", "users", "data/galleries", "data/previews", "media", "originals"]) await mkdir(path.join(this.dir, d), { recursive: true });
    return this.#bring(seedDir);
  }
  async init(seedDir) {
    const how = await this.open(seedDir);
    await this.reconcile();
    return how;
  }

  async #bring(seedDir) {
    if ((await this.users()).length || (await exists(this.paths.legacyMomentsV1))) return "existing";
    if (await exists(this.paths.legacyMoments)) { await this.#migrateV0(); return "migrated"; }
    if (seedDir && (await exists(path.join(seedDir, "library", "moments.json")))) {
      // Never clobber: whichever pod seeds first wins, the other finds it done.
      for (const d of ["library", "data", "media"]) {
        if (await exists(path.join(seedDir, d))) await cp(path.join(seedDir, d), path.join(this.dir, d), { recursive: true, force: false, errorOnExist: false });
      }
      return "seeded";
    }
    return "empty";
  }

  // 0.2.x served the whole library publicly from data/moments.json. Move it
  // into the (then single) library and wrap everything in one home gallery.
  async #migrateV0() {
    const moments = await readJson(this.paths.legacyMoments, []);
    const tracks = await readJson(this.paths.legacyTracks, []);
    const now = new Date().toISOString();
    const home = {
      id: token(), title: "My journal", description: "", home: true,
      momentIds: moments.map((m) => m.id), trackIds: tracks.map((t) => t.id), createdAt: now, updatedAt: now,
    };
    await atomicWrite(this.paths.legacyMomentsV1, moments);
    await atomicWrite(this.paths.legacyTracksV1, tracks);
    await atomicWrite(this.paths.legacyGalleriesV1, [home]);
    await unlink(this.paths.legacyMoments).catch(() => {});
    await unlink(this.paths.legacyTracks).catch(() => {});
  }

  // The owner first, in whatever is done for one after another.
  async users() {
    const names = await readdir(this.paths.users).catch(() => []), owner = await this.ownerUid().catch(() => null);
    return names.filter((n) => UID_RE.test(n)).sort((a, b) => (b === owner) - (a === owner));
  }
  library(uid) { return new Library(this, uid); }
  // Present only until the first sign-in adopts it.
  async legacy() { return (await exists(this.paths.legacyMomentsV1)) && !(await this.users()).length ? new Library(this, LEGACY) : null; }

  #owners() { return readJson(this.paths.owners, {}); }
  slugs() { return readJson(this.paths.slugs, {}); }
  // Whether somebody already answers to this name. Global: there is only one
  // root namespace, and it is first come, first served.
  async slugTaken(slug, exceptToken = null) { return taken(slug, exceptToken, await this.slugs(), await this.#owners()); }
  // Walking routes between stops, keyed by the two points. Shared across every
  // gallery on the volume: the same hop between two hawker centres is one
  // lookup however many galleries it appears in, and however many people look.
  walks() { return readJson(this.paths.walks, {}); }
  async saveWalks(patch) {
    if (!patch || !Object.keys(patch).length) return;
    return this.serialize(async () => {
      await atomicWrite(this.paths.walks, { ...(await this.walks()), ...patch });
    });
  }

  #instance() { return readJson(this.paths.instance, {}); }

  // --- how many people have seen a gallery ----------------------------------
  // The hashes that make the per-day dedupe work never leave this file, so
  // `views()` hands back only the totals.
  #viewFile() { return readJson(this.paths.views, {}); }
  async views() {
    return Object.fromEntries(Object.entries(await this.#viewFile()).map(([token, e]) => [token, e?.n ?? 0]));
  }
  async viewsOf(token) { return (await this.#viewFile())[token]?.n ?? 0; }
  // How many people looked at each PHOTO, across every gallery it is in --
  // "which of my pictures did people stop on" is a question about the photo,
  // not about one link it happens to be shared through.
  async momentViews() {
    const out = {};
    for (const e of Object.values(await this.#viewFile()))
      for (const [id, n] of Object.entries(e?.m ?? {})) out[id] = (out[id] ?? 0) + n;
    return out;
  }
  async momentViewsOf(token) { return (await this.#viewFile())[token]?.m ?? {}; }

  // The salt is per-instance and never leaves the volume: without it the
  // stored hashes are not linkable to anything, even by whoever holds the file.
  async #viewSalt() {
    const inst = await this.#instance();
    if (inst.viewSalt) return inst.viewSalt;
    const viewSalt = newSalt();
    await atomicWrite(this.paths.instance, { ...inst, viewSalt });
    return viewSalt;
  }

  // Returns `{ n, fresh }`, or null if there is no such published gallery --
  // so this endpoint cannot be used to make up entries.
  async recordView(name, { ip, ua, moment = null, at = new Date() } = {}) {
    if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(String(name ?? ""))) return null;
    if (moment !== null && !/^[a-z0-9]{4,64}$/.test(String(moment))) return null;
    return this.serialize(async () => {
      // A gallery reached by its pretty name is the same gallery: one count,
      // whichever of its two URLs somebody was given.
      const token = (await this.slugs())[name] ?? name;
      const file_ = path.join(this.paths.pubGalleries, `${token}.json`);
      if (!(await exists(file_))) return null;
      // A photo is only countable if it is actually IN this gallery -- the
      // endpoint is public, so the id has to be checked against what was
      // published rather than trusted.
      if (moment) {
        const pub = await readJson(file_, null);
        if (!pub?.moments?.some((m) => m.id === moment)) return null;
      }
      const day = dayOf(at);
      const salt = await this.#viewSalt();
      const file = await this.#viewFile();
      // The photo's id goes into the visitor key, so each photo dedupes on its
      // own: one visitor looking at six photos is six views, not one.
      const key = visitorKey({ salt, ip, ua, token: moment ? `${token}/${moment}` : token, day });
      const { entry, n, fresh } = countView(file[token], key, day, { moment });
      if (fresh) await atomicWrite(this.paths.views, { ...file, [token]: entry });
      return { n, fresh };
    });
  }

  // A gallery that is gone should not keep a count that a later token could
  // inherit. Called from the same pass that prunes its published file.
  async forgetViews(tokens) {
    if (!tokens.length) return;
    const file = await this.#viewFile();
    let touched = false;
    for (const t of tokens) if (t in file) { delete file[t]; touched = true; }
    if (touched) await atomicWrite(this.paths.views, file);
  }

  // Whose home gallery "/" shows. The first person to sign in; after that it
  // does not move, so somebody else making their own journal cannot take over
  // the front page.
  async ownerUid() { return (this.owner ??= (await this.#instance()).owner ?? null); }
  async isGuest(uid) { return uid !== LEGACY && uid !== (await this.ownerUid()); }
  async ownerOf(token) { return (await this.#owners())[token] ?? null; }

  // The folder somebody's published photos are in, and so a part of the address
  // of each. It used to be their uid, which is what anybody gets who puts their
  // e-mail address through the same hash: enough to check a guess at whose
  // gallery it is.
  async shelf(uid) {
    const salt = await this.serialize(() => this.#viewSalt());
    return createHmac("sha256", salt).update(`media/${uid}`).digest("hex").slice(0, 16);
  }
  // Photos from when it was, moved there. They are at both addresses until the
  // library and every gallery say the new one, and then until what this returns
  // is called. Cut short, it is done again at the next start. Null: none to move.
  // Only what the library still speaks of: one that was deleted stays deleted.
  async rehouse(uid) {
    const from = `media/${uid}`, to = `media/${await this.shelf(uid)}`;
    if (!(await exists(path.join(this.dir, from)))) return null;
    await mkdir(path.join(this.dir, to), { recursive: true });
    const old = (v) => typeof v === "string" && v.startsWith(`${from}/`), moved = (v) => to + v.slice(from.length);
    await this.library(uid).updateMoments(async (ms) => {
      for (const v of ms.flatMap((m) => Object.values(m.media ?? {})).filter(old)) {
        await link(path.join(this.dir, v), path.join(this.dir, moved(v))).catch((e) => { if (!["EEXIST", "ENOENT"].includes(e.code)) throw e; });
      }
      return ms.map((m) => ({ ...m, media: Object.fromEntries(Object.entries(m.media ?? {}).map(([k, v]) => [k, old(v) ? moved(v) : v])) }));
    });
    return () => rm(path.join(this.dir, from), { recursive: true, force: true });
  }
  // What somebody's photos take up, those they have deleted included: the
  // originals of them are still here.
  async weight(uid) {
    let bytes = 0;
    for (const dir of [`originals/${uid}`, `media/${await this.shelf(uid)}`]) {
      for (const f of await readdir(path.join(this.dir, dir)).catch(() => [])) bytes += (await stat(path.join(this.dir, dir, f)).catch(() => null))?.size ?? 0;
    }
    return bytes;
  }

  // The single-tenant library from before 0.21 belongs to whoever signs in
  // first -- on a deployment that has been running, that is the person whose
  // photos they already are.
  async adopt(uid, email) {
    return this.serializeFor(uid, async () => {
      const inst = await this.#instance();
      if (!inst.owner) await atomicWrite(this.paths.instance, { ...inst, owner: uid, ownerEmail: email ?? null, since: new Date().toISOString() });
      this.owner = inst.owner ?? uid;
      const lib = this.library(uid);
      const legacy = await exists(this.paths.legacyMomentsV1);
      const mine = await exists(lib.paths.moments);
      if (legacy && !mine && (await this.users()).length === 0) {
        await mkdir(lib.dir, { recursive: true });
        for (const [from, to] of [[this.paths.legacyMomentsV1, lib.paths.moments], [this.paths.legacyTracksV1, lib.paths.tracks], [this.paths.legacyGalleriesV1, lib.paths.galleries]]) {
          if (await exists(from)) await rename(from, to);
        }
        // Everything already published under the old layout is now theirs.
        const owners = await this.#owners();
        for (const [id, who] of Object.entries(owners)) if (who === LEGACY) owners[id] = uid;
        for (const g of await lib.galleries()) owners[g.id] = uid;
        await atomicWrite(this.paths.owners, owners);
      }
      await lib.ensure();
      await this.materialize(uid, { locked: true });
      return lib;
    });
  }

  // Everything one gallery answers at: its token for ever, its own name while it
  // has one, and "/" if it is the front page. The pretty name is a second copy
  // under that name, so the viewer resolves /singaporeeats with one fetch and
  // no routing; beside each copy is what a chat is told about that address.
  async #publish(projection, { slug = null, front = false, card = null } = {}) {
    const about = (at) => previewHtml(projection, { path: at, card: card && `data/previews/${card.file}` });
    const all = text(projection), page = about(slug ? `/${slug}` : `/g/${projection.id}`);
    for (const name of [projection.id, slug].filter(Boolean)) {
      const [json, html] = this.#at(name);
      await this.#tell(json, all);
      await this.#tell(html, page);
    }
    if (front) await this.#tell(this.#at(FRONT)[1], about("/"));
  }
  #at(name) { return [path.join(this.paths.pubGalleries, `${name}.json`), path.join(this.paths.previews, `${name}.html`)]; }
  // Every write publishes every gallery, and hardly any of them changes, so only
  // the ones that do are written again. Four hundred files took seconds, and
  // whoever came next waited for them.
  async #tell(file, says) {
    const sum = sumOf(says);
    if ((this.told.get(file) ?? sumOf(await readFile(file).catch(() => ""))) !== sum) await replaceFile(file, says);
    this.told.set(file, sum);
  }
  // ...and one name that stops answering.
  async #retire(name) {
    for (const file of this.#at(name)) { this.told.delete(file); await gone(file); }
  }

  // --- the picture on a shared link -------------------------------------------
  #cardFile() { return readJson(this.paths.cards, {}); }
  async #dropCard(cards, token) {
    this.cards?.forget(token);
    if (!cards[token]) return;
    await gone(path.join(this.paths.previews, cards[token].file));
    delete cards[token];
  }
  // The picture a gallery has now, asking for a better one if its photos moved
  // on. A photo taken out of the gallery comes off the picture at once, not
  // when the next one is ready: somebody took it out for a reason.
  async #cardFor(projection, cards) {
    const { id, moments } = projection, has = cards[id];
    const in_ = new Set(moments.map((m) => m.id));
    if (has && !(has.ids.every((m) => in_.has(m)) && (await exists(path.join(this.paths.previews, has.file))))) await this.#dropCard(cards, id);
    const plan = this.cards && planCard(moments);
    if (plan && plan.name !== cards[id]?.name) this.cards.want(id, plan, { first: !cards[id] });
    return cards[id] ?? null;
  }
  // A picture has been drawn, outside the queue of writes because it takes a
  // second and nobody should wait for it. By now the gallery may have changed
  // or gone, so what is on the picture is checked again before anybody sees it.
  #hang(token, plan, jpeg) {
    return this.serialize(async () => {
      const projection = await readJson(path.join(this.paths.pubGalleries, `${token}.json`), null);
      const in_ = new Set(projection?.moments.map((m) => m.id));
      if (!projection || !plan.ids.every((id) => in_.has(id))) return;
      const cards = await this.#cardFile(), old = cards[token]?.file;
      cards[token] = { name: plan.name, file: `${token}-${plan.name}.jpg`, ids: plan.ids };
      await replaceFile(path.join(this.paths.previews, cards[token].file), jpeg);
      await atomicWrite(this.paths.cards, cards);
      const slug = Object.entries(await this.slugs()).find(([, t]) => t === token)?.[0];
      const front = (await readJson(this.paths.home, {})).gallery === token;
      await this.#publish(projection, { slug, front, card: cards[token] });
      if (old && old !== cards[token].file) await gone(path.join(this.paths.previews, old));
    });
  }

  // Publish one person's galleries and retire the ones they have deleted.
  // Scoped by the owners index: pruning by "everything not in this list" would
  // delete every other person's gallery on the volume.
  async materialize(uid, { locked = false } = {}) {
    const run = async () => {
      const lib = this.library(uid);
      const [moments, tracks, galleries] = await Promise.all([lib.moments(), lib.tracks(), lib.galleries()]);
      const owners = await this.#owners();
      const slugs = await this.slugs();
      const walks = await this.walks();
      const cards = await this.#cardFile();
      // "/" belongs to the instance owner; everyone else shares by link. Until
      // anyone has signed in, that is the library the deployment came with.
      const owner = await this.ownerUid();
      const front = owner === uid || (uid === LEGACY && !owner);
      const home = front ? galleries.find((g) => g.home) : null;
      // Which galleries were this person's BEFORE this pass. Both prunes need
      // it, and the owners prune below is about to forget the deleted ones.
      const wasMine = new Set(Object.entries(owners).filter(([, o]) => o === uid).map(([id]) => id));
      const keep = new Set(), names = new Map();
      for (const g of galleries) {
        // Checked when it was given out, but not always as well as now.
        const slug = g.slug && !taken(g.slug, g.id, slugs, owners) ? g.slug : null;
        const projection = materializeGallery(g, moments, tracks, walks);
        await this.#publish(projection, { slug, front: g === home, card: await this.#cardFor(projection, cards) });
        owners[g.id] = uid;
        keep.add(g.id);
        names.set(g.id, slug);
        if (slug) slugs[slug] = g.id;
      }
      const dropped = [];
      for (const id of wasMine) {
        if (keep.has(id)) continue;
        delete owners[id];
        dropped.push(id);
        await this.#retire(id);
        await this.#dropCard(cards, id);
      }
      // ...and its view count goes with it, so a later token cannot inherit
      // somebody else's number.
      await this.forgetViews(dropped);
      // A name this person's gallery has given up -- renamed, cleared, or the
      // whole gallery deleted -- stops answering, and the name is free for
      // anybody again. Someone else's names are not ours to touch.
      for (const [slug, tok] of Object.entries(slugs)) {
        if (!wasMine.has(tok) && !keep.has(tok)) continue;
        if (names.get(tok) === slug) continue;
        delete slugs[slug];
        if (!owners[slug]) await this.#retire(slug);
      }
      await atomicWrite(this.paths.owners, owners);
      await atomicWrite(this.paths.slugs, slugs);
      await atomicWrite(this.paths.cards, cards);
      if (home) await atomicWrite(this.paths.home, { gallery: home.id });
      else if (front) { await gone(this.paths.home); await this.#retire(FRONT); }
    };
    return locked ? run() : this.serializeFor(uid, run);
  }

  // Boot-time tidy: publish what every library says, and drop public files for
  // galleries nobody owns any more (a half-finished delete, an old layout).
  async reconcile() {
    const uids = await this.users();
    // One journal that cannot be written, and on a full disk none can, is no
    // reason for the server not to start: what it published last still stands.
    for (const uid of uids) await this.materialize(uid).catch((e) => console.error(`publishing ${uid}: ${e.message}`));
    // A deployment that has never been signed into still has a journal to
    // serve -- the seed, or whatever the single-tenant layout left behind.
    if (await this.legacy()) await this.materialize(LEGACY);
    // In the queue like every other write: the pictures those libraries were
    // missing are being drawn already, and one hung between the two readings
    // below would look like nobody's.
    await this.serialize(async () => {
      const owners = await this.#owners();
      const slugs = await this.slugs();
      // A gallery deleted while an older version was running left its picture
      // behind, still public: that version has never heard of them.
      const cards = await this.#cardFile(), orphans = Object.keys(cards).filter((id) => !owners[id]);
      for (const id of orphans) await this.#dropCard(cards, id);
      if (orphans.length) await atomicWrite(this.paths.cards, cards);
      const pictures = new Set(Object.values(cards).map((c) => c.file));
      for (const dir of [this.paths.pubGalleries, this.paths.previews]) {
        for (const f of await readdir(dir).catch(() => [])) {
          const name = f.replace(/\.(json|html)$/, "");
          if (name === f ? pictures.has(f) : owners[name] || slugs[name] || name === FRONT) continue;
          await gone(path.join(dir, f));
        }
      }
    });
  }

  async removeFiles(rels) {
    for (const rel of rels) {
      if (!rel || rel.includes("..")) continue;
      await unlink(path.join(this.dir, rel)).catch(() => {});
    }
  }

  // Everything a person has, gone. (Not wired to a route yet; here so that
  // "delete my account" is a five-line change rather than an archaeology dig.)
  async forget(uid) {
    const shelf = await this.shelf(uid);
    return this.serialize(async () => {
      const owners = await this.#owners();
      const slugs = await this.slugs();
      const cards = await this.#cardFile();
      for (const [id, owner] of Object.entries(owners)) {
        if (owner !== uid) continue;
        delete owners[id];
        await this.#retire(id);
        await this.#dropCard(cards, id);
        for (const [slug, token] of Object.entries(slugs)) {
          if (token !== id) continue;
          delete slugs[slug];
          await this.#retire(slug);
        }
      }
      await atomicWrite(this.paths.owners, owners);
      await atomicWrite(this.paths.slugs, slugs);
      await atomicWrite(this.paths.cards, cards);
      await rm(path.join(this.paths.users, uid), { recursive: true, force: true });
      for (const dir of [`media/${uid}`, `media/${shelf}`, `originals/${uid}`]) await rm(path.join(this.dir, dir), { recursive: true, force: true });
    });
  }
}
