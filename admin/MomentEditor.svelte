<script>
  // One photo: how it will look on the left, what is said about it on the
  // right. Previous and next keep what was changed, so a whole trip can be
  // written up without closing this once.
  import { onMount } from "svelte";
  import { api, stillUrl, splitIso, joinIso, OFFSETS, storyUrl, dayKey, dayLabel, clockOf } from "./lib/api.js";
  import { exact } from "../server/count.js";
  import { captionsOf, nextCaption, normalizeStyle } from "../server/caption.js";
  import Icon from "../src/components/Icon.svelte";
  import MapPicker from "./MapPicker.svelte";
  import CaptionStyler from "./CaptionStyler.svelte";
  import PhotoFrame from "./PhotoFrame.svelte";

  // `pending`: a queued photo that has not been uploaded yet. Same fields, but
  // saving writes to the on-device queue (onSaveLocal) instead of the server.
  // `steps`: { prev, next, at, of }, the photos either side of this one.
  let { moment, pending = false, galleries = [], suggestions = [], neighbours = { prev: null, next: null }, steps = null, known = [], placesEnabled = false, onSaved, onSaveLocal, onDeleted, onStep, onClose } = $props();

  // A photo can carry a few captions; the textarea and the styler act on the
  // chosen one. `captionsOf` accepts either shape, so a photo captioned before
  // 0.18.0 opens as a list of one.
  const isVideo = (m) => m?.type === "video" || /\.(mp4|mov|m4v|webm)$/i.test(m?.src ?? "");
  // A still, never the video file (see stillUrl). A queued item carries its own
  // poster, drawn on the device; if that failed there is nothing to show yet.
  const still = $derived(pending ? (moment.media.src || "") : stillUrl(moment.media));
  let captions = $state(captionsOf(moment));
  let picked = $state(0);
  const caption = $derived(captions[picked]?.text ?? "");
  const editCaption = (text) => {
    if (!captions.length) { captions = [nextCaption([], text)]; picked = 0; return; }
    captions = captions.map((c, i) => (i === picked ? { ...c, text } : c));
  };
  const styleCaption = (style) => { captions = captions.map((c, i) => (i === picked ? { ...(style ? { ...style } : normalizeStyle(null)), text: c.text } : c)); };
  const addCaption = () => { captions = [...captions, nextCaption(captions, "")]; picked = captions.length - 1; words?.focus(); };
  const removeCaption = (i) => { captions = captions.filter((_, j) => j !== i); picked = Math.max(0, Math.min(picked, captions.length - 1)); };
  // What travels to the server: the ones with something written in them.
  const written = $derived(captions.filter((c) => c.text.trim()).map((c) => ({ ...c, text: c.text.trim() })));
  let place = $state(moment.place ?? "");
  let tags = $state([...moment.tags]);
  let lat = $state(moment.lat ?? "");
  let lng = $state(moment.lng ?? "");
  let mapsUrl = $state(moment.mapsUrl ?? null);   // exact Google Maps link, when the spot came from one
  let placeId = $state(moment.placeId ?? moment.google?.placeId ?? null);   // pinned to this Google place (one pin with its siblings)
  const t0 = splitIso(moment.t);
  let local = $state(t0.local);
  let offset = $state(t0.offset);
  let inGalleries = $state([...(moment.galleries ?? [])]);
  let tagDraft = $state("");
  let saving = $state(false);
  let error = $state(null);
  let asking = $state(null);      // null | "delete" | "leave"
  let showMap = $state(false);
  let google = $state(moment.google ?? null);
  let googleBusy = $state(false);
  let googleNote = $state(null);
  let words = $state(null);
  let sheet;
  async function refreshGoogle() {
    googleBusy = true; googleNote = null;
    try { const r = await api.refreshGoogle(moment.id); google = r.google ?? null; placeId = r.placeId ?? google?.placeId ?? null; if (r.placesError) googleNote = r.placesError; else if (!google?.placeId) googleNote = "Google has nothing by that name near this spot."; onSaved?.(r); }
    catch (e) { googleNote = e.message; }
    finally { googleBusy = false; }
  }

  // A time nobody touched is the one it came with, to the letter. Taken apart
  // and put together again, "11:00+08:00" gained seconds, and a photo that had
  // only been looked at asked to be saved.
  const t = $derived(local && offset && (local !== t0.local || offset !== t0.offset) ? joinIso({ local, seconds: local === t0.local ? t0.seconds : ":00", offset }) : moment.t);
  const offsets = $derived(OFFSETS.includes(offset) ? OFFSETS : [...OFFSETS, offset].sort());
  const numLat = $derived(lat === "" || lat === null ? null : +lat);
  const numLng = $derived(lng === "" || lng === null ? null : +lng);
  const placed = $derived(numLat !== null && numLng !== null);
  const moved = $derived(place !== (moment.place ?? "") || String(lat) !== String(moment.lat ?? "") || String(lng) !== String(moment.lng ?? "") ||
    (mapsUrl ?? null) !== (moment.mapsUrl ?? null) || (placeId ?? null) !== (moment.placeId ?? moment.google?.placeId ?? null));
  const dirty = $derived(moved || JSON.stringify(written) !== JSON.stringify(captionsOf(moment)) || tags.join() !== moment.tags.join() || t !== moment.t ||
    inGalleries.slice().sort().join() !== (moment.galleries ?? []).slice().sort().join());
  // Stars belong to a place and not to a photo: put somewhere else, it does not
  // take the last place's along. And Google is asked about the place that was
  // saved, so there is nothing to ask while it is being changed.
  const stars = $derived(google?.placeId && google.placeId === placeId ? google : null);
  const offered = $derived(suggestions.filter((s) => !tags.includes(s) && (!tagDraft || s.includes(tagDraft.toLowerCase()))).slice(0, 8));
  // Where the photos either side of this one were: nearly always the answer.
  const nearby = $derived.by(() => {
    const { prev, next } = neighbours;
    const same = prev && next && prev.lat === next.lat && prev.lng === next.lng;
    return [prev && { m: prev, side: "previous" }, next && !same && { m: next, side: "next" }].filter(Boolean);
  });
  const homeGallery = $derived(galleries.find((g) => g.home));
  // The prettiest link to this photo: the home gallery needs no path at all,
  // otherwise the gallery's own name if it has one (galleryPath takes either).
  const viewerLink = $derived.by(() => {
    if (pending || !moment.galleries?.length) return null;
    if (homeGallery && moment.galleries.includes(homeGallery.id)) return storyUrl(null, moment.id);
    return storyUrl(galleries.find((g) => g.id === moment.galleries[0]) ?? moment.galleries[0], moment.id);
  });

  function addTag(raw) {
    const v = raw.trim().toLowerCase().replace(/[,#]/g, "");
    if (v && !tags.includes(v)) tags = [...tags, v];
    tagDraft = "";
  }
  function onTagKey(e) {
    if ((e.key === "Enter" && !e.metaKey && !e.ctrlKey) || e.key === ",") { e.preventDefault(); addTag(tagDraft); }
    else if (e.key === "Backspace" && !tagDraft && tags.length) tags = tags.slice(0, -1);
  }
  function useLocation(m) { lat = m.lat; lng = m.lng; mapsUrl = m.mapsUrl ?? null; placeId = m.placeId ?? m.google?.placeId ?? null; if (!place.trim()) place = m.place ?? ""; }
  function pickPlace(p) { if (!p) { placeId = null; return; } placeId = p.placeId ?? null; google = p.google ?? null; }
  function toggleGallery(id) { inGalleries = inGalleries.includes(id) ? inGalleries.filter((x) => x !== id) : [...inGalleries, id]; }

  // True when it is safely kept. `stay`: somebody is on their way to the next one.
  async function save({ stay = false } = {}) {
    saving = true; error = null;
    try {
      const hasLat = lat !== "" && lat !== null, hasLng = lng !== "" && lng !== null;
      if (hasLat !== hasLng) throw new Error("Give both latitude and longitude, or neither.");
      if (pending) {
        const locEdited = String(lat) !== String(moment.lat ?? "") || String(lng) !== String(moment.lng ?? "");
        await onSaveLocal?.({ captions: written, place, tags, galleries: inGalleries, lat: hasLat ? +lat : null, lng: hasLng ? +lng : null, mapsUrl: hasLat ? mapsUrl ?? null : null, placeId: hasLat ? placeId ?? null : null, t, locEdited: moment.locEdited || locEdited, timeEdited: moment.timeEdited || t !== moment.t });
        return true;
      }
      const body = { captions: written, place, tags, t, lat: hasLat ? +lat : null, lng: hasLng ? +lng : null, mapsUrl: hasLat ? mapsUrl ?? null : null, placeId: hasLat ? placeId ?? null : null };
      let saved = await api.patch(moment.id, body);
      const before = new Set(moment.galleries ?? []), after = new Set(inGalleries);
      for (const gid of after) if (!before.has(gid)) await api.patchGallery(gid, { add: [moment.id] });
      for (const gid of before) if (!after.has(gid)) await api.patchGallery(gid, { remove: [moment.id] });
      saved = { ...saved, galleries: [...inGalleries] };
      onSaved?.(saved);
      if (!stay) onClose?.();
      return true;
    } catch (e) { error = e.message; return false; } finally { saving = false; }
  }
  async function remove() {
    saving = true; error = null;
    try { if (!pending) await api.remove(moment.id); onDeleted?.(moment.id); }
    catch (e) { error = e.message; } finally { saving = false; }
  }
  // Every way out comes through here, the phone's back gesture included.
  // Escape used to throw away whatever had just been typed, without a word.
  // Asked twice it still only asks: Discard is the one thing that discards,
  // or a double press on the cross would.
  export function leave() {
    if (dirty) { asking = "leave"; return false; }
    onClose?.();
    return true;
  }
  async function step(id) { if (!id || saving) return; if (!dirty || await save({ stay: true })) onStep?.(id); }

  function keys(e) {
    if (e.defaultPrevented) return;
    if (e.key === "Escape") { e.preventDefault(); if (asking) asking = null; else leave(); return; }
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); if (dirty && !saving) save(); return; }
    if (e.target.closest?.("input, textarea, select, .cap, .picker") || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "ArrowLeft") step(steps?.prev); else if (e.key === "ArrowRight") step(steps?.next);
  }
  onMount(() => { const back = document.activeElement; sheet?.focus({ preventScroll: true }); return () => back?.focus?.({ preventScroll: true }); });
  const facts = $derived([moment.filename, moment.camera, !pending && moment.media.w > 0 && `${moment.media.w}×${moment.media.h}`, moment.uploadedBy && `added by ${moment.uploadedBy}`].filter(Boolean));
</script>

<svelte:window onkeydown={keys} />

<div class="scrim" onclick={leave} role="presentation"></div>
<!-- A <div>, not an <aside>: role="dialog" on a landmark element is invalid ARIA. -->
<div class="sheet" role="dialog" aria-modal="true" aria-label="Edit photo" tabindex="-1" bind:this={sheet}>
  <div class="bar">
    {#if steps && steps.of > 1}
      <button class="btn square quiet" onclick={() => step(steps.prev)} disabled={!steps.prev || saving} aria-label="Previous photo"><Icon name="left" /></button>
      <button class="btn square quiet" onclick={() => step(steps.next)} disabled={!steps.next || saving} aria-label="Next photo"><Icon name="right" /></button>
      <span class="count">{steps.at} of {steps.of}</span>
    {:else if pending}<span class="count">Waiting to upload</span>{/if}
    <span class="spacer"></span>
    {#if viewerLink}<a class="btn small quiet" href={viewerLink} target="_blank" rel="noopener">See it live<Icon name="out" size={16} /></a>{/if}
    <button class="btn square quiet" onclick={leave} aria-label="Close"><Icon name="close" /></button>
  </div>

  <div class="stage">
    <PhotoFrame {still} media={moment.media} clip={isVideo(moment.media)} {captions} selected={picked} onSelect={(i) => (picked = i)} onStyle={styleCaption} onWrite={() => words?.focus()} />
  </div>

  <div class="fields">
    <div class="group">
      <label class="field">{captions.length > 1 ? `Caption ${picked + 1} of ${captions.length}` : "Caption"}<textarea rows="2" bind:this={words} value={caption} oninput={(e) => editCaption(e.currentTarget.value)} placeholder="What was this?"></textarea></label>
      {#if captions.some((c) => c.text.trim())}
        <CaptionStyler {captions} selected={picked} onChange={styleCaption} onSelect={(i) => (picked = i)} onAdd={addCaption} onRemove={removeCaption} />
      {/if}
    </div>

    <div class="group">
      <label class="field">Place<input bind:value={place} placeholder="Chinatown Complex" autocomplete="off" /></label>
      {#if !pending && (stars || (!moved && place.trim()))}
        <p class="google aside">
          {#if stars}
            <span><b>{Number.isFinite(stars.rating) ? stars.rating.toFixed(1) : "–"}</b><i aria-hidden="true">★</i>{#if stars.ratingCount}{" "}({stars.ratingCount.toLocaleString("en")}){/if}{#if stars.type}, {stars.type}{/if}</span>
          {/if}
          {#if !moved}
            {#if googleNote}<span>{googleNote}</span>{/if}
            <button type="button" class="link" disabled={googleBusy} onclick={refreshGoogle} title="Ask Google about this place again">{googleBusy ? "Asking…" : stars ? "Ask Google again" : "Ask Google about it"}</button>
          {/if}
        </p>
      {/if}
      <!-- Not an alarm: nearly every photo off a phone arrives like this, and
           this is where it is put right. -->
      {#if !placed}<p class="says aside">{moment.lat === null ? "No GPS in this photo, so it" : "It"} stays off the map until you place it.</p>
      {:else if placeId}<p class="linked aside">Pinned to a Google place{#if stars?.name}{": "}<b>{stars.name}</b>{/if}, sharing one pin with every photo there. <button type="button" class="link" onclick={() => { placeId = null; mapsUrl = null; }}>Unpin</button></p>
      {:else if mapsUrl}<p class="linked aside"><a href={mapsUrl} target="_blank" rel="noopener">Linked to the exact place on Google Maps</a> <button type="button" class="link" onclick={() => (mapsUrl = null)}>Unlink</button></p>{/if}
      <div class="do">
        <button type="button" class="btn small" aria-pressed={showMap} onclick={() => (showMap = !showMap)}><Icon name="pin" size={17} />{showMap ? "Hide the map" : placed ? "Move it on the map" : "Pick on map"}</button>
        {#if !placed}{#each nearby as { m, side } (side)}<button type="button" class="btn small near" onclick={() => useLocation(m)} title={`Where the ${side} photo was taken`}><span>{m.place ? `Also at ${m.place}` : `Where the ${side} one was`}</span></button>{/each}{/if}
      </div>
      {#if showMap}
        <MapPicker lat={numLat} lng={numLng} hint={neighbours.prev ?? neighbours.next} shot={still} {known} {placesEnabled} onChange={(a, b) => { lat = a; lng = b; }} onPlace={(name) => (place = name)} onLink={(u) => (mapsUrl = u)} onPick={pickPlace} />
      {/if}
    </div>

    <fieldset class="group galleries">
      <legend>Galleries</legend>
      {#each galleries as g (g.id)}
        <label class="tick gal"><input type="checkbox" checked={inGalleries.includes(g.id)} onchange={() => toggleGallery(g.id)} /><span>{g.title}</span></label>
      {/each}
      {#if !inGalleries.length}<p class="aside">Only you can see this photo.</p>{/if}
    </fieldset>

    <div class="group">
      <label class="field">Tags
        <span class="chips" onclick={(e) => e.currentTarget.querySelector("input")?.focus()} role="presentation">
          {#each tags as tag (tag)}
            <button type="button" class="tag" onclick={() => (tags = tags.filter((x) => x !== tag))} title="Remove" aria-label={`remove ${tag}`}>{tag}<Icon name="close" size={12} /></button>
          {/each}
          <input class="chipin" bind:value={tagDraft} onkeydown={onTagKey} onblur={() => tagDraft && addTag(tagDraft)} placeholder={tags.length ? "" : "food, run, night"} aria-label="Add a tag" autocomplete="off" autocapitalize="none" />
        </span>
      </label>
      {#if offered.length}<div class="offer">{#each offered as s (s)}<button type="button" class="link" onclick={() => addTag(s)}>+ {s}</button>{/each}</div>{/if}
    </div>

    <details class="group">
      <summary>{dayLabel(dayKey(t))}, {clockOf(t)}<Icon name="down" size={17} /></summary>
      <div class="pair">
        <label class="field">Local time<input type="datetime-local" bind:value={local} /></label>
        <label class="field">Time zone<select bind:value={offset}>{#each offsets as o (o)}<option value={o}>UTC {o}</option>{/each}</select></label>
      </div>
      {#if moment.tz === "unknown"}<p class="says aside">The zone is a guess: the photo did not say.</p>{/if}
      <div class="pair">
        <label class="field">Latitude<input inputmode="decimal" bind:value={lat} placeholder="1.2829" oninput={() => { mapsUrl = null; placeId = null; }} /></label>
        <label class="field">Longitude<input inputmode="decimal" bind:value={lng} placeholder="103.8443" oninput={() => { mapsUrl = null; placeId = null; }} /></label>
      </div>
      <p class="facts aside">{facts.join(", ")}{#if moment.views}{facts.length ? ", " : ""}<span class="seen">{exact(moment.views)}</span>{/if}<br />Stored as <code>{t}</code></p>
    </details>
    {#if pending}<p class="aside">What you write here is kept on this device and goes up with the photo.</p>{/if}
  </div>

  <div class="foot">
    {#if error}<p class="trouble" role="alert">{error}</p>{/if}
    {#if asking === "delete"}
      <p class="ask">{pending ? "Take it out of the queue?" : "Delete this photo?"}{#if !pending}<span class="aside">It leaves every gallery. The original file is kept.</span>{/if}</p>
      <button class="btn" onclick={() => (asking = null)}>Keep it</button>
      <button class="btn alarm" disabled={saving} onclick={remove}>{pending ? "Remove" : "Delete"}</button>
    {:else if asking === "leave"}
      <p class="ask" role="alert">Save what you changed?</p>
      <button class="btn" onclick={() => onClose?.()}>Discard</button>
      <button class="btn ink" disabled={saving} onclick={() => save()}>{saving ? "Saving…" : "Save"}</button>
    {:else}
      <button class="btn square quiet" disabled={saving} onclick={() => (asking = "delete")} aria-label={pending ? "Remove from the queue" : "Delete photo"}><Icon name="trash" /></button>
      <span class="spacer"></span>
      <button class="btn ink" disabled={saving || !dirty} onclick={() => save()}>{saving ? "Saving…" : "Save"}</button>
    {/if}
  </div>
</div>

<style>
  :global(html:has(.sheet)) { overflow: hidden; }
  .scrim { position: fixed; inset: 0; z-index: 40; background: rgba(8, 14, 22, 0.55); animation: fade 160ms; }
  /* A phone gives it the whole screen, and it scrolls as one page. */
  .sheet { position: fixed; inset: 0; z-index: 41; overflow-y: auto; overscroll-behavior: contain; background: var(--paper); outline: 0; animation: rise 220ms var(--ease); }
  .bar, .foot { position: sticky; z-index: 6; display: flex; align-items: center; gap: 4px; background: var(--paper); }
  .bar { top: 0; padding: max(6px, env(safe-area-inset-top)) 8px 6px; }
  .count { padding-left: 6px; color: var(--ink-2); font-variant-numeric: lining-nums tabular-nums; }
  .spacer { flex: 1; }
  .stage { height: min(58dvh, 560px); padding: 12px; background: #0b1420; }
  .fields { display: grid; padding: 0 16px 24px; }
  .group { display: grid; gap: 11px; min-width: 0; margin: 0; padding: 20px 0; border: 0; border-bottom: 1px solid var(--rule); }
  .group:last-of-type { border-bottom: 0; }
  .group p { margin: 0; }
  .field { font-weight: 800; }
  .field > :global(*) { font-weight: 500; }
  .foot { bottom: 0; flex-wrap: wrap; gap: 8px; padding: 10px 14px max(10px, env(safe-area-inset-bottom)); border-top: 1px solid var(--rule); }
  .foot .trouble { flex: 1 0 100%; }
  .ask { flex: 1 1 11em; margin: 0; font-weight: 800; font-size: 17px; line-height: 1.25; }
  .ask .aside { display: block; }

  .link { padding: 0; border: 0; background: none; color: var(--ink); font: inherit; font-weight: 700; text-decoration: underline; text-decoration-color: var(--edge); text-underline-offset: 3px; }
  .link:hover { text-decoration-color: currentColor; }
  .google { display: flex; flex-wrap: wrap; gap: 2px 12px; }
  .google b { color: var(--ink); } .google i { font-style: normal; font-size: 11px; margin-left: 1px; vertical-align: 1px; }
  .do { display: flex; flex-wrap: wrap; gap: 8px; min-width: 0; }
  .near { min-width: 0; max-width: 100%; }
  .near span { overflow: hidden; text-overflow: ellipsis; line-height: 1.3; }
  legend { float: left; padding: 0; font-weight: 800; }
  .galleries > :global(*) { clear: both; }
  .gal span { padding-top: 1px; overflow-wrap: anywhere; }
  .chips { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; min-height: 44px; padding: 5px 8px; border: 1px solid var(--edge); border-radius: 3px; background: var(--paper); cursor: text; }
  .chips:focus-within { border-color: var(--ink); box-shadow: inset 0 0 0 1px var(--ink); }
  .tag { display: inline-flex; align-items: center; gap: 6px; min-height: 32px; padding: 0 9px; border: 0; border-radius: 2px; background: var(--paper-2); font-weight: 700; }
  .chipin { flex: 1 1 90px; width: auto; min-height: 32px; padding: 2px 4px; border: 0; background: none; }
  .chipin:focus-visible { box-shadow: none; }
  .offer { display: flex; flex-wrap: wrap; gap: 4px 16px; }
  .offer .link { min-height: 30px; color: var(--ink-2); font-weight: 500; text-decoration: none; }
  .offer .link:hover { color: var(--ink); }
  summary { display: flex; align-items: center; gap: 8px; width: max-content; max-width: 100%; font-weight: 800; cursor: pointer; list-style: none; }
  summary::-webkit-details-marker { display: none; }
  summary :global(svg) { color: var(--ink-2); transition: rotate 160ms; }
  details[open] summary :global(svg) { rotate: 180deg; }
  details { display: block; } details > :global(* + *) { margin-top: 12px; }
  details .pair + .pair { margin-top: 14px; }
  .pair { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; }
  .facts { overflow-wrap: anywhere; }
  .facts code { font: inherit; font-variant-numeric: lining-nums tabular-nums; }

  /* Side by side wherever there is room, a phone on its side included. */
  @media (min-width: 900px), (min-width: 660px) and (max-height: 500px) {
    .sheet { inset: 0; margin: auto; width: min(1080px, 100vw - 40px); height: min(880px, 100dvh - 40px); display: grid; grid-template: "stage bar" auto "stage fields" minmax(0, 1fr) "stage foot" auto / minmax(210px, 42%) minmax(0, 1fr); overflow: hidden; border-radius: 3px; box-shadow: 0 24px 80px rgba(8, 14, 22, 0.5); }
    .bar { grid-area: bar; padding: 10px 12px 4px; }
    .stage { grid-area: stage; height: auto; min-height: 0; padding: 22px; }
    .fields { grid-area: fields; align-content: start; overflow-y: auto; overscroll-behavior: contain; padding: 0 28px 20px; }
    .group:first-child { padding-top: 10px; }
    .foot { grid-area: foot; padding: 12px 28px; }
    .foot > .square:first-child { margin-left: -12px; }
  }
  @media (min-width: 660px) and (max-height: 500px) { .sheet { width: 100vw; height: 100dvh; border-radius: 0; } .stage { padding: 10px; } }
  @keyframes fade { from { opacity: 0; } }
  @keyframes rise { from { opacity: 0; transform: translateY(14px); } }
  @media (prefers-reduced-motion: reduce) { .sheet, .scrim { animation: none; } }
</style>
