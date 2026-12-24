<script>
  // The gallery's address. It is the thing somebody came here to make and the
  // only thing they will ever send anyone, so the part they chose is what reads.
  import { galleryPath, galleryUrl } from "./lib/api.js";
  import ShareButton from "../src/components/ShareButton.svelte";
  import Icon from "../src/components/Icon.svelte";
  let { gallery, look = "ink", children } = $props();
</script>

<div class="link">
  <code class="address">{location.host}/<b>{galleryPath(gallery).slice(1)}</b></code>
  <div class="do">
    <ShareButton {look} title={gallery.title} url={galleryUrl(gallery)} />
    <a class="btn" href={galleryUrl(gallery)} target="_blank" rel="noopener">Open<Icon name="out" size={17} /></a>
    {@render children?.()}
  </div>
</div>

<style>
  .link { display: grid; gap: 12px; min-width: 0; }
  .do { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
</style>
