<script>
  // The map. What it shows and when it moves is decided here, once; HOW is the
  // engine's business (lib/engines): Google's streets when a key is configured
  // and there is a connection, open tiles when not.
  import { mount, onMount, unmount, untrack } from "svelte";
  import { trip } from "../lib/trip.svelte.js";
  import { bboxOf, hasCoords, groupByPlace, placeKey, fitPadding } from "../lib/data.js";
  import { allSeen } from "../lib/seen.svelte.js";
  import { here } from "../lib/here.svelte.js";
  import { pinLayer } from "../lib/pins.js";
  import { watchNight } from "../lib/mapstyle.js";
  import { googleEngine } from "../lib/engines/google.js";
  import { maplibreEngine } from "../lib/engines/maplibre.js";
  import { legsOf, stopOrder, pointAlong } from "../../server/route.js";
  import Mark from "./Mark.svelte";

  // `clear`: how much of the map's top the controls lying on it take up.
  let { engine: name = "maplibre", config = {}, onFail = null, clear = 0 } = $props();
  let container;
  let engine = null, pins = null;
  let ready = $state(false);
  // The visitor has taken the wheel: nothing of ours may move the map until
  // they ask for the whole trip back, or open a story.
  let steering = false;

  onMount(() => {
    let gone = false, failed = false;
    const fail = (e) => { if (failed || gone) return; failed = true; onFail?.(e); };
    const scheme = watchNight((night) => engine?.setNight(night));
    const make = name === "google" ? googleEngine : maplibreEngine;
    make({
      container, config, night: scheme.night, onFail: fail,
      // Bare map: whatever was chosen is put down again.
      onBare: () => { trip.focusId = null; },
      // Test hook: nothing pending. Screenshots wait for it.
      onIdle: () => { container.dataset.idle = "1"; pins?.settle(); },
      onBusy: () => { container.dataset.idle = "0"; },
    }).then((e) => {
      if (gone) { e.destroy(); return; }
      engine = e;
      pins = pinLayer({ container, mount: e.mount, open: (id) => trip.openStory(id) });
      ready = true;
    }).catch(fail);

    const steer = () => { steering = true; trip.away = true; };
    const drag = (e) => { if (e.buttons || e.pointerType === "touch") steer(); };
    container.addEventListener("wheel", steer, { capture: true, passive: true });
    container.addEventListener("pointermove", drag, { capture: true, passive: true });
    // The panel narrowed, the sheet grew a line, the phone was turned: the trip
    // is still the thing to show, unless the visitor is looking at something.
    let t = 0, first = true;
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => {
      if (first) { first = false; return; }
      clearTimeout(t); t = setTimeout(() => { if (ready && !steering && !trip.storyOpen) frame(); }, 120);
    }) : null;
    ro?.observe(container);
    return () => {
      gone = true; clearTimeout(t); ro?.disconnect(); scheme.stop();
      halt(); pins?.clear(); dot?.remove(); engine?.destroy(); engine = pins = dot = null;
    };
  });

  // Opt-in per gallery, and over what is currently SHOWN: filtering to one tag
  // should re-thread the stops that remain, not leave a thread hanging to a pin
  // that is no longer on the map.
  const walks = $derived(trip.route ? legsOf(trip.visibleMoments, trip.walks) : []);
  // "Next stop" is about one leg of the trip, so for that moment it is the only
  // one drawn. (Two places the trip never went between directly have none.)
  const between = $derived.by(() => {
    if (!trip.handoff || !trip.focused || !trip.cameFrom) return null;
    const from = placeKey(trip.cameFrom), to = placeKey(trip.focused);
    return walks.find((l) => l.from.key === from && l.to.key === to) ?? null;
  });

  // Selection -> pins, threads and routes.
  $effect(() => {
    const moments = trip.visibleMoments, tracks = trip.visibleTracks.filter((t) => t.geometry?.length > 1);
    const legs = between ? [between] : trip.handoff ? [] : walks;
    const order = trip.route ? stopOrder(moments) : null;
    if (!ready) return;
    pins.show(groupByPlace(moments), { order, seen: allSeen });
    pins.measure(legs);
    engine.lines(legs, tracks);
    // What was drawn, readable from outside: a test that only looked at pixels
    // could not tell "no thread because the gallery said so" from "no thread
    // because the layer never got any data".
    container.dataset.legs = String(legs.length);
    container.dataset.stops = String(order?.size ?? 0);
  });

  // The figure in the mark, walking that leg while the board says how far it is.
  // It is the only thing on the map that moves.
  let walker = null, stride = 0;
  function halt() { cancelAnimationFrame(stride); container?.classList.remove("arrived"); walker?.stand.remove(); if (walker) unmount(walker.body); walker = null; }
  $effect(() => {
    const leg = between;
    if (!ready || !leg || matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) return;
    const el = document.createElement("div");
    el.className = "walker"; el.setAttribute("aria-hidden", "true"); el.setAttribute("role", "presentation");
    walker = { body: mount(Mark, { target: el, props: { size: 40, walking: true } }), stand: engine.mount(el, pointAlong(leg.path, 0), 2000) };
    let t0 = null, was = pointAlong(leg.path, 0);
    const step = (now) => {
      t0 ??= now + 280;                                        // the map gets there first
      const t = Math.min(1, Math.max(0, (now - t0) / 1500));
      const at = pointAlong(leg.path, t * t * (3 - 2 * t));    // sets off, and arrives
      // Out of one door and in at the other, rather than standing on a photo.
      el.style.opacity = Math.min(1, t / 0.14, (1 - t) / 0.12).toFixed(2);
      if (Math.abs(at.lng - was.lng) > 1e-7) { el.classList.toggle("west", at.lng < was.lng); was = at; }
      walker?.stand.moveTo(at);
      if (t < 1) stride = requestAnimationFrame(step); else container.classList.add("arrived");
    };
    stride = requestAnimationFrame(step);
    return halt;
  });

  $effect(() => {
    const focus = trip.focused ? placeKey(trip.focused) : null;
    const near = trip.handoff && trip.cameFrom ? placeKey(trip.cameFrom) : trip.nearKey;
    if (ready) pins.mark(focus, near);
  });
  $effect(() => { container?.classList.toggle("travel", trip.handoff); });

  // The whole selection on screen at once, clear of whatever lies on the map.
  function fitAll() {
    const box = bboxOf(trip.visibleMoments, trip.visibleTracks);
    steering = false; trip.away = false;
    if (box) fit(box, clear, 16);
  }
  // `zoom` is as close as it may come: a trip of one café should show its
  // street, not its roof, and a hop of a hundred metres should still be a place.
  function fit(box, top, zoom) {
    const p = room(top), w = container?.clientWidth ?? 0, h = container?.clientHeight ?? 0;
    const lng = (box[0] + box[2]) / 2, lat = (box[1] + box[3]) / 2, k = Math.cos((lat * Math.PI) / 180);
    const half = (156543 * k) / 2 ** zoom / 2.04;     // metres to half a pixel, a hair inside
    const dx = (Math.max(1, w - p.left - p.right) * half) / (111320 * k), dy = (Math.max(1, h - p.top - p.bottom) * half) / 110540;
    engine.fit([Math.min(box[0], lng - dx), Math.min(box[1], lat - dy), Math.max(box[2], lng + dx), Math.max(box[3], lat + dy)], p);
  }
  function room(top = clear) {
    const w = container?.clientWidth ?? 0, h = container?.clientHeight ?? 0;
    // A photo's radius, and under the last one its name and the map's credits.
    const p = fitPadding(w, { top: top + 40, bottom: 66 });
    // On a very short map the margins must not eat the map.
    const k = h ? Math.min(1, (h * 0.6) / (p.top + p.bottom)) : 1;
    return { ...p, top: Math.round(p.top * k), bottom: Math.round(p.bottom * k) };
  }
  const boxOf = (path) => bboxOf([], [{ geometry: path }]);
  // Wherever the camera belongs right now: on the chosen place, else the trip.
  function frame() { const f = trip.away ? trip.focused : null; if (f && hasCoords(f)) engine.goTo(f); else fitAll(); }

  export function whole() { if (!ready) return; trip.focusId = null; fitAll(); }
  export function zoomBy(d) { if (!ready) return; steering = true; trip.away = true; engine.zoomBy(d); }

  // The filter changed, or another gallery arrived -> refit. Depends on the
  // INPUTS, not on the derived selection, so it does not re-fire on every
  // recomputation.
  $effect(() => {
    trip.facets; trip.loaded; trip.galleryId;
    if (ready) untrack(fitAll);
  });

  // Focus -> the camera goes there. In the middle of "Next stop" it shows the
  // walk instead: where we were, where we are going, and the way between,
  // in the half of the map the postcard leaves free.
  $effect(() => {
    const f = trip.focused, handing = trip.handoff;
    if (!ready || !f || !hasCoords(f)) return;
    untrack(() => {
      trip.away = true;
      if (!handing) { engine.goTo(f); return; }
      const from = trip.cameFrom, clear = trip.handoffClear;
      if (between) fit(boxOf(between.path), clear, 17);
      else if (from && hasCoords(from) && placeKey(from) !== placeKey(f)) fit(bboxOf([from, f], []), clear, 17);
      else engine.goTo(f, { lift: Math.round(clear / 2) });
    });
  });

  // Opening a story takes the camera to one pin. Nothing used to bring it back,
  // so closing the story left the map stranded on the last place, with the rest
  // of the trip off screen. Coming back to the map means the whole trip.
  let wasOpen = false;
  $effect(() => {
    const open = trip.storyOpen;
    if (ready && wasOpen && !open) untrack(fitAll);
    wasOpen = open;
  });

  // Where the visitor is. The dot follows every fix, the camera only the first
  // one: moving it later would fight whatever they are looking at.
  let dot = null;
  $effect(() => {
    const { placed, lat, lng, accuracy, fixes } = here;
    if (container) container.dataset.me = placed ? "1" : "0";
    if (!ready) return;
    untrack(() => {
      if (!placed) { dot?.remove(); dot = null; engine.accuracy(null); return; }
      const at = { lat, lng };
      if (dot) dot.moveTo(at);
      else {
        const el = Object.assign(document.createElement("div"), { className: "mepin", title: "You are here" });
        el.setAttribute("role", "img"); el.setAttribute("aria-label", "You are here");
        dot = engine.mount(el, at, 3000);
      }
      engine.accuracy(at, Math.max(10, Math.min(accuracy ?? 30, 3000)));
      if (fixes === 1) { trip.away = true; engine.goTo(at); }
    });
  });
</script>

<div class="map" data-engine={name === "google" ? "google" : null} bind:this={container}></div>

<style>
  .map { position: absolute; inset: 0; background: var(--paper-2); }
  /* Whose map it is, in small print along the foot, as Google does its own. */
  .map :global(.maplibregl-ctrl-bottom-right .maplibregl-ctrl) { margin: 0; }
  .map :global(.maplibregl-ctrl-attrib) { padding: 1px 6px; background: color-mix(in srgb, var(--paper) 72%, transparent); color: var(--ink-2); font: 500 11px/1.5 system-ui, sans-serif; }
  .map :global(.maplibregl-ctrl-attrib a) { color: inherit; }
</style>
