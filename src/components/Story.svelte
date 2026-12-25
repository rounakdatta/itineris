<script>
  import { pictureBox, clampPan, zoomAbout, isZoomed, shouldContain } from "../lib/zoom.js";
  import { trip } from "../lib/trip.svelte.js";
  import { clockOf, dayKey, mediaUrl, storySrc, placeLink, placeKey, isVideo, fmtDuration, isLoose } from "../lib/data.js";
  import { dayLabel } from "../lib/itinerary.js";
  import { legsOf, stopOrder } from "../../server/route.js";
  import { markSeen } from "../lib/seen.svelte.js";
  import { views } from "../lib/views.svelte.js";
  import { short, exact } from "../../server/count.js";
  import Caption from "./Caption.svelte";
  import Icon from "./Icon.svelte";
  import ShareButton from "./ShareButton.svelte";
  import { captionsOf } from "../../server/caption.js";

  const SEGMENT_MS = 5000;
  const DISMISS_PX = 110;   // drag down this far to close
  const SWIPE_PX = 56;      // drag sideways this far to change photo
  const TAP_MS = 350;      // a tap released within this is navigation; longer is hold-to-pause
  const TAP_SLOP = 12;
  const HANDOFF_MS = 2200;  // how long "Next stop" shows the walk before the next place plays (TripMap paces the walker by it)

  let progress = $state(0);
  let paused = $state(false);
  let dragY = $state(0);
  let dragX = $state(0);
  let axis = $state(null);   // null | "x" | "y" once the finger commits
  // Which photo's full-size image has arrived (or failed). Keyed by id rather
  // than reset per photo, so no effect can race the load/error event.
  let loadedId = $state(null);
  let failedId = $state(null);
  let dialog = $state(null);
  // Videos start muted (that is what browsers allow without a gesture); one tap
  // on the speaker turns sound on for the rest of the session.
  let muted = $state(true);
  let video = $state(null);
  // "Next stop": crossing from one place's story to the next. The photo steps
  // back to a print lying on the map, the map shows the walk from the last pin
  // to the new one, and a signboard names it and says how far. A tap (or the
  // timer) walks on into the new story.
  let handoff = $state(false);
  let handoffTimer = null;
  // While the postcard expands back (380 ms) the card is still small and
  // moving; a tap then would be measured against the wrong geometry or miss
  // the card altogether, so taps are swallowed until it has settled.
  let expanding = $state(false);
  let expandTimer = null;
  const EXPAND_MS = 400;

  let down = null;
  let holdTimer = null;

  // --- pinch to zoom ---------------------------------------------------------
  // The hard part is not the scaling, it is that this frame already owns every
  // gesture: a tap advances, a sideways drag changes photo, a downward drag
  // dismisses, and a long press pauses. So zoom is a MODE. A second finger
  // abandons whatever the first was starting, and while the photo is zoomed a
  // one-finger drag pans instead of navigating -- you zoom back out to leave.
  // Predictable beats clever: an edge-swipe-to-advance-while-zoomed is how
  // these things become impossible to use.
  //
  // There is deliberately no double-tap to zoom. It would mean holding every
  // single tap for 300 ms to see whether a second one is coming, and tapping
  // to advance is the thing people do most.
  let zoom = $state(1), zx = $state(0), zy = $state(0);
  let pinching = $state(false);
  const zoomed = $derived(isZoomed(zoom));
  const pointers = new Map();   // live fingers, by pointerId
  let pinch = null;             // { dist, zoom } at the moment the second finger landed
  let panFrom = null;           // { x, y, zx, zy } for a one-finger drag while zoomed

  // The frame in page coordinates, plus the picture box the maths needs.
  function frame() {
    if (!dialog || !current) return null;
    const r = dialog.getBoundingClientRect();
    const box = pictureBox(r, current.media, contain, marginIn(r.width, r.height));
    return box && { box, cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
  }
  function zoomTo(scale, anchor) {
    const f = frame();
    if (!f) return;
    const n = zoomAbout(f.box, { z: zoom, x: zx, y: zy },
      scale, anchor && { x: anchor.x - f.cx, y: anchor.y - f.cy });
    zoom = n.z; zx = n.x; zy = n.y;
  }
  function panTo(x, y) {
    const f = frame();
    const p = clampPan(f?.box ?? null, zoom, x, y);
    zx = p.x; zy = p.y;
  }
  function resetZoom() { zoom = 1; zx = 0; zy = 0; pinching = false; pinch = null; panFrom = null; }
  // A new photo always starts unzoomed, and so does a closed viewer.
  $effect(() => { trip.storyIndex; resetZoom(); });
  $effect(() => { if (!trip.storyOpen) { pointers.clear(); resetZoom(); } });

  // A trackpad pinch arrives as ctrl+wheel; a plain scroll is not a zoom.
  function onWheel(e) {
    if (!e.ctrlKey) return;
    e.preventDefault();
    zoomTo(zoom * Math.exp(-e.deltaY / 180), { x: e.clientX, y: e.clientY });
    if (!zoomed) resetZoom();
  }

  const items = $derived(trip.storyGroup);   // this place's photos: its bars, its count
  const current = $derived(trip.storyMoment);
  // Whether to fill the frame or show the whole picture on a blurred copy of
  // itself. Decided by how much `cover` would THROW AWAY, measured against the
  // frame actually on screen -- not by orientation, which is a cliff at 1:1
  // while the harm is continuous. See shouldContain() for the reasoning and
  // the real numbers that prompted it.
  //
  // The frame is bound rather than assumed because it is not a constant: a
  // phone, a phone on its side and a laptop are three different shapes, and the
  // same photo deserves a different answer in each. On anything wider than it
  // is tall the answer is always "whole": filling the screen is what a phone
  // held upright is for, and a desk has room to look at a photograph.
  let frameW = $state(0), frameH = $state(0);
  // At a desk the photograph lies clear of the edges, like a print; on a phone
  // on its side every pixel of height is wanted.
  const marginIn = (w, h) => (w > h && h >= 560 ? Math.round(Math.min(46, h * 0.045)) : 0);
  const contain = $derived(
    !!current && current.media.w > 0 && current.media.h > 0 && frameW > 0 && frameH > 0
      ? frameW > frameH || shouldContain(frameW / frameH, current.media.w / current.media.h)
      // Before the frame has been measured, fall back to the old orientation
      // test: it is right for the obvious cases and wrong only briefly.
      : !!current && current.media.w > current.media.h
  );
  // One set of numbers for the picture's size: the layout draws with it and the
  // zoom is clamped by it.
  const shown = $derived(current && contain ? pictureBox({ width: frameW, height: frameH }, current.media, true, marginIn(frameW, frameH)) : null);
  const stop = $derived(trip.route && current ? stopOrder(trip.visibleMoments).get(placeKey(current)) ?? null : null);
  const thumbUrl = $derived(current ? mediaUrl(current.media.thumb ?? current.media.src) : "");
  const fullUrl = $derived(current ? storySrc(current.media) : "");
  const video_ = $derived(!!current && isVideo(current.media));
  const videoUrl = $derived(video_ ? mediaUrl(current.media.src) : "");
  const loaded = $derived(!!current && loadedId === current.id);
  const failed = $derived(!!current && failedId === current.id);
  const link = $derived(placeLink(current));
  const captions = $derived(current ? captionsOf(current) : []);
  const seenBy = $derived(current ? views.of(current.id) : null);
  // What the signboard says: where to, and how far it was. The distance is the
  // walk somebody measured from the last place to this one, or nothing.
  const nextStop = $derived.by(() => {
    if (!handoff || !current) return null;
    // Photos that belong to nowhere are not a stop, and calling them one -- or
    // naming the board "Photo", which is what it used to do -- reads as a bug.
    if (isLoose(current)) return { eyebrow: "Also on this trip", name: "Not on the map", far: "" };
    const from = trip.cameFrom ? placeKey(trip.cameFrom) : null, to = placeKey(current);
    const leg = trip.route ? legsOf(trip.visibleMoments, trip.walks).find((l) => l.from.key === from && l.to.key === to) : null;
    return { eyebrow: "Next stop", name: current.place?.trim() || current.caption?.trim() || dayLabel(dayKey(current.t)), far: leg?.label ?? "" };
  });
  // Where the print lies and where its board stands. At a desk they are stacked
  // in the middle of the map; on a phone the board goes beside the print,
  // because every line of height they take is taken from the walk below.
  let print = $state(null);
  function lay() {
    const W = frameW || 390, H = frameH || 844;
    const pw = shown?.iw ?? W, ph = shown?.ih ?? H;
    const left = document.querySelector(".stage")?.getBoundingClientRect?.().left ?? 0;
    const desk = W >= 760 && H >= 560, top = 28;
    const s = Math.min((H * (desk ? 0.29 : 0.21)) / ph, ((W - left) * (desk ? 0.34 : 0.36)) / pw);
    const w = pw * s, h = ph * s;
    const x = desk ? left / 2 : left + 20 + w / 2 - W / 2;
    print = {
      desk, s, transform: `translate(${Math.round(x)}px, ${Math.round(top - ((H - ph) / 2) * s)}px) scale(${s.toFixed(4)})`,
      board: desk ? `left:${left}px;right:0;top:${Math.round(top + h + 30)}px` : `left:${Math.round(left + 20 + w + 20)}px;right:12px;top:${Math.round(top + h / 2)}px`,
    };
    trip.handoffClear = Math.round(top + h + (desk ? 30 + 80 : 8));
  }
  function startHandoff() { clearTimeout(handoffTimer); lay(); handoff = true; trip.handoff = true; handoffTimer = setTimeout(endHandoff, HANDOFF_MS); }
  function endHandoff() {
    clearTimeout(handoffTimer); handoffTimer = null;
    if (!handoff) return;
    handoff = false; trip.handoff = false;
    expanding = true; clearTimeout(expandTimer); expandTimer = setTimeout(() => (expanding = false), EXPAND_MS);
  }
  // Every step goes through here: a step on into another place is a handoff.
  // A step back is somebody who wants to see that photo again. It used to be
  // announced as the "Next stop", and made them wait two seconds for it.
  function go(delta) {
    const before = trip.storyPlace;
    if (!trip.step(delta)) return false;
    // The story has already moved on: the print is the first photo of the place
    // we are walking to.
    if (delta > 0 && trip.storyPlace !== before) startHandoff();
    return true;
  }
  // Closed half way through one: nothing is left growing back, or the first tap
  // on the next story opened would be swallowed as if it were.
  $effect(() => { if (!trip.storyOpen) { endHandoff(); clearTimeout(expandTimer); expanding = false; } });
  // Seen = shown, like a story: the ring on the map goes quiet for this photo.
  // Not while "Next stop" is still walking there: it is the place ahead then,
  // and somebody who closes the story on the way has not seen it.
  $effect(() => { if (trip.storyOpen && current && !handoff) { markSeen(current.id); views.seen(current.id); } });

  // Advance timer. Restarts whenever the index changes; `paused`/`axis` are
  // read inside rAF (outside the tracking pass) so they gate without restarting.
  $effect(() => {
    const idx = trip.storyIndex;
    if (idx < 0) return;
    progress = 0;
    // `last` comes from the frame clock itself, never performance.now(): the
    // first frame's timestamp is the frame's start, which predates the code
    // that scheduled it, and mixing the two made the first delta negative.
    // Clamped so a tab coming back from the background does not leap ahead.
    let last = null;
    let raf = requestAnimationFrame(function tick(now) {
      if (last === null) last = now;
      const dt = Math.min(100, Math.max(0, now - last));
      last = now;
      // On a slow link the timer must not run ahead of the photo. A video
      // drives the bar itself (see ontimeupdate) and advances when it ends.
      if (!paused && !axis && !handoff && !zoomed && !pinching && (loaded || failed) && !(video_ && !failed)) {
        progress += dt / SEGMENT_MS;
        if (progress >= 1) {
          next();
          return;
        }
      }
      raf = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(raf);
  });

  // Preload the next two so a tap never lands on a blank frame (a video's poster, not the video).
  $effect(() => {
    const i = trip.storyIndex;
    if (i < 0) return;
    for (const m of trip.upcoming(1, 2)) { const img = new Image(); img.src = storySrc(m.media); }
  });

  // Hold-to-pause and the space bar pause the video too; the speaker button
  // is applied to the element directly (a fresh <video> per photo needs it again).
  $effect(() => { if (!video) return; if (paused || axis || handoff) video.pause(); else video.play?.()?.catch?.(() => {}); });
  $effect(() => { if (video) video.muted = muted; });

  // Keyboard, and focus the dialog so screen readers and arrow keys land here;
  // afterwards focus goes back to whatever was pressed to get in. The phone's
  // own status bar goes dark with the page, or it sits on the photo like a lid.
  $effect(() => {
    if (!trip.storyOpen) return;
    const opener = document.activeElement;
    const bars = [...document.querySelectorAll('meta[name="theme-color"]')].map((m) => [m, m.content]);
    for (const [m] of bars) m.content = "#07090c";
    return () => { for (const [m, c] of bars) m.content = c; if (opener?.isConnected) opener.focus?.({ preventScroll: true }); };
  });
  $effect(() => {
    if (!trip.storyOpen) return;
    dialog?.focus?.();
    const onKey = (e) => {
      if (e.key === "Escape") { if (zoomed) resetZoom(); else trip.closeStory(); }
      else if (handoff && ["ArrowRight", "ArrowLeft", " ", "Enter"].includes(e.key)) { e.preventDefault(); endHandoff(); }
      else if (e.key === "ArrowRight") next();
      else if (e.key === "ArrowLeft") go(-1);
      else if (e.key === " ") { e.preventDefault(); paused = !paused; }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  function next() { if (!go(1)) trip.finishStory(); }
  function prev() { go(-1); }

  function onPointerDown(e) {
    if (handoff) { endHandoff(); return; }   // a tap during the handoff skips straight into the story
    if (expanding) return;                   // ...and one while the card is still expanding is ignored
    try { e.currentTarget.setPointerCapture?.(e.pointerId); } catch { /* synthetic or already-released pointer */ }
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointers.size === 2) {
      // A second finger means a pinch. Whatever the first one was starting --
      // a swipe, a dismiss, a long press -- is abandoned, or letting go would
      // fire it.
      clearTimeout(holdTimer);
      down = null; axis = null; dragX = 0; dragY = 0; paused = false; panFrom = null;
      const [a, b] = [...pointers.values()];
      pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, zoom };
      pinching = true;
      return;
    }
    if (pointers.size > 2) return;           // a third finger changes nothing

    if (zoomed) { panFrom = { x: e.clientX, y: e.clientY, zx, zy, t: performance.now() }; return; }
    down = { x: e.clientX, y: e.clientY, t: performance.now() };
    dragX = 0; dragY = 0; axis = null;
    holdTimer = setTimeout(() => { paused = true; }, TAP_MS);
  }

  function onPointerMove(e) {
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      zoomTo(pinch.zoom * (dist / pinch.dist), { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
      return;
    }
    if (panFrom) { panTo(panFrom.zx + (e.clientX - panFrom.x), panFrom.zy + (e.clientY - panFrom.y)); return; }
    if (!down) return;
    const dx = e.clientX - down.x, dy = e.clientY - down.y;
    if (!axis && Math.hypot(dx, dy) > TAP_SLOP) {
      // Down (not up) dismisses; sideways changes photo. Commit to one.
      axis = Math.abs(dy) > Math.abs(dx) ? (dy > 0 ? "y" : null) : "x";
      if (axis) clearTimeout(holdTimer);
    }
    if (axis === "y") dragY = Math.max(0, dy);
    if (axis === "x") dragX = dx;
  }

  function onPointerUp(e) {
    pointers.delete(e.pointerId);
    if (pinch) {
      if (pointers.size < 2) {
        pinch = null; pinching = false;
        if (!zoomed) resetZoom();            // let go below 1:1 and it settles back
        down = null; axis = null;
        // A finger still down after the pinch keeps panning; it must not
        // become a swipe on release.
        const left = [...pointers.values()][0];
        panFrom = left && zoomed ? { x: left.x, y: left.y, zx, zy } : null;
      }
      clearTimeout(holdTimer);
      return;
    }
    if (panFrom) {
      // A tap on a zoomed photo means "back to normal". Navigation is suspended
      // while zoomed, so tap has no other job, and it is the gesture people try
      // first when they want out.
      const still = Math.hypot(e.clientX - panFrom.x, e.clientY - panFrom.y) < TAP_SLOP;
      const quick = performance.now() - panFrom.t < TAP_MS;
      panFrom = null;
      if (still && quick) resetZoom();
      return;
    }
    clearTimeout(holdTimer);
    if (!down) return;
    const elapsed = performance.now() - down.t;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);

    if (axis === "y") {
      if (dragY > DISMISS_PX) trip.closeStory();
    } else if (axis === "x") {
      if (dragX < -SWIPE_PX) next();
      else if (dragX > SWIPE_PX) prev();
    } else if (elapsed < TAP_MS && moved < TAP_SLOP) {
      const rect = e.currentTarget.getBoundingClientRect();
      if (e.clientX - rect.left < rect.width * 0.32) prev();
      else next();
    }
    dragX = 0; dragY = 0; axis = null;
    paused = false;
    down = null;
  }
</script>

{#if trip.storyOpen && current}
  <!-- While the photo is being pulled away the page behind it comes up. During
       "Next stop" it is gone altogether: that moment is about the map. (It
       stayed opaque there for a long time, and nobody ever saw the map.) -->
  <div class="scrim" class:free={axis} style:opacity={handoff ? 0 : 1 - Math.min(dragY / (DISMISS_PX * 2.4), 0.65)}></div>

  <div
    class="story"
    class:handoff
    class:zoomed
    class:pinching
    class:free={axis}
    bind:this={dialog}
    bind:clientWidth={frameW}
    bind:clientHeight={frameH}
    style:--iw={shown ? `${shown.iw}px` : null}
    style:--ih={shown ? `${shown.ih}px` : null}
    style:--ar="{current.media.w || 9} / {current.media.h || 16}"
    style:--z={zoom}
    style:--zx="{zx}px"
    style:--zy="{zy}px"
    style:--ho-s={print?.s}
    style:transform={handoff && print ? print.transform : `translate(${dragX * 0.35}px, ${dragY}px) scale(${1 - Math.min(dragY / 2600, 0.06)})`}
    onpointerdown={onPointerDown}
    onpointermove={onPointerMove}
    onpointerup={onPointerUp}
    onpointercancel={onPointerUp}
    onwheel={onWheel}
    role="dialog"
    aria-modal="true"
    tabindex="-1"
    aria-label={`Story: ${current.place || captions.map((c) => c.text).join(" · ") || "photo"}`}
  >
    <div class="bars" aria-hidden="true">
      {#each items as m, i (m.id)}
        <div class="bar">
          <div class="fill" style:width={i < trip.storyPos ? "100%" : i === trip.storyPos ? `${progress * 100}%` : "0%"}></div>
        </div>
      {/each}
    </div>

    <header>
      {#if stop}<span class="n" aria-hidden="true">{stop}</span>{/if}
      <div class="meta">
        {#if current.place && link}
          <!-- The place name opens Google Maps; it must not read as a tap on the story. -->
          <a class="place" href={link} target="_blank" rel="noopener noreferrer" title="Open in Google Maps"
            onpointerdown={(e) => e.stopPropagation()} onclick={(e) => e.stopPropagation()}>{current.place}</a>
        {:else if current.place}
          <strong class="place">{current.place}</strong>
        {/if}
        <span class="facts">
          {#if Number.isFinite(current.google?.rating)}<span class="rate" title={`${current.google.rating.toFixed(1)} on Google${current.google.ratingCount ? ` from ${current.google.ratingCount.toLocaleString("en")} ratings` : ""}`}>{current.google.rating.toFixed(1)}<i aria-hidden="true">★</i></span>{/if}
          <span>{dayLabel(dayKey(current.t))}</span><span class="clock">{clockOf(current.t)}</span>
        </span>
      </div>
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div class="acts" onpointerdown={(e) => e.stopPropagation()}>
        {#if video_}
          <button class="sound" onclick={(e) => { e.stopPropagation(); muted = !muted; }} aria-label={muted ? "Turn sound on" : "Turn sound off"} aria-pressed={!muted}><Icon name={muted ? "muted" : "sound"} size={23} /></button>
        {/if}
        <!-- Only a published gallery has an address to pass on. -->
        {#if trip.galleryId}<span class="pass"><ShareButton look="bare" title={current.place || trip.title} momentId={current.id} label={`Share this ${video_ ? "video" : "photo"}`} /></span>{/if}
        <button class="close" onclick={(e) => { e.stopPropagation(); trip.closeStory(); }} aria-label="Close"><Icon name="close" size={24} /></button>
      </div>
    </header>

    {#key current.id}
      {@const id = current.id}
      {#if contain}
        <!-- Shown whole, so the frame is filled by a blurred copy of the photo
             itself rather than a slab of grey. -->
        <img class="backdrop" src={thumbUrl} alt="" draggable="false" aria-hidden="true" />
      {/if}
      <!-- The thumbnail is already on the device (it is in the strip): show it
           sharp at once, and fade the full-size image in over it when it lands. -->
      <img class="placeholder" class:contain={contain} src={thumbUrl} alt="" draggable="false" aria-hidden="true" />
      {#if video_}
        <!-- svelte-ignore a11y_media_has_caption -->
        <video class="media" class:contain={contain} class:loaded bind:this={video} src={videoUrl} poster={fullUrl} playsinline autoplay muted preload="auto"
          onloadeddata={() => (loadedId = id)} onerror={() => (failedId = id)}
          ontimeupdate={(e) => { const v = e.currentTarget; if (v.duration > 0) progress = Math.min(1, v.currentTime / v.duration); }}
          onended={() => { if (!zoomed && !pinching) next(); }}></video>
      {:else}
        <img class="media" class:contain={contain} class:loaded src={fullUrl} alt={current.caption || current.place || ""} draggable="false"
          onload={() => (loadedId = id)} onerror={() => (failedId = id)} />
      {/if}
      {#if captions.length}
        <!-- Captions sit ON the photo, where the author put them, in the faces and
             pills they chose (Caption.svelte, shared with the admin's preview).
             Several can share a photo; they arrive one after another. -->
        <div class="cap-host">
          {#each captions as c, i (i)}<Caption text={c.text} style={c} animate delay={i * 110} />{/each}
        </div>
      {/if}
      {#if !loaded && !failed}<span class="loading" aria-label={video_ ? "Loading video" : "Loading photo"} role="status"></span>{/if}
      {#if failed}<p class="failed" role="alert">Couldn't load this {video_ ? "video" : "photo"}</p>{/if}
    {/key}

    <!-- A mouse has nothing to swipe with. Fingers never see these. -->
    <button class="turn back" onpointerdown={(e) => e.stopPropagation()} onclick={(e) => { e.stopPropagation(); prev(); }} aria-label="Previous"><Icon name="left" size={26} /></button>
    <button class="turn on" onpointerdown={(e) => e.stopPropagation()} onclick={(e) => { e.stopPropagation(); next(); }} aria-label="Next"><Icon name="right" size={26} /></button>

    <footer>
      <span class="hint">{trip.storyPos + 1} / {items.length}{paused ? " · paused" : ""}</span>
      {#if video_ && Number.isFinite(current.media.duration)}<span class="dur" aria-hidden="true">{fmtDuration(current.media.duration)}</span>{/if}
      {#if current.tags.length}<span class="tags">{#each current.tags as t (t)}<span class="tag">{t}</span>{/each}</span>{/if}
      <!-- The photo's own count, on the photo it belongs to. It used to be the
           GALLERY's count in the top bar, which answered a question nobody
           standing in front of one picture was asking, and told a creator
           nothing about which of their pictures people actually stopped on. -->
      {#if seenBy !== null}
        <span class="views" role="status" title={exact(seenBy)}><Icon name="eye" size={16} /><span class="n-views">{short(seenBy)}</span><span class="sr">{seenBy === 1 ? "view" : "views"}</span></span>
      {/if}
    </footer>
  </div>
  {#if (handoff && nextStop) || expanding}
    <!-- Any touch skips ahead. It stays, quietly, while the print grows back, so
         a tap then lands nowhere wrong. -->
    <div class="handoff-veil" class:quiet={!handoff} onpointerdown={() => { if (handoff) endHandoff(); }} role="status" aria-live="polite">
      {#if handoff && nextStop}
        <div class="board" class:beside={!print?.desk} style={print?.board}>
          <span class="to"><span class="eyebrow">{nextStop.eyebrow}</span>{" "}<span class="name">{nextStop.name}</span></span>
          {#if nextStop.far}{" "}<span class="far">{nextStop.far}</span>{/if}
        </div>
      {/if}
    </div>
  {/if}
{/if}

<style>
  .scrim { position: fixed; inset: 0; background: #000; z-index: 40; transition: opacity 340ms ease; }
  .scrim.free { transition: none; }
  .story {
    position: fixed; inset: 0; z-index: 50;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto auto 1fr auto;
    background: #07090c; color: #fff;
    overscroll-behavior: contain; touch-action: none;
    user-select: none; -webkit-user-select: none;
    /* Clipped, not hidden: a hidden overflow can still be scrolled by whatever
       brings a control into view, and it slid the whole photo sideways. */
    overflow: hidden; overflow: clip; outline: none;
    /* "Next stop": where the print lies, from the top edge down. The rest of
       the map belongs to the walk. */
    transform-origin: 50% 0; --ho-s: 0.29;
    --z: 1; --zx: 0px; --zy: 0px;
    transition: transform 380ms var(--ease), background-color 260ms;
  }
  .story.free { transition: none; }

  /* The photograph on its own, as a print: white border, a real shadow, and
     nothing else of the viewer left around it. Its black goes at once and leaves
     the fading to the scrim behind: a colour is faded by the page, frame by
     frame, and the page is busy drawing a map just then. The print was small long
     before the black was gone, and lay there between two bars of it. */
  .story.handoff { background: transparent; overflow: visible; transition-property: transform; }
  .story.handoff > :not(.media):not(.placeholder) { opacity: 0; pointer-events: none; }
  .story.handoff .placeholder { border-radius: 0; box-shadow: 0 0 0 calc(7px / var(--ho-s)) #fff, 0 calc(10px / var(--ho-s)) calc(34px / var(--ho-s)) calc(5px / var(--ho-s)) rgba(12, 22, 34, 0.42); }
  .story.handoff .media { border-radius: 0; }

  .handoff-veil { position: fixed; inset: 0; z-index: 51; touch-action: none; }
  .handoff-veil.quiet { z-index: 49; }
  /* A trail sign says two things: where, and how far. */
  .board {
    --point: 22px;
    position: absolute; width: fit-content; margin: 0 auto;
    display: flex; align-items: center; gap: 22px; max-width: 460px; min-height: 78px; padding: 9px calc(var(--point) + 16px) 11px 20px;
    background: var(--way); color: var(--on-way); clip-path: polygon(0 0, calc(100% - var(--point)) 0, 100% 50%, calc(100% - var(--point)) 100%, 0 100%);
    animation: board-in 380ms var(--ease) 120ms both;
  }
  .board.beside { --point: 18px; margin: 0; max-width: 100%; min-height: 0; padding: 10px calc(var(--point) + 12px) 12px 15px; display: grid; gap: 1px; translate: 0 -50%; }
  .board .to { display: grid; min-width: 0; }
  .board .eyebrow { font-size: 15px; font-weight: 700; line-height: 1.2; opacity: 0.78; }
  .board .name { font-size: 27px; font-weight: 800; line-height: 1.12; letter-spacing: -0.005em; overflow: hidden; text-overflow: ellipsis; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; }
  .board .far { flex: none; font-size: 25px; font-weight: 800; font-variant-numeric: lining-nums tabular-nums; }
  .board.beside .name { font-size: 21px; }
  .board.beside .far { font-size: 18px; line-height: 1.2; }
  @keyframes board-in { from { opacity: 0; transform: translateX(-18px); } }

  /* grid-column is load-bearing: the bars/header/footer auto-place into column
     1, so an item spanning every row with no column of its own would be pushed
     into an implicit column 2 -- beside the chrome instead of behind it. */
  .media, .placeholder, .backdrop { grid-row: 1 / -1; grid-column: 1; width: 100%; height: 100%; pointer-events: none; }
  /* Paint order is explicit. A grid item with a transform, a filter or an
     opacity below 1 forms a stacking context and paints ABOVE plain siblings
     whatever the DOM order -- so the blurred, darkened backdrop covered the
     photo, and a landscape photo showed as nothing but its own dark blur. */
  .backdrop { z-index: 0; object-fit: cover; filter: blur(28px) brightness(0.45); }
  .placeholder { z-index: 1; object-fit: cover; }
  .media { z-index: 2; object-fit: cover; opacity: 0; }
  .media.loaded { opacity: 1; }
  /* Pinch to zoom. Every layer takes the same transform so the photo, the
     low-res placeholder still showing under it, the blurred backdrop and the
     captions stuck to the photo all move as one object -- zoom into a caption
     and it grows with the thing it is labelling.
     While fingers are down there is no transition: the photo has to sit under
     them exactly. The easing is only for letting go and settling back. */
  .media, .placeholder, .cap-host { transform: translate(var(--zx), var(--zy)) scale(var(--z)); transform-origin: 50% 50%; }
  .backdrop { transform: translate(var(--zx), var(--zy)) scale(calc(var(--z) * 1.15)); transform-origin: 50% 50%; }
  .story:not(.pinching) .placeholder { transition: transform 260ms var(--ease), box-shadow 260ms; }
  .story:not(.pinching) .cap-host { transition: transform 260ms var(--ease), opacity 200ms; }
  .story:not(.pinching) .backdrop { transition: transform 260ms var(--ease), opacity 260ms ease; }
  .story:not(.pinching) .media { transition: transform 260ms var(--ease), opacity 260ms ease; }
  /* Nothing should sit over a photo somebody is inspecting. */
  .bars, header, .meta, footer, .turn, .pass, .sound, header .n { transition: opacity 180ms ease; }
  .story.zoomed .bars, .story.zoomed .meta, .story.zoomed .n, .story.zoomed footer, .story.zoomed .sound, .story.zoomed .pass, .story.zoomed .turn { opacity: 0; pointer-events: none; }
  .story.zoomed header { background: none; }
  /* Shown whole, the picture becomes an OBJECT rather than a fill.
     `object-fit: contain` leaves the element spanning the frame with the
     picture floating somewhere inside it, so a shadow draws around the frame
     and the photograph itself has no edge at all -- it dissolves into its own
     blur. Sized to the picture instead, it reads as a print resting on a
     blurred field rather than a hole cut in one.

     The size comes from the stored dimensions, not from the file, so a video
     does not flash at 300x150 while its metadata loads. */
  .placeholder.contain, .media.contain {
    place-self: center;
    width: var(--iw, auto); height: var(--ih, auto); max-width: 100%; max-height: 100%;
    aspect-ratio: var(--ar);
    object-fit: contain;
  }
  /* The edge lives on the placeholder alone: it is always opaque and exactly
     coincident with the photo, so there is one shadow at every moment instead
     of two stacking up while the full-size image fades in over it. */
  .placeholder.contain { box-shadow: 0 16px 56px rgba(0, 0, 0, 0.5); }

  .loading {
    grid-row: 1 / -1; grid-column: 1; place-self: center; z-index: 3; pointer-events: none;
    width: 34px; height: 34px; border-radius: 50%; border: 3px solid rgba(255, 255, 255, 0.25); border-top-color: var(--way);
    animation: spin 900ms linear infinite, late 200ms ease 350ms both;
  }
  @keyframes spin { to { transform: rotate(360deg); } }
  /* Most photos arrive before anybody has to be told they are arriving. */
  @keyframes late { from { opacity: 0; } }
  .failed { grid-row: 1 / -1; grid-column: 1; place-self: center; z-index: 3; margin: 0; padding: 8px 14px; border-radius: 3px; background: rgba(0, 0, 0, 0.7); font-size: 17px; font-weight: 700; }

  .bars { grid-row: 1; grid-column: 1; z-index: 4; display: flex; gap: 4px; padding: max(10px, env(safe-area-inset-top)) 12px 0; }
  .bar { flex: 1; height: 3px; background: rgba(255, 255, 255, 0.32); overflow: hidden; }
  .fill { height: 100%; background: #fff; }

  header { grid-row: 2; grid-column: 1; z-index: 4; display: flex; align-items: flex-start; gap: 10px; padding: 12px 6px 44px 14px; background: linear-gradient(to bottom, rgba(0, 0, 0, 0.62), rgba(0, 0, 0, 0.3) 55%, transparent); }
  .bars { background: linear-gradient(to bottom, rgba(0, 0, 0, 0.62), rgba(0, 0, 0, 0.62)); }
  header .n { flex: none; min-width: 27px; height: 27px; margin-top: 1px; padding: 0 5px; border-radius: 2px; background: var(--way); color: var(--on-way); font: 800 18px/27px var(--sans); font-variant-numeric: lining-nums tabular-nums; text-align: center; }
  .meta { flex: 1; display: grid; justify-items: start; min-width: 0; }
  .place { font-size: 21px; font-weight: 800; line-height: 1.18; letter-spacing: -0.003em; color: #fff; overflow-wrap: anywhere; pointer-events: auto; touch-action: manipulation; }
  a.place { text-decoration: underline; text-decoration-color: rgba(255, 255, 255, 0.42); text-decoration-thickness: 1.5px; text-underline-offset: 4px; }
  @media (hover: hover) { a.place:hover { text-decoration-color: var(--way); } }
  .facts { display: flex; flex-wrap: wrap; font-size: 16px; color: rgba(255, 255, 255, 0.84); font-variant-numeric: lining-nums tabular-nums; }
  .facts > * + *::before { content: "·"; padding: 0 0.4em; }
  .rate i { font-style: normal; font-size: 11px; margin-left: 1px; vertical-align: 1.5px; }

  .acts { flex: none; display: flex; margin-top: -8px; }
  .close, .sound { display: grid; place-items: center; width: 44px; height: 44px; padding: 0; border: 0; background: none; color: #fff; touch-action: manipulation; }
  .acts > :global(*) { filter: drop-shadow(0 1px 3px rgba(0, 0, 0, 0.5)); }

  .turn { display: none; grid-row: 1 / -1; grid-column: 1; align-self: center; z-index: 4; place-items: center; width: 58px; height: 92px; padding: 0; border: 0; border-radius: 3px; background: none; color: rgba(255, 255, 255, 0.78); }
  .turn.back { justify-self: start; margin-left: 14px; }
  .turn.on { justify-self: end; margin-right: 14px; }
  @media not all and (pointer: coarse) { .turn { display: grid; } .turn:hover { background: rgba(255, 255, 255, 0.13); color: #fff; } }

  footer { grid-row: 4; grid-column: 1; z-index: 4; display: flex; align-items: baseline; gap: 14px; padding: 44px 16px max(14px, env(safe-area-inset-bottom)); background: linear-gradient(to top, rgba(0, 0, 0, 0.6), transparent); font-size: 16px; font-weight: 700; color: rgba(255, 255, 255, 0.86); font-variant-numeric: lining-nums tabular-nums; pointer-events: none; }
  .tags { display: flex; gap: 10px; min-width: 0; overflow: hidden; font-weight: 500; }
  /* Quiet enough to ignore while looking at the photo, legible when looked for.
     It fades up when the count lands rather than appearing mid-read. */
  .views { margin-left: auto; display: inline-flex; align-items: center; gap: 5px; animation: views-in 380ms var(--ease) both; }
  @keyframes views-in { from { opacity: 0; } }

  /* The author placed each caption on an upright phone. On a wider frame that
     upright shape stands in the middle, so the words keep their place and
     their size instead of spreading across a monitor. */
  .cap-host { grid-row: 1 / -1; grid-column: 1; place-self: center; position: relative; z-index: 3; width: 100%; height: 100%; max-width: min(100%, 56.25vh); max-width: min(100%, 56.25dvh); pointer-events: none; }

  @media (min-width: 760px) and (min-height: 560px) {
    .bars { padding: 14px 26px 0; }
    header { padding: 16px 16px 60px 26px; }
    header .n { min-width: 31px; height: 31px; font-size: 21px; line-height: 31px; }
    .place { font-size: 26px; }
    .facts { font-size: 18px; }
    footer { padding: 50px 26px 18px; font-size: 17px; }
  }
  /* Less motion, not less of the trip: the print, the walk and the board are
     all still there, they just do not travel. */
  @media (prefers-reduced-motion: reduce) { .story, .scrim { transition: none; } .board, .views { animation: none; } }
</style>
