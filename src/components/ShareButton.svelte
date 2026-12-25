<script>
  // Pass it on. One press: the phone's own share sheet, or the link on the
  // clipboard and a word to say so. Same button wherever it stands; `look` is
  // how loud it is there.
  import { onDestroy } from "svelte";
  import { share, shareUrl } from "../lib/share.js";
  import Icon from "./Icon.svelte";
  let { look = "btn", title = "", momentId = null, label = "Share", url = null } = $props();
  const LOOKS = { btn: "btn", ink: "btn ink", icon: "btn square", sign: "sign", bare: "bare" };
  const wordless = $derived(look === "icon" || look === "bare");
  let said = $state("");    // "" | copied | failed
  let field = $state(null);
  let timer;
  onDestroy(() => clearTimeout(timer));
  const link = $derived(url ?? shareUrl(globalThis.location, momentId));
  async function go(e) {
    e.stopPropagation();
    const r = await share({ url: link, title });
    clearTimeout(timer);
    if (r === "copied") { said = "copied"; timer = setTimeout(() => (said = ""), 2200); }
    else said = r === "failed" ? "failed" : "";
  }
  // Nowhere to put it by ourselves: here it is, ready to be copied.
  $effect(() => { if (said === "failed") field?.select(); });
</script>

<span class="share look-{look}">
  <button type="button" class={LOOKS[look]} onclick={go} aria-label={wordless ? label : null}>
    {#if look !== "sign"}<Icon name={said === "copied" ? "check" : "share"} />{/if}
    {#if !wordless}<span class="words"><span class:out={said === "copied"}>{label}</span><span class:out={said !== "copied"} aria-hidden="true">Copied</span></span>{/if}
  </button>
  {#if wordless && said === "copied"}<span class="note" aria-hidden="true">Link copied</span>{/if}
  <span class="sr" role="status">{said === "copied" ? "Link copied" : ""}</span>
  {#if said === "failed"}
    <span class="note byhand"><input readonly value={link} aria-label="Link to copy" bind:this={field} onblur={() => (said = "")} onkeydown={(e) => { if (e.key === "Escape") { e.stopPropagation(); said = ""; } }} /></span>
  {/if}
</span>

<style>
  .share { position: relative; display: inline-flex; }
  /* Both labels take their place at once, so the button never changes width
     under the finger that pressed it. */
  .words { display: grid; justify-items: center; }
  .words > span { grid-area: 1 / 1; transition: opacity 120ms; }
  .out { opacity: 0; }
  .note {
    position: absolute; right: calc(100% + 8px); top: 50%; translate: 0 -50%; z-index: 5; padding: 6px 11px; border-radius: 3px;
    background: var(--ink); color: var(--paper); font-size: 15px; font-weight: 700; white-space: nowrap; box-shadow: var(--lift); animation: say 160ms var(--ease);
  }
  .byhand { padding: 5px; }
  .byhand input { width: min(62vw, 300px); padding: 6px 8px; border: 0; border-radius: 2px; background: var(--paper); color: var(--ink); font-size: 16px; }
  .look-btn .note, .look-ink .note, .look-sign .note { right: auto; left: 0; top: calc(100% + 8px); translate: none; }
  .look-bare .note { background: #fff; color: #122438; }
  .bare { display: grid; place-items: center; width: 44px; height: 44px; padding: 0; border: 0; background: none; color: inherit; }
  @keyframes say { from { opacity: 0; } }
</style>
