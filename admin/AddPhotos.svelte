<script>
  // The way in: the button, or photos and whole folders dropped anywhere on the
  // page. There is no box to aim for.
  import { filesIn, usable } from "./lib/files.js";
  import Icon from "../src/components/Icon.svelte";
  // `into`: where they will go, when that is already decided. Without a label
  // there is no button, and the page still takes a drop.
  let { look = "btn", label = "Add photos", into = "", onFiles, onNothing } = $props();
  let input;
  let over = $state(false);
  let depth = 0;   // enter and leave fire for every element underneath

  const holds = (e) => [...(e.dataTransfer?.types ?? [])].includes("Files");
  function enter(e) { if (!holds(e)) return; e.preventDefault(); depth += 1; over = true; }
  function hover(e) { if (!holds(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = "copy"; }
  function leave(e) { if (!holds(e)) return; depth -= 1; if (depth <= 0) { depth = 0; over = false; } }
  async function drop(e) {
    if (!holds(e)) return;
    e.preventDefault(); depth = 0; over = false;
    take(await filesIn(e.dataTransfer));
  }
  function take(files) { if (files.length) onFiles?.(files); else onNothing?.(); }
  function picked(e) {
    const list = [...e.currentTarget.files];
    e.currentTarget.value = "";   // so the same photo can be picked again
    if (list.length) take(usable(list));
  }
</script>

<svelte:window ondragenter={enter} ondragover={hover} ondragleave={leave} ondrop={drop} />

<!-- One control: a phone offers its camera and its library, a desk its files. -->
<input bind:this={input} type="file" accept="image/*,video/*" multiple hidden onchange={picked} data-testid="file-input" />
{#if label}<button type="button" class="add {look}" onclick={() => input.click()} aria-label={label}>{#if look === "btn"}<Icon name="plus" size={18} />{/if}<span>{label}</span></button>{/if}

{#if over}
  <div class="over" aria-hidden="true"><p>Drop to add{into ? ` to ${into}` : ""}</p></div>
{/if}

<style>
  .over { position: fixed; inset: 0; z-index: 60; display: grid; place-items: center; padding: 24px; background: color-mix(in srgb, var(--paper) 90%, transparent); animation: over 120ms; pointer-events: none; }
  .over::before { content: ""; position: absolute; inset: 14px; border: 4px dotted var(--thread); border-radius: 3px; }
  /* Beside other buttons on a phone it is a plus; alone, it says what it does. */
  @media (max-width: 640px) { .add.btn { width: 44px; padding: 0; } .add.btn span { display: none; } }
  p { margin: 0; font-size: clamp(32px, 6vw, 60px); font-weight: 800; line-height: 1.05; text-align: center; text-wrap: balance; }
  @keyframes over { from { opacity: 0; } }
</style>
