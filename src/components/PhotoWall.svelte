<script>
  // A trip with nowhere to put its pins is still a trip: the photographs
  // themselves, whole, laid out in rows, day by day.
  import { trip } from "../lib/trip.svelte.js";
  import { clockOf, dayKey, mediaUrl, isVideo } from "../lib/data.js";
  import { dayLabel } from "../lib/itinerary.js";
  import TripHead from "./TripHead.svelte";
  import FacetBar from "./FacetBar.svelte";
  import Icon from "./Icon.svelte";

  const days = $derived.by(() => {
    const out = [];
    for (const m of trip.visibleMoments) { const k = dayKey(m.t); if (out.at(-1)?.key !== k) out.push({ key: k, items: [] }); out.at(-1).items.push(m); }
    return out;
  });
  const ratio = (m) => (m.media.w > 0 && m.media.h > 0 ? m.media.w / m.media.h : 0.75);
</script>

<div class="wall">
  <div class="page">
    <TripHead />
    <FacetBar />
    {#each days as day (day.key)}
      <h2>{dayLabel(day.key)}</h2>
      <div class="rows">
        {#each day.items as m (m.id)}
          <!-- The picture is decorative (alt=""), so the button needs a name of
               its own or a screen reader announces nothing but "button". -->
          <button class="cell" style:--ar={ratio(m)} onclick={() => trip.openStory(m.id)} aria-label={`${clockOf(m.t)} ${m.place || m.caption || "photo"}`.trim()}>
            <img src={mediaUrl(m.media.medium ?? m.media.thumb ?? m.media.src)} alt="" loading="lazy" decoding="async" />
            {#if isVideo(m.media)}<span class="vid" aria-hidden="true"><Icon name="play" size={13} /></span>{/if}
          </button>
        {/each}
      </div>
    {/each}
    {#if trip.visibleMoments.length === 0}<p class="empty">Nothing matches this filter.</p>{/if}
    <a class="btn mine" href="/creator/">Make my own</a>
  </div>
</div>

<style>
  .wall { grid-area: 1 / 1 / -1 / -1; overflow-y: auto; overscroll-behavior: contain; background: var(--paper); }
  .page { max-width: 1180px; margin: 0 auto; padding: max(34px, env(safe-area-inset-top)) clamp(18px, 5vw, 56px) max(46px, env(safe-area-inset-bottom)); }
  .page :global(nav) { margin-top: 22px; }
  h2 { margin: 38px 0 12px; font-size: 20px; font-weight: 800; line-height: 1.2; }
  /* Each photo grows by its own shape, so a row comes out one height with
     nothing cropped; the invisible last item keeps a short row from stretching. */
  .rows { --h: clamp(150px, 26vw, 270px); display: flex; flex-wrap: wrap; gap: 6px; }
  .rows::after { content: ""; flex: 1000 1 0; height: 0; }
  .cell { position: relative; flex: var(--ar) 1 calc(var(--ar) * var(--h)); aspect-ratio: var(--ar); padding: 0; border: 0; border-radius: 2px; background: var(--paper-2); overflow: hidden; }
  .cell img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
  @media (hover: hover) { .cell:hover img { filter: brightness(1.06) saturate(1.04); } }
  .vid { position: absolute; right: 8px; bottom: 8px; display: grid; place-items: center; width: 26px; height: 26px; border-radius: 2px; background: rgba(12, 20, 30, 0.72); color: #fff; }
  .empty { color: var(--ink-2); padding: 40px 0; }
  .mine { margin-top: 44px; }
</style>
