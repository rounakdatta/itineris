// The other side of the link: somebody signing in, putting photographs up,
// placing them, naming them and sending them.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { sleep } from "../browser.mjs";
import { fakeJpeg } from "../lib/fakejpeg.mjs";
import { DEMO } from "../lib/world.mjs";

const GMAPS = "https://www.google.com/maps/place/Lau+Pa+Sat/@1.2806,103.8505,17z/data=!3m1!4b1!4m6!3m5!1s0x31da190d3c6fd7a3:0x9a0f1d6f2a2b3c4d!8m2!3d1.280638!4d103.850453!16s%2Fg%2F1td6l0mq?entry=ttu";
const GMAPS_CID = `https://maps.google.com/?cid=${BigInt("0x9a0f1d6f2a2b3c4d")}`;
// An operating-system box inside a designed page is a fault wherever it appears.
const noBoxes = (p, ok) => p.page.on("dialog", async (d) => { ok("no operating-system dialog", false, d.message()); await d.dismiss(); });
const jpeg = async (w, name, opts) => { const f = path.join(w.dir, name); writeFileSync(f, await fakeJpeg(opts)); return f; };
// The button, the phone's own chooser, and the photos picked in it.
async function choose(p, words, files) {
  const [chooser] = await Promise.all([p.page.waitForFileChooser({ timeout: 8000 }), p.press(".add", words)]);
  await chooser.accept(files);
}
const gallery = (w, title, momentIds, more = {}) => w.api("POST", "galleries", { title, momentIds, ...more });

export async function hello({ ok, start }) {
  const w = await start({ env: { ITINERIS_GOOGLE_CLIENT_ID: "e2e", ITINERIS_GOOGLE_CLIENT_SECRET: "e2e" } }), url = `${w.site}/creator/`;
  // By the way a stranger comes: off somebody's trip, on the same address.
  const p = await w.visit("/", ".tick");
  await p.ask(() => navigator.serviceWorker.ready);
  await p.press(".mine"); await p.page.waitForSelector(".hello .gpin", { timeout: 20000 });
  ok("the first thing said is what it does", (await p.text(".hello h1")) === "Put your trip on the map.", await p.text(".hello h1"));
  ok("one way in, and it comes back here", (await p.count(".sign")) === 1 && /^Continue with Google/.test(await p.text(".sign")) && (await p.attr(".sign", "href")) === "/creator/auth/google?next=%2Fcreator%2F", await p.attr(".sign", "href"));
  ok("the library is refused outright", (await fetch(`${w.server}/creator/api/library`)).status === 401);
  ok("the example is a map with its places named, not a drawing of one", await p.until(() => [...document.querySelectorAll(".hello .label:not(.crowded) .nm")].filter((n) => n.getBoundingClientRect().width > 30 && n.scrollWidth <= n.clientWidth + 1).length >= 3), await p.ask(() => [...document.querySelectorAll(".hello .label:not(.crowded) .nm")].map((n) => `${n.textContent} ${Math.round(n.getBoundingClientRect().width)}px`).join(", ")));
  await p.ask(async () => { const r = await navigator.serviceWorker.getRegistration("/creator/"); for (let i = 0; i < 100 && !r?.active; i++) await new Promise((x) => setTimeout(x, 100)); });
  await sleep(1200);
  ok("changing from the trip's worker to the creator's is not an update", !(await p.has("#itineris-update")));
  // The worker answers for everything under /creator/ and would love to answer
  // this too, which would quietly reload the page instead of going to Google.
  await p.reload(".hello .sign");
  const auth = await p.ask(async () => ({ held: !!navigator.serviceWorker.controller, type: (await fetch("/creator/auth/google", { redirect: "manual" })).type }));
  ok("and lets the way in through to the server", auth.held && auth.type === "opaqueredirect", JSON.stringify(auth));

  await p.press(".hello .btn", "A day in Rome");
  ok("the example plays, here, before anything is asked", await p.seen(".story .media.loaded", 15000));
  ok("...with nothing of the page coming through it", !(await p.through(".story")), await p.through(".story"));
  await p.shot("1-playing");
  await p.key("Escape");
  ok("...and closes onto the page it was opened from", (await p.gone(".story")) && (await p.has(".hello .sign")));

  for (const [width, height, touch] of [[390, 844, true], [320, 568, true], [844, 390, true], [820, 1180, true], [1440, 900, false]]) {
    const q = await w.open(url, ".hello .print", { w: width, h: height, touch, dpr: 1 }); await sleep(700);
    const bad = await q.untidy(".hello h1, .hello .about, .hello .sign, .hello .btn");
    ok(`${width} by ${height}: the words and both buttons are on the first screen, on nothing`, !bad, bad);
    // What the photograph would cut in half is not there while it is.
    const names = await q.ask(() => {
      const p = document.querySelector(".print").getBoundingClientRect(), all = [...document.querySelectorAll(".hello .label:not(.crowded)")];
      const under = all.filter((e) => { const r = e.getBoundingClientRect(); return r.left + 5 < p.right && r.right - 5 > p.left && r.top + 5 < p.bottom && r.bottom - 5 > p.top; });
      return { under: under.length, showing: under.filter((e) => +getComputedStyle(e).opacity > 0.02).map((e) => e.textContent), clear: all.filter((e) => +getComputedStyle(e).opacity > 0.98).length };
    });
    ok("...no name sticks out from behind the photograph", names.under > 0 && !names.showing.length && names.clear > 0, JSON.stringify(names));
    await q.shot(`2-${width}`); await q.page.close();
  }
  const sorry = await w.open(`${url}?trouble=guest#galleries`, ".hello .trouble");
  ok("turned away, it says why, and the address forgets it", /guest list/.test(await sorry.text(".hello .trouble")) && (await sorry.ask(() => location.pathname + location.search + location.hash)) === "/creator/#galleries", await sorry.text(".hello .trouble"));
}

// An empty account, three photographs, a name, a link. This is the product.
export async function first({ ok, start }) {
  const w = await start({ seed: false });
  await w.context.overridePermissions(w.desk, ["clipboard-read", "clipboard-write", "clipboard-sanitized-write"]);
  const p = await w.create(".first"); noBoxes(p, ok);
  ok("somebody new is invited, by one sign", (await p.text(".first h1")) === "Start with a few photos" && (await p.texts(".sign")).join() === "Choose photos", (await p.texts(".sign")).join());
  ok("...and shown nothing to do with photos they do not have", !(await p.has(".filter")) && !(await p.has(".tools")));
  await p.shot("1-invited");
  const files = [
    await jpeg(w, "a.jpg", { date: "2026:11:20 07:10:00", offset: "+05:30", lat: 15.4989, lng: 73.8278, seed: 1 }),
    await jpeg(w, "b.jpg", { date: "2026:11:20 12:40:00", offset: "+05:30", lat: 15.5524, lng: 73.7517, seed: 4, w: 1200, h: 1600 }),
    await jpeg(w, "c.jpg", { date: "2026:11:21 18:05:00", offset: "+05:30", lat: 15.6002, lng: 73.7371, seed: 8 }),
  ];
  await choose(p, "Choose photos", files);
  ok("their photos are there at once, and so is the next thing to do", await p.until(() => document.querySelectorAll(".arrivals .tile").length === 3 && !!document.querySelector('.arrivals input[aria-label="Title"]'), 20000));
  ok("...with a name already suggested, off the photos themselves", await p.until(() => /^20–21 November/.test(document.querySelector('.arrivals input[aria-label="Title"]')?.value ?? "")), await p.page.$eval('.arrivals input[aria-label="Title"]', (i) => i.value));
  await p.shot("2-arriving");
  ok("...and one sign, pointing at it", (await p.texts(".sign")).join() === "Create", (await p.texts(".sign")).join());
  await p.fill('.arrivals input[aria-label="Title"]', "Goa, by scooter");
  await p.press(".arrivals .sign", "Create");
  ok("named, it is a link, ready to send", await p.until(() => /“Goa, by scooter” is ready to send/.test(document.querySelector(".arrivals")?.textContent ?? "") && !!document.querySelector(".arrivals .address")), await p.text(".arrivals .ready"));
  ok("nobody has to wait for the photos to be up", await p.gone(".queue", 40000));
  await p.shot("3-ready");
  await p.press(".arrivals .sign", "Share");
  const sent = await p.ask(() => navigator.clipboard.readText()), token = sent.split("/").pop();
  ok("one press and it is on its way", sent.startsWith(`${w.desk}/g/`) && token.length === 12 && /Copied/.test(await p.text(".arrivals .sign")), sent);

  const v = await w.visit(`/g/${token}`, ".tick");
  ok("whoever opens it has the trip: its name, its days, every photo on the map", (await v.text("h1 .title")) === "Goa, by scooter" && /^20–21 November/.test(await v.text(".when")) && (await v.count(".tick")) === 3 && await v.until(() => document.querySelectorAll(".gpin").length === 3), await v.text(".when"));
  await v.shot("4-as-sent", { map: true });
  ok("...and, being the only one, it is the front page too", await (await w.visit("/", ".tick")).text("h1 .title") === "Goa, by scooter");

  await p.press(".arrivals .btn", "Done");
  ok("seen off, the page is a library with one way to add more", (await p.gone(".arrivals")) && (await p.count(".cell")) === 3 && (await p.texts(".sign")).join() === "Add photos", (await p.texts(".sign")).join());
  await p.shot("5-library");
}

export async function library({ ok, start }) {
  const w = await start(), p = await w.create(); noBoxes(p, ok);
  ok("the account is one button, called what the account is", (await p.attr(".acct .who", "aria-label"))?.startsWith("Account: "), await p.attr(".acct .who", "aria-label"));
  // A tile marks what is exceptional. Every one of these is shared, placed and
  // tagged, which is how they should be, so there is nothing to say.
  ok("twenty photos, and not a mark on them", (await p.count(".cell")) === 20 && (await p.count(".cell .marks > *")) === 0, `${await p.count(".cell .marks > *")} marks`);
  ok("newest day first, and where each day was", (await p.text(".day h2")).startsWith("Wed 18 March") && /Jewel Changi/.test(await p.text(".day h2")), await p.text(".day h2"));
  await p.shot("1-library");
  ok("nothing lies on anything", !(await p.untidy("header button, .tools button, .tools select")), await p.untidy("header button, .tools button, .tools select"));

  // Holding a photo down starts choosing, as in the phone's own gallery.
  const [x, y] = await p.page.$eval('.cell[data-id="m020"]', (e) => { const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
  await p.page.touchscreen.touchStart(x, y); await sleep(650); await p.page.touchscreen.touchEnd(); await sleep(200);
  ok("holding a photo down chooses it, and starts choosing", (await p.text(".bulk strong")) === "1 selected" && (await p.attr('.cell[data-id="m020"]', "aria-pressed")) === "true", await p.text(".bulk strong"));
  await p.press('.cell[data-id="m019"]');
  ok("...after which a press is enough", (await p.text(".bulk strong")) === "2 selected");
  await p.press(".day .take", "Mon 16 March");
  ok("...or a whole day at once", (await p.text(".bulk strong")) === "7 selected", await p.text(".bulk strong"));
  await p.press(".day .take", "Mon 16 March");
  await p.shot("2-choosing");
  const bar = ".bulk .act, .bulk .done, .bulk strong";
  ok("the bar has everything in reach", !(await p.untidy(bar)), await p.untidy(bar));

  await p.press(".bulk .act", "Tag"); await p.fill('.bulk input[aria-label="Tag to add"]', "last days"); await p.press(".bulk .btn", "Add tag");
  ok("a tag goes on both, and its switch says so", await p.until(() => [...document.querySelectorAll('.bulk .chip[aria-pressed="true"]')].some((c) => c.textContent.trim() === "last days")));
  await p.press(".bulk .act", "Gallery"); await p.press(".bulk .chip", "New gallery");
  await p.fill('.bulk input[aria-label="Title"]', "Friends"); await p.press(".bulk .sign", "Create");
  ok("a gallery out of two photos, without leaving them", await p.until(() => /“Friends” is ready to send/.test(document.querySelector(".bulk")?.textContent ?? "")), await p.text(".bulk h2"));
  await p.shot("3-made");
  await p.press(".bulk .btn", "Done");
  ok("...and then it is just the library again", (await p.gone(".bulk")) && !(await p.has(".take")));
  ok("the title of the page is what it is showing, and offers the new one", (await p.texts(".filter option")).includes("Friends (2)"), (await p.texts(".filter option")).join(" | "));
  const photos = await w.photos();
  ok("all of which the server knows", photos.filter((m) => m.tags.includes("last days")).map((m) => m.id).join() === "m019,m020" && photos.find((m) => m.id === "m020").galleries.length === 2);

  await p.press(".tools .btn", "Select"); await p.press('.cell[data-id="m001"]'); await p.press(".bulk .act", "Delete");
  ok("deleting asks first, in the page, and says what it does not do", /Delete 1 photo\?.*original files are kept/.test(await p.text(".bulk")), await p.text(".bulk .sure"));
  await p.press(".bulk .btn", "Keep");
  ok("...and keeping is keeping", (await w.photos()).length === 20 && (await p.has(".bulk .act")));

  const d = await w.create(".cell", { w: 1440, h: 900, touch: false, dpr: 1 });
  await d.press('.cell[data-id="m020"]'); await d.seen(".sheet"); await d.key("Escape"); await d.gone(".sheet");
  await d.page.keyboard.down("Shift"); await d.press('.cell[data-id="m020"]'); await d.press('.cell[data-id="m017"]'); await d.page.keyboard.up("Shift");
  ok("at a desk, shift takes everything in between", (await d.text(".bulk strong")) === "2 selected" || /^[3-9] selected$/.test(await d.text(".bulk strong")), await d.text(".bulk strong"));
  await d.shot("4-desk");
}

export async function galleries({ ok, start, expect }) {
  expect(/nobodyhasthis|status of 404/);
  const w = await start(), { id } = await gallery(w, "Friends", ["m001", "m002"]), card = `.gallery:has(h3):not(.home)`;
  const p = await w.create(); noBoxes(p, ok);
  await p.press(".tabs button", "Galleries"); await p.page.waitForSelector(".gallery");
  ok("two galleries, each saying when, where and how much", (await p.count(".gallery")) === 2 && /^14 March, 1 place, 2 photos/.test(await p.text(`${card} .facts`)), await p.text(`${card} .facts`));
  ok("...and shown by its own photographs", await p.until(() => [...document.querySelectorAll(".gallery .prints")].length === 2 && [...document.querySelectorAll(".gallery .prints img")].filter((i) => i.complete && i.naturalWidth > 0).length > 2));
  ok("...the one people get at the bare address says so", /^This is your front page, 127\.0\.0\.1/.test(await p.text(".gallery.home .front")), await p.text(".gallery.home .front"));
  ok("its link cannot be guessed", id.length === 12 && (await p.text(`${card} .address`)).endsWith(`/g/${id}`), await p.text(`${card} .address`));
  await p.shot("1-galleries");

  const D = await w.open(`${w.desk}/creator/#galleries`, ".gallery", { w: 1440, h: 900, touch: false, dpr: 1 }); await sleep(600); await D.shot("3-desk"); await D.page.close();

  await p.press(`${card} button`, "Edit Friends"); await p.page.waitForSelector(".gallery form");
  const tick = () => p.ask(() => [...document.querySelectorAll(".gallery form label")].find((l) => l.textContent.startsWith("Draw the walk")).querySelector("input").checked);
  ok("the walk is offered, and offered off", (await tick()) === false);
  await p.press(".gallery form label", "Draw the walk");
  await p.fill('.gallery form input[aria-label="Web address"]', "creator");
  ok("an address that is taken is refused as it is typed, in words", await p.seen(".gallery form .field .trouble") && (await p.attr('.gallery form input[aria-label="Web address"]', "aria-invalid")) === "true", await p.text(".gallery form .field .trouble"));
  await p.fill('.gallery form input[aria-label="Web address"]', "friendstrip");
  await p.shot("2-editing");
  await p.press(".gallery form .btn", "Save");
  ok("saved, the card has its new address", (await p.gone(".gallery form")) && await p.until(() => document.querySelector(".gallery:not(.home) .address")?.textContent.endsWith("/friendstrip")), await p.text(`${card} .address`));
  ok("...and the published trip has its walk", (await w.published(id)).route === true);
  await p.press(`${card} button`, "Edit Friends"); await p.page.waitForSelector(".gallery form");
  ok("...which the form remembers", (await tick()) === true);
  await p.press(".gallery form .btn", "Cancel");

  const v = await w.visit("/friendstrip", ".tick");
  ok("the name opens the trip", (await v.text("h1 .title")) === "Friends");
  await v.go(`${w.site}/friendstrip#m/m002`, ".story"); ok("...and one photo in it", (await v.hash()) === "#m/m002");
  await v.go("about:blank"); await v.go(`${w.site}/g/${id}`, ".tick");
  ok("...and links sent before it had a name still work", (await v.text("h1 .title")) === "Friends");
  ok("a name nobody has taken is nobody's", (await fetch(`${w.site}/data/galleries/nobodyhasthis.json`)).status === 404);

  await p.press(`${card} .prints`);
  ok("a gallery's photographs, pressed, are the library showing those photos", await p.until(() => document.querySelectorAll(".cell").length === 2) && (await p.page.$eval(".filter select", (s) => s.value)) === id);
  await p.press(".tabs button", "Galleries"); await p.reload(".gallery");
  ok("a reload stays where it was", (await p.attr('.tabs [aria-current="page"]', "aria-current")) === "page" && /^Galleries/.test(await p.text('.tabs [aria-current="page"]')));
  await p.press(`${card} button`, "Edit Friends"); await p.press(".gallery form .btn", "Delete gallery");
  ok("deleting says what stops and what stays", /Delete it\?The link stops working\. Photos stay/.test(await p.text(".gallery .sure")), await p.text(".gallery .sure"));
  await p.press(".gallery form .btn", "Keep it"); ok("...and can be thought better of", (await w.galleries()).length === 2);
  await p.press(".gallery form .btn", "Delete gallery"); await p.press(".gallery form .btn.alarm", "Delete");
  ok("deleted, both its addresses are dead and its photos are not", await p.until(() => document.querySelectorAll(".gallery").length === 1) && (await Promise.all([id, "friendstrip"].map(async (n) => (await fetch(`${w.site}/data/galleries/${n}.json`)).status))).join() === "404,404" && (await w.photos()).length === 20);
}

export async function editor({ ok, start }) {
  const w = await start(), { id: friends } = await gallery(w, "Friends", ["m003"]);
  const p = await w.create(), before = (await w.photos()).find((m) => m.id === "m003"); noBoxes(p, ok);
  const frame = '[data-testid="caption-frame"]', caps = `${frame} .cap`;
  const turn = (q, sel) => q.page.$eval(sel, (c) => { const m = new DOMMatrixReadOnly(getComputedStyle(c).transform); return +((Math.atan2(m.b, m.a) * 180) / Math.PI).toFixed(1); });
  await p.press('.cell[data-id="m003"]'); await p.seen(".sheet");
  ok("where it is among the rest, and the way to both sides", /^\d+ of 20$/.test(await p.text(".sheet .count")) && (await p.has('[aria-label="Next photo"]')), await p.text(".sheet .count"));
  ok("the camera's facts are there for whoever wants them, and folded away", !(await p.page.$eval(".sheet details", (d) => d.open)) && (await p.text(".sheet summary")) === "Sat 14 March, 12:10", await p.text(".sheet summary"));
  await p.press(".sheet summary");
  ok("...the photo's own time, in its own zone", (await p.page.$eval('.sheet input[type="datetime-local"]', (i) => i.value)) === before.t.slice(0, 16) && (await p.page.$eval(".sheet details select", (s) => s.value)) === before.t.slice(-6));
  await p.press(".sheet summary");
  ok("in both galleries, and both say so", (await p.page.$$eval(".sheet .gal input", (is) => is.map((i) => i.checked).join())) === "true,true");
  await p.shot("1-open");

  // Going away with something written, by the phone's own Back.
  await p.fill(".sheet textarea", "Satay by the water");
  await p.back();
  ok("Back with words unsaved asks, and leaves them", (await p.has(".sheet")) && /Save what you changed\?/.test(await p.text(".sheet .foot")) && (await p.page.$eval(".sheet textarea", (t) => t.value)) === "Satay by the water", await p.text(".sheet .foot"));
  await p.key("Escape");
  ok("...and Escape goes back to writing", (await p.has(".sheet")) && !/Save what you changed/.test(await p.text(".sheet .foot")));

  ok("the words are on the photo as they are typed", (await p.text(caps)) === "Satay by the water", await p.text(caps));
  await p.press('[aria-label="Font"] button', "Editorial"); await p.press('[aria-label="Background"] button', "Dark");
  await p.page.focus(caps); await p.page.keyboard.down("Shift"); await p.key("ArrowUp"); await p.page.keyboard.up("Shift");
  await p.page.$eval('.tilt input[type="range"]', (el) => { el.value = "-8"; el.dispatchEvent(new Event("input", { bubbles: true })); });
  ok("...in the face, the box, the place and the tilt they are given", await p.page.$eval(caps, (c) => { const s = getComputedStyle(c); return /Playfair Display/.test(s.fontFamily) && s.backgroundColor === "rgba(8, 9, 12, 0.66)" && c.getAttribute("style").replace(/\s/g, "").includes("--cap-y:77.00%"); }) && Math.abs((await turn(p, caps)) + 8) < 0.5, `${await turn(p, caps)}°`);
  ok("...with a handle to turn it by hand", await p.has(`${caps} .turn`));
  await p.press(".caps button", "+ caption"); await p.fill(".sheet textarea", "and the queue was worth it"); await p.press('[aria-label="Font"] button', "Retro");
  const two = await p.page.$$eval(caps, (cs) => cs.map((c) => ({ y: +c.getAttribute("style").replace(/\s/g, "").match(/--cap-y:([\d.]+)%/)[1], chosen: c.classList.contains("selected"), face: getComputedStyle(c).fontFamily })));
  ok("a second one lands above the first and is the one being written", two.length === 2 && two[1].y < two[0].y && two[1].chosen && !two[0].chosen && /Pacifico/.test(two[1].face), JSON.stringify(two));
  ok("twelve faces in three moods, each written in itself", await p.ask(() => { const g = document.querySelector('[aria-label="Font"]'); return g.querySelectorAll("button").length === 12 && [...g.querySelectorAll(".glabel")].map((e) => e.textContent).join() === "Plain,Classic,Playful" && /Shrikhand/.test(getComputedStyle([...g.querySelectorAll("button")].find((b) => b.textContent.trim() === "Punchy")).fontFamily); }));
  await p.shot("2-captions");

  await p.press(".sheet .btn", "Move it on the map"); await p.page.waitForSelector(".picker canvas", { timeout: 20000 });
  await p.fill('.sheet input[aria-label="Search a place"]', GMAPS); await p.key("Enter");
  ok("a pasted Google Maps link is the place, its name and its exact spot", await p.until((cid) => document.querySelector(".sheet .linked a")?.href === cid, 10000, GMAPS_CID) && (await p.page.$eval('.sheet input[placeholder="Chinatown Complex"]', (i) => i.value)) === "Lau Pa Sat" && (await p.page.$eval('.sheet input[placeholder="1.2829"]', (i) => i.value)) === "1.280638", await p.text(".sheet .linked"));
  await sleep(1500); await p.shot("3-placed");
  await p.press(".sheet .gal", "Singapore, March 2026");
  await p.press(".sheet .foot .btn", "Save");
  ok("saved, it is put away", await p.gone(".sheet"));
  const after = await w.told("m003", (m) => m.place === "Lau Pa Sat" && m.galleries.join() === friends);
  ok("...and all of it was kept", after.galleries.join() === friends && after.mapsUrl === GMAPS_CID && after.place === "Lau Pa Sat" && after.captions.length === 2 && JSON.stringify(after.captions[0]) === JSON.stringify({ text: "Satay by the water", x: 0.5, y: 0.77, rot: -8, font: "editorial", size: "m", bg: "dark", ink: "light", align: "center" }) && after.captions[1].font === "retro", JSON.stringify([after.galleries, after.place, after.captions]));
  ok("...the first of them still naming the photo wherever one line is all there is room for", after.caption === "Satay by the water" && after.captionStyle.font === "editorial");

  // What a visitor sees is exactly what was made.
  const v = await w.visit(`/g/${friends}#m/m003`, ".story .cap-host .cap"); await sleep(600);
  const there = await v.page.$$eval(".story .cap-host .cap", (cs) => cs.map((c) => { const s = getComputedStyle(c), r = c.getBoundingClientRect(), f = c.closest(".story").getBoundingClientRect(); return { text: c.textContent, face: s.fontFamily.split(",")[0], bg: s.backgroundColor, y: +((r.top + r.height / 2 - f.top) / f.height).toFixed(2), handle: !!c.querySelector(".turn") }; }));
  ok("the story wears both, just so, with nothing to grab", there.length === 2 && there[0].text === "Satay by the water" && /Playfair/.test(there[0].face) && there[0].bg === "rgba(8, 9, 12, 0.66)" && Math.abs(there[0].y - 0.77) < 0.03 && !there[0].handle && Math.abs((await turn(v, ".story .cap-host .cap")) + 8) < 0.5, JSON.stringify(there));
  ok("...in the real faces, fetched because they were needed", await v.until(() => document.fonts.check('16px "Playfair Display"') && document.fonts.check("16px Pacifico")));
  ok("...and the exact link went with the place", (await w.published(friends)).moments[0].mapsUrl === GMAPS_CID);
  await v.shot("4-in-the-story");
  ok("the front page no longer has it", (await w.published()).moments.length === 19);

  // Writing up a whole trip: on to the next with nothing to close or confirm.
  await p.press('.cell[data-id="m004"]'); await p.seen(".sheet"); await p.fill(".sheet textarea", "Kopi, then kopi"); await p.press('[aria-label="Next photo"]');
  ok("the next photo keeps what was written on the last", await p.until(() => !/Kopi, then kopi/.test(document.querySelector(".sheet textarea").value)) && (await w.told("m004", (m) => m.caption)).caption === "Kopi, then kopi");
  await p.back();
  ok("Back with nothing unsaved just closes it, and the app is still there", (await p.gone(".sheet")) && (await p.has(".cell")));

  const d = await w.create(".cell", { w: 1440, h: 900, touch: false, dpr: 1 });
  await d.press('.cell[data-id="m008"]'); await d.seen(".sheet"); await d.shot("5-desk");
  const parts = ".sheet .bar button, .sheet .bar a, .sheet .foot button";
  ok("at a desk it is all on the screen", !(await d.untidy(parts)), await d.untidy(parts));
  await d.key("Escape");
}

export async function place({ ok, start }) {
  const w = await start(), p = await w.create(); noBoxes(p, ok);
  ok("where the next photos go is not asked until somebody wants to say", !(await p.has(".shared")));
  await p.press('[aria-label="Pin the next photos to a place"]');
  ok("the places already in the library are a press away", (await p.count(".shared .kchip")) > 0, `${await p.count(".shared .kchip")}`);
  await p.shot("1-pinning");
  const known = await p.text(".shared .kchip .nm");
  await p.press(".shared .kchip");
  ok("one press and the next photos are for there, on the button too", (await p.text(".shared")).startsWith(known) && (await p.text(".adder .add")) === `Add photos at “${known}”`, await p.text(".adder .add"));
  await p.press('[aria-label="Dismiss place"]');
  ok("...and one to forget it", (await p.gone(".shared")) && (await p.text(".adder .add")) === "Add photos");
  await p.press('[aria-label="Pin the next photos to a place"]'); await p.fill('.shared input[aria-label="Search a place"]', GMAPS); await p.key("Enter");
  ok("a Google Maps link does as well", await p.until(() => document.querySelector(".adder .add")?.textContent.trim() === "Add photos at “Lau Pa Sat”", 10000), await p.text(".shared"));
  await p.shot("2-pinned");
  await choose(p, "Add photos at", [await jpeg(w, "nogps.jpg", { date: "2026:03:19 10:00:00", offset: "+08:00", seed: 3 })]);
  await p.gone(".queue", 30000);
  const m = (await w.photos()).find((x) => x.filename === "nogps.jpg");
  ok("...and a photo with no idea where it was lands there, with the exact link", m?.place === "Lau Pa Sat" && Math.abs(m.lat - 1.280638) < 1e-6 && m.mapsUrl === GMAPS_CID, JSON.stringify(m && [m.place, m.lat, m.mapsUrl]));

  // Shared in from the Google Maps app, which arrives as an address.
  const q = await w.open(`${w.desk}/creator/?text=${encodeURIComponent(GMAPS)}`, ".shared");
  ok("so does one shared from the Maps app itself", await q.until(() => /^Lau Pa Sat/.test(document.querySelector(".shared")?.textContent.trim() ?? ""), 10000) && (await q.ask(() => location.search)) === "", await q.text(".shared"));
}

// A train, a tunnel, a server that is not answering. The photos are the
// person's, and none of that is their problem.
export async function queue({ ok, start, expect }) {
  expect(/\/creator\/api\/|http 503|ERR_INTERNET_DISCONNECTED|ERR_CONNECTION_REFUSED|ERR_CONNECTION_RESET|ERR_EMPTY_RESPONSE|status of 50\d/);
  const w = await start(), p = await w.create(); noBoxes(p, ok);
  const status = () => p.text(".queue .status"), had = (await w.photos()).length;
  const files = [await jpeg(w, "q1.jpg", { date: "2026:03:19 10:00:00", offset: "+08:00", lat: 1.29, lng: 103.85, seed: 7 }), await jpeg(w, "q2.jpg", { seed: 8, w: 1200, h: 1600 })];
  await p.ask(() => navigator.serviceWorker.ready);
  await p.page.setOfflineMode(true);
  await choose(p, "Add photos", files);
  ok("offline, the photos are taken in all the same", await p.until(() => document.querySelectorAll(".arrivals .tile").length === 2, 25000));
  ok("...and it says what will happen to them", (await status()) === "Offline — 2 photos will upload when you're back", await status());
  ok("...with pictures made on the device", await p.until(() => { const im = [...document.querySelectorAll(".arrivals .tile img")]; return im.length === 2 && im.every((i) => i.complete && i.naturalWidth > 0); }));
  await p.shot("1-offline");
  await p.press(".arrivals .tile .pick", "Edit queued photo q1.jpg"); await p.seen(".sheet");
  ok("one that has not left yet can be written on like any other", (await p.text(".sheet .count")) === "1 of 2, not up yet", await p.text(".sheet .bar"));
  await p.fill(".sheet textarea", "Tagged before it ever left the phone");
  await p.fill('.sheet input[aria-label="Add a tag"]', "queued"); await p.key("Enter");
  await p.press(".sheet .foot .btn", "Save");
  ok("...and that is kept with it", (await p.gone(".sheet")) && await p.until(() => /queued/.test(document.querySelector(".tile .tags")?.textContent ?? "")));
  ok("with no network there is no Retry to press for nothing", !(await p.has(".queue .btn")) && /^Offline/.test(await status()), await status());

  w.edge.state.failPattern = /\/creator\/api\/upload/;
  await p.page.setOfflineMode(false);
  ok("network back, server not: it keeps trying, says so, and can be hurried", (await p.until(() => /^Connection trouble — retrying 2 photos/.test(document.querySelector(".queue .status")?.textContent.trim() ?? ""), 25000)) && (await p.text(".queue .btn")) === "Retry now", await status());
  await p.shot("2-retrying");
  await p.reload(".arrivals .tile");
  ok("a reload loses nothing", (await p.count(".arrivals .tile")) === 2 && /queued/.test(await p.text(".tile .tags")));
  await p.page.setOfflineMode(true); w.edge.state.down = true;
  await p.reload(".arrivals .tile");
  ok("the app itself opens with no network: the library as last seen, and the queue", await p.until(() => document.querySelectorAll(".cell").length === 20) && (await p.count(".arrivals .tile")) === 2, `${await p.count(".cell")} photos, ${await p.count(".arrivals .tile")} waiting`);
  ok("...saying that is what it is", /^Offline\. This is the copy saved on this device\./.test(await p.text("header .state")), await p.text("header .state"));
  ok("...from the worker's copy and not by luck", (await p.ask(() => fetch("/creator/api/library").then((r) => r.headers.get("x-itineris-cache")))) === "fallback");
  await p.shot("3-opened-offline");
  w.edge.state.down = false; w.edge.state.failPattern = null; await p.page.setOfflineMode(false);
  if (await p.has(".queue .btn")) await p.press(".queue .btn", "Retry now").catch(() => { /* it had already begun */ });
  ok("the moment it can, it sends them", await p.gone(".queue", 40000), await status());
  const now = await w.photos(), q1 = now.find((m) => m.filename === "q1.jpg");
  ok("...with what was written on the way", now.length === had + 2 && q1.caption === "Tagged before it ever left the phone" && q1.tags.includes("queued") && q1.t === "2026-03-19T10:00:00+08:00", JSON.stringify(q1 && [q1.caption, q1.tags, q1.t]));
  await p.reload(".cell");
  ok("...and nothing is left behind", !(await p.has(".queue")) && (await p.count(".cell")) === 22);
  await choose(p, "Add photos", [files[0]]);
  ok("the same photo twice is one photo, and it says why nothing came", await p.until(() => /Nothing new.*already here/.test(document.querySelector(".arrivals")?.textContent ?? ""), 20000) && (await w.photos()).length === had + 2, await p.text(".arrivals .top"));
}

// Forty photos to write up, on a train. Nobody waits for the line to go on to
// the next one, and nothing that was written is lost to it.
export async function train({ ok, start, expect }) {
  expect(/\/creator\/api\/|http 50\d|ERR_CONNECTION_REFUSED|ERR_CONNECTION_RESET|ERR_EMPTY_RESPONSE|status of 50\d/);
  const w = await start(), p = await w.create(), { state } = w.edge; noBoxes(p, ok);
  const box = ".sheet textarea", typed = () => p.page.$eval(box, (t) => t.value), line = () => p.text("header .state");
  await p.ask(() => navigator.serviceWorker.ready);
  await p.reload(".cell");   // from the second time on, the app is on the device
  const [a, b, c] = await p.page.$$eval(".cell", (es) => es.map((e) => e.dataset.id));

  state.slow = /^PATCH/; state.lag = 4000;
  await p.press(`.cell[data-id="${a}"]`); await p.fill(box, "One, on a slow line");
  let t0 = Date.now(); await p.press('[aria-label="Next photo"]');
  const next = (await p.until((s) => document.querySelector(s).value !== "One, on a slow line", 3000, box)) && Date.now() - t0;
  ok("on a slow line the next photo is there at once", next && next < 1000 && !/slow line/.test((await w.photos()).find((m) => m.id === a).caption), `${next} ms`);
  await p.fill(box, "Two, before the first had arrived"); await p.press(".sheet .foot .btn", "Save");
  ok("...and so is the wall", await p.gone(".sheet", 1000));
  await p.press(`.cell[data-id="${a}"]`);
  ok("opened again before the server has it, it still says what was written", (await typed()) === "One, on a slow line", await typed());
  await p.key("Escape");
  const [one, two] = await Promise.all([w.told(a, (m) => /slow line/.test(m.caption), 15000), w.told(b, (m) => /before the first/.test(m.caption), 15000)]);
  ok("each on its own photo, in the end", one.caption === "One, on a slow line" && two.caption === "Two, before the first had arrived", JSON.stringify([one.caption, two.caption]));
  ok("...and nothing was said about it meanwhile, because nothing was wrong", !(await p.has("header .state")), await line());
  state.slow = null;

  state.down = true;
  await p.press(`.cell[data-id="${c}"]`); await p.fill(box, "Written in the tunnel"); await p.press(".sheet .foot .btn", "Save");
  ok("with nobody answering it is put away all the same", await p.gone(".sheet", 1000));
  ok("...and the page says where it is", await p.until(() => /^The server is not answering\. What you changed is kept on this device\./.test(document.querySelector("header .state")?.textContent ?? "")), await line());
  await p.shot("1-kept");
  await p.reload(".cell"); await p.press(`.cell[data-id="${c}"]`);
  ok("a reload does not lose it", (await typed()) === "Written in the tunnel", await typed());
  await p.key("Escape");
  state.down = false;
  if (await p.has("header .state .link")) await p.press("header .state .link", "Try again").catch(() => { /* it had already begun */ });
  ok("out of the tunnel, it is saved", (await w.told(c, (m) => /tunnel/.test(m.caption), 15000)).caption === "Written in the tunnel");
  ok("...and there is nothing more to say", await p.gone("header .state"), await line());

  // Added from halfway down, they used to turn up where nobody was looking.
  await p.ask(() => scrollTo(0, document.body.scrollHeight)); await sleep(300);
  const down = await p.ask(() => scrollY);
  await choose(p, "Add photos", [await jpeg(w, "late.jpg", { date: "2026:03:19 10:00:00", offset: "+08:00", lat: 1.29, lng: 103.85, seed: 11 })]);
  ok("photos added from the foot of the wall are on the screen when they arrive", down > 400 && await p.until(() => { const r = document.querySelector(".arrivals")?.getBoundingClientRect(); return r && r.top >= 0 && r.top < innerHeight / 2; }), `${down}px down`);
  await p.shot("2-added");
}

export async function video({ ok, start, note }) {
  try { execFileSync("ffmpeg", ["-version"], { stdio: "ignore" }); } catch { note("skipped: no ffmpeg on the PATH"); return; }
  const w = await start(), p = await w.create(), clip = path.join(w.dir, "clip.mp4");
  // Twenty seconds: a story moves on when its video ends, and everything below has to land before that.
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=duration=20:size=640x360:rate=15", "-f", "lavfi", "-i", "sine=frequency=440:duration=20", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest",
    "-metadata", "creation_time=2026-03-19T02:00:00Z", "-metadata", "location=+01.2900+103.8600/", clip], { stdio: "ignore" });
  await choose(p, "Add photos", [clip]);
  ok("a video waits like a photo, marked as one, with a still drawn on the device", await p.until(() => { const i = document.querySelector(".arrivals .tile img"); return !!document.querySelector(".arrivals .tile .vid") && !!i && i.complete && i.naturalWidth > 0; }, 20000));
  ok("the server finishes it", await p.gone(".queue", 120000));
  const m = (await w.photos()).find((x) => x.media?.type === "video");
  ok("placed and timed from the file itself", m?.lat === 1.29 && m.t === "2026-03-19T10:00:00+08:00", JSON.stringify(m && [m.lat, m.t]));
  await p.press(`.cell[data-id="${m.id}"]`); await p.seen(".sheet");
  ok("open, it is a still that says it is a video", await p.until(() => { const i = document.querySelector(".sheet .photo"); return i?.complete && i.naturalWidth > 0 && /\.webp$/.test(i.getAttribute("src")); }) && (await p.has(".sheet .frame .vid")));
  await p.shot("1-editor");
  await p.key("Escape"); await p.gone(".sheet");
  await w.api("PATCH", `galleries/${DEMO}`, { add: [m.id] });
  const v = await w.visit(`/#m/${m.id}`, ".story video.media");
  ok("in the story it plays: muted, over its own still, with its length", (await v.page.$eval(".story video.media", (e) => e.muted && e.hasAttribute("playsinline") && /-1280\.mp4$/.test(e.getAttribute("src")) && /-960\.webp$/.test(e.getAttribute("poster")))) && (await v.text(".story .dur")) === "0:20", await v.text(".story .dur"));
  ok("...really plays", await v.until(() => { const e = document.querySelector(".story video.media"); return e?.readyState >= 2 && e.currentTime > 0.3; }, 20000));
  await v.press('.story [aria-label="Turn sound on"]');
  ok("...with sound for whoever asks", (await v.page.$eval(".story video.media", (e) => !e.muted)) && (await v.has('[aria-label="Turn sound off"]')));
  await v.shot("2-story");
  await v.key("Escape"); await v.gone(".story");
  ok("the strip marks it, and only it", (await v.count(".tick .vid")) === 1);
}

// Phones take the location out of a photo they hand to a website, so a trip
// where nothing has a place is not an odd case. It is a trip.
export async function nowhere({ ok, start }) {
  const w = await start(), p = await w.create();
  await choose(p, "Add photos", [await jpeg(w, "lost.jpg", { date: "2026:03:19 10:00:00", offset: "+08:00", seed: 5, w: 1200, h: 1600 })]);
  ok("a photo with no location says so where it can be put right", await p.until(() => /It is not on the map yet/.test(document.querySelector(".arrivals .next")?.textContent ?? "") && !!document.querySelector(".arrivals .next .btn"), 20000), await p.text(".arrivals .next h3"));
  await p.gone(".queue", 30000); await p.shot("1-asked");
  const { id } = (await w.photos()).find((m) => m.filename === "lost.jpg"), { id: g } = await gallery(w, "Nowhere in particular", [id]);

  // Among photos that do have a place, no pin can carry it. The mark does.
  await w.api("PATCH", `galleries/${DEMO}`, { add: [id] });
  const v = await w.visit("/", ".mine-story"), ring = () => v.ask(() => { const el = document.querySelector(".mine-story"), s = getComputedStyle(el, "::before"); return { seen: el.classList.contains("seen"), says: el.getAttribute("aria-label"), look: [s.backgroundImage, s.backgroundColor, s.animationName].join() }; });
  const bright = await ring();
  ok("a photo with no pin is in the ring round the mark, which says so", !bright.seen && bright.says === "Open the photo that isn't on the map" && /ring-turn/.test(bright.look), JSON.stringify(bright));
  await v.shot("2-the-ring", { map: true });
  await v.press(".mine-story"); ok("...and opens it", (await v.seen(".story")) && (await v.hash()) === `#m/${id}`);
  await v.key("Escape"); await v.gone(".story");
  const spent = await ring();
  ok("...and goes quiet once it has been seen, as a pin does", spent.seen && spent.look !== bright.look && !/ring-turn/.test(spent.look), JSON.stringify(spent));
  await v.press(".stops");
  ok("the itinerary has it too, at the end, where it cuts no day in two", /Also on this trip/.test(await v.text(".sheet .loose")) && await v.has(`.sheet .loose [data-shot="${id}"]`));
  await v.back();

  await v.go(`${w.site}/g/${g}`, ".wall .cell");
  ok("a trip with nowhere to put a pin is its photographs, under its name", (await v.text("h1 .title")) === "Nowhere in particular" && (await v.hash()) === "" && !(await v.has(".map")), await v.text("h1 .title"));
  // Every photo is in front of you, so a ring meaning "these have no pin" would point at all of them.
  ok("...with no ring round the mark", !(await v.has(".mine-story")));
  await v.shot("3-the-wall");
  const D = await w.visit(`/g/${g}`, ".wall .cell", { w: 1440, h: 900, touch: false, dpr: 1 }); await sleep(500); await D.shot("4-the-wall-desk"); await D.page.close();
  await v.press(".wall .cell"); ok("...each of which opens", await v.seen(".story")); await v.key("Escape");

  // Put right, several at a time.
  await p.reload(".cell");
  await p.press(".tools .btn", "Select"); await p.press(`.cell[data-id="${id}"]`); await p.press(".bulk .act", "Place");
  await p.page.waitForSelector(".bulk .picker canvas", { timeout: 20000 });
  ok("placing waits for a spot, and says that is what it wants", (await p.text(".bulk .btn.ink")) === "Pick a spot first" && await p.page.$eval(".bulk .btn.ink", (b) => b.disabled));
  await sleep(1200);
  const at = await p.page.$eval(".bulk .picker", (e) => { const r = e.getBoundingClientRect(); return [r.left + r.width / 2 + 20, r.top + r.height / 2 - 20]; });
  await p.page.touchscreen.tap(...at);
  ok("pressing the map is choosing one", await p.until(() => document.querySelector(".bulk .btn.ink")?.textContent.trim() === "Put it here"), await p.text(".bulk .btn.ink"));
  await p.fill('.bulk input[aria-label="Place name"]', "Somewhere after all"); await p.shot("5-placing");
  await p.press(".bulk .btn.ink", "Put it here");
  await p.until(() => !document.querySelector(".bulk .picker"));
  const m = (await w.photos()).find((x) => x.id === id);
  // It was taken a day after the rest of them, so their city is where the map opened.
  ok("...and it is kept, a street or two from where the others were", Math.abs(m.lat - 1.36) < 0.1 && Math.abs(m.lng - 103.99) < 0.1 && m.place === "Somewhere after all", JSON.stringify([m.lat, m.lng, m.place]));
  await v.go("about:blank"); await v.go(`${w.site}/g/${g}`, ".tick");
  ok("the trip that was nowhere has a map now", !(await v.has(".wall")) && (await v.seen(".gpin", 20000)));
  await v.shot("6-placed", { map: true });
}
