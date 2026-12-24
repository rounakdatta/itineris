<script>
  // The strip: every photo in the selection, in time order, kept in the hand on
  // a phone. Photos from one stop sit close together and the stops stand
  // apart, so the shape of the trip is there before anything is read.
  import { trip } from "../lib/trip.svelte.js";
  import { clockOf, mediaUrl, placeKey, isLoose, isVideo } from "../lib/data.js";
  import { stopOrder } from "../../server/route.js";
  import Icon from "./Icon.svelte";

  let strip;
  const order = $derived(trip.route ? stopOrder(trip.visibleMoments) : new Map());
  const ticks = $derived(trip.visibleMoments.map((m, i, all) => {
    const key = placeKey(m), first = i === 0 || placeKey(all[i - 1]) !== key;
    return { m, first, n: first && !isLoose(m) ? order.get(key) ?? null : null };
  }));

  // Keep the current photo in view when the map or a story moves on.
  $effect(() => {
    const id = trip.focusId;
    if (!id || !strip) return;
    strip.querySelector(`[data-id="${id}"]`)?.scrollIntoView?.({ behavior: "smooth", inline: "center", block: "nearest" });
  });
</script>

<div class="strip" bind:this={strip}>
  {#each ticks as { m, first, n }, i (m.id)}
    <button
      class="tick" class:on={trip.focusId === m.id} class:first={first && i > 0}
      data-id={m.id}
      onclick={() => trip.openStory(m.id)}
      aria-label={`${clockOf(m.t)} ${m.place || m.caption || ""}`.trim()}
    >
      <img src={mediaUrl(m.media.thumb ?? m.media.src)} alt="" loading="lazy" decoding="async" draggable="false" />
      {#if n}<span class="n" aria-hidden="true">{n}</span>{/if}
      {#if isVideo(m.media)}<span class="vid" aria-hidden="true"><Icon name="play" size={10} /></span>{/if}
    </button>
  {/each}
  {#if trip.visibleMoments.length === 0}
    <p class="empty">Nothing matches this filter.</p>
  {/if}
</div>

<style>
  /* `safe` centring: a few photos sit in the middle of a wide screen instead of
     hugging the far left, but a strip wider than the screen still starts at the
     left edge with nothing scrolled out of reach. */
  .strip { display: flex; justify-content: safe center; gap: 3px; padding: 5px 16px 0; overflow-x: auto; scrollbar-width: none; scroll-padding: 0 16px; overscroll-behavior-x: contain; }
  .strip::-webkit-scrollbar { display: none; }
  .tick { flex: 0 0 auto; position: relative; width: var(--tick-w); height: var(--tick-h); padding: 0; border: 0; background: var(--paper-2); }
  .tick.first { margin-left: 11px; }
  .tick img { width: 100%; height: 100%; object-fit: cover; display: block; border-radius: 2px; }
  .tick.on { outline: 3px solid var(--way); outline-offset: 0; border-radius: 2px; z-index: 1; }
  .n { position: absolute; left: -4px; top: -5px; min-width: 19px; height: 19px; padding: 0 4px; border-radius: 2px; background: var(--way); color: var(--on-way); font: 800 14px/19px var(--sans); font-variant-numeric: lining-nums tabular-nums; text-align: center; box-shadow: 0 0 0 1.5px var(--paper); }
  .vid { position: absolute; right: 3px; bottom: 3px; width: 18px; height: 18px; border-radius: 2px; background: rgba(12, 20, 30, 0.72); color: #fff; display: grid; place-items: center; }
  .empty { margin: 0; padding: 24px 4px; color: var(--ink-2); }
</style>
