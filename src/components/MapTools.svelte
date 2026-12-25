<script>
  // What a hand does to a map, in the corner a thumb reaches.
  import { trip } from "../lib/trip.svelte.js";
  import { here } from "../lib/here.svelte.js";
  import Icon from "./Icon.svelte";
  let { onZoom, onWhole } = $props();
  // Zoom buttons everywhere except a touchscreen, where they cost space and a
  // pinch does the job. The test is for coarse, NOT for fine: `pointer: none`
  // is a device with no pointing device at all -- a keyboard, a TV remote --
  // and that is precisely the visitor who cannot zoom without the buttons.
  const buttons = !globalThis.matchMedia?.("(pointer: coarse)")?.matches;
</script>

<div class="tools">
  <!-- Only when there is somewhere to come back from. -->
  {#if trip.away}<button class="btn square whole" onclick={onWhole} aria-label="Show the whole trip" title="Show the whole trip"><Icon name="whole" /></button>{/if}
  {#if buttons}
    <div class="zoom">
      <button class="btn square" onclick={() => onZoom(1)} aria-label="Zoom in" title="Zoom in"><Icon name="plus" /></button>
      <button class="btn square" onclick={() => onZoom(-1)} aria-label="Zoom out" title="Zoom out"><Icon name="minus" /></button>
    </div>
  {/if}
  <!-- Asks for the browser's location only on this tap, and shows it only while it is on. -->
  <button
    class="btn square locate" class:on={here.status === "on"} class:asking={here.status === "asking"}
    onclick={() => here.toggle()} aria-pressed={here.on}
    aria-label={here.on ? "Hide my location" : "Show my location"} title={here.on ? "Hide my location" : "Show my location"}
  ><Icon name="locate" /></button>
</div>

<style>
  .tools { position: absolute; right: 12px; bottom: 28px; z-index: 20; display: grid; gap: 8px; }
  .btn { box-shadow: var(--lift); }
  .zoom { display: grid; box-shadow: var(--lift); border-radius: 3px; }
  .zoom .btn { box-shadow: none; }
  .zoom .btn:first-child { border-radius: 3px 3px 0 0; }
  .zoom .btn:last-child { border-radius: 0 0 3px 3px; margin-top: -1px; }
  .zoom .btn:hover { z-index: 1; }
  .whole { animation: come 200ms var(--ease); }
  .locate.on { background: #2f7bff; border-color: #2f7bff; color: #fff; }
  .locate.asking { animation: locating 1.1s ease-in-out infinite; }
  @keyframes come { from { opacity: 0; translate: 0 6px; } }
  @keyframes locating { 50% { opacity: 0.45; } }
  @media (prefers-reduced-motion: reduce) { .locate.asking, .whole { animation: none; } }
</style>
