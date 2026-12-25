<script>
  // The phone's half of the page. At rest: the title, the way in, and the strip.
  // Pulled up (or the stop count pressed): the whole itinerary, over the map.
  // Back, Escape, a pull down and a tap outside all put it away again.
  import { onMount } from "svelte";
  import { trip } from "../lib/trip.svelte.js";
  import TripHead from "./TripHead.svelte";
  import Timeline from "./Timeline.svelte";
  import Itinerary from "./Itinerary.svelte";
  import Icon from "./Icon.svelte";
  let { hidden = false } = $props();

  let open = $state(false);
  let sheet = $state(null);
  let pulled = $state(0);
  let from = $state.raw(null);

  // The sheet is a place you can press Back out of, so it gets a history entry
  // of its own (the story, opened from inside it, stacks another on top).
  function show() { if (open) return; open = true; history.pushState({ ...history.state, itinerisList: true }, ""); }
  function hide() { if (!open) return; open = false; pulled = 0; if (history.state?.itinerisList) history.back(); }
  onMount(() => {
    const pop = () => { if (!history.state?.itinerisList) { open = false; pulled = 0; } };
    const key = (e) => { if (e.key === "Escape" && open && !trip.storyOpen) hide(); };
    window.addEventListener("popstate", pop); window.addEventListener("keydown", key);
    return () => { window.removeEventListener("popstate", pop); window.removeEventListener("keydown", key); };
  });
  $effect(() => { if (open) sheet?.focus({ preventScroll: true }); });

  const grab = (e) => { from = { y: e.clientY, t: e.timeStamp }; };
  function lift(e) { if (from && e.clientY - from.y < -22) { from = null; show(); } }
  function pull(e) { if (from) pulled = Math.max(0, e.clientY - from.y); }
  function release(e) {
    if (!from) return;
    const fast = pulled / Math.max(1, e.timeStamp - from.t) > 0.5;
    from = null;
    if (pulled > 110 || (fast && pulled > 24)) hide(); else pulled = 0;
  }
</script>

<div class="dock" class:hidden inert={open}>
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="hold" onpointerdown={grab} onpointermove={lift} onpointerup={() => (from = null)} onpointercancel={() => (from = null)}>
    <i class="grip" aria-hidden="true"></i>
    <TripHead tight onList={show} />
  </div>
  <Timeline />
</div>

{#if open}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="shade" onclick={hide}></div>
  <div class="sheet" class:held={pulled > 0 && from} style:translate={pulled ? `0 ${pulled}px` : null} role="dialog" aria-modal="true" aria-label="Itinerary" tabindex="-1" bind:this={sheet}>
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="hold bar" onpointerdown={(e) => { grab(e); e.currentTarget.setPointerCapture?.(e.pointerId); }} onpointermove={pull} onpointerup={release} onpointercancel={release}>
      <i class="grip" aria-hidden="true"></i>
    </div>
    <button class="shut" onclick={hide} aria-label="Close the itinerary"><Icon name="close" size={22} /></button>
    <div class="scroll"><Itinerary onPick={hide} /></div>
  </div>
{/if}

<style>
  .dock { position: relative; z-index: 20; min-width: 0; padding-bottom: max(12px, env(safe-area-inset-bottom)); background: var(--paper); box-shadow: 0 0 0 1px var(--rule), 0 -6px 22px rgba(18, 36, 56, 0.1); }
  .dock.hidden { visibility: hidden; }
  .hold { position: relative; padding: 15px 16px 9px; touch-action: none; user-select: none; -webkit-user-select: none; }
  .grip { position: absolute; left: 50%; top: 6px; width: 34px; height: 4px; margin-left: -17px; border-radius: 2px; background: var(--edge); }

  .shade { position: fixed; inset: 0; z-index: 30; background: rgba(12, 22, 34, 0.42); animation: dim 220ms ease; }
  .sheet { position: fixed; left: 0; right: 0; bottom: 0; z-index: 31; display: flex; flex-direction: column; max-height: 88dvh; background: var(--paper); box-shadow: 0 -8px 40px rgba(12, 22, 34, 0.3); outline: none; animation: rise 340ms var(--ease); transition: translate 220ms var(--ease); }
  .sheet.held { transition: none; }
  .bar { flex: none; height: 26px; padding: 0; }
  .bar .grip { top: 9px; }
  .shut { position: absolute; right: 6px; top: 18px; z-index: 3; display: grid; place-items: center; width: 44px; height: 44px; padding: 0; border: 0; background: none; color: var(--ink-2); }
  .scroll { overflow-y: auto; overscroll-behavior: contain; padding: 0 18px max(24px, env(safe-area-inset-bottom)); }
  @keyframes rise { from { translate: 0 100%; } }
  @keyframes dim { from { opacity: 0; } }
  @media (prefers-reduced-motion: reduce) { .sheet, .shade { animation: none; } }
</style>
