<script>
  // Naming a gallery, new or old. It is written at the size it will be read at,
  // so what is typed here is already the top of the page people will open.
  import { api } from "./lib/api.js";
  import { slugProblem, cleanSlug, slugFrom } from "../server/slug.js";

  // `gallery`: the one being edited; without it this makes a new one out of
  // `momentIds`. `suggested`: a name off the photos themselves. `everything`:
  // offer to start it with the whole library (nobody has said which yet).
  // `asking`: the children have a question to settle before anything is saved.
  let { gallery = null, momentIds = [], suggested = "", everything = false, tracks = [], owner = false, first = false, lead = false, more = false, asking = false, onSaved, onCancel, children } = $props();

  let title = $state(gallery?.title ?? "");
  // The suggestion follows the photos as more of them arrive, until somebody
  // types: then the words are theirs.
  let typed = $state(false);
  $effect(() => { if (!gallery && !typed) title = suggested; });
  let description = $state(gallery?.description ?? "");
  // Never filled in for them: a link somebody is going to send should be one
  // they chose. The suggestion waits in the placeholder.
  let slug = $state(gallery?.slug ?? "");
  // Off until asked for: a gallery of photos taken in one room does not want a
  // thread drawn across it.
  let route = $state(gallery?.route === true);
  let home = $state(gallery?.home === true);
  let trackIds = $state([...(gallery?.trackIds ?? [])]);
  let withAll = $state(true);
  let open = $state(more || !!gallery);
  let busy = $state(false);
  let error = $state(null);
  const issue = $derived(slug.trim() ? slugProblem(slug) : null);
  const n = $derived(everything && !withAll ? 0 : momentIds.length);
  const ready = $derived(!busy && !!title.trim() && !issue);

  async function save(e) {
    e?.preventDefault();
    if (!ready) return;
    busy = true; error = null;
    const said = { title: title.trim(), description, slug: cleanSlug(slug) || null };
    try {
      const g = gallery
        ? await api.patchGallery(gallery.id, { ...said, route, ...(home !== (gallery.home === true) ? { home } : {}), trackIds })
        : await api.createGallery({ ...said, home: first, ...(route ? { route } : {}), ...(n ? { momentIds: [...momentIds] } : {}) });
      onSaved?.(g);
    } catch (x) { error = x.message; }
    finally { busy = false; }
  }
  const toggleTrack = (id) => (trackIds = trackIds.includes(id) ? trackIds.filter((x) => x !== id) : [...trackIds, id]);
</script>

<form onsubmit={save}>
  <div class="name">
    <!-- svelte-ignore a11y_autofocus -->
    <input class="title" bind:value={title} oninput={() => (typed = true)} maxlength="120" placeholder="Name this trip" aria-label="Title" autocomplete="off" enterkeyhint="done" autofocus={!!gallery || everything} />
    {#if !gallery}
      <button class={lead ? "sign" : "btn ink"} type="submit" disabled={!ready}>{busy ? "Making it…" : "Create"}</button>
      {#if onCancel}<button class="btn quiet" type="button" onclick={onCancel}>Cancel</button>{/if}
    {/if}
  </div>
  {#if everything && momentIds.length}
    <label class="tick"><input type="checkbox" bind:checked={withAll} /><span>Start it with all {momentIds.length} photo{momentIds.length === 1 ? "" : "s"}</span></label>
  {/if}
  {#if open}
    <textarea class="about" rows="1" bind:value={description} maxlength="1000" placeholder="A line about it" aria-label="Description"></textarea>
    <div class="field">
      <span id="addr">Web address</span>
      <span class="where" class:bad={!!issue}>
        <span class="host">{location.host}/</span><input bind:value={slug} maxlength="40" spellcheck="false" autocapitalize="none" autocorrect="off" autocomplete="off" placeholder={slugFrom(title) || "singaporeeats"} aria-label="Web address" aria-invalid={!!issue} />
      </span>
      {#if issue}<span class="trouble" role="alert">{issue[0].toUpperCase() + issue.slice(1)}</span>
      {:else if gallery}<span class="aside">Links you have already sent keep working.</span>{/if}
    </div>
    <label class="tick"><input type="checkbox" bind:checked={route} /><span>Draw the walk between places<span class="aside">Numbered stops, a dotted line from each to the next, and how far it was.</span></span></label>
    {#if gallery && owner}
      <label class="tick"><input type="checkbox" bind:checked={home} /><span>Make this the front page<span class="aside">What people see at {location.host}.</span></span></label>
    {/if}
    {#if gallery && tracks.length}
      <div class="field"><span>Recorded routes</span>
        <span class="tracks">{#each tracks as t (t.id)}<button type="button" class="chip" aria-pressed={trackIds.includes(t.id)} onclick={() => toggleTrack(t.id)}>{t.name ?? t.id}</button>{/each}</span>
      </div>
    {/if}
  {:else}
    <button class="link" type="button" onclick={() => (open = true)}>Add a line about it, its own web address, the walk</button>
  {/if}
  {#if error}<p class="trouble" role="alert">{error}</p>{/if}
  {#if gallery}
    <div class="foot">
      {#if !asking}
        <button class="btn ink" type="submit" disabled={!ready}>{busy ? "Saving…" : "Save"}</button>
        <button class="btn" type="button" onclick={onCancel}>Cancel</button>
      {/if}
      {@render children?.()}
    </div>
  {/if}
</form>

<style>
  form { display: grid; gap: 16px; min-width: 0; }
  .name { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 12px; }
  /* Typed on the page itself: a rule under the words, not a box round them. */
  .title, .about { padding: 0 0 5px; border-width: 0 0 1.5px; border-radius: 0; background: none; }
  .title { flex: 1 1 9em; min-height: 46px; font-size: 30px; font-weight: 800; line-height: 1.1; }
  .title:focus-visible, .about:focus-visible { box-shadow: 0 1.5px 0 var(--ink); }
  .about { min-height: 38px; font: italic 400 20px/1.35 var(--serif); font-variant-numeric: lining-nums; resize: none; field-sizing: content; }
  .where { display: flex; align-items: center; border: 1px solid var(--edge); border-radius: 3px; background: var(--paper); }
  .where:focus-within { border-color: var(--ink); box-shadow: inset 0 0 0 1px var(--ink); }
  .where.bad { border-color: var(--alarm); }
  .host { padding-left: 12px; color: var(--ink-2); font-weight: 500; font-size: 17px; white-space: nowrap; }
  .where input { flex: 1; min-width: 0; padding-left: 1px; border: 0; background: none; font-weight: 700; }
  .where input:focus-visible { box-shadow: none; }
  .tracks { display: flex; flex-wrap: wrap; gap: 6px; }
  .link { justify-self: start; padding: 4px 0; border: 0; background: none; color: var(--ink-2); font-weight: 500; text-align: left; text-decoration: underline; text-decoration-color: var(--edge); text-underline-offset: 3px; }
  .link:hover { color: var(--ink); }
  .foot { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 4px; }
</style>
