<script>
  // The trip's own title page: whose it is, when it was, what they said about
  // it, and the one thing to do next. It heads the panel, the phone's sheet and
  // the photo wall alike; `tight` is the sheet, where every line costs map.
  import { trip } from "../lib/trip.svelte.js";
  import { allSeen, seen } from "../lib/seen.svelte.js";
  import { itineraryOf, countPlaces, dateSpan, startingPoint } from "../lib/itinerary.js";
  import Mark from "./Mark.svelte";
  import Icon from "./Icon.svelte";
  import ShareButton from "./ShareButton.svelte";
  let { tight = false, onList = null } = $props();

  const when = $derived(dateSpan(trip.visibleMoments));
  const places = $derived(countPlaces(itineraryOf(trip.visibleMoments).visits));
  const stops = $derived(`${places} ${trip.route ? "stop" : "place"}${places === 1 ? "" : "s"}`);
  const start = $derived(startingPoint(trip.storyOrder, seen));
  const words = { fresh: "Start", partway: "Continue", done: "Replay" };
  // On the wall every photo is already in front of you, so the ring round the
  // mark would point at all of them.
  const ring = $derived(trip.loose.length > 0 && trip.view === "map");
</script>

<header class="head" class:tight>
  <!-- When photos belong to no place there is no pin to put them on, so the
       mark carries them: a story ring round it, the one the pins wear, greying
       once they have been watched. No loose photos, no ring: a decorated logo
       that does nothing would be worse than none. -->
  <h1 class="brand">
    <span class="sr">itineris</span>
    {#if ring}
      <button
        class="mine-story" class:seen={allSeen(trip.loose)}
        onclick={() => trip.openStory(trip.loose[0].id)}
        aria-label={trip.loose.length === 1 ? "Open the photo that isn't on the map" : `Open the ${trip.loose.length} photos that aren't on the map`}
        title="Photos with no place"
      ><Mark size={tight ? 26 : 38} /></button>
    {:else}
      <Mark size={tight ? 40 : 58} />
    {/if}
    {#if trip.title}<span class="title" title={trip.title}>{trip.title}</span>{/if}
  </h1>
  {#if when || places}
    <p class="when">
      {#if when}<span>{when}</span>{/if}
      {#if places && trip.view === "map"}
        {#if when}<i aria-hidden="true">·</i>{/if}
        {#if onList}<button class="stops" onclick={onList} aria-haspopup="dialog"><span>{stops}</span><Icon name="up" size={13} /></button>{:else}<span>{stops}</span>{/if}
      {/if}
    </p>
  {/if}
  {#if trip.description}<p class="about">{trip.description}</p>{/if}
  {#if start.id}
    <div class="go">
      {#if trip.finished}
        <!-- The last photo has just played. Whoever got this far is about to
             send it to somebody, or to go round again. -->
        <ShareButton look="sign" title={trip.title} label={tight ? "Share" : "Share this trip"} />
        {#if !tight}<button class="btn" onclick={() => trip.openStory(start.id)}><Icon name="again" size={18} />Replay</button>{/if}
      {:else}
        <button class="sign" onclick={() => trip.openStory(start.id)}>{words[start.state]}</button>
        {#if !tight}<ShareButton title={trip.title} />{/if}
      {/if}
    </div>
  {/if}
</header>

<style>
  .head { display: grid; justify-items: start; }
  .brand { display: grid; justify-items: start; gap: 14px; margin: 0; font-size: 38px; font-weight: 800; line-height: 1.02; letter-spacing: -0.012em; }
  .title { overflow-wrap: anywhere; text-wrap: balance; }
  .when { display: flex; flex-wrap: wrap; align-items: center; margin: 9px 0 0; color: var(--ink-2); font-size: 18px; line-height: 1.3; }
  .when i { padding: 0 0.42em; font-style: normal; }
  .about { margin: 12px 0 0; font: italic 400 20px/1.34 var(--serif); text-wrap: pretty; overflow-wrap: anywhere; }
  .go { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 20px; }

  /* The list of stops, one press away. Underlined because it is a way in. */
  .stops { display: inline-flex; align-items: center; min-height: 32px; margin: -6px 0; padding: 0 6px 0 0; border: 0; background: none; color: var(--ink); font-weight: 700; }
  .stops span { text-decoration: underline; text-decoration-color: var(--way); text-decoration-thickness: 2px; text-underline-offset: 4px; }
  .stops :global(svg) { margin-left: 4px; color: var(--thread); }

  /* The ring turns while it is unseen. A pin is self-evidently a photo you can
     tap; a logo is not, and nobody looks at a logo. Only this one ring turns:
     thirteen spinning pins would be noise, and would cost exactly the
     attention this is trying to buy. */
  .mine-story { position: relative; display: grid; place-items: center; width: 66px; height: 66px; padding: 0; border: 0; border-radius: 50%; background: none; color: var(--ink); transition: transform 160ms; }
  /* The gradient lives on its own layer so it can rotate without taking the
     mark with it. */
  .mine-story::before { content: ""; position: absolute; inset: 0; border-radius: 50%; background: conic-gradient(var(--way), #fff3d9 7%, var(--way) 20%, #d97523 52%, #b45309 76%, var(--way)); animation: ring-turn 3.4s linear infinite; }
  .mine-story::after { content: ""; position: absolute; inset: 3px; border-radius: 50%; background: var(--paper); }
  .mine-story :global(.mark) { position: relative; z-index: 1; }
  /* Watched: flat, grey, still. The absence of motion is the signal. */
  .mine-story.seen::before { background: var(--edge); animation: none; }
  .mine-story:hover { transform: scale(1.05); }
  @keyframes ring-turn { to { transform: rotate(1turn); } }
  @media (prefers-reduced-motion: reduce) { .mine-story::before { animation: none; } }

  /* On the sheet: the mark beside its title, the sign where a thumb is. */
  .tight { grid-template-columns: minmax(0, 1fr) auto; column-gap: 12px; align-items: end; }
  .tight .brand { grid-column: 1 / -1; grid-template-columns: auto minmax(0, 1fr); justify-items: stretch; align-items: center; gap: 11px; width: 100%; font-size: 25px; line-height: 1.06; }
  .tight .title { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; padding-bottom: 0.08em; }
  .tight .mine-story { width: 46px; height: 46px; }
  .tight .when { grid-column: 1; margin: 5px 0 0; font-size: 16.5px; min-height: 44px; align-content: center; }
  .tight .go { grid-column: 2; margin: 5px 0 0; }
  .tight .about { grid-column: 1 / -1; order: 3; margin: 7px 0 0; font-size: 17px; line-height: 1.28; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; }
  @media (max-height: 600px) { .tight .about { display: none; } }
</style>
