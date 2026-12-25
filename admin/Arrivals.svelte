<script>
  // What has just come in, and where it goes next. Picking photos is instant
  // and local; the network is the Outbox's problem. Nobody has to wait for it:
  // the photos can be placed, named and shared while they are still going up.
  import { currentPosition } from "./lib/geo.js";
  import { stillUrl } from "./lib/api.js";
  import { shapeOf } from "./lib/wall.js";
  import { suggestTitle } from "./lib/suggest.js";
  import Icon from "../src/components/Icon.svelte";
  import PlaceSearch from "./PlaceSearch.svelte";
  import GalleryForm from "./GalleryForm.svelte";
  import GalleryLink from "./GalleryLink.svelte";

  // `fresh`: uploaded in this sitting, still with nowhere decided.
  // `waiting`: everything there is, when no gallery has ever been made.
  // `made`: the gallery they have just been put in.
  let { outbox, queue, fresh = [], waiting = [], already = 0, galleries = [], made = null, known = [], placesEnabled = false,
    onOpen, onPlace, onMade, onInto, onDone } = $props();

  const items = $derived(queue?.items ?? []);
  const total = $derived(items.length);
  const reading = $derived(queue?.reading ?? 0);
  const uploading = $derived(items.find((i) => i.state === "uploading"));
  const rejected = $derived(items.filter((i) => i.state === "rejected"));
  const queued = $derived(items.filter((i) => i.state === "waiting"));
  const done = $derived(fresh.length + already);
  const photos = (n) => `${n} photo${n === 1 ? "" : "s"}`;

  // The queue forgets a photo once it is up, so "of how many" is counted from
  // what has arrived as well: it used to count down as it went along.
  const status = $derived.by(() => {
    if (queue?.blocked) return { kind: "blocked", text: "Signed out. Sign in to carry on uploading." };
    if (total && !queue.online) return { kind: "offline", text: `Offline — ${photos(total)} will upload when you're back` };
    if (uploading) {
      const p = uploading.progress ?? 0;
      return { kind: "busy", text: `Uploading ${done + rejected.length + 1} of ${done + total + reading} · ${Math.round(p * 100)}%${p >= 1 && (uploading.type ?? "").startsWith("video/") ? " · processing the video…" : ""}` };
    }
    if (reading) return { kind: "busy", text: `Getting ${photos(reading)} ready…` };
    if (!total) return null;
    if (rejected.length && !queued.length) return { kind: "rejected", text: `${photos(rejected.length)} ${rejected.length === 1 ? "was" : "were"} refused by the server` };
    // Not a fault of the connection, and nothing the person holding it can mend.
    if (queued.some((i) => i.status === 507)) return { kind: "retrying", text: `The server has no room left. ${total === 1 ? "This one stays" : `These ${total} stay`} here until it has` };
    return { kind: "retrying", text: queued.some((i) => i.attempts > 0) ? `Connection trouble — retrying ${photos(total)} automatically` : `${total} waiting to upload` };
  });
  const along = $derived(status?.kind === "busy" ? (done + rejected.length + (uploading?.progress ?? 0)) / Math.max(1, done + total + reading) : null);

  // Everything these questions are about.
  const mine = $derived(fresh.length || total ? fresh : waiting);
  const priv = $derived(mine.filter((m) => !m.galleries?.length));
  const homeless = $derived(priv.length + items.filter((i) => i.state !== "rejected" && !i.meta?.galleries?.length).length);
  // "Them", from the first of forty: the rest are still being read.
  const them = $derived(homeless + reading === 1 ? "it" : "them");
  const inside = $derived.by(() => {
    const ids = new Set([...fresh.flatMap((m) => m.galleries ?? []), ...items.flatMap((i) => i.meta?.galleries ?? [])]);
    return galleries.filter((g) => ids.has(g.id));
  });

  const headline = $derived(
    made ? null
    : fresh.length ? `${fresh.length} new photo${fresh.length === 1 ? "" : "s"}`
    : waiting.length ? photos(waiting.length)
    : already ? "Nothing new" : null
  );

  // Phones take the location out of a photo they hand to a website, so placing
  // them is the main chore, and it is nearly always one place for the lot.
  const noGps = (i) => !Number.isFinite(i.meta?.lat) || !Number.isFinite(i.meta?.lng);
  const landed = $derived(fresh.filter((m) => !Number.isFinite(m.lat) || !Number.isFinite(m.lng)));
  const lost = $derived(items.filter((i) => i.state !== "rejected" && noGps(i)).length + landed.length);
  const whole = $derived(items.length + fresh.length);
  let placing = $state(false);
  let locating = $state(false);
  let note = $state(null);
  async function place(p, said) {
    const n = lost;
    // App tells the queue, which knows about the ones still being read as well.
    try { await onPlace?.(landed, p); note = said ?? `${photos(n)} at ${p.name || "that spot"}`; placing = false; }
    catch (e) { note = e.message; }
  }
  // Usually uploaded from where they were taken.
  async function here() {
    locating = true; note = null;
    try { const p = await currentPosition(); await place({ lat: p.lat, lng: p.lng, name: "" }, `Placed ${photos(lost)} at your location (±${p.accuracy} m)`); }
    catch (e) { note = e.message; }
    finally { locating = false; }
  }

  // On-device pictures for what is still in the queue, given back when it goes.
  // `live` is deliberately not reactive: an effect that read `urls` and wrote it
  // back would loop forever.
  let urls = $state(new Map());
  const live = new Map();
  $effect(() => {
    const alive = new Set(items.map((i) => i.id));
    let changed = false;
    for (const [id, u] of live) if (!alive.has(id)) { URL.revokeObjectURL(u); live.delete(id); changed = true; }
    if (typeof URL.createObjectURL === "function") {
      // No picture could be made of it: then the file will not draw either.
      for (const i of items) if (!live.has(i.id) && i.thumb) { live.set(i.id, URL.createObjectURL(i.thumb)); changed = true; }
    }
    if (changed) urls = new Map(live);
  });
  const isClip = (i) => (i.type ?? "").startsWith("video/");
  // A full page load goes through the sign-in; the queue is on the device and
  // survives it.
  const signIn = () => globalThis.location.reload();
</script>

{#if status || headline || made}
  <section class="arrivals" aria-label="New photos">
    {#if along !== null}<span class="along" aria-hidden="true"><span style:width="{along * 100}%"></span></span>{/if}
    {#if status}
      <div class="queue" role="region" aria-label="Upload queue">
        <p class="status {status.kind}" role="status">{status.text}</p>
        <!-- Offline there is nothing to press: they leave by themselves. -->
        {#if status.kind === "blocked"}<button class="btn small" onclick={signIn}>Sign in</button>
        {:else if status.kind === "retrying" || status.kind === "rejected"}<button class="btn small" onclick={() => outbox.retryNow()}>Retry now</button>{/if}
      </div>
    {:else if headline}
      <div class="top">
        <h2>{headline}</h2>
        <p class="aside">
          {#if homeless}Only you can see {homeless === mine.length ? them : `${homeless} of them`}.
          {:else if inside.length}In {inside.map((g) => `“${g.title}”`).join(", ")}.{/if}
          {#if already}{already === 1 ? "One was" : `${already} were`} already here.{/if}
        </p>
        {#if fresh.length || already}<button class="btn square quiet shut" onclick={() => onDone?.()} aria-label="Dismiss"><Icon name="close" /></button>{/if}
      </div>
    {/if}

    {#if fresh.length || total}
      <div class="tiles">
        {#each fresh as m (m.id)}
          <div class="tile" style:--ar={shapeOf(m.media)}>
            <button class="pick" onclick={() => onOpen?.(m.id)} aria-label={`Edit ${m.place || m.filename || "photo"}`}>
              <img src={stillUrl(m.media, "thumb")} alt="" draggable="false" />
              {#if m.media?.type === "video"}<span class="vid" aria-hidden="true"><Icon name="play" size={11} /></span>{/if}
            </button>
          </div>
        {/each}
        {#each items as it (it.id)}
          <div class="tile {it.state}">
            <button class="pick" onclick={() => onOpen?.(it.id)} aria-label={`Edit queued photo ${it.name}`} title={it.error ?? it.name}>
              {#if urls.get(it.id)}<img src={urls.get(it.id)} alt="" draggable="false" />{:else}<span class="noimg" aria-hidden="true"><Icon name={isClip(it) ? "play" : "camera"} size={24} /></span>{/if}
              {#if isClip(it)}<span class="vid" aria-hidden="true"><Icon name="play" size={11} /></span>{/if}
              {#if it.state === "uploading"}<span class="bar"><span style:width="{Math.round((it.progress ?? 0) * 100)}%"></span></span>
              {:else if it.state === "rejected"}<span class="flag err" title={it.error}>Refused</span>
              {:else if it.attempts > 0}<span class="flag" title={`retrying (${it.attempts} attempt${it.attempts === 1 ? "" : "s"}): ${it.error ?? ""}`}><Icon name="again" size={14} /></span>{/if}
              <!-- Worth a mark only when it is some of them and not all. -->
              {#if noGps(it) && lost < whole}<span class="flag loc" title="No location in this photo"><Icon name="pin" size={14} /></span>{/if}
              {#if it.meta?.tags?.length}<span class="tags">{it.meta.tags.join(", ")}</span>{/if}
            </button>
            <button class="remove" onclick={() => outbox.remove(it.id)} aria-label={`Remove ${it.name} from the queue`}><Icon name="close" size={13} /></button>
          </div>
        {/each}
      </div>
    {/if}
    {#if rejected.length}<p class="aside">Press a refused one to see why. They stay until you remove them.</p>{/if}

    {#if lost || note || homeless || made}
      <div class="next">
        {#if lost || note}
          <div class="step">
            <h3>{#if !lost}{note}{:else if lost < whole}{lost} of these {lost === 1 ? "has" : "have"} no location{:else}{whole + reading === 1 ? "It is" : "They are"} not on the map yet{/if}</h3>
            {#if lost}
              {#if note}<p class="trouble" role="status">{note}</p>{/if}
              {#if placing}
                <PlaceSearch compact {known} {placesEnabled} onPick={(p) => place(p)} />
                <button class="btn small quiet" onclick={() => (placing = false)}>Not now</button>
              {:else}
                {#if total}<p class="aside">Phones remove GPS from photos picked in a browser.</p>{/if}
                <div class="do">
                  <button class="btn" onclick={() => { placing = true; note = null; }}><Icon name="pin" size={18} />Pin {lost + reading === 1 ? "it" : "them"} to a place</button>
                  <button class="btn" onclick={here} disabled={locating}><Icon name="locate" size={18} />{locating ? "Locating…" : "Use my location"}</button>
                </div>
              {/if}
            {/if}
          </div>
        {/if}
        {#if made}
          <div class="step ready">
            <div role="status"><h3>{made.isNew ? `“${made.gallery.title}” is ready to send` : `Added to “${made.gallery.title}”`}</h3></div>
            <GalleryLink gallery={made.gallery} look="sign"><button class="btn quiet" onclick={() => onDone?.()}>Done</button></GalleryLink>
          </div>
        {:else if homeless}
          <div class="step">
            <h3>Share {them} as a gallery</h3>
            <GalleryForm lead momentIds={priv.map((m) => m.id)} suggested={suggestTitle(mine)} first={!galleries.length} onSaved={(g) => onMade?.(g)} />
            {#if galleries.length}
              <p class="into"><span class="aside">Or add {them} to</span>{#each galleries as g (g.id)}<button class="chip" onclick={() => onInto?.(g)}>{g.title}</button>{/each}</p>
            {/if}
          </div>
        {/if}
      </div>
    {/if}
  </section>
{/if}

<style>
  .arrivals { position: relative; display: grid; gap: 16px; margin: 18px 0 0; padding: 20px clamp(16px, 2.4vw, 28px) 24px; background: var(--paper-2); border-radius: 3px; animation: settle 260ms var(--ease); }
  @keyframes settle { from { opacity: 0; transform: translateY(-6px); } }
  /* How far along the whole batch is, on the panel's own edge. */
  .along { position: absolute; inset: 0 0 auto; height: 4px; overflow: hidden; border-radius: 3px 3px 0 0; }
  .along span { display: block; height: 100%; background: var(--way); transition: width 240ms linear; }
  .top, .queue { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 12px; min-height: 30px; padding-right: 44px; }
  .queue { align-items: center; padding-right: 0; }
  h2 { margin: 0; font-size: 26px; font-weight: 800; line-height: 1.1; }
  .top p { margin: 0; font-size: 17px; }
  .shut { position: absolute; right: 8px; top: 10px; }
  .status { margin: 0; font-size: 20px; font-weight: 800; font-variant-numeric: lining-nums tabular-nums; }
  .status.blocked, .status.rejected { color: var(--alarm); }

  /* Prints on a table, in the order they were put down. */
  .tiles { display: flex; gap: 10px; margin: -4px -6px; padding: 8px 6px 10px; overflow-x: auto; scrollbar-width: none; }
  .tile { position: relative; flex: none; }
  .pick { position: relative; display: block; height: 104px; padding: 4px; border: 0; border-radius: 1px; background: #fff; box-shadow: 0 1px 2px rgba(18, 36, 56, 0.22), 0 3px 10px rgba(18, 36, 56, 0.13); }
  .pick img { display: block; width: auto; min-width: 54px; height: 96px; aspect-ratio: var(--ar, auto); object-fit: cover; background: #e9e5dc; }
  .waiting .pick img { opacity: 0.5; }
  .rejected .pick { outline: 2px solid var(--alarm); }
  .noimg { display: grid; place-items: center; width: 72px; height: 96px; background: #e9e5dc; color: #566475; }
  .vid, .flag { position: absolute; display: grid; place-items: center; min-width: 21px; height: 21px; border-radius: 2px; background: rgba(12, 20, 30, 0.75); color: #fff; }
  .vid { right: 7px; bottom: 7px; }
  .flag { left: 7px; bottom: 7px; padding: 0 4px; font: 700 13px/1 var(--sans); }
  .flag.loc { left: 7px; top: 7px; bottom: auto; }
  .flag.err { background: #b3261e; }
  /* The tags run along the same edge, and make room. */
  .vid, .flag { z-index: 1; }
  .flag:not(.loc) ~ .tags { padding-left: 28px; } .vid ~ .tags { padding-right: 28px; }
  .bar { position: absolute; left: 4px; right: 4px; bottom: 4px; height: 5px; background: rgba(12, 20, 30, 0.45); }
  .bar span { display: block; height: 100%; background: var(--way); transition: width 160ms linear; }
  .tags { position: absolute; inset: auto 4px 4px; padding: 14px 5px 3px; overflow: hidden; background: linear-gradient(to top, rgba(12, 20, 30, 0.8), transparent); color: #fff; font: 700 12px/1.2 var(--sans); text-align: left; text-overflow: ellipsis; white-space: nowrap; }
  .remove { position: absolute; right: -7px; top: -7px; display: grid; place-items: center; width: 24px; height: 24px; padding: 0; border: 1px solid var(--edge); border-radius: 3px; background: var(--paper); color: var(--ink); }
  .remove::after { content: ""; position: absolute; inset: -8px; }

  .next { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 330px), 1fr)); gap: 26px clamp(28px, 4vw, 60px); align-items: start; }
  .step { display: grid; gap: 12px; min-width: 0; }
  .step h3 { margin: 0; font-size: 20px; font-weight: 800; line-height: 1.2; overflow-wrap: anywhere; }
  .step p { margin: 0; }
  .do { display: flex; flex-wrap: wrap; gap: 8px; }
  .into { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
  .into .aside { margin-right: 4px; }
  @media (prefers-reduced-motion: reduce) { .arrivals { animation: none; } }
</style>
