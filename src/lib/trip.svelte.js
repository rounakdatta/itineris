import { momentMatches, trackMatches, placeGroups, placeKey, isLoose } from "./data.js";
import { galleryFromPath } from "../../server/slug.js";

// Single source of truth. Map, timeline, wall and story are all just
// different renderers over `visibleMoments` / `visibleTracks`.
class Trip {
  moments = $state([]);
  tracks = $state([]);
  galleryId = $state(null);
  title = $state("");
  description = $state("");
  // Whether this gallery asked for the walk between its places to be drawn.
  route = $state(false);
  // What the server managed to route, keyed by hop. A leg without one draws
  // straight and carries no distance -- see server/route.js.
  walks = $state({});
  // loading | ready | landing (no gallery at /) | notfound (bad token) | error
  status = $state("loading");
  error = $state(null);
  fromCache = $state(false);   // the service worker served a saved copy
  mapEngine = $state("maplibre");   // "maplibre" | "google" -- which map is drawing (see lib/config.js)

  // --- selection ---
  facets = $state([]);      // active facet ids; empty means "everything"
  view = $state("map");     // "map" | "wall"
  focusId = $state(null);   // moment the map is centred on
  storyIndex = $state(-1);  // -1 means the story viewer is closed
  // The last photo has just played out. The map comes back with the whole trip
  // on it, and this is when somebody most wants to pass it on or go again.
  finished = $state(false);
  // The place a pointer is resting on in the itinerary, so its pin can answer.
  nearKey = $state(null);
  // The camera is somewhere other than on the whole trip, so there is a way
  // back to offer.
  away = $state(false);
  // The photo before this one, for the walk "Next stop" draws.
  cameFrom = null;

  loaded = $derived(this.status === "ready");

  visibleMoments = $derived(
    this.moments
      .filter((m) => momentMatches(m, this.facets))
      .sort((a, b) => (a.t < b.t ? -1 : 1))
  );

  visibleTracks = $derived(this.tracks.filter((t) => trackMatches(t, this.facets)));

  focused = $derived(this.moments.find((m) => m.id === this.focusId) ?? null);
  storyMoment = $derived(this.visibleMoments[this.storyIndex] ?? null);
  storyOpen = $derived(this.storyIndex >= 0 && this.storyIndex < this.visibleMoments.length);
  // A story is ONE place's photos and videos, like one account's stories: its
  // bars, its count. Stepping past its last item starts the next place's story
  // (places in the order they were first visited); past the last place, the
  // viewer closes. A photo with no place is a story of one.
  storyPlaces = $derived(placeGroups(this.visibleMoments));
  // Everything that belongs to no place: no pin can carry it, so the brand mark
  // does, as one story the way an account's own story works.
  loose = $derived(this.visibleMoments.filter(isLoose));
  // The order pressing play goes in.
  storyOrder = $derived(this.storyPlaces.flatMap((g) => g.moments));
  storyGroup = $derived(this.storyMoment ? (this.storyPlaces.find((g) => g.moments.some((m) => m.id === this.storyMoment.id))?.moments ?? [this.storyMoment]) : []);
  storyPos = $derived(this.storyMoment ? this.storyGroup.findIndex((m) => m.id === this.storyMoment.id) : -1);
  storyPlace = $derived(this.storyMoment ? placeKey(this.storyMoment) : null);
  // True while the story is handing over from one place to the next ("Next
  // stop"): the viewer shrinks to show the map travelling to the new pin, and
  // the map may dress that pin up meanwhile.
  handoff = $state(false);
  // ...and how far down the page the postcard and its signboard reach, so the
  // map can show the walk in what is left.
  handoffClear = 0;

  // Which gallery to show comes from the URL: /g/<token>, or whatever
  // data/home.json nominates for "/". The full library is never fetched --
  // the public site only ever sees per-gallery projections.
  async load(loc = globalThis.location) {
    this.status = "loading";
    this.error = null;
    this.fromCache = false;
    const cached = (r) => r.headers?.get?.("x-itineris-cache") === "fallback";
    try {
      // /g/<token> or the gallery's own name at the root, /singaporeeats. Both
      // are published as files of that name, so either resolves in one fetch
      // and nginx needs no routing for it.
      let id = galleryFromPath(loc?.pathname)?.id ?? null;
      if (!id) {
        const r = await fetch("/data/home.json");
        if (r.status === 404) { this.status = "landing"; return; }
        if (!r.ok) throw new Error(r.status === 503 ? "You're offline and this gallery isn't saved on this device." : `home.json: HTTP ${r.status}`);
        if (cached(r)) this.fromCache = true;
        id = (await r.json()).gallery;
      }
      const r = await fetch(`/data/galleries/${id}.json`);
      if (r.status === 404) { this.status = "notfound"; return; }
      if (!r.ok) throw new Error(r.status === 503 ? "You're offline and this gallery isn't saved on this device." : `gallery: HTTP ${r.status}`);
      if (cached(r)) this.fromCache = true;
      const g = await r.json();
      this.galleryId = g.id;
      this.title = g.title ?? "";
      this.description = g.description ?? "";
      this.route = g.route === true;
      this.walks = g.walks ?? {};
      this.moments = g.moments ?? [];
      this.tracks = g.tracks ?? [];
      this.status = "ready";
    } catch (e) {
      this.error = e.message ?? String(e);
      this.status = "error";
    }
  }

  toggleFacet(id) {
    const anchor = this.storyMoment?.id;
    this.facets = this.facets.includes(id) ? this.facets.filter((f) => f !== id) : [...this.facets, id];
    this.restoreStory(anchor);
  }

  clearFacets() {
    const anchor = this.storyMoment?.id;
    this.facets = [];
    this.restoreStory(anchor);
  }

  focus(id) {
    this.focusId = id;
  }

  openStory(id) {
    const i = this.visibleMoments.findIndex((m) => m.id === id);
    if (i >= 0) {
      this.storyIndex = i;
      this.focusId = id;
      this.finished = false;
    }
  }

  closeStory() {
    this.storyIndex = -1;
  }

  // Closing because there was nothing left to show, which is not the same as
  // closing because somebody had seen enough.
  finishStory() {
    this.closeStory();
    this.focusId = null;
    this.finished = true;
  }

  // Returns false when there is nowhere left to go, so the viewer can close itself.
  step(delta) {
    const target = this.upcoming(delta)[0] ?? null;
    if (!target) return false;
    this.cameFrom = this.storyMoment;
    this.storyIndex = this.visibleMoments.indexOf(target);
    this.focusId = target.id;
    return true;
  }

  // The next `n` moments in story order (delta > 0), or the previous ones
  // (delta < 0): the rest of this place, then the next place from its start
  // -- or the previous place from its end.
  upcoming(delta = 1, n = 1) {
    if (!this.storyMoment) return [];
    const places = this.storyPlaces;
    const pi = places.findIndex((g) => g.moments.some((m) => m.id === this.storyMoment.id));
    const seq = [];
    if (delta > 0) {
      seq.push(...this.storyGroup.slice(this.storyPos + 1));
      for (let i = pi + 1; i < places.length && seq.length < n; i++) seq.push(...places[i].moments);
    } else {
      seq.push(...this.storyGroup.slice(0, this.storyPos).reverse());
      for (let i = pi - 1; i >= 0 && seq.length < n; i--) seq.push(...[...places[i].moments].reverse());
    }
    return seq.slice(0, n);
  }

  // Filtering while the story is open would otherwise strand the index on
  // whatever slid into that slot. Anchor on the id captured BEFORE the change.
  restoreStory(anchorId) {
    if (this.storyIndex < 0) return;
    const i = anchorId ? this.visibleMoments.findIndex((m) => m.id === anchorId) : -1;
    this.storyIndex = i;
    if (i >= 0) this.focusId = anchorId;
  }
}

export const trip = new Trip();
