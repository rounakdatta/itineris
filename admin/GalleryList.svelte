<script>
  // Every gallery as it will be met: its name, when it was, what somebody said
  // about it, its photographs, and the link.
  import { api, stillUrl } from "./lib/api.js";
  import { byTime, contactSheet, shapeOf } from "./lib/wall.js";
  import { placesIn } from "./lib/suggest.js";
  import { dateSpan } from "../src/lib/itinerary.js";
  import { short, exact } from "../server/count.js";
  import Icon from "../src/components/Icon.svelte";
  import GalleryForm from "./GalleryForm.svelte";
  import GalleryLink from "./GalleryLink.svelte";

  let { galleries, moments = [], tracks = [], owner = false, onChange, onShow } = $props();
  let creating = $state(false);
  let editing = $state(null);
  let deleting = $state(null);
  let busy = $state(false);
  let error = $state(null);

  const byId = $derived(new Map(moments.map((m) => [m.id, m])));
  // Newest first: the one somebody has just made is the one they came back for.
  const rows = $derived([...galleries].sort((a, b) => ((b.createdAt ?? "") > (a.createdAt ?? "") ? 1 : (b.createdAt ?? "") < (a.createdAt ?? "") ? -1 : 0)).map((g) => {
    const photos = (g.momentIds ?? []).map((id) => byId.get(id)).filter(Boolean).sort(byTime);
    return { g, photos, when: dateSpan(photos), places: placesIn(photos).length };
  }));
  const say = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;

  async function remove(g) {
    busy = true; error = null;
    try { await api.removeGallery(g.id); deleting = editing = null; await onChange?.(); }
    catch (e) { error = e.message; }
    finally { busy = false; }
  }
</script>

{#if creating}
  <section class="new">
    <GalleryForm everything lead={!galleries.length} momentIds={moments.map((m) => m.id)} first={!galleries.length}
      onSaved={() => { creating = false; onChange?.(); }} onCancel={() => { creating = false; }} />
  </section>
{:else if !galleries.length}
  <section class="none">
    <h2>A gallery is a link</h2>
    <p>Put photos in one and send the link. Make another for somebody else: a photo can be in as many as you like.</p>
    <button class="sign" onclick={() => (creating = true)}>{moments.length ? "Make your first gallery" : "New gallery"}</button>
  </section>
{:else}
  <div class="top"><button class="btn" onclick={() => (creating = true)}><Icon name="plus" size={18} />New gallery</button></div>
{/if}
{#if error}<p class="trouble" role="alert">{error}</p>{/if}

{#each rows as { g, photos, when, places } (g.id)}
  <article class="gallery" class:home={owner && g.home}>
    {#if editing === g.id}
      <div class="words">
        <GalleryForm gallery={g} {tracks} {owner} asking={deleting === g.id} onSaved={() => { editing = null; onChange?.(); }} onCancel={() => { editing = null; deleting = null; }}>
          {#if deleting === g.id}
            <p class="sure" role="alert">Delete it?<span class="aside">The link stops working. Photos stay in your library.</span></p>
            <button class="btn" type="button" onclick={() => (deleting = null)}>Keep it</button>
            <button class="btn alarm" type="button" disabled={busy} onclick={() => remove(g)}>Delete</button>
          {:else}<span class="spacer"></span><button class="btn quiet" type="button" onclick={() => (deleting = g.id)}><Icon name="trash" size={18} />Delete gallery</button>{/if}
        </GalleryForm>
      </div>
    {:else}
      <div class="words">
        <div class="name"><h3>{g.title}</h3><button class="btn square quiet" onclick={() => { editing = g.id; deleting = null; }} aria-label={`Edit ${g.title}`} title="Edit"><Icon name="edit" /></button></div>
        <p class="facts">{[when, places && say(places, "place"), say(g.count, "photo"), g.trackCount && say(g.trackCount, "route")].filter(Boolean).join(", ")}{#if g.views}<span class="views" title={exact(g.views)}><Icon name="eye" size={16} />{short(g.views)}<span class="sr"> {g.views === 1 ? "view" : "views"}</span></span>{/if}</p>
        {#if g.description}<p class="about">{g.description}</p>{/if}
        {#if owner && g.home}<p class="aside front">This is your front page, {location.host}</p>{/if}
        <GalleryLink gallery={g}>
          <button class="btn quiet show" onclick={() => onShow?.(g.id)}>Show photos</button>
        </GalleryLink>
      </div>
    {/if}
    {#if photos.length}
      <!-- One from every part of the trip, not the first morning of it. -->
      <button class="prints" onclick={() => onShow?.(g.id)} aria-label={`Show the photos in ${g.title}`}>
        {#each contactSheet(photos) as row, i (i)}
          <span class="line">{#each row.photos as m (m.id)}<img src={stillUrl(m.media, "thumb")} alt="" loading="lazy" decoding="async" style:--ar={shapeOf(m.media)} />{/each}{#if row.gap}<span style:flex="{row.gap} 1 0"></span>{/if}</span>
        {/each}
      </button>
    {:else if editing !== g.id}
      <p class="empty aside">Nothing in it yet. Choose photos and add them here.</p>
    {/if}
  </article>
{/each}

<style>
  .top { display: flex; justify-content: flex-end; padding: 18px 0; }
  .new { padding: 34px 0 40px; max-width: 700px; }
  .none { display: grid; justify-items: start; gap: 14px; max-width: 32em; padding: clamp(40px, 12vh, 120px) 0 40px; }
  .none h2 { margin: 0; font-size: clamp(38px, 6vw, 56px); font-weight: 800; line-height: 1; letter-spacing: -0.01em; }
  .none p { margin: 0 0 8px; font: italic 400 21px/1.4 var(--serif); }

  .gallery { display: grid; gap: 20px; padding: 30px 0 34px; border-top: 1px solid var(--rule); }
  .words { display: grid; align-content: start; gap: 6px; min-width: 0; }
  .name { display: flex; align-items: flex-start; gap: 6px; }
  .name .btn { margin: -3px 0 0; }
  h3 { margin: 0; font-size: clamp(30px, 3.4vw, 40px); font-weight: 800; line-height: 1.04; letter-spacing: -0.005em; overflow-wrap: anywhere; text-wrap: balance; }
  .facts { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 12px; margin: 0; font-size: 17px; font-weight: 500; }
  .views { display: inline-flex; align-items: center; gap: 5px; color: var(--ink-2); font-variant-numeric: lining-nums tabular-nums; }
  .about { margin: 4px 0 0; font: italic 400 19px/1.4 var(--serif); max-width: 34em; overflow-wrap: anywhere; }
  .front { margin: 0; }
  .words > :global(.link) { margin-top: 14px; }
  .sure { flex: 1 1 14em; margin: 0; font-weight: 800; font-size: 17px; line-height: 1.25; }
  .sure .aside { display: block; }
  .spacer { flex: 1; }
  .empty { margin: 0; }
  /* On a phone the photographs are right there to be pressed. */
  @media (max-width: 480px) { .show { display: none; } .sure { flex-basis: 100%; } }

  .prints { order: -1; display: grid; grid-template-columns: minmax(0, 1fr); align-content: start; gap: 4px; min-width: 0; padding: 0; border: 0; background: none; }
  .line { display: flex; gap: 4px; }
  .prints img { display: block; flex: var(--ar) 1 0; min-width: 0; aspect-ratio: var(--ar); object-fit: cover; border-radius: 2px; background: var(--paper-2); }
  .prints:hover img { filter: brightness(1.05) saturate(1.04); }
  @media (min-width: 860px) {
    .gallery { grid-template-columns: minmax(340px, 5fr) 6fr; gap: 48px; }
    .prints { order: 0; }
  }
</style>
