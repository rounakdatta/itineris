<script>
  // The library, as the photographs themselves: whole, in rows, day by day,
  // with where each day was.
  import { clockOf, dayLabel, stillUrl } from "./lib/api.js";
  import { daysOf, shapeOf } from "./lib/wall.js";
  import { short, exact } from "../server/count.js";
  import Icon from "../src/components/Icon.svelte";

  // `alone`: mark the photos nobody else can see. App decides, because it only
  // means something when most of the library IS shared.
  let { moments, selectedId = null, selectMode = false, selection, alone = false, onOpen, onPick, onPickDay } = $props();

  const days = $derived(daysOf(moments));
  // Which photo did people stop on? Only an answer when there is one: marking
  // every photo with the same count would say nothing about any of them.
  const best = $derived.by(() => {
    const counts = [...new Set(moments.map((m) => m.views ?? 0))].sort((a, z) => z - a);
    return counts[0] > 0 && counts.length > 1 ? counts[0] : null;
  });
  const all = (items) => items.every((m) => selection?.has(m.id));

  // Holding a photo down starts choosing, as it does in a phone's own gallery,
  // and so does the key a computer already uses for it.
  let held = null, from = null, took = false;
  const wantsMany = (e) => e.shiftKey || e.metaKey || e.ctrlKey;
  function press(e, m) {
    took = false;
    if (e.pointerType !== "touch" || selectMode) return;
    from = [e.clientX, e.clientY];
    clearTimeout(held);
    held = setTimeout(() => { took = true; navigator.vibrate?.(8); onPick?.(m.id); }, 420);
  }
  const moved = (e) => { if (from && Math.hypot(e.clientX - from[0], e.clientY - from[1]) > 10) let_go(); };
  function let_go() { clearTimeout(held); from = null; }
  function open(e, m) {
    if (took) { took = false; return; }   // this is the release of a press that already chose it
    if (selectMode || wantsMany(e)) onPick?.(m.id, e.shiftKey); else onOpen?.(m.id);
  }
</script>

{#each days as day (day.key)}
  <section class="day">
    <h2>
      {#if selectMode}
        <button class="take" aria-pressed={all(day.items)} onclick={() => onPickDay?.(day.items.map((m) => m.id))}><span class="box" aria-hidden="true">{#if all(day.items)}<Icon name="check" size={15} />{/if}</span>{dayLabel(day.key)}</button>
      {:else}{dayLabel(day.key)}{/if}
      {#if day.places.length}<span class="where">{day.places.join(", ")}</span>{/if}
    </h2>
    <!-- Buttons, not a list: a list item cannot say whether it is chosen. -->
    <div class="rows">
      {#each day.items as m (m.id)}
        {@const picked = selectMode && selection?.has(m.id)}
        <button
          class="cell" class:on={m.id === selectedId} class:picked data-id={m.id} style:--ar={shapeOf(m.media)}
          aria-pressed={selectMode ? picked : undefined}
          aria-label={`${clockOf(m.t)} ${m.place || m.caption || m.filename || m.id}`}
          title={m.place || m.caption || m.filename || null}
          onpointerdown={(e) => press(e, m)} onpointermove={moved} onpointerup={let_go} onpointercancel={let_go}
          oncontextmenu={(e) => { if (from || took) e.preventDefault(); }}
          onclick={(e) => open(e, m)}
        >
          <img src={stillUrl(m.media, "thumb")} alt="" loading="lazy" decoding="async" draggable="false" />
          {#if selectMode}<span class="box" aria-hidden="true">{#if picked}<Icon name="check" size={17} />{/if}</span>{/if}
          <!-- Only what is unusual about a photo. No tags, no place, no gallery
               is how every one of them arrives. -->
          <span class="marks">
            {#if m.views}<span class="seen" class:best={m.views === best} title={m.views === best ? `${exact(m.views)}. Your best-watched photo` : exact(m.views)}><Icon name="eye" size={14} />{short(m.views)}</span>{/if}
            {#if alone && !m.galleries?.length}<span class="alone" title="Only you can see this"><Icon name="lock" size={14} /></span>{/if}
            {#if m.media?.type === "video"}<span class="vid" title="Video"><Icon name="play" size={12} /></span>{/if}
          </span>
        </button>
      {/each}
    </div>
  </section>
{/each}

<style>
  .day { content-visibility: auto; contain-intrinsic-size: auto 420px; }
  h2 { display: flex; align-items: baseline; gap: 12px; margin: 0; padding: 34px 0 10px; font-size: 20px; font-weight: 800; line-height: 1.25; white-space: nowrap; }
  .where { min-width: 0; overflow: hidden; text-overflow: ellipsis; color: var(--ink-2); font-size: 16px; font-weight: 500; }
  .take { display: inline-flex; align-items: baseline; gap: 9px; margin: -9px 0; padding: 9px 0; border: 0; background: none; font: inherit; font-variant-numeric: inherit; }
  .take .box { align-self: center; margin: -2px 0; }

  /* Three upright photos across a phone, and rows a hand high on a desk. Each
     grows by its own shape, so a row is one height with nothing cropped; the
     invisible last item keeps a short row from stretching. */
  .rows { --h: min(196px, (100vw - 37px) * 0.444); display: flex; flex-wrap: wrap; gap: 4px; }
  .rows::after { content: ""; flex: 1000 1 0; height: 0; }
  .cell { position: relative; flex: var(--ar) 1 calc(var(--ar) * var(--h)); max-width: 100%; aspect-ratio: var(--ar); padding: 0; border: 0; border-radius: 2px; background: var(--paper-2); overflow: hidden; -webkit-touch-callout: none; user-select: none; touch-action: manipulation; }
  .cell img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; transition: scale 160ms var(--ease), filter 140ms; }
  @media (hover: hover) { .cell:hover img { filter: brightness(1.06) saturate(1.04); } }
  .cell:focus-visible { outline-offset: -3px; }
  /* Taken off the wall and set on the table. */
  .picked img { scale: 0.86; border-radius: 2px; }

  .box { display: grid; place-items: center; width: 24px; height: 24px; border: 1.5px solid var(--edge); border-radius: 3px; background: var(--paper); color: var(--ink); }
  .cell .box { position: absolute; left: 6px; top: 6px; border-color: #fff; background: rgba(12, 20, 30, 0.35); }
  .picked .box, .take[aria-pressed="true"] .box { border-color: var(--ink); background: var(--ink); color: var(--paper); }

  .marks { position: absolute; right: 5px; bottom: 5px; display: flex; gap: 4px; }
  .marks > span { display: inline-flex; align-items: center; justify-content: center; gap: 4px; min-width: 23px; height: 23px; padding: 0 4px; border-radius: 2px; background: rgba(12, 20, 30, 0.72); color: #fff; font: 700 14px/1 var(--sans); font-variant-numeric: lining-nums tabular-nums; }
  .marks .seen { padding: 0 6px 0 5px; }
  .marks .best { background: #fff; color: #122438; }
  @media (prefers-reduced-motion: reduce) { .cell img { transition: none; } }
</style>
