<script>
  // The photo as the story will show it, on a phone: the real Caption renderer
  // over the real crop. Captions are dragged and tilted right here.
  import Caption from "../src/components/Caption.svelte";
  import Icon from "../src/components/Icon.svelte";
  import { normalizeStyle } from "../server/caption.js";
  import { shouldContain } from "../src/lib/zoom.js";

  // `still`: the picture to draw (a clip's own file is not one).
  let { still = "", media = {}, clip = false, captions = [], selected = 0, onSelect, onStyle, onWrite } = $props();
  // The SAME decision the story makes, against this frame. Otherwise a caption
  // is dragged over a photo that fills the frame here and letterboxes there.
  const contain = $derived(media.w > 0 && media.h > 0 ? shouldContain(9 / 19.5, media.w / media.h) : false);
  const any = $derived(captions.some((c) => c.text?.trim()));
  const set = (i, patch) => { const { text, ...style } = captions[i]; onStyle?.({ ...normalizeStyle(style), ...patch }); };
</script>

<div class="frame" data-testid="caption-frame" style:--ar="{media.w || 9} / {media.h || 16}">
  {#if still}
    {#if contain}<img class="blur" src={still} alt="" />{/if}
    <img class="photo" class:contain src={still} alt="" draggable="false" />
  {:else}
    <span class="none" aria-hidden="true"><Icon name={clip ? "play" : "camera"} size={44} /></span>
  {/if}
  {#if clip}<span class="vid" aria-hidden="true"><Icon name="play" size={18} /></span>{/if}
  {#each captions as c, i (i)}
    <Caption text={c.text} style={c} editable selected={i === selected}
      onSelect={() => onSelect?.(i)} onMove={(x, y) => set(i, { x, y })} onRotate={(rot) => set(i, { rot })} />
  {/each}
  <!-- Where the first words will land, before there are any. -->
  {#if !any}<button type="button" class="ghost" onclick={() => onWrite?.()}>Write on it</button>{/if}
</div>

<style>
  .frame { position: relative; display: grid; place-items: center; height: 100%; aspect-ratio: 9 / 19.5; margin: 0 auto; border-radius: 3px; overflow: hidden; background: #06070a; }
  .photo, .blur { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; pointer-events: none; }
  .photo.contain { inset: auto; position: relative; margin: auto; display: block; width: auto; height: auto; max-width: 100%; max-height: 100%; aspect-ratio: var(--ar); object-fit: contain; }
  .blur { filter: blur(22px) brightness(0.45); transform: scale(1.15); }
  .none { color: rgba(255, 255, 255, 0.45); }
  .vid { position: absolute; right: 10px; top: 10px; display: grid; place-items: center; width: 34px; height: 34px; border-radius: 2px; background: rgba(12, 20, 30, 0.72); color: #fff; }
  .ghost { position: absolute; left: 50%; top: 82%; translate: -50% -50%; min-height: 40px; padding: 0 16px; border: 1.5px dashed rgba(255, 255, 255, 0.75); border-radius: 3px; background: rgba(12, 20, 30, 0.42); color: #fff; font-weight: 700; white-space: nowrap; }
  .ghost:hover { background: rgba(12, 20, 30, 0.62); }
</style>
