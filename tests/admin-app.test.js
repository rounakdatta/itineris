// Mounts the whole creator: catches anything that only breaks when the pieces
// meet (an effect that loops, a missing prop), which no component test sees,
// and walks the path the product exists for, from a few photos to a link.
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent, within, configure } from "@testing-library/svelte";

// A library that behaves: what goes up, is named or is placed is there on the
// next read, as it is on the real one.
const server = vi.hoisted(() => ({ moments: [], galleries: [], tracks: [], hold: null }));
vi.mock("../admin/lib/api.js", async (orig) => {
  const m = await orig();
  const read = () => structuredClone({ tracks: server.tracks,
    moments: server.moments.map((x) => ({ ...x, galleries: server.galleries.filter((g) => g.momentIds.includes(x.id)).map((g) => g.id) })),
    galleries: server.galleries.map((g) => ({ ...g, count: g.momentIds.length })) });
  const into = (id, { add = [], remove = [], ...rest }) => { const g = server.galleries.find((x) => x.id === id); Object.assign(g, rest); g.momentIds = [...new Set([...g.momentIds, ...add])].filter((x) => !remove.includes(x)); return structuredClone(g); };
  return { ...m, api: { ...m.api,
    me: vi.fn(async () => ({ signedIn: true, google: true, email: "t@example.com", name: "T Example", owner: true })),
    resolveLink: vi.fn(async () => ({ name: "Zahrat Lebnan", lat: 24.471235, lng: 54.371235, cid: "5", mapsUrl: "https://maps.google.com/?cid=5" })),
    libraryWithMeta: vi.fn(async () => ({ fromCache: false, body: read() })),
    uploadOne: vi.fn(async (item) => {
      if (server.hold?.name === item.name) await server.hold.until;
      const { galleries = [], ...said } = item.metaForServer;
      const made = { t: `2026-03-14T1${server.moments.length}:00:00+08:00`, lat: null, lng: null, place: "", caption: "", tags: [], media: { src: `media/${item.name}`, w: 3, h: 4 }, filename: item.name, ...said, id: `up-${item.name}` };
      server.moments.push(made);
      for (const g of galleries) into(g, { add: [made.id] });
      return { created: [structuredClone(made)], duplicates: [], errors: [] };
    }),
    createGallery: vi.fn(async ({ momentIds = [], ...b }) => { const g = { trackCount: 0, trackIds: [], ...b, id: `g${server.galleries.length + 1}`, momentIds }; server.galleries.push(g); return structuredClone(g); }),
    patchGallery: vi.fn(async (id, body) => into(id, body)),
    bulk: vi.fn(async (ids, body) => { for (const x of server.moments) if (ids.includes(x.id)) Object.assign(x, body); return { updated: ids.length }; }),
    patch: vi.fn(async (id, body) => Object.assign(server.moments.find((x) => x.id === id), body)),
  } };
});
vi.mock("../admin/lib/exif.js", async (orig) => ({ ...(await orig()), readExif: vi.fn(async () => ({})) }));
vi.mock("../admin/lib/thumbs.js", () => ({ makeThumb: vi.fn(async () => null) }));
import { api } from "../admin/lib/api.js";
import App from "../admin/App.svelte";

const photo = (id, o = {}) => ({ id, t: "2026-03-14T08:40:00+08:00", lat: null, lng: null, place: "", caption: "", tags: [], media: { src: `media/${id}.webp`, thumb: `media/${id}-t.webp`, w: 3, h: 4 }, ...o });
const gallery = (id, title, momentIds = [], o = {}) => ({ id, title, home: false, trackCount: 0, trackIds: [], momentIds, ...o });
const cells = () => screen.queryAllByLabelText(/^\d\d:\d\d /);
const press = (name) => fireEvent.click(screen.getByRole("button", { name }));
const choose = (...names) => {
  const input = screen.getByTestId("file-input");
  Object.defineProperty(input, "files", { configurable: true, value: names.map((n) => new File(["x"], n, { type: "image/jpeg" })) });
  return fireEvent.change(input);
};
// A real queue over a real store, several awaits deep: a busy machine needs
// more than the usual second to get through it.
configure({ asyncUtilTimeout: 6000 });
beforeEach(() => {
  vi.clearAllMocks();
  globalThis.indexedDB = new IDBFactory();                 // the queue is on the device, and would outlive a test
  Object.assign(server, { moments: [], galleries: [], tracks: [], hold: null });
  history.replaceState(null, "", "/creator/");
});

describe("admin App", { timeout: 15_000 }, () => {
  it("mounts, loads the library, shows tabs, a way to add and no queue", async () => {
    server.moments = [photo("m1", { place: "Chinatown" })]; server.galleries = [gallery("g1", "Home", ["m1"])];
    render(App);
    // Signed in: the header names the account, with the address on hover.
    const who = await screen.findByRole("button", { name: "Account: T Example" });
    expect(who).toHaveAttribute("title", "t@example.com");
    expect(screen.getByRole("button", { name: /^Photos/ })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("button", { name: /^Galleries/ })).not.toHaveAttribute("aria-current");
    await waitFor(() => expect(cells()).toHaveLength(1));
    expect(screen.getByRole("button", { name: "Add photos" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: /Upload queue/ })).toBeNull();
  });
  it("a server that does not answer is said plainly, with a way to try again", async () => {
    // It was the browser's "Failed to fetch" in red on a blank page, for good.
    api.me.mockImplementationOnce(async () => { throw new Error("the server is not answering"); });
    render(App);
    expect(await screen.findByRole("alert")).toHaveTextContent("the server is not answering");
    await press("Try again");
    expect(await screen.findByText("Start with a few photos")).toBeInTheDocument();
  });
});

describe("admin App: what the first minutes look like", { timeout: 15_000 }, () => {
  it("does not flash the first-run page at somebody who has photos", async () => {
    // The library answers on a later tick. Reading an empty `moments` as
    // "this person has nothing" before it lands showed the big empty-state
    // invitation, then swapped it out, on every single load.
    server.moments = [photo("m1")]; server.galleries = [gallery("g1", "Home", ["m1"])];
    const answer = await api.libraryWithMeta();
    let settle; api.libraryWithMeta.mockImplementationOnce(() => new Promise((ok) => { settle = () => ok(answer); }));
    render(App);
    await screen.findByRole("button", { name: "Account: T Example" });
    expect(screen.queryByText("Start with a few photos")).toBeNull();
    expect(screen.queryByRole("button", { name: "Choose photos" })).toBeNull();
    settle();
    await waitFor(() => expect(cells()).toHaveLength(1));
    expect(screen.queryByText("Start with a few photos")).toBeNull();
  });

  it("invites a brand new person to add photos, with none of the chrome for photos they do not have", async () => {
    render(App);
    expect(await screen.findByText("Start with a few photos")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Choose photos" })).toBeInTheDocument();
    // A filter, a Select button and a "0 photos" count are chrome for content
    // that is not there. So is a nudge towards a gallery.
    expect(screen.queryByLabelText("Filter photos")).toBeNull();
    expect(screen.queryByRole("button", { name: "Select" })).toBeNull();
    expect(screen.queryByLabelText("Title")).toBeNull();
    expect(screen.queryByRole("button", { name: /Pin the next photos/ })).toBeNull();
  });

  it("from a few photos to a link to send, without leaving the page", async () => {
    render(App);
    await screen.findByText("Start with a few photos");
    await choose("a.jpg", "b.jpg");
    expect(await screen.findByRole("heading", { name: "2 new photos" })).toBeInTheDocument();
    expect(screen.getByText(/Only you can see them/)).toBeInTheDocument();
    await fireEvent.input(screen.getByLabelText("Title"), { target: { value: "Rome" } });
    await press("Create");
    expect(await screen.findByRole("heading", { name: "“Rome” is ready to send" })).toBeInTheDocument();
    expect(screen.getByRole("code")).toHaveTextContent("localhost:3000/g/g1");
    expect(server.galleries[0].momentIds).toEqual(["up-a.jpg", "up-b.jpg"]);
    // The same two photos are not the batch any more once somebody has said so.
    await press("Done");
    expect(screen.queryByRole("region", { name: "New photos" })).toBeNull();
    expect(cells()).toHaveLength(2);
  });

  it("the gallery can be named before the last photo is up, and that one goes in too", async () => {
    let land; server.hold = { name: "b.jpg", until: new Promise((ok) => { land = ok; }) };
    render(App);
    await screen.findByText("Start with a few photos");
    await choose("a.jpg", "b.jpg");
    await waitFor(() => expect(screen.getByRole("status", { name: "" })).toHaveTextContent("Uploading 2 of 2"));
    await fireEvent.input(screen.getByLabelText("Title"), { target: { value: "Rome" } });
    await press("Create");
    await waitFor(() => expect(server.galleries[0]?.momentIds).toEqual(["up-a.jpg"]));
    land();
    await waitFor(() => expect(server.galleries[0].momentIds).toEqual(["up-a.jpg", "up-b.jpg"]));
    expect(screen.queryByLabelText("Title")).toBeNull();     // nobody is asked again about the second one
  });

  it("points somebody with photos and no gallery at the thing the app is for", async () => {
    server.moments = [photo("m1")];
    render(App);
    // Already an OPEN form, already named and already holding the photos. A
    // first gallery that comes out empty, with "now go back and select them"
    // left unsaid, is where somebody gives up.
    expect(await screen.findByLabelText("Title")).toHaveValue("14 March");
    expect(screen.getByText(/Only you can see it/)).toBeInTheDocument();
    await press("Create");
    expect(await screen.findByRole("heading", { name: "“14 March” is ready to send" })).toBeInTheDocument();
    expect(server.galleries[0]).toMatchObject({ title: "14 March", momentIds: ["m1"], home: true });
  });

  it("counts what still needs doing as something you can press, not as a warning", async () => {
    server.moments = [photo("m1"), photo("m2", { t: "2026-03-14T09:40:00+08:00", tags: ["food"], lat: 1, lng: 2 })];
    server.galleries = [gallery("g1", "Home", ["m1", "m2"])];
    render(App);
    const chip = await screen.findByRole("button", { name: "1 untagged" });
    await waitFor(() => expect(cells()).toHaveLength(2));
    await fireEvent.click(chip);
    expect(cells()).toHaveLength(1);
    expect(chip).toHaveAttribute("aria-pressed", "true");
    await fireEvent.click(chip);                           // pressing it again is the way back
    expect(cells()).toHaveLength(2);
  });
});

describe("admin App: working through a library", { timeout: 15_000 }, () => {
  beforeEach(() => {
    server.moments = [photo("m1", { place: "Chinatown" }), photo("m2", { t: "2026-03-14T09:40:00+08:00", place: "Merlion" })];
    server.galleries = [gallery("g1", "Singapore", ["m1"])];
  });

  it("photos added while a gallery is showing go into it, and the button says so", async () => {
    render(App);
    await waitFor(() => expect(cells()).toHaveLength(2));
    await fireEvent.change(screen.getByLabelText("Filter photos"), { target: { value: "g1" } });
    expect(cells()).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Add photos to it" })).toBeInTheDocument();
    await choose("c.jpg");
    await waitFor(() => expect(server.galleries[0].momentIds).toEqual(["m1", "up-c.jpg"]));
    expect(await screen.findByText(/In “Singapore”/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Title")).toBeNull();   // it has somewhere to be already
  });

  it("there is one Done at a time: up here until something is chosen, and then on the bar", async () => {
    render(App);
    await waitFor(() => expect(cells()).toHaveLength(2));
    await press("Select");
    expect(screen.getByRole("button", { name: /^Done/ }).closest(".bulk")).toBeNull();
    await fireEvent.click(cells()[0]);
    const done = screen.getByRole("button", { name: /^Done/ });       // one, or this throws
    expect(done.closest(".bulk")).not.toBeNull();
    await fireEvent.click(done);
    expect(screen.getByRole("button", { name: "Select" })).toBeVisible();
  });

  it("choosing ends with Escape, and with changing what is showing", async () => {
    render(App);
    await waitFor(() => expect(cells()).toHaveLength(2));
    await press("Select");
    await fireEvent.click(cells()[0]);
    expect(within(screen.getByRole("region", { name: "Chosen photos" })).getByText("1 selected")).toBeInTheDocument();
    await fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("region", { name: "Chosen photos" })).toBeNull();
    // A selection left standing under another filter or tab is how the wrong
    // photos get edited.
    await press("Select"); await fireEvent.click(cells()[0]);
    await press(/^Galleries/);
    expect(screen.queryByRole("region", { name: "Chosen photos" })).toBeNull();
    expect(location.hash).toBe("#galleries");              // a reload comes back here
    await press(/^Photos/);
    expect(screen.getByRole("button", { name: "Select" })).toBeInTheDocument();
  });

  it("the phone's back gesture closes the photo and not the app, and never takes words with it", async () => {
    render(App);
    await waitFor(() => expect(cells()).toHaveLength(2));
    await fireEvent.click(cells()[0]);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    history.back();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(location.pathname).toBe("/creator/");
    await fireEvent.click(cells()[0]);
    await fireEvent.input(screen.getByLabelText("Caption"), { target: { value: "Kaya toast" } });
    history.back();
    expect(await screen.findByText("Save what you changed?")).toBeInTheDocument();
    history.back();                                        // and again: still a question
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.getByLabelText("Caption")).toHaveValue("Kaya toast");
    await press("Discard");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.patch).not.toHaveBeenCalled();
  });

  it("previous and next go along the wall without closing", async () => {
    render(App);
    await waitFor(() => expect(cells()).toHaveLength(2));
    await fireEvent.click(cells()[0]);
    expect(screen.getByLabelText("Place")).toHaveValue("Chinatown");
    await fireEvent.input(screen.getByLabelText("Caption"), { target: { value: "Kaya toast" } });
    await press("Next photo");
    await waitFor(() => expect(screen.getByLabelText("Place")).toHaveValue("Merlion"));
    expect(api.patch).toHaveBeenCalledWith("m1", expect.objectContaining({ captions: [expect.objectContaining({ text: "Kaya toast" })] }));
    expect(screen.getByRole("button", { name: "Next photo" })).toBeDisabled();
  });
});

describe("admin App: a place shared in from Google Maps", () => {
  it("reads the share-target parameters, resolves the link, and offers to place new photos there", async () => {
    history.replaceState(null, "", "/creator/?title=Zahrat%20Lebnan&text=Check%20this%20out%20https%3A%2F%2Fmaps.app.goo.gl%2FAbC%3Fg_st%3Dic");
    render(App);
    await waitFor(() => expect(api.resolveLink).toHaveBeenCalledWith("https://maps.app.goo.gl/AbC?g_st=ic"));
    expect(await screen.findByRole("button", { name: "Add photos at “Zahrat Lebnan”" })).toBeInTheDocument();
    expect(screen.getByText(/photos you add now land here/i)).toBeInTheDocument();
    expect(location.search).toBe("");                      // the share is consumed, not re-read on reload
    await choose("a.jpg");
    await waitFor(() => expect(server.moments[0]).toMatchObject({ lat: 24.471235, lng: 54.371235, place: "Zahrat Lebnan" }));
  });
});
