<script>
  import { onMount } from "svelte";
  import { SvelteSet } from "svelte/reactivity";
  import { api, galleryUrl, stillUrl } from "./lib/api.js";
  import { TAG_COLOR } from "../src/lib/data.js";
  import { Outbox as OutboxQueue, metaToSend } from "./lib/outbox.js";
  import { exifToIso } from "./lib/exif.js";
  import { around, between, byTime, wallOrder } from "./lib/wall.js";
  import { extractMapsUrl } from "../server/links.js";
  import Icon from "../src/components/Icon.svelte";
  import Mark from "../src/components/Mark.svelte";
  import ShareButton from "../src/components/ShareButton.svelte";
  import Account from "./Account.svelte";
  import AddPhotos from "./AddPhotos.svelte";
  import Arrivals from "./Arrivals.svelte";
  import BulkBar from "./BulkBar.svelte";
  import FirstRun from "./FirstRun.svelte";
  import GalleryList from "./GalleryList.svelte";
  import MomentEditor from "./MomentEditor.svelte";
  import MomentList from "./MomentList.svelte";
  import PlaceSearch from "./PlaceSearch.svelte";
  import SignIn from "./SignIn.svelte";

  let me = $state(null);
  let moments = $state([]);
  let tracks = $state([]);
  let galleries = $state([]);
  let error = $state(null);
  let tab = $state(globalThis.location?.hash === "#galleries" ? "galleries" : "photos");
  let filter = $state("all");          // all | private | untagged | unplaced | <galleryId>
  // Until the library has actually answered, an empty `moments` means "not
  // yet", not "none". Reading it as "none" flashed the first-run screen on
  // every single load.
  let loaded = $state(false);

  // The upload queue lives in IndexedDB and uploads in the background.
  const outbox = new OutboxQueue({ upload: (item, onProgress) => api.uploadOne({ ...item, metaForServer: metaToSend(item) }, onProgress) });
  let queue = $state({ items: [], blocked: false, flushing: false, online: true, ready: false, reading: 0 });
  let online = $state(typeof navigator === "undefined" ? true : navigator.onLine !== false);

  // What this sitting has brought in, until somebody has said where it goes.
  let freshIds = $state([]);
  let already = $state(0);
  let made = $state(null);             // { gallery, isNew }, the last thing they were put in
  const fresh = $derived(freshIds.map((id) => moments.find((m) => m.id === id)).filter(Boolean));

  const suggestions = $derived([...new Set([...Object.keys(TAG_COLOR), ...moments.flatMap((m) => m.tags)])].sort());
  const alone = (m) => m.galleries.length === 0;
  const unplaced = (m) => m.lat === null || m.lng === null;
  const FILTERS = { all: () => true, private: alone, untagged: (m) => m.tags.length === 0, unplaced };
  const count = $derived({ private: moments.filter(alone).length, untagged: moments.filter(FILTERS.untagged).length, unplaced: moments.filter(unplaced).length });
  const currentGallery = $derived(galleries.find((g) => g.id === filter) ?? null);
  const shown = $derived(moments.filter(FILTERS[filter] ?? ((m) => m.galleries.includes(filter))));
  // Worth a mark on the photo only when it is the exception.
  const markAlone = $derived(filter !== "private" && count.private > 0 && count.private * 2 <= moments.length);
  const narrowTo = (f) => { exitSelect(); filter = filter === f ? "all" : f; };
  // The page has one signpost. While a new set of photos is being seen off, or
  // there is no gallery yet, that is where it points, and adding more is an
  // ordinary button.
  const guided = $derived(fresh.length > 0 || !!made || already > 0 || queue.items.length > 0 || queue.reading > 0 || (loaded && !galleries.length));

  // ---- the open photo -------------------------------------------------------
  let editingId = $state(null);
  let editingFrom = $state("wall");    // wall | fresh: whose neighbours it steps through
  let pendingEditId = $state(null);
  const editing = $derived(moments.find((m) => m.id === editingId) ?? null);
  const pendingItem = $derived(queue.items.find((i) => i.id === pendingEditId) ?? null);
  let pendingUrl = $state(null);
  // Depends only on pendingItem; the URL it creates is revoked by the cleanup.
  $effect(() => {
    const blob = pendingItem?.thumb ?? pendingItem?.file ?? null;
    const url = blob && typeof URL.createObjectURL === "function" ? URL.createObjectURL(blob) : null;
    pendingUrl = url;
    return () => { if (url) URL.revokeObjectURL(url); };
  });
  // A queued photo dressed as a moment so the same editor works on it.
  const pendingMoment = $derived(pendingItem && {
    id: pendingItem.id, pending: true, filename: pendingItem.name,
    t: pendingItem.meta.t ?? exifToIso(pendingItem.exif, pendingItem.createdAt), tz: pendingItem.meta.timeEdited ? "manual" : pendingItem.exif?.offset ? "exif" : "unknown",
    lat: pendingItem.meta.lat ?? null, lng: pendingItem.meta.lng ?? null, mapsUrl: pendingItem.meta.mapsUrl ?? null, placeId: pendingItem.meta.placeId ?? null,
    place: pendingItem.meta.place ?? "", caption: pendingItem.meta.caption ?? "", captions: pendingItem.meta.captions ?? [], tags: pendingItem.meta.tags ?? [], galleries: pendingItem.meta.galleries ?? [],
    locEdited: pendingItem.meta.locEdited, timeEdited: pendingItem.meta.timeEdited,
    media: { src: pendingUrl ?? "", type: (pendingItem.type ?? "").startsWith("video/") ? "video" : "photo", w: 0, h: 0 },
  });
  // Previous and next go the way the eye does along the wall.
  const steps = $derived.by(() => {
    if (!editing) return null;
    const lane = editingFrom === "fresh" ? fresh : wallOrder(shown);
    const i = lane.findIndex((m) => m.id === editing.id);
    return i < 0 ? null : { prev: lane[i - 1]?.id ?? null, next: lane[i + 1]?.id ?? null, at: i + 1, of: lane.length };
  });
  $effect(() => {
    if (!steps || typeof Image === "undefined") return;
    for (const id of [steps.next, steps.prev]) { const m = moments.find((x) => x.id === id); if (m) new Image().src = stillUrl(m.media); }
  });
  // Whose place it could borrow, on its way up or here already.
  const neighbours = $derived(editing || pendingMoment ? around(moments, editing ?? pendingMoment) : { prev: null, next: null });
  const closeSheet = () => { editingId = pendingEditId = null; };
  // A phone's back gesture closes the photo, not the app. The editor can refuse
  // once: it has unsaved words in it, and asks.
  let sheet = $state(null);
  const sheetOpen = $derived(!!editing || !!pendingMoment);
  $effect(() => {
    if (!sheetOpen) return;
    const mark = { itinerisSheet: true };
    history.pushState(mark, "");
    const pop = () => { if (!history.state?.itinerisSheet && sheet?.leave() === false) history.pushState(mark, ""); };
    window.addEventListener("popstate", pop);
    return () => { window.removeEventListener("popstate", pop); if (history.state?.itinerisSheet) history.back(); };
  });

  // ---- choosing several -----------------------------------------------------
  let selectMode = $state(false);
  const selection = new SvelteSet();
  let anchor = null;
  const chosen = $derived(moments.filter((m) => selection.has(m.id)).sort(byTime));
  function exitSelect() { selectMode = false; selection.clear(); anchor = null; }
  function pick(id, range = false) {
    selectMode = true;
    if (range && anchor) for (const x of between(wallOrder(shown), anchor, id)) selection.add(x);
    else if (selection.has(id)) selection.delete(id); else selection.add(id);
    anchor = id;
  }
  function pickDay(ids) { const all = ids.every((x) => selection.has(x)); for (const x of ids) { if (all) selection.delete(x); else selection.add(x); } }
  // Leaving the current context ends selection mode: a stale selection under a
  // different filter or tab is how the wrong photos get bulk-edited.
  function switchTab(t) { exitSelect(); tab = t; history.replaceState(history.state, "", `${location.pathname}${location.search}${t === "galleries" ? "#galleries" : ""}`); globalThis.scrollTo?.(0, 0); }
  function showGallery(id) { switchTab("photos"); filter = id; }

  // ---- places ---------------------------------------------------------------
  const placesEnabled = $derived(!!me?.places?.configured);
  // Every place already in the journal, newest first: pick one and the new
  // photos share its pin. Keyed like the viewer keys pins (Google place, else name).
  const known = $derived.by(() => {
    const byKey = new Map();
    for (const m of [...moments].sort((a, b) => byTime(b, a))) {
      if (unplaced(m)) continue;
      const name = (m.place ?? "").trim() || m.google?.name || "";
      if (!name && !m.google?.placeId) continue;
      const key = m.google?.placeId ? `g:${m.google.placeId}` : name.toLowerCase();
      const k = byKey.get(key);
      if (k) { k.count++; continue; }
      byKey.set(key, { key, name, lat: m.lat, lng: m.lng, placeId: m.google?.placeId ?? m.placeId ?? null, mapsUrl: m.google?.mapsUri ?? m.mapsUrl ?? null, google: m.google?.placeId ? m.google : null, count: 1 });
    }
    return [...byKey.values()];
  });
  // The place the next photos are pinned to: picked from your places or a
  // Google search, or shared in (Google Maps -> Share -> itineris, a pasted
  // link). A selection can be moved onto it too.
  let shared = $state(null);   // null | { status: "resolving"|"ready"|"error", url?, name?, lat?, lng?, mapsUrl?, placeId?, google?, error? }
  let pinning = $state(false);
  function pinPlace(p) { pinning = false; shared = { status: "ready", name: p.name ?? "", lat: p.lat, lng: p.lng, mapsUrl: p.mapsUrl ?? null, placeId: p.placeId ?? null, google: p.google ?? null }; }
  async function takeShared(url) {
    shared = { status: "resolving", url };
    try {
      const r = await api.resolveLink(url);
      if (!Number.isFinite(r.lat)) throw new Error(r.name ? `“${r.name}” came without coordinates — search its name in the editor instead` : "That link has no place in it");
      shared = { status: "ready", url, name: r.name ?? "", lat: r.lat, lng: r.lng, mapsUrl: r.mapsUrl ?? url, placeId: null, google: null };
    } catch (e) { shared = { status: "error", url, error: e.message }; }
  }
  function takeSharedFromUrl(search = location.search) {
    const p = new URLSearchParams(search);
    const link = extractMapsUrl([p.get("url"), p.get("text"), p.get("title")].filter(Boolean).join(" "));
    if (!link) return false;
    history.replaceState(null, "", location.pathname + location.hash);
    takeShared(link);
    return true;
  }
  // One spot for all of these, wherever they have got to. A name somebody has
  // already written stays.
  async function placeThese({ items = [], moments: ms = [] }, p) {
    const spot = { lat: p.lat, lng: p.lng, mapsUrl: p.mapsUrl ?? null, placeId: p.placeId ?? null };
    for (const it of items) await outbox.updateMeta(it.id, { ...spot, locEdited: true, ...(p.name && !it.meta?.place ? { place: p.name } : {}) });
    const named = ms.filter((m) => m.place?.trim()).map((m) => m.id), bare = ms.filter((m) => !m.place?.trim()).map((m) => m.id);
    if (bare.length) await api.bulk(bare, { ...spot, ...(p.name ? { place: p.name } : {}) });
    if (named.length) await api.bulk(named, spot);
    if (ms.length) await refresh();
  }
  async function placeSelectionAtShared() {
    if (shared?.status !== "ready" || !selection.size) return;
    try {
      await api.bulk([...selection], { lat: shared.lat, lng: shared.lng, ...(shared.name ? { place: shared.name } : {}), mapsUrl: shared.mapsUrl, ...(shared.placeId ? { placeId: shared.placeId } : {}) });
      await refresh(); exitSelect();
    } catch (e) { error = e.message; }
  }

  // ---- photos arriving ------------------------------------------------------
  async function add(files) {
    error = null;
    if (tab !== "photos") switchTab("photos");
    if (made) seenOff();   // the last batch has gone; this is the next one
    try { await outbox.add(files, { galleries: currentGallery ? [currentGallery.id] : [], location: shared?.status === "ready" ? shared : null }); }
    catch (e) { error = e.message; }
  }
  function arrived(res, item, late) {
    const into = [...(item.meta?.galleries ?? [])];
    const now = (res?.created ?? []).map((m) => ({ ...m, tags: m.tags ?? [], galleries: m.galleries ?? into, views: 0 }));
    const ids = now.map((m) => m.id);
    moments = [...moments.filter((m) => !ids.includes(m.id)), ...now].sort(byTime);
    freshIds = [...freshIds, ...ids];
    already += res?.duplicates?.length ?? 0;
    if (late) for (const id of ids) catchUp(id, item);
    readSoon();
  }
  // Placed or named while it was on its way up: the server has the older words.
  async function catchUp(id, item) {
    const { galleries: into = [], ...rest } = metaToSend(item);
    try {
      if (Object.keys(rest).length) await api.patch(id, rest);
      for (const g of into) await api.patchGallery(g, { add: [id] });
      readSoon();
    } catch (e) { error = e.message; }
  }
  // One read of the library for a run of photos, not one each.
  let reading;
  function readSoon() { clearTimeout(reading); reading = setTimeout(refresh, 700); }

  // Into a gallery: what is up already, and what is still on its way.
  async function bring(gallery, isNew) {
    for (const it of queue.items) await outbox.updateMeta(it.id, { galleries: [...new Set([...(it.meta?.galleries ?? []), gallery.id])] });
    made = { gallery, isNew };
    await refresh();
  }
  async function intoGallery(g) {
    try { const ids = fresh.filter(alone).map((m) => m.id); await bring(ids.length ? await api.patchGallery(g.id, { add: ids }) : g, false); }
    catch (e) { error = e.message; }
  }
  function seenOff() { freshIds = []; already = 0; made = null; }

  // ---- the library ----------------------------------------------------------
  let fromCache = $state(false);
  async function refresh() {
    try {
      const { body: lib, fromCache: cached } = await api.libraryWithMeta();
      moments = lib.moments; tracks = lib.tracks; galleries = lib.galleries;
      fromCache = cached;
      error = null;
      if (made) made = { ...made, gallery: galleries.find((g) => g.id === made.gallery.id) ?? made.gallery };
    } catch (e) { error = e.message; }
    finally { loaded = true; }
  }
  async function signOut() {
    try { await api.signOut(); } catch { /* the cookie is gone either way */ }
    location.assign("/creator/");
  }
  async function start() {
    // `me` answers signed out too, so the app can offer a sign-in instead of
    // an error. Nothing else is fetched until there is somebody to fetch for.
    error = null;
    try { me = await api.me(); if (me.signedIn) await refresh(); }
    catch (e) { error = e.message; }
  }
  onMount(() => {
    start();
    takeSharedFromUrl();
    const unsub = outbox.subscribe((snap) => { queue = snap; });
    outbox.onUploaded = arrived;
    outbox.start();
    const up = () => { online = true; if (fromCache) refresh(); }, down = () => (online = false);
    const key = (e) => { if (e.key === "Escape" && !e.defaultPrevented && selectMode && !sheetOpen) exitSelect(); };
    window.addEventListener("online", up); window.addEventListener("offline", down); window.addEventListener("keydown", key);
    return () => { unsub(); clearTimeout(reading); window.removeEventListener("online", up); window.removeEventListener("offline", down); window.removeEventListener("keydown", key); };
  });

  function onSaved(m) { moments = moments.map((x) => (x.id === m.id ? { ...m, views: x.views } : x)).sort(byTime); readSoon(); }
  function onDeleted(id) { closeSheet(); moments = moments.filter((x) => x.id !== id); selection.delete(id); readSoon(); }
</script>

{#snippet adder(look, label)}
  <AddPhotos {look} {label} into={currentGallery ? `“${currentGallery.title}”` : ""} onFiles={add} onNothing={() => (error = "Those are not photos or videos.")} />
{/snippet}

{#if !me}
  {#if error}<p class="boot"><span class="trouble" role="alert">{error}</span><button class="btn" onclick={start}>Try again</button></p>
  {:else}<p class="boot late"><Mark size={64} walking /><span class="sr" role="status">Loading…</span></p>{/if}
{:else if !me.signedIn}
  <SignIn {me} />
{:else}
<div class="app" class:selecting={selectMode} inert={sheetOpen}>
  <header>
    <div class="in">
      <!-- It walks while photos are on their way. -->
      <Mark size={34} walking={queue.flushing && queue.items.length > 0} />
      <nav class="tabs" aria-label="Sections">
        <button aria-current={tab === "photos" ? "page" : null} onclick={() => switchTab("photos")}>Photos{#if moments.length}<span class="n">{moments.length}</span>{/if}</button>
        <button aria-current={tab === "galleries" ? "page" : null} onclick={() => switchTab("galleries")}>Galleries{#if galleries.length}<span class="n">{galleries.length}</span>{/if}</button>
      </nav>
      <Account {me} home={!!me.owner && galleries.some((g) => g.home)} onSignOut={signOut} />
    </div>
    {#if !online || fromCache}<p class="state" role="status">{online ? "Saved copy: the server is not answering." : "Offline. This is the copy saved on this device."}</p>{/if}
  </header>

  <main>
    {#if error}<p class="trouble" role="alert">{error}</p>{/if}
    {#if me.places?.lastError}<p class="trouble" role="alert">Google Places lookups are failing (ratings on the map): {me.places.lastError}</p>{/if}
    <!-- A gallery that asked for the walk and got no distances should say why,
         here, rather than leaving somebody to wonder whether they ticked it. -->
    {#if me.walks?.lastError}<p class="trouble" role="alert">Walking routes are failing, so the walk between places will draw straight and carry no distances: {me.walks.lastError}</p>{/if}

    {#if tab === "galleries"}
      {@render adder("", "")}
      {#if loaded}<GalleryList {galleries} {tracks} {moments} owner={!!me.owner} onChange={refresh} onShow={showGallery} />{/if}
    {:else if loaded}
      {#if shared || pinning}
        <section class="shared" role="status" aria-live="polite">
          <Icon name="pin" size={22} />
          <div class="what">
            {#if pinning}
              <p><strong>Pin the next photos to a place</strong></p>
              <PlaceSearch compact {known} {placesEnabled} onPick={pinPlace} />
            {:else if shared.status === "resolving"}<p>Reading the Google Maps link…</p>
            {:else if shared.status === "error"}<p class="trouble">{shared.error}</p>
            {:else}
              <p><strong>{shared.name || "Place from Google Maps"}</strong>{#if Number.isFinite(shared.google?.rating)}<span class="rate">{shared.google.rating.toFixed(1)}<i aria-hidden="true">★</i></span>{/if}</p>
              <p class="aside">Photos you add now land here.{#if shared.mapsUrl}{" "}<a href={shared.mapsUrl} target="_blank" rel="noopener">See it on Google Maps</a>{/if}</p>
              {#if selectMode && selection.size}<button class="btn small" onclick={placeSelectionAtShared}>Place {selection.size} selected here</button>{/if}
            {/if}
          </div>
          <button class="btn square quiet" onclick={() => { shared = null; pinning = false; }} aria-label="Dismiss place"><Icon name="close" /></button>
        </section>
      {/if}

      {#if !moments.length && !queue.items.length && !queue.reading}
        <!-- An empty LIBRARY is an invitation. (An empty filter, further down,
             is somebody's question that came back blank.) -->
        <FirstRun>{@render adder("sign", shared?.status === "ready" ? `Add photos at “${shared.name || "this place"}”` : "Choose photos")}</FirstRun>
      {:else}
        <div class="tools">
          {#if moments.length}
            <!-- What is showing is the page's title, and pressing it changes it. -->
            <label class="filter"><span class="sr">Show</span>
              <select bind:value={filter} onchange={exitSelect} aria-label="Filter photos">
                <option value="all">All photos</option>
                {#if count.private && count.private < moments.length}<option value="private">Only you can see ({count.private})</option>{/if}
                {#if count.untagged && count.untagged < moments.length}<option value="untagged">Untagged ({count.untagged})</option>{/if}
                {#if count.unplaced && count.unplaced < moments.length}<option value="unplaced">Not on the map ({count.unplaced})</option>{/if}
                {#each galleries as g (g.id)}<option value={g.id}>{g.title} ({g.count})</option>{/each}
              </select>
            </label>
            {#if currentGallery}<ShareButton title={currentGallery.title} url={galleryUrl(currentGallery)} />{/if}
          {/if}
          <div class="acts">
            {#if shown.length}
              <!-- The bar at the foot has a Done of its own, and it stays in
                   reach. This one keeps its room, so nothing moves under a
                   hand that is choosing. -->
              <button class="btn" aria-pressed={selectMode} style:visibility={selectMode && selection.size ? "hidden" : null} onclick={() => (selectMode ? exitSelect() : (selectMode = true))}>{selectMode ? "Done" : "Select"}</button>
            {/if}
            <!-- Choosing photos is one job and adding them is another. -->
            {#if !selectMode}
            {#if !shared && !pinning}<button class="btn square" onclick={() => (pinning = true)} aria-label="Pin the next photos to a place" title="Pin the next photos to a place"><Icon name="pin" /></button>{/if}
            <div class="adder" class:float={!guided}>
              {@render adder(guided ? "btn" : "sign", shared?.status === "ready" ? `Add photos at “${shared.name || "this place"}”` : currentGallery ? "Add photos to it" : "Add photos")}
            </div>
            {/if}
          </div>
        </div>
        {#if (count.unplaced && count.unplaced < moments.length && !currentGallery) || filter === "unplaced" || filter === "untagged"}
          <div class="chips">
            {#if count.unplaced}<button class="chip" aria-pressed={filter === "unplaced"} onclick={() => narrowTo("unplaced")}>{count.unplaced} not on the map</button>{/if}
            {#if count.untagged && count.untagged < moments.length}<button class="chip" aria-pressed={filter === "untagged"} onclick={() => narrowTo("untagged")}>{count.untagged} untagged</button>{/if}
          </div>
        {/if}

        <Arrivals {outbox} {queue} {fresh} waiting={galleries.length ? [] : moments} {already} {galleries} {made} {known} {placesEnabled}
          onEdit={(id) => (pendingEditId = id)} onOpen={(id) => { editingFrom = "fresh"; editingId = id; }}
          onPlace={placeThese} onMade={(g) => bring(g, true)} onInto={intoGallery} onDone={seenOff} />

        {#if shown.length}
          <MomentList moments={shown} selectedId={editingId} {selectMode} {selection} alone={markAlone}
            onOpen={(id) => { editingFrom = "wall"; editingId = id; }} onPick={pick} onPickDay={pickDay} />
        {:else if moments.length}
          <p class="nothing">{filter === "unplaced" ? "Every photo is on the map." : filter === "untagged" ? "Every photo has a tag." : currentGallery ? "Nothing in this gallery yet." : "Nothing here."} <button class="link" onclick={() => { exitSelect(); filter = "all"; }}>Show all {moments.length} photos</button></p>
        {/if}
      {/if}
    {/if}
  </main>

  {#if selectMode && selection.size}
    <BulkBar {chosen} neighbours={chosen.length ? around(moments, chosen[0]) : {}} {galleries} {suggestions} {known} {placesEnabled} onChange={refresh} onExit={exitSelect} />
  {/if}
</div>

{#if editing}
  {#key editing.id}
    <MomentEditor bind:this={sheet} moment={editing} {galleries} {suggestions} {neighbours} {steps} {known} {placesEnabled} {onSaved} {onDeleted} onStep={(id) => (editingId = id)} onClose={closeSheet} />
  {/key}
{:else if pendingMoment}
  {#key pendingMoment.id}
    <MomentEditor bind:this={sheet} moment={pendingMoment} pending {galleries} {suggestions} {neighbours} {known} {placesEnabled}
      onSaveLocal={async (meta) => { await outbox.updateMeta(pendingMoment.id, meta); closeSheet(); }}
      onDeleted={async (id) => { await outbox.remove(id); closeSheet(); }}
      onClose={closeSheet} />
  {/key}
{/if}
{/if}

<style>
  .app { --page: 1240px; --side: clamp(14px, 4vw, 48px); min-height: 100dvh; }
  .boot { display: grid; place-content: center; justify-items: center; gap: 14px; min-height: 100dvh; margin: 0; padding: 20px; text-align: center; }
  /* Nothing, if it is quick. */
  .late { animation: late 200ms 450ms both; }
  @keyframes late { from { opacity: 0; } }

  header { position: sticky; top: 0; z-index: 10; padding-top: env(safe-area-inset-top); background: var(--paper); border-bottom: 1px solid var(--rule); }
  .in { display: flex; align-items: stretch; gap: 14px; max-width: var(--page); min-height: 56px; margin: 0 auto; padding: 0 var(--side); }
  .in > :global(*) { align-self: center; }
  .tabs { display: flex; flex: 1; gap: 4px; align-self: stretch; }
  .tabs button { position: relative; padding: 0 10px; border: 0; background: none; color: var(--ink-2); font-size: 18px; font-weight: 700; white-space: nowrap; }
  .tabs button:hover { color: var(--ink); }
  .tabs [aria-current] { color: var(--ink); font-weight: 800; }
  .tabs [aria-current]::after { content: ""; position: absolute; left: 10px; right: 10px; bottom: -1px; height: 3px; background: var(--ink); }
  .n { margin-left: 6px; color: var(--ink-2); font-weight: 500; font-size: 16px; font-variant-numeric: lining-nums tabular-nums; }
  .state { margin: 0; padding: 7px var(--side); border-top: 1px solid var(--rule); background: var(--paper-2); font-size: 16px; font-weight: 700; text-align: center; }

  main { max-width: var(--page); margin: 0 auto; padding: 0 var(--side) 110px; }
  main > .trouble { padding-top: 16px; }
  /* Room to scroll the last row out from under the bar. */
  .selecting main { padding-bottom: 200px; }

  .tools { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px; padding-top: 24px; }
  .filter { position: relative; min-width: 0; flex: 0 1 auto; }
  .filter select { width: auto; max-width: 100%; min-height: 48px; padding: 0 34px 0 0; border: 0; border-radius: 0; background-color: transparent; background-position: right 4px center; background-size: 22px; font-size: 34px; font-weight: 800; line-height: 1.15; letter-spacing: -0.005em; field-sizing: content; cursor: pointer; }
  .filter select:focus-visible { box-shadow: 0 2px 0 var(--ink); }
  .filter option { font-size: 17px; font-weight: 500; }
  .acts { display: flex; align-items: center; gap: 8px; }
  .acts { margin-left: auto; }
  .chips { display: flex; flex-wrap: wrap; gap: 6px; padding-top: 12px; }
  @media (max-width: 640px) {
    .tools { flex-wrap: nowrap; }
    .filter { flex: 1; }
    .filter select { font-size: 28px; }
    /* Under the thumb, over the photos. */
    .adder.float { position: fixed; right: 14px; bottom: max(16px, env(safe-area-inset-bottom)); z-index: 9; filter: drop-shadow(0 4px 12px rgba(18, 36, 56, 0.28)); }
    .adder.float :global(.sign) { min-height: 52px; font-size: 19px; }
  }

  .shared { display: flex; align-items: flex-start; gap: 12px; margin-top: 18px; padding: 14px 8px 16px 16px; border-radius: 3px; background: var(--paper-2); }
  .what { flex: 1; display: grid; gap: 6px; min-width: 0; max-width: 520px; }
  .shared > .btn { margin: -6px 0 0 auto; }
  .shared p { margin: 0; }
  .what .btn { justify-self: start; }
  .shared strong { font-size: 19px; font-weight: 800; overflow-wrap: anywhere; }
  .rate { margin-left: 8px; font-weight: 700; } .rate i { font-style: normal; font-size: 11px; margin-left: 2px; }

  .nothing { margin: 60px 0; font-size: 19px; text-align: center; }
  .link { padding: 0; border: 0; background: none; font: inherit; font-weight: 700; text-decoration: underline; text-decoration-color: var(--edge); text-underline-offset: 3px; }
  @media (prefers-reduced-motion: reduce) { .late { animation-duration: 1ms; } }
</style>
