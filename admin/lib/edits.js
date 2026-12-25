// Words on their way to the server, about photos that are there already.
//
// Save and Next used to hold the photo on the screen until the answer came.
// On a slow line that was a wait for every photo of a trip, and whatever was
// opened in the meantime got the last one's galleries. Now what is said is kept
// here, on the device, and the sheet lets go at once. It goes up one photo
// after another, and again until the server has it, so a tunnel, a restart or a
// sign-in that ran out costs nobody a caption.
//
// Kept beside the photos' queue and not in it: a server rolled back to a
// version that has never heard of this would show every caption as a photo.
import { DOWN } from "./api.js";
import { backoff, isOnline } from "./outbox.js";
import { merge, minus, some } from "./said.js";

const says = (said) => { try { return some(minus(said)); } catch { return false; } };
const without = (all, id) => { const { [id]: gone, ...rest } = all; return rest; };   // eslint-disable-line no-unused-vars

export class Edits {
  constructor({ api, online = isOnline } = {}) {
    this.api = api;
    this.online = online;
    this.said = {};           // photo id -> what the server has not heard yet
    this.key = null;          // whose; set by start()
    this.unkept = false;      // no room on the device: this page is all that has them
    this.blocked = false;     // signed out: nothing goes until they are back in
    this.refused = new Map(); // photo id -> why it will not do
    this.trouble = null;      // what went wrong with the last of them that will be tried again
    this.attempts = 0;
    this.busy = false;
    this.current = null;      // the round being sent, for whoever has to wait for it
    this.timer = null;
    this.onHeard = null;      // (id, part, the photo as the server has it | null) => void
    this.listeners = new Set();
  }

  subscribe(fn) { this.listeners.add(fn); fn(this.snapshot()); return () => this.listeners.delete(fn); }
  snapshot() { const [id, why] = [...this.refused][0] ?? []; return { said: this.said, blocked: this.blocked, failing: this.attempts > 0, refused: id ? { id, why } : null, unkept: this.unkept }; }
  emit() { const s = this.snapshot(); for (const fn of this.listeners) fn(s); }

  // What the device holds is what counts: another tab may have said more, or
  // had some of it heard, and a tab left open must not say old words again.
  #read() {
    if (!this.unkept) try { this.said = JSON.parse(localStorage.getItem(this.key)) ?? {}; } catch { /* what this page remembers */ }
    // An entry that says nothing could never be struck off, and flush() would ask
    // about it for ever.
    return (this.said = Object.fromEntries(Object.entries(this.said).filter(([, said]) => says(said))));
  }
  #write(said) {
    this.said = said;
    try { if (some(said)) localStorage.setItem(this.key, JSON.stringify(said)); else localStorage.removeItem(this.key); this.unkept = false; }
    catch { this.unkept = true; }
    this.emit();
  }

  // Ids mean something in one person's library only. What was kept is there at
  // once; the first flush() is for whoever has the library. Returns how to stop.
  start(account, win = globalThis) {
    this.key = `itineris-said/${account}`;
    this.#read(); this.emit();
    const go = () => { this.flush(); }, seen = () => { if (win.document?.visibilityState === "visible") go(); };
    const elsewhere = (e) => { if (e.key === this.key) { this.#read(); this.emit(); } };
    win.addEventListener?.("online", go); win.addEventListener?.("storage", elsewhere); win.document?.addEventListener?.("visibilitychange", seen);
    return () => { clearTimeout(this.timer); win.removeEventListener?.("online", go); win.removeEventListener?.("storage", elsewhere); win.document?.removeEventListener?.("visibilitychange", seen); };
  }

  say(id, said) {
    const all = this.#read();
    this.refused.delete(id);
    // Callers hand over Svelte's own state; this is what is left of it as JSON.
    this.#write({ ...all, [id]: merge(all[id], JSON.parse(JSON.stringify(said))) });
    return this.flush();
  }
  // Deleted, or thought better of.
  forget(id) { this.refused.delete(id); this.#write(without(this.#read(), id)); }
  // The button. Also how "I have signed in again" is said.
  retryNow() { this.blocked = false; this.refused.clear(); this.emit(); return this.flush(); }

  // Done when everything said so far has been heard, or has been tried.
  flush() {
    if (this.busy) return this.current;
    if (this.blocked || !this.key || !this.online()) return Promise.resolve();
    this.busy = true; clearTimeout(this.timer);
    return (this.current = this.#round());
  }
  // For whoever is about to tell several of them something at once. What was said
  // about them one by one has to be up by then: sent after that, it would be the
  // last word.
  async settle(ids) {
    await this.flush();
    if (ids.some((id) => this.said[id] && !this.refused.has(id))) throw this.trouble ?? new Error(DOWN);
  }
  async #round() {
    const later = new Set();
    for (let id; (id = Object.keys(this.#read()).find((x) => !this.refused.has(x) && !later.has(x)));) {
      try { await this.#send(id); }
      catch (e) {
        if (e.status >= 400 && e.status < 500 && ![401, 403, 408, 429].includes(e.status)) { this.refused.set(id, e.message); continue; }
        this.trouble = e;
        if (e.status === 401 || e.status === 403) { this.blocked = true; break; }
        later.add(id);
        if (!e.status) break;   // nobody there at all; otherwise the others still get their turn
      }
    }
    this.attempts = later.size ? this.attempts + 1 : 0;
    if (later.size) this.timer = setTimeout(() => this.flush(), backoff(this.attempts));
    this.busy = false; this.emit();
  }

  // One part of it, struck off as soon as it is heard; the round comes back for
  // the rest as that stands by then. A gallery that will not answer is no reason
  // to say the caption twice, and one that somebody has taken the photo out of
  // again is not to be told that it is in.
  #send(id) {
    const { into = {}, ...words } = this.said[id], { spot, ...rest } = words;
    if (some(words)) return this.#tell(id, words, () => this.api.patch(id, { ...rest, ...spot }));
    const [g, yes] = Object.entries(into)[0];
    return this.#tell(id, { into: { [g]: yes } }, () => this.api.patchGallery(g, { [yes ? "add" : "remove"]: [id] }));
  }
  async #tell(id, part, ask) {
    let m = null;
    try { m = await ask(); } catch (e) { if (e.status !== 404) throw e; }   // the photo or the gallery is gone: nobody left to tell
    const all = this.#read(), left = minus(all[id], part);
    this.#write(some(left) ? { ...all, [id]: left } : without(all, id));
    this.onHeard?.(id, part, "into" in part ? null : m);
  }
}
