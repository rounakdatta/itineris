<script>
  import { onMount } from "svelte";
  import { SvelteSet } from "svelte/reactivity";
  import { api, galleryUrl, stillUrl } from "./lib/api.js";
  import { TAG_COLOR } from "../src/lib/data.js";
  import { Outbox as OutboxQueue, metaToSend } from "./lib/outbox.js";
  import { Edits } from "./lib/edits.js";
  import { over, some } from "./lib/said.js";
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
  let library = $state.raw([]);        // the photos, as the server last told it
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

  // What is said about a photo counts at once, here. The server hears of it as
  // soon as it can.
  const edits = new Edits({ api });
  let unsaid = $state.raw(edits.snapshot());
  const moments = $derived(some(unsaid.said) ? library.map((m) => over(m, unsaid.said[m.id])).sort(byTime) : library);

  // What this sitting has brought in, until somebody has said where it goes.
  let freshIds = $state([]);
  let already = $state(0);
  let made = $state(null);             // { gallery, isNew }, the last thing they were put in
  const fresh = $derived(freshIds.map((id) => moments.find((m) => m.id === id)).filter(Boolean));

  const suggestions = $derived([...new Set([...Object.keys(TAG_COLOR), ...moments.flatMap((m) => m.tags)])].sort());
  const alone = (m) => m.galleries.length === 0;
  const unplaced = (m) => !Number.isFinite(m.lat) || !Number.isFinite(m.lng);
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
  // It is one sheet from opening to closing (`key`), whatever becomes of the
  // photo under it: landing gives it another id, and a read of the library may
  // not have it yet. Either used to take the sheet away, with the words in it.
  let opened = $state.raw(null);       // { key, id, from: "wall" | "new", seen }
  let openings = 0;
  // One that has not gone up yet, dressed as one that has.
  const dress = (it) => ({
    ...it.meta, id: it.id, pending: true, filename: it.name, blob: it.thumb,
    t: it.meta.t ?? exifToIso(it.exif, it.createdAt), tz: it.meta.timeEdited ? "manual" : it.exif?.offset ? "exif" : "unknown",
    media: { src: "", type: (it.type ?? "").startsWith("video/") ? "video" : "photo", w: 0, h: 0 },
  });
  const waiting = (id) => queue.items.find((i) => i.id === id);
  const find = (id) => moments.find((m) => m.id === id) ?? (waiting(id) ? dress(waiting(id)) : null);
  const subject = $derived(opened && (find(opened.id) ?? opened.seen));
  const open = (id, from) => { opened = { key: ++openings, id, from, seen: find(id) }; };
  const closeSheet = () => { opened = null; };
  // Still on its way up or here already, it is said the same way.
  function keep(id, said) {
    if (waiting(id)) outbox.say((it) => it.id === id && said).catch((e) => (error = e.message));
    else edits.say(id, said);
  }
  async function drop(id) {
    if (waiting(id)) await outbox.remove(id);
    else {
      await api.remove(id);
      since.set(id, asked); library = library.filter((m) => m.id !== id);
      selection.delete(id); edits.forget(id); readSoon();
    }
    if (opened?.id === id) closeSheet();
  }
  // Previous and next go the way the eye does: along the wall, or along what has
  // just been added, whether or not it has gone up yet.
  const steps = $derived.by(() => {
    if (!opened) return null;
    const lane = (opened.from === "new" ? [...fresh, ...queue.items] : wallOrder(shown)).map((m) => m.id);
    const i = lane.indexOf(opened.id);
    return i < 0 ? null : { prev: lane[i - 1] ?? null, next: lane[i + 1] ?? null, at: i + 1, of: lane.length };
  });
  const beside = $derived([steps?.next, steps?.prev].map((id) => moments.find((m) => m.id === id)).filter(Boolean).map((m) => stillUrl(m.media)).join(" "));
  $effect(() => { if (beside && typeof Image !== "undefined") for (const url of beside.split(" ")) new Image().src = url; });
  // Whose place it could borrow, on its way up or here already.
  const neighbours = $derived(subject ? around(moments, subject) : { prev: null, next: null });
  // A phone's back gesture closes the photo, not the app. The editor can refuse
  // once: it has unsaved words in it, and asks.
  let sheet = $state(null);
  const sheetOpen = $derived(!!subject);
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
  async function placeThese(ms, p) {
    const spot = { lat: p.lat, lng: p.lng, mapsUrl: p.mapsUrl ?? null, placeId: p.placeId ?? null };
    await edits.settle(ms.map((m) => m.id));
    await outbox.say(({ meta }) => unplaced(meta) && { spot, ...(p.name && !meta.place ? { place: p.name } : {}) });
    const named = ms.filter((m) => m.place?.trim()).map((m) => m.id), bare = ms.filter((m) => !m.place?.trim()).map((m) => m.id);
    if (bare.length) await api.bulk(bare, { ...spot, ...(p.name ? { place: p.name } : {}) });
    if (named.length) await api.bulk(named, spot);
    if (ms.length) await refresh();
  }
  async function placeSelectionAtShared() {
    if (shared?.status !== "ready" || !selection.size) return;
    try {
      await edits.settle([...selection]);
      await api.bulk([...selection], { lat: shared.lat, lng: shared.lng, ...(shared.name ? { place: shared.name } : {}), mapsUrl: shared.mapsUrl, ...(shared.placeId ? { placeId: shared.placeId } : {}) });
      await refresh(); exitSelect();
    } catch (e) { error = e.message; }
  }

  // ---- photos arriving ------------------------------------------------------
  async function add(files) {
    error = null;
    if (tab !== "photos") switchTab("photos");
    // Added from halfway down the wall, they turned up where nobody was looking.
    globalThis.scrollTo?.(0, 0);
    if (made) seenOff();   // the last batch has gone; this is the next one
    try { await outbox.add(files, { galleries: currentGallery ? [currentGallery.id] : [], location: shared?.status === "ready" ? shared : null }); }
    catch (e) { error = e.message; }
  }
  function arrived(res, item, unheard) {
    if (takenBack.has(item.id)) { refresh(); return; }
    // One that got there on an earlier try, unheard, is as new as any.
    const here = res.duplicates ?? [], mine = here.filter((m) => m.uploadId === item.id);
    const landed = [...(res.created ?? []), ...mine], id = landed[0]?.id ?? here[0].id;
    for (const m of landed) since.set(m.id, asked);
    const seen = subject;
    library = [...library.filter((m) => !landed.some((x) => x.id === m.id)), ...landed.map((m) => ({ ...m, tags: m.tags ?? [], galleries: item.meta.galleries ?? [], views: 0 }))].sort(byTime);
    // Deleted and added again, it is the same photo with the same id.
    freshIds = [...new Set([...freshIds, ...landed.map((m) => m.id)])];
    already += here.length - mine.length;
    if (some(unheard)) edits.say(id, unheard);
    if (opened?.id === item.id) opened = { ...opened, id, seen };
    readSoon();
  }
  // One read of the library for a run of photos, not one each.
  let reading;
  function readSoon() { clearTimeout(reading); reading = setTimeout(refresh, 700); }

  // Into a gallery: what was up already is in it. The rest are told where they
  // are going, and so is what landed while the gallery was being made.
  function bring(gallery, isNew) {
    const into = { [gallery.id]: true };
    outbox.say(({ meta }) => !meta.galleries?.length && { into }).catch((e) => (error = e.message));
    for (const m of fresh.filter(alone)) if (!gallery.momentIds?.includes(m.id)) edits.say(m.id, { into });
    made = { gallery, isNew };
    return refresh();
  }
  async function intoGallery(g) {
    const ids = fresh.filter(alone).map((m) => m.id);
    try { await edits.settle(ids); await bring(ids.length ? await api.patchGallery(g.id, { add: ids }) : g, false); }
    catch (e) { error = e.message; }
  }
  function seenOff() { freshIds = []; already = 0; made = null; }

  // ---- the library ----------------------------------------------------------
  let fromCache = $state(false);
  let unread = $state.raw(null);       // what went wrong with the last read of it
  // Reads are numbered. An older answer never replaces a newer one, and what has
  // landed, been saved or been deleted since one was asked for (`since`) is newer
  // than its answer.
  let asked = 0, had = 0;
  const since = new Map();             // photo id -> the last read asked for before it changed
  // Taken out of the queue. It may have been halfway up, or there already, with
  // the answer lost: whatever turns up under one of these names is taken down.
  const takenBack = new Set();
  async function refresh() {
    const n = ++asked;
    try {
      const { body: lib, fromCache: cached } = await api.libraryWithMeta();
      if (n < had) return;
      fromCache = cached; unread = null;
      // The copy on this device is for opening the page with. What is on the
      // page by now is never older than that.
      if (cached && had) return;
      had = n;
      const newer = (m) => since.get(m.id) >= n, unwanted = lib.moments.filter((m) => takenBack.has(m.uploadId));
      library = [...lib.moments.filter((m) => !newer(m) && !unwanted.includes(m)), ...library.filter(newer)].sort(byTime);
      for (const { id, uploadId } of unwanted) { takenBack.delete(uploadId); drop(id).catch((e) => { takenBack.add(uploadId); error = e.message; }); }
      for (const [id, at] of since) if (at < n) since.delete(id);
      tracks = lib.tracks; galleries = lib.galleries;
      if (made) made = { ...made, gallery: galleries.find((g) => g.id === made.gallery.id) ?? made.gallery };
    } catch (e) { unread = e; }
    finally { loaded = true; }
  }
  // The server has it, and what it answered is newer than any read on its way.
  function heard(id, part, m) {
    since.set(id, asked);
    library = library.map((x) => (x.id !== id ? x : m ? { ...m, galleries: x.galleries, views: x.views } : over(x, part))).sort(byTime);
    readSoon();
  }
  async function signOut() {
    try { await api.signOut(); } catch { /* the cookie is gone either way */ }
    location.assign("/creator/");
  }
  let stopEdits;
  async function start() {
    // `me` answers signed out too, so the app can offer a sign-in instead of
    // an error. Nothing else is fetched until there is somebody to fetch for.
    error = null;
    try { me = await api.me(); } catch (e) { error = e.message; return; }
    if (!me.signedIn) return;
    // Neither queue moves before it is known whose page this is.
    stopEdits = edits.start(me.email);
    outbox.start(me.email);
    await refresh();
    // Not sooner: an answer about a photo that is not on the page yet is lost,
    // and the photo with it until the next read.
    edits.flush();
  }
  onMount(() => {
    start();
    takeSharedFromUrl();
    const unsub = outbox.subscribe((snap) => { queue = snap; });
    edits.subscribe((snap) => { unsaid = snap; });
    edits.onHeard = heard;
    outbox.onUploaded = arrived;
    outbox.onRemoved = (it) => { takenBack.add(it.id); readSoon(); };
    const up = () => { online = true; if (fromCache || unread) refresh(); }, down = () => (online = false);
    const key = (e) => { if (e.key === "Escape" && !e.defaultPrevented && selectMode && !sheetOpen) exitSelect(); };
    window.addEventListener("online", up); window.addEventListener("offline", down); window.addEventListener("keydown", key);
    return () => { unsub(); outbox.stop(); stopEdits?.(); clearTimeout(reading); window.removeEventListener("online", up); window.removeEventListener("offline", down); window.removeEventListener("keydown", key); };
  });

  // The line under the tabs is where the page speaks, wherever down the wall
  // somebody is: one thing at a time, the most pressing first.
  const signIn = { label: "Sign in", act: () => location.reload() };
  const word = $derived.by(() => {
    const kept = some(unsaid.said) && (unsaid.unkept ? "What you changed is on this page only, so keep it open." : "What you changed is kept on this device.");
    if (error) return { ill: true, text: error, label: "Dismiss", act: () => (error = null) };
    if (unsaid.refused) return { ill: true, text: `What you changed could not be saved: ${unsaid.refused.why}`, label: "Discard it", act: () => edits.forget(unsaid.refused.id) };
    if (kept && unsaid.blocked) return { text: `Signed out. ${kept}`, ...signIn };
    if (!online) return { text: `Offline. ${kept || "This is the copy saved on this device."}` };
    if (kept && unsaid.failing) return { text: `The server is not answering. ${kept}`, label: "Try again", act: () => { edits.retryNow(); outbox.retryNow(); } };
    if (unread) return { ill: true, text: unread.message, ...(unread.status === 401 ? signIn : { label: "Try again", act: refresh }) };
    if (fromCache) return { text: "Saved copy: the server is not answering.", label: "Try again", act: refresh };
    return null;
  });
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
    {#if word}
      <div class="state" class:ill={word.ill}><p role={word.ill ? "alert" : "status"}>{word.text}</p>{#if word.label}<button class="link" onclick={word.act}>{word.label}</button>{/if}</div>
    {/if}
  </header>

  <main>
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

      {#if !moments.length && !queue.items.length && !queue.reading && !unread}
        <!-- An empty LIBRARY is an invitation. (An empty filter, further down,
             is somebody's question that came back blank, and one that could not
             be read is not empty.) -->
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
          onOpen={(id) => open(id, "new")}
          onPlace={placeThese} onMade={(g) => bring(g, true)} onInto={intoGallery} onDone={seenOff} />

        {#if shown.length}
          <MomentList moments={shown} selectedId={opened?.id} {selectMode} {selection} alone={markAlone}
            onOpen={(id) => open(id, "wall")} onPick={pick} onPickDay={pickDay} />
        {:else if moments.length}
          <p class="nothing">{filter === "unplaced" ? "Every photo is on the map." : filter === "untagged" ? "Every photo has a tag." : currentGallery ? "Nothing in this gallery yet." : "Nothing here."} <button class="link" onclick={() => { exitSelect(); filter = "all"; }}>Show all {moments.length} photos</button></p>
        {/if}
      {/if}
    {/if}
  </main>

  {#if selectMode && selection.size}
    <BulkBar {chosen} neighbours={chosen.length ? around(moments, chosen[0]) : {}} {galleries} {suggestions} {known} {placesEnabled} settle={(ids) => edits.settle(ids)} onChange={refresh} onExit={exitSelect} />
  {/if}
</div>

{#if subject}
  {#key opened.key}
    <MomentEditor bind:this={sheet} moment={subject} pending={!!subject.pending} {galleries} {suggestions} {neighbours} {steps} {known} {placesEnabled}
      onSave={(said) => keep(opened.id, said)} onDelete={() => drop(opened.id)} onGoogle={(m) => heard(m.id, null, m)} onStep={(id) => open(id, opened.from)} onClose={closeSheet} />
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
  .state { display: flex; align-items: center; justify-content: center; gap: 6px 14px; padding: 7px var(--side); border-top: 1px solid var(--rule); background: var(--paper-2); font-size: 16px; line-height: 1.25; }
  .state p { margin: 0; font-weight: 700; text-wrap: balance; }
  .state .link { min-height: 30px; white-space: nowrap; }
  .ill p { color: var(--alarm); }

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
