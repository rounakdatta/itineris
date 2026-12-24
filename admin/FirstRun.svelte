<script>
  // Nobody's first screen should be a form. This is the shape of what they are
  // about to make, waiting for the photographs.
  import Mark from "../src/components/Mark.svelte";
  let { children } = $props();
  const prints = [[136, 34, -4], [268, 96, 3], [404, 30, -2], [530, 78, 5]];
</script>

<section class="first">
  <div class="path" aria-hidden="true">
    <svg viewBox="0 0 640 236">
      <path d="M34 196 C 70 96, 118 60, 172 92 S 262 190, 306 156 S 392 44, 442 88 S 520 172, 604 132" fill="none" stroke="var(--thread)" stroke-width="5" stroke-linecap="round" stroke-dasharray="0 13" />
      {#each prints as [x, y, turn], i (i)}
        <g transform="translate({x} {y}) rotate({turn} 38 48)">
          <rect width="76" height="98" fill="#fff" stroke="var(--edge)" />
          <rect x="6" y="6" width="64" height="86" fill="var(--paper-2)" />
          <rect x="62" y="-8" width="24" height="24" rx="2" fill="var(--way)" /><text x="74" y="10" text-anchor="middle">{i + 1}</text>
        </g>
      {/each}
    </svg>
    <span class="who"><Mark size={64} /></span>
  </div>
  <h1>Start with a few photos</h1>
  <p>They go on the map where you took them. Nobody else sees them until you share them.</p>
  {@render children?.()}
</section>

<style>
  .first { display: grid; justify-items: center; gap: 10px; max-width: 640px; margin: 0 auto; padding: clamp(28px, 9vh, 90px) 0 60px; text-align: center; }
  .path { position: relative; width: 100%; margin-bottom: 14px; }
  .path svg { display: block; width: 100%; height: auto; overflow: visible; }
  .path g rect:first-child { filter: drop-shadow(0 3px 6px rgba(18, 36, 56, 0.16)); }
  text { fill: var(--on-way); font: 800 19px var(--sans); }
  .who { position: absolute; left: 0; top: 56%; }
  h1 { margin: 0; font-size: clamp(34px, 6vw, 52px); font-weight: 800; line-height: 1.02; letter-spacing: -0.01em; text-wrap: balance; }
  p { margin: 0 0 14px; max-width: 26em; font: italic 400 20px/1.4 var(--serif); text-wrap: balance; }
  @media (max-width: 520px) { .who { top: 44%; scale: 0.72; transform-origin: 0 100%; } }
</style>
