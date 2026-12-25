<script>
  // "Which place is this?", answered one of four ways, all landing in onPick:
  //   - one of YOUR places (already in the journal): the way several photos
  //     end up on ONE pin, and it costs nothing;
  //   - a Google Places search (name, address, rating) when the server has a key,
  //     else OpenStreetMap;
  //   - a pasted Google Maps link (resolved by the server).
  // A pick is { name, lat, lng, placeId, mapsUrl, google }.
  import { api } from "./lib/api.js";
  import { searchPlaces as osmSearch } from "./lib/geo.js";
  import { extractMapsUrl } from "../server/links.js";
  import Icon from "../src/components/Icon.svelte";

  let { known = [], bias = null, placesEnabled = false, compact = false, onPick } = $props();
  let q = $state("");
  let results = $state([]);
  let searching = $state(false);
  let note = $state(null);

  const fromGoogle = (r) => ({ name: r.name ?? "", lat: r.lat, lng: r.lng, placeId: r.placeId ?? null, mapsUrl: r.mapsUri ?? null, address: r.address ?? null,
    google: r.placeId ? { placeId: r.placeId, rating: r.rating ?? null, ratingCount: r.ratingCount ?? null, type: r.type ?? null, mapsUri: r.mapsUri ?? null } : null });
  // Typing a few letters of somewhere you have been finds it without asking anybody.
  const mine = $derived.by(() => {
    const said = q.trim().toLowerCase();
    return (said ? known.filter((k) => k.name.toLowerCase().includes(said)) : known).slice(0, compact ? 6 : 10);
  });

  async function search() {
    if (!q.trim() || searching) return;
    searching = true; note = null; results = [];
    try {
      const link = extractMapsUrl(q);
      if (link) {
        const r = await api.resolveLink(link);
        if (!Number.isFinite(r.lat)) { note = r.name ? `Found “${r.name}” but no coordinates in that link — search its name instead` : "That link has no place in it"; return; }
        q = "";
        onPick?.({ name: r.name ?? "", lat: r.lat, lng: r.lng, placeId: null, mapsUrl: r.mapsUrl ?? link, google: null });
        note = `From Google Maps${r.name ? `: ${r.name}` : ""}`;
        return;
      }
      if (placesEnabled) {
        const { places } = await api.searchPlaces(q, bias);
        results = places.map(fromGoogle);
      } else {
        results = (await osmSearch(q)).map((r) => ({ name: r.name, lat: r.lat, lng: r.lng, placeId: null, mapsUrl: null, address: r.label, google: null }));
      }
      if (!results.length) note = `Nothing found for “${q.trim()}”`;
    } catch (e) { note = e.message; }
    finally { searching = false; }
  }
  function pick(r) { results = []; q = ""; note = null; onPick?.(r); }
</script>

<div class="ps">
  <div class="ask">
    <Icon name="search" size={19} />
    <input class="q" type="search" bind:value={q} placeholder="Search, or paste a map link" aria-label="Search a place" enterkeyhint="search" autocomplete="off"
      onkeydown={(e) => { if (e.key === "Enter") { e.preventDefault(); search(); } }} />
    {#if q.trim()}<button type="button" onclick={search} disabled={searching}>{searching ? "Looking…" : "Search"}</button>{/if}
  </div>
  {#if note}<p class="aside" role="status">{note}</p>{/if}
  {#if results.length}
    <ul class="results" role="listbox" aria-label="Places found">
      {#each results as r (r.placeId ?? `${r.lat},${r.lng},${r.name}`)}
        <li><button type="button" role="option" aria-selected="false" onclick={() => pick(r)}>
          <span class="head"><strong>{r.name}</strong>{#if Number.isFinite(r.google?.rating)}<span class="rate">{r.google.rating.toFixed(1)}<i aria-hidden="true">★</i>{#if r.google.ratingCount}<span class="cnt">({r.google.ratingCount.toLocaleString("en")})</span>{/if}</span>{/if}</span>
          {#if r.address}<span class="aside">{r.address}</span>{/if}
        </button></li>
      {/each}
    </ul>
    <p class="credit">{placesEnabled ? "Google" : "Search by OpenStreetMap Nominatim"}</p>
  {:else if mine.length}
    <div class="known" role="group" aria-label="Your places">
      {#each mine as k (k.key)}
        <button type="button" class="chip kchip" onclick={() => pick({ name: k.name, lat: k.lat, lng: k.lng, placeId: k.placeId ?? null, mapsUrl: k.mapsUrl ?? null, google: k.google ?? null })} title={`${k.name}, ${k.count} photo${k.count === 1 ? "" : "s"}`}><span class="nm">{k.name}</span></button>
      {/each}
    </div>
  {/if}
</div>

<style>
  .ps { display: grid; gap: 10px; min-width: 0; text-align: left; }
  .ps p { margin: 0; }
  .ask { position: relative; display: flex; align-items: center; border: 1px solid var(--edge); border-radius: 3px; background: var(--paper); }
  .ask:focus-within { border-color: var(--ink); box-shadow: inset 0 0 0 1px var(--ink); }
  .ask > :global(svg) { position: absolute; left: 12px; color: var(--ink-2); pointer-events: none; }
  .q { flex: 1; padding-left: 40px; border: 0; background: none; appearance: none; }
  .q:focus-visible { box-shadow: none; }
  .q::-webkit-search-cancel-button { display: none; }
  .ask button { flex: none; min-height: 36px; margin-right: 4px; padding: 0 12px; border: 0; border-radius: 2px; background: var(--ink); color: var(--paper); font-weight: 700; }
  .results { list-style: none; margin: 0; padding: 0; max-height: 268px; overflow: auto; border-top: 1px solid var(--rule); }
  .results button { display: grid; gap: 1px; width: 100%; padding: 9px 2px; border: 0; border-bottom: 1px solid var(--rule); background: none; text-align: left; }
  .results button:hover, .results button:focus-visible { background: color-mix(in srgb, var(--ink) 5%, transparent); }
  .head { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
  .head strong { font-size: 17px; font-weight: 800; }
  .rate { font-size: 15px; font-weight: 700; } .rate i { font-style: normal; font-size: 11px; margin: 0 3px 0 1px; vertical-align: 1px; } .rate .cnt { font-weight: 500; color: var(--ink-2); }
  .credit { color: var(--ink-2); font-size: 13px; }
  .known { display: flex; flex-wrap: wrap; gap: 6px; }
  .kchip .nm { max-width: 200px; overflow: hidden; text-overflow: ellipsis; line-height: 1.3; }
</style>
