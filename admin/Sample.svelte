<script>
  // A day in Rome, on the product itself: its map, its pins, its story, so a
  // stranger can use the thing before it asks them for anything. Until they
  // touch it, it shows them what it does: the figure in the mark walks the
  // route, and wherever it arrives the pin comes up as a photograph.
  import { onMount, untrack } from "svelte";
  import { cubicOut } from "svelte/easing";
  import { trip } from "../src/lib/trip.svelte.js";
  import { groupByPlace } from "../src/lib/data.js";
  import { drawnEngine } from "../src/lib/engines/drawn.js";
  import { setOff } from "../src/lib/walker.js";
  import { legsOf } from "../server/route.js";
  import TripMap from "../src/components/TripMap.svelte";
  import Story from "../src/components/Story.svelte";
  import sheet from "./sample/rome.json";
  import { moments, walks } from "./sample/trip.js";

  let { playing = $bindable(false) } = $props();
  Object.assign(trip, { moments, walks, route: true, title: "A day in Rome", status: "ready" });
  $effect(() => { playing = trip.storyOpen; });
  export const play = () => trip.openStory(moments[0].id);

  const stops = groupByPlace(moments), legs = legsOf(moments, walks);
  let engine = null, stage;
  let print = $state(null);
  const make = async (o) => (engine = await drawnEngine(o));

  // The photograph comes up where its pin is, as large as the map can spare,
  // and is moved in from an edge rather than cut by it.
  const EDGE = 8, FOOT = 40;
  function show(i) {
    const stop = stops[i], m = stop.first.media, W = stage.clientWidth, H = stage.clientHeight;
    const k = Math.min(400, W * 0.62, H * 0.62) / Math.max(m.w, m.h);
    const w = Math.round(m.w * k) + 2 * EDGE, h = Math.round(m.h * k) + EDGE + FOOT, p = engine.pixel(stop);
    const x = Math.max(14, Math.min(W - w - 14, p.x - w / 2)), y = Math.max(14, Math.min(H - h - 26, p.y - h / 2));
    print = { i, stop, src: m.print, w, h, x, y, dx: p.x - x - w / 2, dy: p.y - y - h / 2, s: 46 / Math.max(w, h) };
  }
  // A name half behind the photograph reads as a mistake, so it steps aside
  // while the photograph is there. The photograph has its own underneath.
  $effect(() => {
    const p = print, s = stage.getBoundingClientRect(), air = 4;       // round the letters, inside their box
    for (const e of stage.querySelectorAll(".label, .leg")) {
      const r = e.getBoundingClientRect(), x = r.left - s.left, y = r.top - s.top;
      e.classList.toggle("aside", !!p && x + air < p.x + p.w && x + r.width - air > p.x && y + air < p.y + p.h && y + r.height - air > p.y);
    }
  });
  const outOfThePin = (_, { dx, dy, s, duration }) => ({ duration, easing: cubicOut, css: (t, u) => `transform: translate(${u * dx}px, ${u * dy}px) scale(${s + (1 - s) * t}); opacity: ${Math.min(1, t * 5)}` });

  // The tour, written down in the order it happens. Each `yield` is a frame and
  // comes back with how long it took, so it stands still whenever nobody can
  // see it and picks up where it was.
  function* rest(ms) { for (let t = 0; t < ms;) t += yield; }
  function* look(i) {
    let there = false;
    const img = new Image(); img.src = stops[i].first.media.print;
    img.decode().catch(() => {}).then(() => (there = true));
    while (!there) yield;
    trip.nearKey = stops[i].key;
    yield* rest(160);
    show(i);
    yield* rest(3700);
    print = null;
    yield* rest(240);
    trip.nearKey = null;
    yield* rest(200);
  }
  function* walk(leg) {
    const figure = setOff(engine, leg.path, 44), ms = 800 + Math.sqrt(leg.metres) * 46;
    try { for (let t = 0; t < ms;) { figure.at(t / ms); t += yield; } } finally { figure.leave(); }
  }
  function* tour(i) {
    yield* rest(900);
    for (;; i = (i + 1) % stops.length) { at = i; yield* look(i); if (legs[i]) yield* walk(legs[i]); else yield* rest(700); }
  }
  let script = null, raf = 0, at = 0;
  function halt() { cancelAnimationFrame(raf); script?.return(); script = null; print = null; trip.nearKey = null; }
  function go() {
    halt();
    script = tour(at);
    let last = null;
    const tick = (now) => {
      const dt = last === null ? 0 : Math.min(50, now - last); last = now;
      if (engine && seen) script.next(dt);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  }

  let seen = true;
  onMount(() => {
    const io = typeof IntersectionObserver === "function" ? new IntersectionObserver(([e]) => (seen = e.isIntersecting)) : null;
    io?.observe(stage);
    return () => { io?.disconnect(); halt(); trip.closeStory(); };
  });
  // While they are looking for themselves the tour waits, then goes on from
  // the place they left. With reduced motion there is none: the map already
  // says everything it would.
  $effect(() => {
    const open = trip.storyOpen;
    untrack(() => {
      if (open) { halt(); return; }
      const k = stops.findIndex((s) => s.moments.some((m) => m.id === trip.focusId));
      at = Math.max(0, k);
      if (!matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) go();
    });
  });
</script>

<svelte:window onresize={() => { if (print) show(print.i); }} />

<section class="stage" class:playing={trip.storyOpen} bind:this={stage} aria-label="An example: a day in Rome">
  <TripMap {make} config={{ sheet }} />
  {#each print ? [print] : [] as p (p.i)}
    <!-- The pin underneath is the button; this is the same thing, bigger. -->
    <button class="print" tabindex="-1" aria-hidden="true" style="left:{p.x}px;top:{p.y}px;width:{p.w}px;height:{p.h}px"
      onclick={() => trip.openStory(p.stop.first.id)} in:outOfThePin={{ ...p, duration: 460 }} out:outOfThePin={{ ...p, duration: 240 }}>
      <img src={p.src} alt="" />
      <span class="where"><b>{p.i + 1}</b>{p.stop.name}</span>
    </button>
  {/each}
  <a class="credit" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a>
</section>
<Story />

<style>
  .stage { position: absolute; inset: 0; overflow: hidden; animation: arrive 500ms ease both; }
  /* On a phone the map has half the page; a story's "Next stop" wants all of it. */
  .stage.playing { position: fixed; z-index: 30; }
  @keyframes arrive { from { opacity: 0; } }
  .print { position: absolute; z-index: 1500; display: grid; grid-template-rows: minmax(0, 1fr) 40px; padding: 8px 8px 0; border: 0; background: #fff; color: #122438; text-align: left; box-shadow: 0 2px 5px rgba(12, 22, 34, 0.22), 0 14px 44px rgba(12, 22, 34, 0.36); }
  .print img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .where { display: flex; align-items: center; gap: 8px; min-width: 0; font-size: 18px; font-weight: 800; white-space: nowrap; }
  .where b { min-width: 21px; height: 21px; padding: 0 5px; border-radius: 2px; background: var(--way); font: 800 15px/21px var(--sans); font-variant-numeric: lining-nums; text-align: center; }
  .stage :global(.aside) { opacity: 0; }
  .credit { position: absolute; right: 0; bottom: 0; z-index: 1; padding: 1px 6px; background: color-mix(in srgb, var(--paper) 72%, transparent); color: var(--ink-2); font: 500 11px/1.5 system-ui, sans-serif; text-decoration: none; }
  .credit:hover { text-decoration: underline; }
</style>
