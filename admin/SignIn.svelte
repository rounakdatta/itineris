<script>
  // Where "Make my own" lands, and where anyone signed out ends up: the first
  // thing a stranger sees of itineris as a thing they could use. It shows them
  // one before it asks for anything.
  import { BASE } from "./lib/api.js";
  import Icon from "../src/components/Icon.svelte";
  import Mark from "../src/components/Mark.svelte";

  let { me = null } = $props();
  // Signing in did not work out, and the server says which of two things to do
  // about it. The word leaves the address as it is read, so a reload does not
  // say it again and signing in does not come back to it.
  const SORRY = new Map([
    ["again", "That didn’t go through. Please try once more."],
    ["guest", "That Google account isn’t on this site’s guest list."],
  ]);
  const here = new URL(location.href);
  const sorry = SORRY.get(here.searchParams.get("trouble"));
  const trouble = $derived(sorry ?? me?.error);
  here.searchParams.delete("trouble");
  // Come back to whatever was being looked at, not always the front page.
  const next = here.pathname + here.search + here.hash;
  if (next !== location.pathname + location.search + location.hash) history.replaceState(history.state, "", next);
  const href = $derived(`${me?.signInUrl ?? `${BASE}/auth/google`}?next=${encodeURIComponent(next)}`);

  // The example is most of this page's weight and none of its purpose: the
  // words and the button do not wait for it.
  const coming = import("./Sample.svelte");
  let sample = $state(null);
  let playing = $state(false);
  let asked = false;
  function play() { if (sample) sample.play(); else asked = true; }
  $effect(() => { if (sample && asked) { asked = false; sample.play(); } });
</script>

<main class="hello">
  <div class="say" inert={playing}>
    <p class="name"><Mark size={46} />itineris</p>
    <div class="pitch">
      <h1>Put your trip on the map.</h1>
      <p class="about">Your photos, on the streets where you took them. One link to share it all.</p>
      {#if trouble}<p class="trouble" role="alert">{trouble}</p>{/if}
      <div class="go">
        {#if me?.google === false}
          <p class="trouble">Google sign-in isn't set up on this server. It expects a sign-in proxy in front of it.</p>
        {:else}
          <a class="sign" {href} rel="nofollow">
            <svg viewBox="-4 -4 26 26" width="28" height="28" aria-hidden="true">
              <path fill="#fff" d="M-4-4h26v26H-4z" />
              <path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62z" />
              <path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.33A9 9 0 0 0 9 18z" />
              <path fill="#FBBC05" d="M3.97 10.72a5.4 5.4 0 0 1 0-3.44V4.95H.96a9 9 0 0 0 0 8.1l3.01-2.33z" />
              <path fill="#EA4335" d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.58C13.46.89 11.42 0 9 0A9 9 0 0 0 .96 4.95l3.01 2.33C4.68 5.16 6.66 3.58 9 3.58z" />
            </svg>
            Continue with Google
          </a>
        {/if}
        <button class="btn" onclick={play}><Icon name="play" size={18} />A day in Rome</button>
      </div>
    </div>
    <p class="fine">Nothing is public until you share it.{#if me?.google !== false}{" "}Google tells itineris your name, email and picture, and nothing else.{/if}</p>
  </div>
  <div class="ground">
    {#await coming then { default: Sample }}<Sample bind:this={sample} bind:playing />{:catch}<!-- offline: the page is complete without it -->{/await}
  </div>
</main>

<style>
  /* The words take what they need and the map has the rest, so a tablet gets a
     bigger map and not an empty foot. The least it may have is what leaves both
     buttons on the smallest phone's first screen. */
  .hello { display: grid; grid-template-rows: minmax(max(38dvh, 200px), 1fr) auto; min-height: 100dvh; }
  .ground { grid-row: 1; position: relative; background: var(--paper-2); }
  .say { display: grid; align-content: start; padding: 20px max(22px, env(safe-area-inset-right)) max(24px, env(safe-area-inset-bottom)) max(22px, env(safe-area-inset-left)); }
  .name { display: flex; align-items: center; gap: 9px; margin: 0; font-size: 24px; font-weight: 800; letter-spacing: -0.005em; }
  .pitch { display: grid; justify-items: start; }
  h1 { margin: 12px 0 0; font-size: clamp(36px, 10.6vw, 46px); font-weight: 800; line-height: 1; letter-spacing: -0.018em; text-wrap: balance; }
  .about { margin: 11px 0 0; font: italic 400 20px/1.32 var(--serif); text-wrap: pretty; }
  .go { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 20px; }
  .sign { padding-left: 8px; }
  .trouble { margin: 16px 0 0; color: var(--alarm); font-weight: 700; }
  .go .trouble { margin: 0; flex-basis: 100%; color: var(--ink-2); font-weight: 500; }
  .fine { margin: 18px 0 0; max-width: 34em; color: var(--ink-2); font-size: 15px; line-height: 1.38; }

  @media (min-width: 900px), (min-width: 660px) and (max-height: 500px) {
    .hello { grid-template: minmax(0, 1fr) / clamp(330px, 37vw, 560px) minmax(0, 1fr); height: 100dvh; }
    .ground { grid-row: 1; grid-column: 2; }
    .say { grid-template-rows: auto 1fr auto; padding: clamp(18px, 4.6vh, 44px) clamp(22px, 3.6vw, 56px) clamp(16px, 4vh, 36px) max(clamp(24px, 3.9vw, 60px), env(safe-area-inset-left)); overflow-y: auto; box-shadow: 0 0 0 1px var(--rule), 4px 0 26px rgba(18, 36, 56, 0.09); z-index: 1; }
    .pitch { align-self: center; }
    h1 { margin-top: 0; font-size: clamp(34px, 5vw, 76px); line-height: 0.97; }
    .about { margin-top: clamp(8px, 2vh, 20px); font-size: clamp(18px, 1.7vw, 25px); max-width: 17em; }
    .go { margin-top: clamp(14px, 3.4vh, 34px); }
  }
  /* A phone on its side has the width and none of the height. */
  @media (min-width: 660px) and (max-height: 500px) {
    .say { padding-block: 14px 12px; }
    .name { font-size: 20px; } .name :global(.mark) { width: auto; height: 34px; }
    h1 { margin-top: 6px; font-size: 34px; }
    .about { margin-top: 6px; font-size: 17px; line-height: 1.25; }
    .go { margin-top: 12px; gap: 8px; } .go > * { min-height: 40px; }
    .fine { margin-top: 10px; font-size: 13.5px; line-height: 1.3; }
  }
</style>
