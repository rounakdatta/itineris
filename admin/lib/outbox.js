// A persistent upload queue.
//
// Photos go into IndexedDB the moment they are picked -- before any network is
// involved -- with an on-device thumbnail and their EXIF, so they show up as
// "waiting" tiles instantly and survive a reload, a killed tab or a phone going
// to sleep. They upload one file per request (a flaky link then makes progress
// photo by photo instead of failing a batch atomically), with exponential
// backoff and a wake-up on the browser's `online` event, until the server
// confirms each one. A 401 means the tinyauth session expired: the queue pauses
// and waits for a sign-in rather than burning retries. The server dedups by
// content hash and remembers what a photo was called here, so a retry after a
// lost response is harmless, and known for what it is.
import { readExif } from "./exif.js";
import { merge, minus, over } from "./said.js";
import { makeThumb } from "./thumbs.js";

const DB = "itineris-admin", STORE = "outbox";
const openDb = () => new Promise((res, rej) => {
  const r = indexedDB.open(DB, 1);
  r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: "id" });
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
});
async function withStore(mode, fn) {
  const db = await openDb();
  try {
    return await new Promise((res, rej) => {
      const t = db.transaction(STORE, mode);
      const req = fn(t.objectStore(STORE));
      t.oncomplete = () => res(req?.result);
      t.onerror = () => rej(t.error);
      t.onabort = () => rej(t.error ?? new Error("aborted"));
    });
  } finally { db.close(); }
}
const getAll = () => withStore("readonly", (s) => s.getAll());
const put = (item) => withStore("readwrite", (s) => s.put(item));
const del = (id) => withStore("readwrite", (s) => s.delete(id));

export const isOnline = () => (typeof navigator === "undefined" ? true : navigator.onLine !== false);
// 2s, 4s, 8s ... capped at 5 minutes; a little jitter so two phones don't sync up.
export const backoff = (attempts) => Math.min(2000 * 2 ** Math.max(0, attempts - 1), 5 * 60_000) * (0.85 + Math.random() * 0.3);

// Only what the user actually set goes to the server; everything else (time,
// GPS) the server derives from the file itself, which is more reliable than
// the browser's reading.
export function metaToSend(item) {
  const m = item.meta ?? {};
  const out = {};
  if (m.caption) out.caption = m.caption;
  if (m.captionStyle) out.captionStyle = m.captionStyle;
  if (m.captions?.length) out.captions = m.captions;
  if (m.place) out.place = m.place;
  if (m.tags?.length) out.tags = m.tags;
  if (m.galleries?.length) out.galleries = m.galleries;
  // Taken off the map by hand, it is sent as nowhere: left out, the server would
  // find the spot in the file again and put it back.
  if (m.locEdited) Object.assign(out, Number.isFinite(m.lat) && Number.isFinite(m.lng) ? { lat: m.lat, lng: m.lng, ...(m.mapsUrl ? { mapsUrl: m.mapsUrl } : {}), ...(m.placeId ? { placeId: m.placeId } : {}) } : { lat: null, lng: null });
  if (m.timeEdited && m.t) out.t = m.t;
  return out;
}

// Said about one that is waiting. `meta` is how it stands now, which is what
// goes up with it; `said` is what somebody did by hand, for when the upload has
// left already.
function hear(it, tell) {
  const what = tell(it);
  if (!what) return false;
  // Callers hand over Svelte's own state, which IndexedDB cannot store. This is
  // JSON by construction, so this strips it safely.
  const said = JSON.parse(JSON.stringify(what));
  it.meta = { ...over(it.meta, said), locEdited: it.meta.locEdited || !!said.spot, timeEdited: it.meta.timeEdited || "t" in said };
  it.said = merge(it.said, said);
  return true;
}

// What the server has not heard about one that has just landed. A photo that was
// here already keeps what it says and only learns where it goes, unless it is
// this very one, from an earlier try whose answer got lost.
function unheard(res, it, sent) {
  const late = minus(it.said, sent);
  if (res.created?.length) return late;
  return res.duplicates[0].uploadId === it.id ? it.said ?? {} : late.into ? { into: late.into } : {};
}

export class Outbox {
  constructor({ upload, now = () => Date.now(), isOnline: online = isOnline } = {}) {
    this.upload = upload;
    this.now = now;
    this.isOnline = online;
    this.account = null;      // whose photos; set by start()
    this.items = [];
    this.blocked = false;     // 401/403: waiting for a sign-in
    this.flushing = false;
    this.ready = false;
    this.reading = 0;         // picked, and still being read off the device
    this.telling = new Set(); // what to say to those once they have been
    this.timer = null;
    this.current = null;
    this.listeners = new Set();
    this.onUploaded = null;   // (result, item, what the server has not heard about it) => void
    this.onRemoved = null;    // (item) => void. It may be halfway up, or there already
  }

  subscribe(fn) { this.listeners.add(fn); fn(this.snapshot()); return () => this.listeners.delete(fn); }
  snapshot() { return { items: this.items.slice(), blocked: this.blocked, flushing: this.flushing, online: this.isOnline(), ready: this.ready, reading: this.reading }; }
  emit() { const s = this.snapshot(); for (const fn of this.listeners) fn(s); }

  async init() {
    // Somebody else's stay where they are until they sign in here again: sent
    // now, they would turn up in the wrong person's library.
    const stored = (await getAll()).filter((i) => !i.by || i.by === this.account);
    // Anything that was mid-upload when the page died goes back to waiting.
    this.items = stored.sort((a, b) => a.createdAt - b.createdAt).map((i) => ({ ...i, state: i.state === "uploading" ? "waiting" : i.state, progress: 0 }));
    this.ready = true;
    this.emit();
  }

  // Wire the wake-ups and load what they have queued already.
  start(account, win = globalThis) {
    this.account = account;
    const back = () => { this.emit(); this.flush(); }, away = () => this.emit(), seen = () => { if (win.document.visibilityState === "visible") this.flush(); };
    win.addEventListener?.("online", back); win.addEventListener?.("offline", away); win.document?.addEventListener?.("visibilitychange", seen);
    this.unwire = () => { win.removeEventListener?.("online", back); win.removeEventListener?.("offline", away); win.document?.removeEventListener?.("visibilitychange", seen); };
    return this.init().then(() => this.flush());
  }
  // What is on its way gets there; nothing else sets off.
  stop() { this.ready = false; clearTimeout(this.timer); this.unwire?.(); }

  // `location` ({ lat, lng, name?, mapsUrl? }) places every photo of the batch
  // up front -- a shared Google Maps place, typically -- and wins over EXIF.
  //
  // Each photo shows up, and starts on its way, as soon as it has been read:
  // forty from a phone take many seconds, and saying nothing until the last
  // one was ready looked exactly like nothing having happened.
  async add(files, { galleries = [], location = null } = {}) {
    const ids = [], told = [];
    const placed = location && Number.isFinite(location.lat) && Number.isFinite(location.lng) ? location : null;
    const list = [...files];
    let lost = 0;
    this.telling.add(told);
    this.reading += list.length;
    this.emit();
    for (const file of list) {
      const id = crypto.randomUUID();
      try {
        const [exif, thumb] = await Promise.all([readExif(file).catch(() => ({})), makeThumb(file).catch(() => null)]);
        const item = {
          id, by: this.account, createdAt: this.now(), name: file.name, type: file.type, size: file.size, file, thumb, exif,
          meta: {
            caption: "", place: placed?.name ?? "", tags: [], galleries: JSON.parse(JSON.stringify([...galleries])),
            lat: placed ? placed.lat : exif.lat ?? null, lng: placed ? placed.lng : exif.lng ?? null, mapsUrl: placed?.mapsUrl ?? null, placeId: placed?.placeId ?? null,
            t: null, locEdited: !!placed, timeEdited: false,
          },
          state: "waiting", attempts: 0, nextAt: 0, error: null, progress: 0,
        };
        await put(item);
        this.items.push(item);
        if (told.filter((tell) => hear(item, tell)).length) this.#keep(item).catch(() => { /* it goes up with them all the same */ });
        ids.push(id);
      } catch { lost += 1; }   // no room on the device: the rest still get their turn
      this.reading -= 1;
      this.emit();
      this.flush();
    }
    this.telling.delete(told);
    if (lost) throw new Error(`${lost === 1 ? "One of those" : `${lost} of those`} could not be kept on this device. It may be out of room.`);
    return ids;
  }

  // Onto the device, unless it has gone in the meantime: written back, it would
  // be there again after a reload.
  #keep(it) { return this.items.includes(it) ? put(it) : Promise.resolve(); }

  // `tell`: what to say about each of them, or nothing (see said.js). All of
  // them hear it at once, and the ones still being read as soon as they are
  // ready. Told one by one, a gallery made of "all of these" went without the
  // ones that were being read, or that landed in the meantime.
  async say(tell) {
    for (const told of this.telling) told.push(tell);
    const heard = this.items.filter((it) => hear(it, tell));
    this.emit();
    for (const it of heard) await this.#keep(it);
  }

  async remove(id) {
    const it = this.items.find((i) => i.id === id);
    this.items = this.items.filter((i) => i !== it);
    if (it) this.onRemoved?.(it);
    this.emit();
    await del(id);
    this.schedule();
  }

  // The button. Also how "I have signed in again" is expressed.
  retryNow() {
    this.blocked = false;
    for (const it of this.items) if (it.state !== "uploading") { it.state = "waiting"; it.nextAt = 0; }
    this.emit();
    return this.flush();
  }

  nextItem() { const t = this.now(); return this.items.find((i) => i.state === "waiting" && i.nextAt <= t); }

  // Runs the queue until nothing is eligible. Concurrent callers get the run
  // already in progress; `idle()` lets tests (and the UI) wait for it.
  flush() {
    if (this.flushing) return this.current ?? Promise.resolve();
    if (!this.ready || this.blocked) return Promise.resolve();
    if (!this.isOnline()) { this.emit(); return Promise.resolve(); }
    this.flushing = true;
    this.current = this.#run().finally(() => { this.current = null; });
    return this.current;
  }
  idle() { return this.current ?? Promise.resolve(); }

  async #run() {
    this.emit();
    try {
      let it;
      while ((it = this.nextItem())) {
        if (!this.ready || !this.isOnline()) break;
        it.state = "uploading"; it.progress = 0; it.error = null;
        this.emit();
        // What goes up is what has been said by now. Somebody may place it, name
        // it or take it out of a gallery while it is on its way.
        const sent = it.said;
        try {
          const res = await this.upload(it, (p) => { it.progress = p; this.emit(); });
          if (res?.created?.length || res?.duplicates?.length) {
            // Handed over in one go, and only then off the device: words said in
            // between had nobody to go to.
            this.items = this.items.filter((x) => x !== it);
            this.onUploaded?.(res, it, unheard(res, it, sent));
            this.emit();
            await del(it.id);
          } else {
            // The server looked at the file and said no (422 & co.). Retrying
            // the same bytes will not help; the user decides.
            it.state = "rejected";
            it.error = res?.errors?.[0]?.error ?? res?.error ?? "the server rejected this file";
            await this.#keep(it);
          }
        } catch (e) {
          if (e?.status === 401 || e?.status === 403) {
            this.blocked = true;
            it.state = "waiting"; it.error = "signed out";
            await this.#keep(it);
            break;
          }
          it.attempts += 1;
          it.state = "waiting";
          it.error = e?.message ?? "network error"; it.status = e?.status ?? 0;
          it.nextAt = this.now() + backoff(it.attempts);
          await this.#keep(it);
        }
        this.emit();
      }
    } finally {
      this.flushing = false;
      this.emit();
      this.schedule();
    }
  }

  // Wake up when the earliest backoff expires. Being offline needs no timer:
  // the `online` event does it.
  schedule() {
    clearTimeout(this.timer);
    if (this.blocked || !this.ready) return;
    const waiting = this.items.filter((i) => i.state === "waiting");
    if (!waiting.length) return;
    const delay = Math.max(250, Math.min(...waiting.map((i) => i.nextAt)) - this.now());
    this.timer = setTimeout(() => this.flush(), delay);
  }
}
