<script>
  import { onMount } from "svelte";
  import { trip } from "./lib/trip.svelte.js";
  import { applyHash, syncHash } from "./lib/router.js";
  import { hasAnyCoords } from "./lib/data.js";
  import { galleryFromPath } from "../server/slug.js";
  import { views } from "./lib/views.svelte.js";
  import { layout } from "./lib/layout.svelte.js";
  import { here } from "./lib/here.svelte.js";
  import { loadConfig, chooseMapEngine } from "./lib/config.js";
  import { loadGoogleMaps } from "./lib/gmaps.js";
  import TripMap from "./components/TripMap.svelte";
  import MapTools from "./components/MapTools.svelte";
  import TripHead from "./components/TripHead.svelte";
  import Itinerary from "./components/Itinerary.svelte";
  import PhotoWall from "./components/PhotoWall.svelte";
  import FacetBar from "./components/FacetBar.svelte";
  import Dock from "./components/Dock.svelte";
  import Story from "./components/Story.svelte";
  import ShareButton from "./components/ShareButton.svelte";
  import Mark from "./components/Mark.svelte";

  let online = $state(typeof navigator === "undefined" ? true : navigator.onLine !== false);
  // Which map draws the gallery, decided once per page load from /config.json:
  // Google Maps when a key is configured and we are online, MapLibre otherwise
  // (and whenever Google's script fails). null until known, so neither engine
  // is downloaded for nothing.
  let config = $state(null);
  let engine = $state(null);
  let map = $state(null);
  let clear = $state(0);        // how much of the map's top the controls cover
  let routed = $state(false);   // the initial hash has been applied (see the URL effect below)
  function setEngine(name) { engine = name; trip.mapEngine = name; }
  function mapFailed(e) {
    if (engine === "google") { console.warn("Google Maps unavailable, drawing with MapLibre:", e?.message); setEngine("maplibre"); }
    // No WebGL, or offline before the map was ever fetched. The photographs do
    // not need a map to be looked at.
    else { console.warn("No map on this device:", e?.message); trip.view = "wall"; }
  }

  onMount(() => {
    loadConfig().then((c) => {
      config = c; setEngine(chooseMapEngine(c, navigator.onLine !== false));
      // The map itself waits for the gallery, but Google's script need not.
      if (engine === "google" && galleryFromPath(location.pathname)) loadGoogleMaps({ key: c.googleMapsApiKey }).catch(() => { /* TripMap says so */ });
    });
    trip.load().then(() => {
      // Nothing is published at "/" -- no home gallery. An empty world map and
      // a card saying "ask for one" is a dead end; the thing a stranger who
      // typed the bare domain actually wants is to make one.
      if (trip.status === "landing") { location.replace("/creator/"); return; }
      if (!trip.loaded) return;
      // Always the gallery's own token, never the pretty name it was reached
      // by, so /singaporeeats and /g/<token> are one gallery with one count.
      views.record(trip.galleryId);
      // The map is the view. Only when no photo or route has a location -- the
      // map would be an empty globe -- does the photo wall stand in for it.
      // (There is no toggle: the data decides.)
      if (!hasAnyCoords(trip.moments, trip.tracks)) trip.view = "wall";
      applyHash(trip, location.hash);
      routed = true;
    });
    const onPop = () => applyHash(trip, location.hash);
    const up = () => { online = true; if (trip.fromCache) trip.load(); }, down = () => (online = false);
    window.addEventListener("popstate", onPop); window.addEventListener("online", up); window.addEventListener("offline", down);
    return () => { window.removeEventListener("popstate", onPop); window.removeEventListener("online", up); window.removeEventListener("offline", down); };
  });

  // Keep the URL honest about what is on screen (see router.js) -- but only
  // once the URL has been read. Until the initial hash is applied the URL is
  // the truth and the state is not: a shared "#m/<id>" link arrives before the
  // gallery has loaded, and the first flush after loading would otherwise see
  // "no story open" and write that back over the link.
  $effect(() => { if (routed && trip.loaded) syncHash(trip); });

  $effect(() => {
    document.title = trip.title ? `${trip.title} · itineris` : "itineris";
  });

  const mapped = $derived(trip.view === "map");
  // Nothing under a story needs painting while it plays, except for the moment
  // it steps back to show the walk to the next place.
  const covered = $derived(trip.storyOpen && !trip.handoff);
  const note = $derived(
    !online ? "Offline" : trip.fromCache ? "Saved copy"
      : here.status === "denied" ? "Location is blocked for this site"
      : here.status === "error" ? "Couldn't find you"
      : here.status === "unavailable" ? "No location on this device" : "");
</script>

<!-- Which build is on this device, readable without a UI for it: the deploy
     checks and `shot:live` read this, and so can anyone in dev tools. -->
<main data-app-version={__APP_VERSION__} class:beside={layout.beside}>
  {#if trip.loaded && mapped}
    {#if layout.beside}
      <!-- The scroller has no padding of its own: a day's heading sticks to the
           padding's edge, and the photos went on past it through the gap. -->
      <aside class="panel" class:covered><div class="page">
        <TripHead />
        <FacetBar />
        <Itinerary />
        <a class="btn mine" href="/creator/">Make my own</a>
      </div></aside>
    {/if}
    <!-- One map for the life of the page, whatever is arranged round it, so
         its camera survives a phone being turned. -->
    <section class="stage" aria-label="Map" inert={covered}>
      {#if engine}{#key engine}<TripMap bind:this={map} {engine} {config} {clear} onFail={mapFailed} />{/key}{/if}
      <div class="chrome" class:hidden={trip.storyOpen} bind:offsetHeight={clear}>
        <div class="top">
          {#if !layout.beside}<a class="btn mine" href="/creator/">Make my own</a>{/if}
          {#if note}<span class="note" role="status">{note}</span>{/if}
          {#if !layout.beside}<ShareButton look="icon" title={trip.title} label="Share this trip" />{/if}
        </div>
        {#if !layout.beside}<FacetBar />{/if}
      </div>
      <div class="corner" class:hidden={trip.storyOpen}><MapTools onZoom={(d) => map?.zoomBy(d)} onWhole={() => map?.whole()} /></div>
      <div class="toasts" data-toasts></div>
    </section>
    {#if !layout.beside}<Dock hidden={covered} />{/if}
  {:else if trip.loaded}
    <PhotoWall />
    {#if note}<div class="chrome"><div class="top"><span class="note" role="status">{note}</span></div></div>{/if}
  {:else if trip.status === "loading"}
    <div class="wait" role="status"><Mark size={84} walking /><span class="sr">Loading</span></div>
  {:else if trip.status === "notfound"}
    <section class="card">
      <Mark size={84} />
      <h1><span class="sr">itineris: </span>This link doesn't point to a gallery any more.</h1>
      <p>Whoever sent it to you may have a newer one.</p>
      <a class="sign" href="/creator/">Make your own</a>
    </section>
  {:else if trip.status === "error"}
    <section class="card">
      <Mark size={84} />
      <h1><span class="sr">itineris: </span>{online ? "This trip didn't load." : "You're offline."}</h1>
      <p>{trip.error}</p>
      <button class="btn" onclick={() => trip.load()}>Try again</button>
    </section>
  {/if}

  <Story />
</main>

<style>
  /* `inset: 0` sizes the shell to the LAYOUT viewport. Where a browser's
     visible area is smaller than that -- a retracting mobile URL bar, and
     whatever a desktop window manager does to a window taller than its screen
     -- the bottom of the sheet falls below the fold and the strip is sliced in
     half. An explicit dynamic height wins over `bottom` when both are set, so
     the shell tracks what is actually on screen. */
  main {
    position: fixed; inset: 0; height: 100dvh; overflow: hidden;
    /* The map gets whatever the sheet (or the panel) leaves. It used to be
       told the dock's height through a variable, and drifted from it. */
    display: grid; grid-template: minmax(0, 1fr) auto / minmax(0, 1fr);
  }
  main.beside { --side: clamp(348px, 29vw, 468px); grid-template: minmax(0, 1fr) / var(--side) minmax(0, 1fr); }
  @media (max-height: 500px) { main.beside { --side: 320px; } }

  .stage { position: relative; min-width: 0; overflow: hidden; background: var(--paper-2); }

  .panel { position: relative; z-index: 21; min-width: 0; overflow-y: auto; overscroll-behavior: contain; background: var(--paper); box-shadow: 0 0 0 1px var(--rule), 4px 0 26px rgba(18, 36, 56, 0.09); scrollbar-width: thin; scrollbar-color: var(--edge) transparent; }
  .page { padding: 30px 26px 30px max(28px, env(safe-area-inset-left)); }
  .page > :global(nav) { margin-top: 20px; }
  .page > :global(.itinerary) { margin-top: 22px; }
  .page .mine { margin-top: 30px; }
  @media (max-height: 500px) { .page { padding-top: 20px; } }
  .covered, .hidden { visibility: hidden; }

  .chrome { position: absolute; top: 0; left: 0; right: 0; z-index: 20; display: grid; gap: 8px; padding: max(12px, env(safe-area-inset-top)) 12px 0; pointer-events: none; }
  .chrome :global(button), .chrome a { pointer-events: auto; }
  .chrome :global(nav) { pointer-events: auto; margin: 0 -12px; padding: 0 12px 6px; }
  .chrome :global(.btn), .chrome :global(.chip) { box-shadow: var(--lift); }
  /* An offer, not the business of the page. */
  .top .mine { min-height: 38px; padding: 0 12px; font-size: 15.5px; }
  .top { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; }
  .top > .note:only-child { margin: 0 auto; }
  .note { align-self: center; padding: 5px 11px; border-radius: 3px; background: var(--ink); color: var(--paper); font-size: 15px; font-weight: 700; line-height: 1.25; box-shadow: var(--lift); }
  .toasts { position: absolute; left: 0; right: 0; bottom: 30px; z-index: 22; display: grid; justify-items: center; pointer-events: none; }
  .toasts > :global(*) { pointer-events: auto; }

  .wait, .card { grid-area: 1 / 1 / -1 / -1; align-self: center; justify-self: center; }
  /* A fast connection should not see it at all. */
  .wait { opacity: 0; animation: appear 300ms ease 450ms forwards; }
  @keyframes appear { to { opacity: 1; } }
  .card { display: grid; justify-items: start; width: min(430px, 100vw - 48px); }
  .card h1 { margin: 26px 0 0; font-size: clamp(28px, 7vw, 36px); font-weight: 800; line-height: 1.06; letter-spacing: -0.01em; text-wrap: balance; }
  .card p { margin: 10px 0 24px; color: var(--ink-2); font-size: 18px; }
</style>
