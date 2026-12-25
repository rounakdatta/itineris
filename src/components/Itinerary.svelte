<script>
  // The trip, read rather than explored: each day, each stop, how it was rated,
  // what was photographed there, and how far it was from the one before.
  // Pointing at a stop makes its pin answer; pressing its name takes the map
  // there; pressing a photo opens it.
  import { untrack } from "svelte";
  import { trip } from "../lib/trip.svelte.js";
  import { clockOf, mediaUrl, placeLink, placeKey, isVideo } from "../lib/data.js";
  import { itineraryOf, dayLabel } from "../lib/itinerary.js";
  import Icon from "./Icon.svelte";
  let { onPick = null } = $props();

  const plan = $derived(itineraryOf(trip.visibleMoments, { route: trip.route, walks: trip.walks }));
  const days = $derived.by(() => {
    const out = [];
    for (const v of plan.visits) { if (out.at(-1)?.key !== v.day) out.push({ key: v.day, visits: [] }); out.at(-1).visits.push(v); }
    return out;
  });
  const here = $derived(trip.focused ? placeKey(trip.focused) : null);
  let list;
  // Whatever the map or a story is on, the list is on it too.
  $effect(() => {
    const id = trip.focusId;
    if (!id) return;
    untrack(() => list?.querySelector(`[data-shot="${id}"]`)?.closest("li")?.scrollIntoView?.({ block: "nearest", behavior: "smooth" }));
  });
  function pick(v) { trip.focus(v.moments[0].id); onPick?.(v); }
</script>

{#snippet shots(moments)}
  <div class="shots">
    {#each moments as m (m.id)}
      <button
        class="shot" data-shot={m.id} class:on={trip.focusId === m.id}
        style:--ar={m.media.w > 0 && m.media.h > 0 ? Math.min(1.9, Math.max(0.5, m.media.w / m.media.h)) : 0.75}
        onclick={() => trip.openStory(m.id)}
        aria-label={`Open ${isVideo(m.media) ? "video" : "photo"}, ${clockOf(m.t)}${m.place ? `, ${m.place}` : ""}`}
      >
        <img src={mediaUrl(m.media.thumb ?? m.media.src)} alt="" loading="lazy" decoding="async" />
        {#if isVideo(m.media)}<span class="vid"><Icon name="play" size={11} /></span>{/if}
      </button>
    {/each}
  </div>
{/snippet}

<div class="itinerary" class:walked={trip.route} bind:this={list}>
  {#each days as day (day.key)}
    <section>
      <h2>{dayLabel(day.key)}</h2>
      <ol>
        {#each day.visits as v (v.id)}
          <li
            class="stop" class:on={here === v.key} data-place={v.key}
            onpointerenter={(e) => { if (e.pointerType === "mouse") trip.nearKey = v.key; }}
            onpointerleave={() => { if (trip.nearKey === v.key) trip.nearKey = null; }}
          >
            {#if v.walk}<span class="walk">{v.walk}</span>{/if}
            {#if v.n}<span class="n" aria-hidden="true">{v.n}</span>{/if}
            <div class="what">
              <h3>
                {#if v.lat !== null}<button onclick={() => pick(v)}>{v.name || clockOf(v.at)}</button>{:else}{v.name}{/if}
              </h3>
              <p>
                {#if v.name}<span>{clockOf(v.at)}</span>{/if}
                {#if Number.isFinite(v.google?.rating)}<span class="rate" title={`${v.google.rating.toFixed(1)} on Google${v.google.ratingCount ? ` from ${v.google.ratingCount.toLocaleString("en")} ratings` : ""}`}>{v.google.rating.toFixed(1)}<i aria-hidden="true">★</i></span>{/if}
                <a href={placeLink(v.moments[0])} target="_blank" rel="noopener noreferrer" aria-label={`${v.name || "This spot"} in Google Maps`} title="Open in Google Maps"><Icon name="out" size={14} /></a>
              </p>
            </div>
            {@render shots(v.moments)}
          </li>
        {/each}
      </ol>
    </section>
  {/each}
  {#if plan.loose.length}
    <section class="loose">
      {#if days.length}<h2>Also on this trip</h2>{/if}
      <ol><li>{@render shots(plan.loose)}</li></ol>
    </section>
  {/if}
  {#if !trip.visibleMoments.length}<p class="empty">Nothing matches this filter.</p>{/if}
</div>

<style>
  .itinerary { --rail: 0px; }
  .walked { --rail: 38px; }
  h2 { position: sticky; top: 0; z-index: 2; margin: 0; padding: 12px 0 9px; background: var(--paper); border-bottom: 1px solid var(--rule); font-size: 17px; font-weight: 700; line-height: 1.2; color: var(--ink-2); }
  ol { list-style: none; margin: 0; padding: 0; }
  section + section { margin-top: 4px; }
  li { position: relative; padding: 15px 0 17px var(--rail); }
  li + li { border-top: 1px solid var(--rule); }
  .walked li + li { border-top: 0; }

  /* The thread off the map, coming down the page. */
  .walked .stop::before { content: ""; position: absolute; left: 9.5px; top: 0; bottom: 0; width: 5px; background: radial-gradient(circle at 50% 50%, var(--thread) 1.9px, transparent 2.4px) 0 3px / 5px 10px repeat-y; }
  .walked section:first-child .stop:first-child::before { top: 24px; }
  .walked section:last-of-type .stop:last-child::before { bottom: auto; height: 20px; }
  .walk { display: block; margin: -5px 0 13px; color: var(--way-text); font-size: 15px; font-weight: 700; line-height: 1; }
  .n { position: absolute; left: 0; z-index: 1; min-width: 24px; height: 24px; padding: 0 4px; border-radius: 2px; background: var(--way); color: var(--on-way); font: 800 16px/24px var(--sans); font-variant-numeric: lining-nums tabular-nums; text-align: center; box-shadow: 0 0 0 4px var(--paper); }

  .what { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 10px; }
  h3 { flex: 1 1 auto; margin: 0; max-width: 100%; font-size: 20px; font-weight: 800; line-height: 1.2; letter-spacing: -0.003em; }
  h3 button { padding: 0; border: 0; background: none; font: inherit; letter-spacing: inherit; text-align: left; text-decoration: underline; text-decoration-color: transparent; text-decoration-thickness: 2px; text-underline-offset: 4px; transition: text-decoration-color 140ms; }
  h3 button::after { content: ""; position: absolute; left: 0; right: 0; height: 44px; margin-top: -10px; }
  .stop:hover h3 button, .stop.on h3 button { text-decoration-color: var(--way); }
  p { display: flex; align-items: center; gap: 9px; margin: 0; color: var(--ink-2); font-size: 16px; font-variant-numeric: lining-nums tabular-nums; }
  .rate i { font-style: normal; font-size: 11px; margin-left: 1px; vertical-align: 1.5px; }
  p a { position: relative; z-index: 1; display: grid; place-items: center; width: 30px; height: 30px; margin: -5px -8px -5px -5px; border-radius: 3px; color: var(--ink-2); }
  p a:hover { color: var(--ink); background: var(--paper-2); }

  /* Every photo whole, at one height, the way prints are laid out in a row. */
  .shots { position: relative; z-index: 1; display: flex; flex-wrap: wrap; gap: 4px; margin-top: 10px; }
  .shot { position: relative; height: 86px; aspect-ratio: var(--ar); padding: 0; border: 0; border-radius: 2px; background: var(--paper-2); overflow: hidden; }
  .shot img { display: block; width: 100%; height: 100%; object-fit: cover; }
  .shot.on { outline: 3px solid var(--way); outline-offset: -1px; }
  @media (hover: hover) { .shot:hover img { filter: brightness(1.07) saturate(1.04); } }
  .vid { position: absolute; right: 4px; bottom: 4px; display: grid; place-items: center; width: 20px; height: 20px; border-radius: 2px; background: rgba(12, 20, 30, 0.72); color: #fff; }
  .loose { margin-top: 10px; }
  .loose li { padding-left: 0; }
  .loose .shots { margin-top: 0; }
  .empty { padding: 26px 0; }
</style>
