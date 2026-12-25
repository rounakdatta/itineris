import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/svelte";

vi.mock("../admin/lib/api.js", async (orig) => {
  const m = await orig();
  return { ...m, api: { ...m.api, createGallery: vi.fn(async (b) => ({ id: "newgallery12", ...b })) } };
});
import { api } from "../admin/lib/api.js";
import Arrivals from "../admin/Arrivals.svelte";
import AddPhotos from "../admin/AddPhotos.svelte";

const item = (o) => ({ id: o.id, name: o.name ?? o.id + ".jpg", type: o.type ?? "image/jpeg", size: 1, file: null, thumb: null, exif: {}, meta: { tags: o.tags ?? [], galleries: o.galleries ?? [], lat: o.lat ?? null, lng: o.lng ?? null }, state: o.state ?? "waiting", attempts: o.attempts ?? 0, error: o.error ?? null, status: o.status, progress: o.progress ?? 0 });
const photo = (id, o = {}) => ({ id, t: "2026-03-14T08:40:00+08:00", place: "", tags: [], galleries: [], lat: 1.29, lng: 103.85, media: { src: `media/${id}.webp`, w: 3, h: 4 }, ...o });
const fakeOutbox = () => ({ add: vi.fn(), retryNow: vi.fn(), remove: vi.fn() });
const q = (o = {}) => ({ items: [], blocked: false, flushing: false, online: true, ready: true, reading: 0, ...o });
const show = (props) => render(Arrivals, { outbox: fakeOutbox(), queue: q(), ...props });
const press = (name) => fireEvent.click(screen.getByRole("button", { name }));
const flush = () => new Promise((r) => setTimeout(r, 0));
beforeEach(() => vi.clearAllMocks());

describe("Arrivals: on their way up", () => {
  it("offline: says so, counts the photos, tiles are tappable, and Retry waits for a network", async () => {
    const outbox = fakeOutbox(), onOpen = vi.fn();
    const items = [item({ id: "a", tags: ["food"] }), item({ id: "b" })];
    const { rerender } = show({ outbox, onOpen, queue: q({ items }) });
    await press("Retry now");
    expect(outbox.retryNow).toHaveBeenCalled();
    await rerender({ queue: q({ online: false, items }) });
    expect(screen.getByRole("status")).toHaveTextContent("Offline — 2 photos will upload when you're back");
    // The queue will not try without a network, so the button did nothing.
    expect(screen.queryByRole("button", { name: "Retry now" })).toBeNull();
    await press("Edit queued photo a.jpg");
    expect(onOpen).toHaveBeenCalledWith("a");
    await press("Remove b.jpg from the queue");
    expect(outbox.remove).toHaveBeenCalledWith("b");
    expect(screen.getByText("food")).toBeInTheDocument();
  });
  it("no room on the server is not called trouble with the connection", async () => {
    const full = (id) => item({ id, attempts: 1, error: "There is no room left on the server, so nothing was saved.", status: 507 });
    const { rerender } = show({ queue: q({ items: [full("a")] }) });
    expect(screen.getByRole("status")).toHaveTextContent("The server has no room left. This one stays here until it has");
    await rerender({ queue: q({ items: [full("a"), item({ id: "b" })] }) });
    expect(screen.getByRole("status")).toHaveTextContent("These 2 stay here until it has");
  });
  it("retrying after failures is honest about it", () => {
    show({ queue: q({ items: [item({ id: "a", attempts: 3, error: "network error" })] }) });
    expect(screen.getByRole("status")).toHaveTextContent("Connection trouble — retrying 1 photo automatically");
    expect(screen.getByTitle(/retrying \(3 attempts\)/)).toBeInTheDocument();
  });
  it("counts up through the whole batch", async () => {
    // The queue forgets each photo as it lands, so counting only what is left
    // in it said "1 of 4", then "1 of 3", then "1 of 2": a batch of forty
    // stayed on its first photo all the way to the end.
    const { rerender } = show({ queue: q({ items: [item({ id: "a", state: "uploading", progress: 0.4 }), item({ id: "b" })], flushing: true, reading: 2 }) });
    expect(screen.getByRole("status")).toHaveTextContent("Uploading 1 of 4 · 40%");
    await rerender({ fresh: [photo("p1")], queue: q({ items: [item({ id: "b", state: "uploading" }), item({ id: "c" }), item({ id: "d" })], flushing: true }) });
    expect(screen.getByRole("status")).toHaveTextContent("Uploading 2 of 4 · 0%");
    await rerender({ fresh: [photo("p1"), photo("p2")], already: 1, queue: q({ items: [item({ id: "d", state: "uploading", progress: 0.9 })], flushing: true }) });
    expect(screen.getByRole("status")).toHaveTextContent("Uploading 4 of 4 · 90%");
  });
  it("says it is reading them, before there is anything to upload", () => {
    // Forty photos off a phone take many seconds to read, and nothing at all
    // on screen for that long reads as "it did not work".
    show({ queue: q({ reading: 40 }) });
    expect(screen.getByRole("status")).toHaveTextContent("Getting 40 photos ready…");
  });
  it("a refusal shows the reason; signed out offers sign in", () => {
    const { unmount } = show({ queue: q({ items: [item({ id: "a", state: "rejected", error: "unsupported image format" })] }) });
    expect(screen.getByRole("status")).toHaveTextContent("1 photo was refused by the server");
    expect(screen.getAllByTitle("unsupported image format").length).toBeGreaterThan(0);
    unmount();
    show({ queue: q({ items: [item({ id: "z" })], blocked: true }) });
    expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
  });
  it("a queued video shows as one, and the long server-side step is named", () => {
    show({ queue: q({ items: [item({ id: "v", name: "clip.mp4", type: "video/mp4", state: "uploading", progress: 1 }), item({ id: "b" })], flushing: true }) });
    expect(screen.getByRole("status")).toHaveTextContent("Uploading 1 of 2 · 100% · processing the video…");
    expect(document.querySelectorAll(".tile .vid")).toHaveLength(1);
    // A drawn mark, not an emoji -- see the editor's placeholder.
    expect(document.querySelector(".tile .noimg svg")).not.toBeNull();
  });
  it("nothing arriving, nothing said", () => {
    const { container } = show({});
    expect(container.textContent.trim()).toBe("");
  });
});

describe("Arrivals: where they were", () => {
  const known = [{ key: "g:ChIJyamo", name: "Yamo", lat: 37.7619, lng: -122.4194, placeId: "ChIJyamo", mapsUrl: null, google: { placeId: "ChIJyamo", rating: 4.5 }, count: 2 }];
  it("marks the ones without a location only when it is some of them", async () => {
    const { container, rerender } = show({ queue: q({ items: [item({ id: "a", lat: 1.29, lng: 103.85 }), item({ id: "b" })] }) });
    expect(container.querySelectorAll(".tile .flag.loc")).toHaveLength(1);
    expect(screen.getByRole("heading", { name: "1 of these has no location" })).toBeInTheDocument();
    expect(screen.getByText(/Phones remove GPS/)).toBeInTheDocument();
    // All of them is the ordinary state of a batch off a phone: a pin on every
    // print would say nothing about any of them.
    await rerender({ queue: q({ items: [item({ id: "a" }), item({ id: "b" })] }) });
    expect(container.querySelectorAll(".tile .flag.loc")).toHaveLength(0);
    expect(screen.getByRole("heading", { name: "They are not on the map yet" })).toBeInTheDocument();
    await rerender({ queue: q({ items: [item({ id: "a", lat: 1.29, lng: 103.85 })] }) });
    expect(screen.queryByText(/location|on the map yet/)).toBeNull();
  });
  it("one press places every one of them where this device is, uploaded already or not", async () => {
    Object.defineProperty(navigator, "geolocation", { configurable: true, value: { getCurrentPosition: (ok) => ok({ coords: { latitude: 37.7614, longitude: -122.4118, accuracy: 9 } }) } });
    const onPlace = vi.fn(async () => {});
    const b = item({ id: "b" }), up = photo("p1", { lat: null, lng: null });
    const { rerender } = show({ onPlace, fresh: [up, photo("p2")], queue: q({ items: [item({ id: "a", lat: 1.29, lng: 103.85 }), b] }) });
    await press("Use my location"); await flush();
    expect(onPlace).toHaveBeenCalledTimes(1);
    // Only the ones with nowhere to be. App tells the queue about the rest.
    const [what, where] = onPlace.mock.calls[0];
    expect(what.map((m) => m.id)).toEqual(["p1"]);
    expect(where).toMatchObject({ lat: 37.7614, lng: -122.4118 });
    await rerender({ fresh: [photo("p1"), photo("p2")], queue: q() });
    expect(screen.getByRole("heading", { name: "Placed 2 photos at your location (±9 m)" })).toBeInTheDocument();
  });
  it("or pins them to somewhere you have been", async () => {
    const onPlace = vi.fn(async () => {});
    show({ onPlace, known, fresh: [photo("p1", { lat: null, lng: null })] });
    // The search box is one tap away rather than permanently open: expanded,
    // the explanation and the field took a third of a phone screen above the
    // photos they are about.
    expect(screen.queryByLabelText("Search a place")).toBeNull();
    await press("Pin it to a place");
    await press("Yamo"); await flush();
    expect(onPlace).toHaveBeenCalledWith([expect.objectContaining({ id: "p1" })], expect.objectContaining({ placeId: "ChIJyamo", name: "Yamo", lat: 37.7619 }));
  });
  it("a place that would not stick says so instead of claiming it did", async () => {
    show({ onPlace: async () => { throw new Error("the server is not answering"); }, known, fresh: [photo("p1", { lat: null, lng: null })] });
    await press("Pin it to a place"); await press("Yamo"); await flush();
    expect(screen.getByRole("status")).toHaveTextContent("the server is not answering");
    expect(screen.getByRole("heading", { name: "It is not on the map yet" })).toBeInTheDocument();
  });
});

describe("Arrivals: sending them to somebody", () => {
  it("can be named and shared while they are still going up", async () => {
    const onMade = vi.fn();
    show({ onMade, fresh: [photo("p1")], queue: q({ items: [item({ id: "b", lat: 1, lng: 2, state: "uploading" })], flushing: true }) });
    expect(screen.getByRole("heading", { name: "Share them as a gallery" })).toBeInTheDocument();
    expect(screen.getByLabelText("Title")).toHaveValue("14 March");
    await fireEvent.input(screen.getByLabelText("Title"), { target: { value: "Rome with Mum" } });
    await press("Create"); await flush();
    // What is up already goes in now; App tells the queue about the rest.
    expect(api.createGallery).toHaveBeenCalledWith(expect.objectContaining({ title: "Rome with Mum", momentIds: ["p1"], home: true }));
    expect(onMade).toHaveBeenCalledWith(expect.objectContaining({ id: "newgallery12", title: "Rome with Mum" }));
  });
  it("...and the panel ends on the link", async () => {
    const onDone = vi.fn();
    show({ onDone, fresh: [photo("p1", { galleries: ["g9"] })], galleries: [{ id: "g9", title: "Rome with Mum", slug: "rome" }], made: { isNew: true, gallery: { id: "g9", title: "Rome with Mum", slug: "rome" } } });
    // Said out loud when it happens; the link and its buttons are not read out with it.
    const said = screen.getByRole("heading", { name: "“Rome with Mum” is ready to send" }).parentElement;
    expect(said).toHaveAttribute("role", "status"); expect(within(said).queryByRole("button")).toBeNull();
    expect(screen.getByRole("code")).toHaveTextContent("localhost:3000/rome");
    expect(screen.queryByLabelText("Title")).toBeNull();                    // the question has been answered
    await press("Done");
    expect(onDone).toHaveBeenCalled();
  });
  it("or put in one that is already out there", async () => {
    const onInto = vi.fn(), g = { id: "g2", title: "Friends" };
    show({ onInto, fresh: [photo("p1"), photo("p2")], galleries: [g] });
    expect(screen.getByText("Only you can see them.", { exact: false })).toBeInTheDocument();
    await press("Friends");
    expect(onInto).toHaveBeenCalledWith(g);
  });
  it("photos that went straight into a gallery are not asked about again", () => {
    show({ fresh: [photo("p1", { galleries: ["g2"] })], galleries: [{ id: "g2", title: "Friends" }] });
    expect(screen.getByRole("heading", { name: "1 new photo" })).toBeInTheDocument();
    expect(screen.getByText("In “Friends”.", { exact: false })).toBeInTheDocument();
    expect(screen.queryByLabelText("Title")).toBeNull();
  });
  it("picking the same photos twice is an answer, not silence", async () => {
    const onDone = vi.fn();
    show({ already: 3, onDone });
    expect(screen.getByRole("heading", { name: "Nothing new" })).toBeInTheDocument();
    expect(screen.getByText(/3 were already here/)).toBeInTheDocument();
    await press("Dismiss");
    expect(onDone).toHaveBeenCalled();
  });
  it("somebody with photos and no gallery is pointed at the thing this is for", async () => {
    show({ waiting: [photo("p1"), photo("p2", { t: "2026-03-16T08:40:00+08:00" })] });
    expect(screen.getByRole("heading", { name: "2 photos" })).toBeInTheDocument();
    expect(screen.getByLabelText("Title")).toHaveValue("14–16 March");
    expect(screen.queryByRole("button", { name: "Dismiss" })).toBeNull();   // it goes when there is a gallery
    await press("Create"); await flush();
    expect(api.createGallery).toHaveBeenCalledWith(expect.objectContaining({ momentIds: ["p1", "p2"] }));
  });
});

describe("AddPhotos", () => {
  const jpg = (name = "a.jpg") => new File(["x"], name, { type: "image/jpeg" });
  const drag = (type, transfer) => { const e = new Event(type, { bubbles: true, cancelable: true }); e.dataTransfer = { types: ["Files"], files: [], items: [], ...transfer }; fireEvent(window, e); return flush(); };
  it("takes photos dropped anywhere on the page, and says where they will go", async () => {
    const onFiles = vi.fn();
    const { container } = render(AddPhotos, { label: "Add photos to it", into: "“Rome”", onFiles });
    expect(container.querySelector(".over")).toBeNull();
    await drag("dragenter");
    expect(container.querySelector(".over")).toHaveTextContent("Drop to add to “Rome”");
    // Enter and leave fire for every element the pointer crosses on the way.
    await drag("dragenter"); await drag("dragleave");
    expect(container.querySelector(".over")).not.toBeNull();
    await drag("dragleave");
    expect(container.querySelector(".over")).toBeNull();
    await drag("dragenter"); await drag("drop", { files: [jpg(), new File(["x"], "notes.txt", { type: "text/plain" })] });
    expect(onFiles.mock.calls[0][0].map((f) => f.name)).toEqual(["a.jpg"]);
    expect(container.querySelector(".over")).toBeNull();
  });
  it("text dragged across the page is none of its business", async () => {
    const { container } = render(AddPhotos, { onFiles: vi.fn() });
    await drag("dragenter", { types: ["text/plain"] });
    expect(container.querySelector(".over")).toBeNull();
  });
  it("says when nothing in the drop was a photo", async () => {
    const onFiles = vi.fn(), onNothing = vi.fn();
    render(AddPhotos, { onFiles, onNothing });
    await drag("drop", { files: [new File(["x"], "notes.txt", { type: "text/plain" })] });
    expect(onNothing).toHaveBeenCalled(); expect(onFiles).not.toHaveBeenCalled();
  });
  it("the same photo can be picked twice running", async () => {
    // A file input that still holds "a.jpg" fires nothing when "a.jpg" is
    // chosen again, which is what somebody does after removing it by mistake.
    const onFiles = vi.fn();
    render(AddPhotos, { onFiles });
    const input = screen.getByTestId("file-input");
    Object.defineProperty(input, "files", { configurable: true, value: [jpg()] });
    const cleared = vi.spyOn(input, "value", "set");
    await fireEvent.change(input);
    expect(onFiles).toHaveBeenCalledTimes(1);
    expect(cleared).toHaveBeenCalledWith("");
  });
});
