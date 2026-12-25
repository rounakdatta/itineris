<script>
  // The few choices that matter for the words on a photo: face, size, box, ink,
  // tilt. The photo itself (PhotoFrame) shows what each of them does.
  import Icon from "../src/components/Icon.svelte";
  import { FONTS, GROUPS, SIZES, ACCENTS, ALIGNS, MAX_CAPTIONS, normalizeStyle, isDefaultStyle } from "../server/caption.js";

  // `captions` is the whole list; `selected` is the one the controls act on.
  let { captions = [], selected = 0, onChange, onSelect, onAdd, onRemove } = $props();
  const st = $derived(normalizeStyle(captions[selected] ?? null));
  const set = (patch) => onChange?.({ ...st, ...patch });
  const short = (t) => { const s = (t ?? "").trim().replace(/\s+/g, " "); return s.length > 14 ? `${s.slice(0, 13)}…` : s || "empty"; };
  const SIZE_LABEL = { s: "S", m: "M", l: "L", xl: "XL" };
  const ALIGN_LABEL = { left: "Left", center: "Centre", right: "Right" };
</script>

<div class="styler">
  {#if captions.length > 1 || onAdd}
    <div class="row caps" role="group" aria-label="Captions on this photo">
      {#if captions.length > 1}
        {#each captions as c, i (i)}
          <button type="button" class="opt" aria-pressed={i === selected} onclick={() => onSelect?.(i)}>{i + 1}. {short(c.text)}</button>
        {/each}
      {/if}
      {#if onAdd}<button type="button" class="opt plain" disabled={captions.length >= MAX_CAPTIONS} title={captions.length >= MAX_CAPTIONS ? `${MAX_CAPTIONS} is the limit` : "Add another caption"} onclick={() => onAdd?.()}>+ caption</button>{/if}
      {#if captions.length > 1 && onRemove}<button type="button" class="opt plain" onclick={() => onRemove?.(selected)} aria-label={`Remove caption ${selected + 1}`}>Remove</button>{/if}
      {#if !isDefaultStyle(st)}<button type="button" class="opt plain reset" onclick={() => onChange?.(null)}>Reset</button>{/if}
    </div>
  {/if}
  <!-- One group, three moods; each one is written in the face it offers. -->
  <div class="fonts" role="group" aria-label="Font">
    {#each GROUPS as g (g.id)}
      <span class="lbl glabel" aria-hidden="true">{g.label}</span>
      <div class="row">
        {#each Object.entries(FONTS).filter(([, f]) => f.group === g.id) as [k, f] (k)}
          <button type="button" class="opt" style={`font-family:${f.family};font-weight:${f.weight};${f.upper ? "text-transform:uppercase;" : ""}${f.italic ? "font-style:italic;" : ""}`} aria-pressed={st.font === k} onclick={() => set({ font: k })}>{f.label}</button>
        {/each}
      </div>
    {/each}
  </div>
  <span class="lbl" aria-hidden="true">Size</span>
  <div class="row" role="group" aria-label="Size">
    {#each Object.keys(SIZES) as k (k)}<button type="button" class="opt" aria-pressed={st.size === k} onclick={() => set({ size: k })}>{SIZE_LABEL[k]}</button>{/each}
    <span class="gap"></span>
    {#each ALIGNS as a (a)}<button type="button" class="opt icon" aria-pressed={st.align === a} aria-label={ALIGN_LABEL[a]} title={ALIGN_LABEL[a]} onclick={() => set({ align: a })}><Icon name="align{a}" size={18} /></button>{/each}
  </div>
  <span class="lbl" aria-hidden="true">Box</span>
  <div class="row" role="group" aria-label="Background">
    <button type="button" class="opt" aria-pressed={st.bg === "none"} onclick={() => set({ bg: "none" })}>No box</button>
    <button type="button" class="opt" aria-pressed={st.bg === "dark"} onclick={() => set({ bg: "dark" })}>Dark</button>
    <button type="button" class="opt" aria-pressed={st.bg === "light"} onclick={() => set({ bg: "light" })}>Light</button>
    {#each ACCENTS as c (c)}<button type="button" class="dot" style={`--c:${c}`} aria-label={`Colour ${c}`} aria-pressed={st.bg === c} onclick={() => set({ bg: c })}></button>{/each}
    {#if st.bg === "none"}
      <span class="ink">
        <button type="button" class="opt" aria-pressed={st.ink === "light"} onclick={() => set({ ink: "light" })}>Light text</button>
        <button type="button" class="opt" aria-pressed={st.ink === "dark"} onclick={() => set({ ink: "dark" })}>Dark text</button>
      </span>
    {/if}
  </div>
  <span class="lbl" id="tilt-lbl">Tilt</span>
  <div class="row tilt">
    <input type="range" min="-180" max="180" step="1" value={st.rot} aria-labelledby="tilt-lbl" oninput={(e) => set({ rot: +e.currentTarget.value })} />
    <span class="deg">{st.rot}°</span>
    {#if st.rot !== 0}<button type="button" class="opt plain" onclick={() => set({ rot: 0 })}>Straighten</button>{/if}
  </div>
</div>

<style>
  /* A label and its choices, line under line. */
  .styler, .fonts { display: grid; grid-template-columns: 58px minmax(0, 1fr); gap: 10px 12px; align-items: start; }
  .fonts, .caps { grid-column: 1 / -1; }
  .lbl { padding-top: 8px; color: var(--ink-2); font-size: 15px; line-height: 1.2; }
  .row { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; min-width: 0; }
  .caps { gap: 5px 12px; } .caps .opt:not(.plain) { margin-right: -7px; }
  .opt { min-height: 34px; padding: 0 10px; border: 1px solid var(--edge); border-radius: 3px; background: var(--paper); color: var(--ink); font-weight: 700; font-size: 15px; line-height: 1.2; white-space: nowrap; }
  .opt[aria-pressed="true"] { background: var(--ink); border-color: var(--ink); color: var(--paper); }
  .opt.icon { display: grid; place-items: center; padding: 0 8px; }
  .reset { margin-left: auto; }
  .opt.plain { padding: 0 2px; border-color: transparent; background: none; color: var(--ink-2); text-decoration: underline; text-decoration-color: var(--edge); text-underline-offset: 3px; }
  .opt:disabled { opacity: 0.45; cursor: default; }
  @media (hover: hover) { .opt:not([aria-pressed="true"]):not(.plain):hover { background: var(--paper-2); } .opt.plain:hover { color: var(--ink); } }
  @media (pointer: coarse) { .opt { min-height: 40px; } .lbl { padding-top: 11px; } }
  .dot { position: relative; width: 28px; height: 28px; margin: 3px 2px; padding: 0; border: 0; border-radius: 3px; background: var(--c); }
  .dot[aria-pressed="true"] { box-shadow: 0 0 0 2px var(--paper), 0 0 0 4px var(--ink); }
  .gap { width: 8px; }
  .ink { display: flex; gap: 5px; }
  .tilt input { flex: 1 1 120px; min-width: 90px; margin: 0; height: 34px; accent-color: var(--ink); }
  .deg { min-width: 3em; text-align: right; font-weight: 700; font-variant-numeric: lining-nums tabular-nums; }
</style>
