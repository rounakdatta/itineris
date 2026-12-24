<script>
  import { trip } from "../lib/trip.svelte.js";
  import { FACETS, momentMatches, trackMatches } from "../lib/data.js";

  // Counts are computed over the whole gallery, NOT the current facet selection,
  // so the numbers don't collapse to zero as soon as you select something.
  const counts = $derived(
    Object.fromEntries(
      FACETS.map((f) => [
        f.id,
        trip.moments.filter((m) => momentMatches(m, [f.id])).length + trip.tracks.filter((t) => trackMatches(t, [f.id])).length,
      ])
    )
  );

  // A filter earns its place by being able to NARROW something. One that
  // matches everything in the gallery cannot: tapping "Spots 36" on a gallery
  // of 36 photos leaves the same 36 photos on the screen, so it is a control
  // that does nothing, taking a row of a phone screen to do it. A whole trip
  // of food stops is exactly that case, and it is a common one.
  const total = $derived(trip.moments.length + trip.tracks.length);
  const useful = $derived(FACETS.filter((f) => counts[f.id] > 0 && counts[f.id] < total));
</script>

{#if useful.length}
<nav class="bar" aria-label="Filter">
  {#each useful as f (f.id)}
      <button
        class="chip"
        class:on={trip.facets.includes(f.id)}
        aria-pressed={trip.facets.includes(f.id)}
        onclick={() => trip.toggleFacet(f.id)}
      >
        {f.label}<span class="n">{counts[f.id]}</span>
      </button>
  {/each}
</nav>
{/if}

<style>
  .bar { display: flex; gap: 6px; overflow-x: auto; scrollbar-width: none; }
  .bar::-webkit-scrollbar { display: none; }
  .chip {
    flex: 0 0 auto; display: inline-flex; align-items: center; gap: 6px; min-height: 36px; padding: 0 12px;
    border: 1px solid var(--edge); border-radius: 3px; background: var(--paper); color: var(--ink); font-weight: 700;
    transition: background 140ms, color 140ms, border-color 140ms;
  }
  /* Chosen: the ink and the paper change places. */
  .chip.on { background: var(--ink); border-color: var(--ink); color: var(--paper); }
  .n { font-weight: 500; opacity: 0.66; font-variant-numeric: lining-nums tabular-nums; }
</style>
