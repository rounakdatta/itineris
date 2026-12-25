<script>
  import { onMount } from "svelte";
  import { currentPosition } from "./lib/geo.js";
  import { cartoStyle, repaint, watchNight } from "../src/lib/mapstyle.js";
  import "../src/pins.css";
  import Icon from "../src/components/Icon.svelte";
  import PlaceSearch from "./PlaceSearch.svelte";

  // Where a photo is: pick a place (PlaceSearch: your places, Google or OSM
  // search, a pasted link), use the device's position, or press or drag on the map.
  // `hint` centres the map when the photo has no coordinates yet; `shot` is the
  // photo itself, which is what stands on the map, as it will for everybody.
  // Callbacks: onChange(lat, lng); onPlace(name); onLink(mapsUrl|null);
  // onPick(place|null) -- the whole picked place (with its Google Place ID), or
  // null when the spot was chosen by hand, so a stale pin never lingers.
  let { lat = null, lng = null, hint = null, shot = null, known = [], placesEnabled = false, onChange, onPlace, onLink, onPick } = $props();
  let container;
  let map, marker;
  let locating = $state(false);
  let note = $state(null);

  onMount(() => {
    let cancelled = false, night = false;
    const wear = () => { const at = night; map?.setStyle(cartoStyle(at), { diff: false, transformStyle: (_, next) => repaint(next, at) }); };
    const sky = watchNight((n) => { night = n; wear(); });
    night = sky.night;
    (async () => {
      const [{ default: maplibregl }] = await Promise.all([import("maplibre-gl"), import("maplibre-gl/dist/maplibre-gl.css")]);
      if (cancelled) return;
      const has = Number.isFinite(lat) && Number.isFinite(lng);
      // With nothing to go on, a world view -- never a particular city. This used
      // to open on Singapore, left over from the demo trip, which told everyone
      // whose photos were not taken there that the picker was broken.
      const center = has ? [lng, lat] : hint ? [hint.lng, hint.lat] : [20, 15];
      map = new maplibregl.Map({ container, center, zoom: has || hint ? 14 : 1.1, attributionControl: { compact: true }, dragRotate: false, touchPitch: false });
      map.touchZoomRotate?.disableRotation?.();
      wear();
      const el = document.createElement("div");
      el.className = "gpin on";
      el.innerHTML = `<div class="ring">${shot ? '<img alt="" draggable="false">' : ""}</div>`;
      if (shot) el.querySelector("img").src = shot;
      marker = new maplibregl.Marker({ element: el, anchor: "center", draggable: true });
      if (has) marker.setLngLat(center).addTo(map);
      const byHand = (a, b) => { onLink?.(null); onPick?.(null); onChange?.(+a.toFixed(6), +b.toFixed(6)); };
      marker.on("dragend", () => { const p = marker.getLngLat(); byHand(p.lat, p.lng); });
      map.on("click", (e) => { marker.setLngLat(e.lngLat).addTo(map); byHand(e.lngLat.lat, e.lngLat.lng); });
    })();
    return () => { cancelled = true; sky.stop(); map?.remove(); };
  });

  // Coordinates typed into the fields move the pin.
  $effect(() => {
    if (!map || !marker) return;
    if (Number.isFinite(lat) && Number.isFinite(lng)) { marker.setLngLat([lng, lat]).addTo(map); map.easeTo({ center: [lng, lat], duration: 300 }); }
    else marker.remove();
  });

  function picked(p) {
    note = null;
    onLink?.(p.mapsUrl ?? null);
    onPick?.(p);
    onChange?.(p.lat, p.lng);
    if (p.name) onPlace?.(p.name);
    map?.easeTo({ center: [p.lng, p.lat], zoom: p.placeId ? 16 : 15, duration: 400 });
  }
  async function locate() {
    if (locating) return;
    locating = true; note = null;
    try { const p = await currentPosition(); onLink?.(null); onPick?.(null); onChange?.(p.lat, p.lng); note = `Your location, ±${p.accuracy} m. Drag the photo if it's off.`; map?.easeTo({ center: [p.lng, p.lat], zoom: 16, duration: 400 }); }
    catch (e) { note = e.message; }
    finally { locating = false; }
  }
</script>

<div class="pick"><div class="in">
  <div class="find">
  <PlaceSearch {known} {placesEnabled} bias={Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : hint ? { lat: hint.lat, lng: hint.lng } : null} onPick={picked} />
  {#if note}<p class="aside" role="status">{note}</p>{/if}
  </div>
  <div class="ground">
    <div class="picker" bind:this={container} role="application" aria-label="Map: press to set the location"></div>
    <button type="button" class="btn small here" onclick={locate} disabled={locating} title="Use this device's current position"><Icon name="locate" size={18} />{locating ? "Locating…" : "My location"}</button>
  </div>
</div></div>

<style>
  .pick { container-type: inline-size; min-width: 0; }
  .in { display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; }
  .find { display: grid; align-content: start; gap: 10px; min-width: 0; }
  /* Given the width of a desk, the search stands beside its map. */
  @container (min-width: 720px) { .in { grid-template-columns: minmax(0, 5fr) minmax(0, 7fr); gap: 24px; } }
  .pick p { margin: 0; }
  .ground { position: relative; }
  .picker { height: 260px; border-radius: 3px; overflow: hidden; background: var(--paper-2); }
  .here { position: absolute; right: 10px; top: 10px; box-shadow: var(--lift); }
  /* This one is held and moved. */
  .picker :global(.gpin), .picker :global(.gpin .ring) { cursor: grab; }
  .picker :global(.gpin .ring:active) { cursor: grabbing; }
  .picker :global(.maplibregl-ctrl-attrib) { font-size: 11px; background: color-mix(in srgb, var(--paper) 82%, transparent); color: var(--ink-2); }
  .picker :global(.maplibregl-ctrl-attrib a) { color: inherit; }
  @media (prefers-color-scheme: dark) { .picker :global(.maplibregl-ctrl-attrib-button) { filter: invert(1); } }
</style>
