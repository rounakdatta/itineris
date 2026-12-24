<script>
  // What to do with the photos that are chosen. Galleries and tags are switches:
  // one press puts the lot in, another takes it out, and the switch says which.
  import { api, stillUrl } from "./lib/api.js";
  import { suggestTitle } from "./lib/suggest.js";
  import Icon from "../src/components/Icon.svelte";
  import MapPicker from "./MapPicker.svelte";
  import GalleryForm from "./GalleryForm.svelte";
  import GalleryLink from "./GalleryLink.svelte";

  // `settle`: what has been said about them one by one goes up first, or this
  // does not go at all. Sent after it, that would be the last word.
  let { chosen = [], neighbours = {}, galleries = [], suggestions = [], known = [], placesEnabled = false, settle, onChange, onExit } = $props();
  let busy = $state(false);
  let error = $state(null);
  let mode = $state(null);      // null | "gallery" | "tag" | "place" | "delete"
  let made = $state(null);      // the gallery just made out of them
  let naming = $state(false);
  let tag = $state("");
  let lat = $state("");
  let lng = $state("");
  let place = $state("");
  let mapsUrl = $state(null);
  let placeId = $state(null);

  const ids = $derived(chosen.map((m) => m.id));
  const n = $derived(ids.length);
  const photos = $derived(`${n} photo${n === 1 ? "" : "s"}`);
  const lot = $derived(n === 1 ? "it" : n === 2 ? "both" : `all ${n}`);
  const inIt = (g) => n > 0 && chosen.every((m) => (m.galleries ?? []).includes(g.id));
  const tagged = (t) => n > 0 && chosen.every((m) => m.tags.includes(t));
  // Tags they already carry come first: those are the ones to take off.
  const offered = $derived([...new Set([...chosen.flatMap((m) => m.tags), ...suggestions])].slice(0, 14));
  const at = $derived(lat !== "" && lng !== "" && Number.isFinite(+lat) && Number.isFinite(+lng));

  function show(m) { mode = mode === m ? null : m; error = null; naming = m === "gallery" && !galleries.length; made = null; tag = ""; lat = lng = place = ""; mapsUrl = placeId = null; }
  async function run(fn) {
    busy = true; error = null;
    try { await fn(); await onChange?.(); return true; }
    catch (e) { error = e.message; return false; }
    finally { busy = false; }
  }
  const tell = (fn) => run(async () => { await settle?.(ids); await fn(); });
  const toggleGallery = (g) => tell(() => api.patchGallery(g.id, inIt(g) ? { remove: ids } : { add: ids }));
  const toggleTag = (t) => tell(() => api.bulk(ids, tagged(t) ? { removeTags: [t] } : { addTags: [t] }));
  async function addTag() { const t = tag.trim().toLowerCase(); if (t && await tell(() => api.bulk(ids, { addTags: [t] }))) tag = ""; }
  async function setPlace() {
    if (await tell(() => api.bulk(ids, { lat: +lat, lng: +lng, ...(place.trim() ? { place: place.trim() } : {}), ...(mapsUrl ? { mapsUrl } : {}), ...(placeId ? { placeId } : {}) }))) mode = null;
  }
  async function remove() { const gone = [...ids]; if (await run(async () => { for (const id of gone) await api.remove(id); })) onExit?.(); }
</script>

<div class="bulk" role="region" aria-label="Chosen photos">
  <div class="in">
    {#if mode && !(mode === "delete")}
      <div class="more">
        {#if mode === "gallery"}
          {#if made}
            <h2>“{made.title}” is ready to send</h2>
            <GalleryLink gallery={made} look="sign"><button class="btn quiet" onclick={() => onExit?.()}>Done</button></GalleryLink>
          {:else if naming}
            <h2>A new gallery of {photos}</h2>
            <GalleryForm lead momentIds={ids} suggested={suggestTitle(chosen)} first={!galleries.length} onSaved={(g) => { made = g; onChange?.(); }} onCancel={galleries.length ? () => (naming = false) : null} />
          {:else}
            <div class="picks" role="group" aria-label="Galleries">
              {#each galleries as g (g.id)}<button class="chip" aria-pressed={inIt(g)} disabled={busy} onclick={() => toggleGallery(g)}>{#if inIt(g)}<Icon name="check" size={15} />{/if}<span>{g.title}</span></button>{/each}
              <button class="chip" onclick={() => (naming = true)}><Icon name="plus" size={15} />New gallery</button>
            </div>
          {/if}
        {:else if mode === "tag"}
          <div class="picks" role="group" aria-label="Tags">
            {#each offered as t (t)}<button class="chip" aria-pressed={tagged(t)} disabled={busy} onclick={() => toggleTag(t)}>{#if tagged(t)}<Icon name="check" size={15} />{/if}{t}</button>{/each}
          </div>
          <form class="line" onsubmit={(e) => { e.preventDefault(); addTag(); }}>
            <input bind:value={tag} placeholder="Another tag" aria-label="Tag to add" autocapitalize="none" autocomplete="off" />
            <button class="btn" disabled={busy || !tag.trim()}>Add tag</button>
          </form>
        {:else if mode === "place"}
          <h2>Put {lot} at one place</h2>
          <MapPicker lat={lat === "" ? null : +lat} lng={lng === "" ? null : +lng} shot={stillUrl(chosen[0]?.media, "thumb")} hint={chosen.find((m) => Number.isFinite(m.lat)) ?? neighbours.prev ?? neighbours.next ?? null} {known} {placesEnabled} onChange={(a, b) => { lat = a; lng = b; }} onPlace={(name) => (place = name)} onLink={(u) => (mapsUrl = u)} onPick={(p) => (placeId = p?.placeId ?? null)} />
          <div class="line">
            <input bind:value={place} placeholder="What the place is called" aria-label="Place name" autocomplete="off" />
            <button class="btn ink" disabled={busy || !at} onclick={setPlace}>{at ? `Put ${lot} here` : "Pick a spot first"}</button>
          </div>
        {/if}
      </div>
    {/if}
    {#if error}<p class="trouble" role="alert">{error}</p>{/if}
    {#if mode === "delete"}
      <div class="row">
        <p class="sure" role="alert">Delete {photos}?<span class="aside">They leave every gallery. The original files are kept.</span></p>
        <button class="btn" onclick={() => (mode = null)}>Keep</button>
        <button class="btn alarm" disabled={busy} onclick={remove}>{busy ? "Deleting…" : "Delete"}</button>
      </div>
    {:else if !made}
      <!-- With a link in hand there is one thing left to do about these, and
           one Done: there used to be two, one under the other. -->
      <div class="row">
        <strong>{n} selected</strong>
        <div class="acts">
          <button class="act" aria-expanded={mode === "gallery"} onclick={() => show("gallery")}><Icon name="prints" />Gallery</button>
          <button class="act" aria-expanded={mode === "place"} onclick={() => show("place")}><Icon name="pin" />Place</button>
          <button class="act" aria-expanded={mode === "tag"} onclick={() => show("tag")}><Icon name="tag" />Tag</button>
          <button class="act" onclick={() => show("delete")}><Icon name="trash" />Delete</button>
        </div>
        <button class="btn small done" onclick={onExit} aria-label="Done selecting">Done</button>
      </div>
    {/if}
  </div>
</div>

<style>
  .bulk { position: fixed; inset: auto 0 0; z-index: 20; border-top: 1px solid var(--edge); background: var(--paper); box-shadow: 0 -8px 30px rgba(18, 36, 56, 0.12); animation: up 220ms var(--ease); }
  @keyframes up { from { transform: translateY(100%); } }
  .in { max-width: var(--page); margin: 0 auto; padding: 0 var(--side) max(0px, env(safe-area-inset-bottom)); }
  .row { display: grid; grid-template-columns: 1fr auto; align-items: center; gap: 0 14px; padding: 8px 0; }
  .row strong { font-size: 18px; font-weight: 800; font-variant-numeric: lining-nums tabular-nums; }
  .acts { grid-row: 2; grid-column: 1 / -1; display: grid; grid-template-columns: repeat(4, 1fr); margin: 0 -8px; }
  .act { display: grid; justify-items: center; gap: 4px; padding: 8px 4px 6px; border: 0; background: none; font-size: 15px; font-weight: 700; line-height: 1; border-radius: 3px; }
  .act[aria-expanded="true"] { background: var(--paper-2); }
  @media (hover: hover) { .act:hover { background: var(--paper-2); } }
  .more { display: grid; gap: 14px; max-height: min(68dvh, 640px); padding: 18px 0 16px; overflow-y: auto; overscroll-behavior: contain; border-bottom: 1px solid var(--rule); }
  .more:last-child { border-bottom: 0; }
  h2 { margin: 0; font-size: 21px; font-weight: 800; line-height: 1.15; }
  .picks { display: flex; flex-wrap: wrap; gap: 6px; }
  .picks .chip span { overflow: hidden; text-overflow: ellipsis; line-height: 1.3; }
  .line { display: flex; gap: 8px; max-width: 480px; }
  .line input { flex: 1; }
  .trouble { padding: 10px 0 0; }
  .sure { margin: 0; font-weight: 800; font-size: 17px; line-height: 1.25; } .sure .aside { display: block; }
  .row:has(.sure) { grid-template-columns: minmax(0, 1fr) auto auto; padding: 12px 0; gap: 8px; }
  @media (max-width: 420px) { .row:has(.sure) { grid-template-columns: 1fr 1fr; } .sure { grid-column: 1 / -1; margin-bottom: 4px; } }
  @media (min-width: 720px) {
    .row { grid-template-columns: auto 1fr auto; padding: 10px 0; }
    .acts { grid-row: auto; grid-column: auto; display: flex; gap: 2px; margin: 0; }
    .act { display: inline-flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 14px; font-size: 16px; }
    .more { border-bottom: 0; }
    .more > :global(form), .more > :global(.link) { max-width: 700px; }
  }
  @media (prefers-reduced-motion: reduce) { .bulk { animation: none; } }
</style>
