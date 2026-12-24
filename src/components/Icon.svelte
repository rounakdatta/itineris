<script module>
  // One pen for every icon in both apps: a 24 grid, a 2px line, round ends.
  const D = {
    share: "M12 15.5V3.8M7.6 7.9 12 3.5l4.4 4.4M5 12.5v6.2A1.8 1.8 0 0 0 6.8 20.5h10.4a1.8 1.8 0 0 0 1.8-1.8v-6.2",
    close: "M5.5 5.5l13 13M18.5 5.5l-13 13",
    left: "M14.8 5 8 12l6.8 7",
    right: "M9.2 5 16 12l-6.8 7",
    up: "M5 14.8 12 8l7 6.8",
    down: "M5 9.2 12 16l7-6.8",
    plus: "M12 5v14M5 12h14",
    minus: "M5 12h14",
    out: "M9 5H19V15M19 5 5.5 18.5",
    check: "M4.5 12.8 9.8 18 19.5 6.5",
    again: "M19.2 12a7.2 7.2 0 1 1-2.3-5.3M19.5 3.6v4.1h-4.1",
    whole: "M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15",
    locate: "M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M12 18.5a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13Z",
    sound: "M4 9.5v5h3.4l4.6 4V5.5l-4.6 4ZM15.5 9a4.2 4.2 0 0 1 0 6M18 6.4a8 8 0 0 1 0 11.2",
    muted: "M4 9.5v5h3.4l4.6 4V5.5l-4.6 4ZM16 9.5l5 5M21 9.5l-5 5",
    camera: "M4.5 8h3l1.4-2.5h6.2L16.5 8h3A1.5 1.5 0 0 1 21 9.5v8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5v-8A1.5 1.5 0 0 1 4.5 8ZM12 16.5a3.3 3.3 0 1 0 0-6.6 3.3 3.3 0 0 0 0 6.6Z",
    pin: "M12 21.5s-6.7-6.5-6.7-11.7a6.7 6.7 0 0 1 13.4 0c0 5.2-6.7 11.7-6.7 11.7ZM12 12.3a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z",
    trash: "M4.5 6.5h15M9.5 6.3V4h5v2.3M6.5 6.5l.9 13.5h9.2l.9-13.5M10.2 10.5v5.5M13.8 10.5v5.5",
    edit: "M4.5 19.5l.8-4L15.9 4.9a1.9 1.9 0 0 1 2.7 0l.5.5a1.9 1.9 0 0 1 0 2.7L8.5 18.7ZM14 6.8l3.2 3.2",
    link: "M10 14a4 4 0 0 0 5.7 0l3-3A4 4 0 0 0 13 5.3l-1.2 1.2M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.2-1.2",
    eye: "M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12ZM12 14.8a2.8 2.8 0 1 0 0-5.6 2.8 2.8 0 0 0 0 5.6Z",
    dots: "M5.5 12h.01M12 12h.01M18.5 12h.01",
    lock: "M8 10.5V8a4 4 0 0 1 8 0v2.5M5.8 10.5h12.4v9H5.8Z",
    tag: "M4 4.8v6.4l8.7 8.7a1.6 1.6 0 0 0 2.3 0l4.9-4.9a1.6 1.6 0 0 0 0-2.3L11.2 4H4.8ZM8.2 8.2h.01",
    prints: "M8 7.5h12v12H8ZM4 16V4h12",
    alignleft: "M5 7h14M5 12h8M5 17h11",
    aligncenter: "M5 7h14M8 12h8M6.5 17h11",
    alignright: "M5 7h14M11 12h8M8 17h11",
    search: "M10.8 17.3a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13ZM20 20l-4.6-4.6",
  };
</script>

<script>
  let { name, size = 20 } = $props();
  // Play is the only solid one: it is a thing you press, not a thing you read.
  const heavy = $derived(name === "dots" ? 3.4 : 2);
</script>

<svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" fill="none" stroke="currentColor" stroke-width={heavy} stroke-linecap="round" stroke-linejoin="round">
  {#if name === "play"}<path d="M7.5 4.8v14.4L19 12Z" fill="currentColor" stroke-width="1.5" />
  {:else}<path d={D[name]} />{#if name === "locate"}<circle cx="12" cy="12" r="2.6" fill="currentColor" stroke="none" />{/if}{/if}
</svg>

<style>
  svg { display: block; flex: none; }
</style>
