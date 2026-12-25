<div align="center">
  <img src="brand/itineris-mark.png" alt="itineris logo" width="200">
</div>

# itineris

A travel journal that lives on a map. Photos and videos become pins where they
were taken, a pin opens as a story, and a gallery is shared by link — so the
viewer is deliberately public and only `/creator` asks who you are. Sign in
with Google and the journal is yours. Live at
[itineris.taptappers.club](https://itineris.taptappers.club).

## How broad it is

- **The map is the interface** — Google Maps, one photo pin per place, its rating on the pin, a story ring that opens it.
- **Stories per place** — a place's photos play together, then the photo steps back to a print and the map shows the way to the next one.
- **The itinerary** — every day, every stop, every photo of it: beside the map at a desk, one press away on a phone.
- **Day and night** — paper when the device is light and ink when it is dark, the map's own colours included.
- **Photos that belong nowhere** — no pin to put them on, so the mark carries them, wearing the ring that turns until they have been watched.
- **Pinch to zoom** — two fingers on a photo or a video; while it is zoomed a drag pans and the story waits.
- **Every shape of picture** — a photo is shown whole rather than cropped whenever filling the frame would throw away more than a quarter of it, so a square collage keeps its four corners.
- **Captions on the photo** — up to five, dragged anywhere, tilted to any angle, in twelve faces.
- **A gallery's own name in the URL** — `/singaporeeats` as well as `/g/<token>`, and the token keeps working forever.
- **A link that shows the trip** — sent to anybody, it arrives as the gallery's own title and photographs.
- **The walk between places** — opt-in per gallery: a dotted thread from each stop to the next, following the streets, with how far the walk actually was.
- **How many looked at each photo** — a small eye at the foot of the story, counted once per visitor per photo per day, storing nothing that could identify anybody. The creator's library marks the best-watched picture.
- **Videos** — transcoded to H.264 with a poster frame.
- **Offline** — whatever you looked at reopens without a signal.
- **Nothing is lost to a bad network** — photos, and what is written about them, are kept on the device and sent again until the server has them. Nobody waits for it to go on to the next one.
- **Anyone can make their own** — Google sign-in at `/creator`, one journal per person on one volume.

## How to navigate

- `src/` — the viewer: map, strip, story, service worker.
- `admin/` — the upload and tagging app, served at `/creator`.
- `server/` — its API, sign-in, media ingest, Google Places, and the caption model both apps share.
- `charts/itineris/` — the Helm chart. `brand/` — the mark every icon comes from.

## Going ahead and using it

```bash
npm install
npm run dev          # viewer on :5173  (add -- --host for a phone on the LAN)
npm run dev:admin    # the creator app; npm run server for its API
```

Without `ITINERIS_GOOGLE_CLIENT_ID` and `ITINERIS_GOOGLE_CLIENT_SECRET` the
server has no Google client, so it falls back to trusting a `Remote-Email`
header from an authenticating proxy — which is how it ran before 0.21, and how
the tests drive it. Set both and it runs the sign-in itself and stops believing
that header, because a deployment must be one or the other and never quietly
both. The redirect URI to register is `<your site>/creator/auth/callback`.

Anyone with a Google account may sign in; `ITINERIS_CREATOR_EMAILS` keeps it to
a few. The first to sign in is the owner. Everybody after that is a guest, whose
journal holds 5 GB (`ITINERIS_JOURNAL_GB`), 5,000 photos, 100 galleries and 8 MB
of words. Between them they may have Google asked about a thousand places a day
(`ITINERIS_GUEST_LOOKUPS`), which has to stay below what the key allows.
Nobody adds anything while less than 2 GB of the disk is free
(`ITINERIS_KEEP_FREE_GB`), and guests stop one journal's worth before that. In
either, 0 is no limit.

The demo trip is generated, not committed: `dev`, `build` and `test` all run
`scripts/make-seed.js` first.

```bash
npm test             # vitest + jsdom
npm run test:server  # the API, on a fresh, a legacy and an existing volume
npm run test:previews  # what a chat reads off a link, through a real nginx
npm run test:images -- <site image> <creator image>  # the images as the chart starts them; needs docker
npm run test:e2e     # both apps in a real browser, with a picture of every screen
npm run test:e2e -- first pinch  # or only the parts named; scripts/e2e/ has them
npm run check:live   # production, then again with the network unreachable
```

## How it ships

A `v*` tag is the release: it sets the chart version, the appVersion and the
image the chart deploys, in one move. CI pushes two images and the chart to
GHCR; `homelab.setup` pins the chart version.

## What else

- What a camera writes into a file stays with the original, which is never served: the published copies of photos and videos say nothing of where they were taken, or with what. The pin is what says where, and it can be moved or taken off.
- Phones strip GPS from photos handed to a website, so pictures picked on a phone arrive unplaced — the creator app can place a whole selection at once.
- One volume, many journals: `users/<uid>/` per person, `media/<uid>/` for their derivatives, and a gallery token that is global so `/g/<token>` means the same thing whoever made it. The single-tenant library from before 0.21 belongs to whoever signs in first.
- The Maps key reaches the browser via `/config.json`, mounted by the chart. Place details are looked up server-side, once per place.
- The viewer and the creator are one origin in production: Traefik path-routes `/creator` to the creator pod, and nginx never sees it. The viewer relies on that to record a view, so a local harness has to reproduce the routing or it is testing a layout that exists nowhere.
- What a chat shows for a link is written by the creator next to the published gallery (`data/previews/`: a few tags and one picture, `server/preview.js`), and nginx puts the tags into the page as it serves it. A visitor still never waits on an app server, and a photo taken out of a gallery is off its picture before the change is answered.
- A view stores a salted hash of address, browser, gallery (or photo) and date — nothing that can be walked back to a person, matched across galleries, or that means anything after midnight. Only the totals are ever served.
- Walking routes come from Google's **Routes API**, server-side, once per pair of points, cached on the volume and published with the gallery — a viewer opening a gallery costs nothing. The LEGACY Directions API is not enabled on this project and will not be; Google's own refusal of it says to use Routes. Until a hop has been routed its leg draws straight and carries **no** distance: the gap between two points is displacement, not distance, and on a street grid the real walk is routinely a third longer.
- Both maps wear the same colours, ours, by day and by night (`src/lib/mapstyle.js`): inline styles on Google's, which a cloud map id would refuse, and the same paint on the open tiles. The thread's amber is measured rather than chosen: it shipped white once and scored a contrast ratio of 1.1 — not faint, absent. `tests/mapstyle.test.js` fails anything below 3.0 on any ground it can cross.
- Amber means *this way* and nothing else: the next thing to press, a number on a stop, the thread between two. A page gets one arrow-shaped sign. Everything else is ink on paper with a hairline round it (`src/theme.css`).
- The faces are bundled: SIL OFL 1.1, except Permanent Marker (Apache 2.0). Licences in `src/assets/fonts/`.

---

Everything hangs off a pin: a photo without a place is a photo, and a photo
with one is somewhere you went.
