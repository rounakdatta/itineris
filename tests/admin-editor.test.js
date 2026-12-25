import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/svelte";
import { tick } from "svelte";

vi.mock("../admin/lib/api.js", async (orig) => {
  const m = await orig();
  return { ...m, api: { ...m.api, refreshGoogle: vi.fn() } };
});
import { api } from "../admin/lib/api.js";
import MomentEditor from "../admin/MomentEditor.svelte";

const moment = { id: "m1", t: "2026-03-14T08:40:12+08:00", tz: "exif", lat: 1.28, lng: 103.84, place: "Chinatown", caption: "", tags: ["food"], galleries: ["g1"], media: { src: "media/x.webp", w: 1600, h: 1200 }, filename: "a.jpg" };
const galleries = [{ id: "g1", title: "Home", home: true }, { id: "g2", title: "Friends", home: false }];
const flush = () => new Promise((r) => setTimeout(r, 0));
// What Google says now, about the photo as the server has it.
const google = { placeId: "ChIJx", rating: 4.5, ratingCount: 762, type: "Museum", mapsUri: "https://maps.google.com/?cid=3" };
const press = (name) => fireEvent.click(screen.getByRole("button", { name }));
const spot = { lat: 1.28, lng: 103.84, mapsUrl: null, placeId: null };
beforeEach(() => { vi.clearAllMocks(); api.refreshGoogle.mockImplementation(async () => ({ ...moment, google })); });

describe("MomentEditor", () => {
  it("a video shows a still, never the .mp4 an <img> cannot draw, and says it is one", () => {
    const video = { ...moment, media: { type: "video", src: "media/abc-1280.mp4", w: 720, h: 1280, poster: "media/abc-1600.webp", medium: "media/abc-960.webp", thumb: "media/abc-400.webp", duration: 12 }, caption: "Spice level 7" };
    render(MomentEditor, { moment: video, galleries });
    // One picture, the one the words go on. There used to be a thumbnail as
    // well, which was the same photo again with nothing on it.
    const frame = screen.getByTestId("caption-frame");
    expect(document.querySelectorAll(".sheet img")).toHaveLength(1);
    expect(frame.querySelector("img.photo").getAttribute("src")).toBe("/media/abc-960.webp");
    expect(frame.querySelector(".vid")).not.toBeNull();                                 // marked as a video
  });
  it("a queued item with no poster yet shows a placeholder rather than a broken image", () => {
    const queued = { ...moment, media: { type: "video", src: "", w: 0, h: 0 } };
    const { container } = render(MomentEditor, { moment: queued, pending: true, galleries });
    expect(container.querySelector(".sheet img")).toBeNull();
    // Drawn, not an emoji: a machine with no emoji font renders one as a
    // tofu box, and even where they do render they sit badly next to the SVGs
    // the rest of the app uses.
    expect(container.querySelector(".frame .none svg")).not.toBeNull();
    expect(container.querySelector(".frame .none").textContent.trim()).toBe("");
  });
  it("shows the photo's local time in a native picker with its offset", () => {
    render(MomentEditor, { moment, galleries });
    expect(document.querySelector('input[type="datetime-local"]').value).toBe("2026-03-14T08:40");
    expect(document.querySelector("select").value).toBe("+08:00");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });
  it("tags: Enter adds, chip removes, suggestions offered", async () => {
    render(MomentEditor, { moment, galleries, suggestions: ["food", "night", "run"] });
    const input = screen.getByLabelText("Add a tag");
    await fireEvent.input(input, { target: { value: "Night" } });
    await fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByRole("button", { name: "remove night" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "+ run" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  });
  it("saving says what was changed and nothing else, and is done with it", async () => {
    // It used to say all of it, as this page last knew it: an open sheet put
    // back whatever had been written somewhere else in the meantime.
    const onSave = vi.fn(), onClose = vi.fn();
    render(MomentEditor, { moment, galleries, onSave, onClose });
    await fireEvent.click(screen.getByLabelText(/Friends/));
    await fireEvent.click(screen.getByLabelText(/Home/));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onSave.mock.calls).toEqual([[{ into: { g1: false, g2: true } }]]);
    expect(onClose).toHaveBeenCalledTimes(1);                                          // there and then: no network in it
  });
  it("what cannot be right is said while there is a sheet to say it on", async () => {
    const onSave = vi.fn(), onClose = vi.fn();
    render(MomentEditor, { moment, galleries, onSave, onClose });
    const lat = screen.getByLabelText("Latitude"), alert = () => screen.getByRole("alert");
    await fireEvent.input(lat, { target: { value: "" } }); await press("Save");
    expect(alert()).toHaveTextContent("Give both latitude and longitude, or neither.");
    await fireEvent.input(lat, { target: { value: "128" } }); await press("Save");
    expect(alert()).toHaveTextContent("Latitude goes from -90 to 90");
    await fireEvent.input(lat, { target: { value: "1,28" } }); await press("Save");
    expect(alert()).toHaveTextContent("Latitude goes from -90 to 90");
    expect(onSave).not.toHaveBeenCalled(); expect(onClose).not.toHaveBeenCalled();
    await fireEvent.input(lat, { target: { value: "1.3" } }); await press("Save");
    expect(onSave).toHaveBeenCalledWith({ spot: { ...spot, lat: 1.3 } });
  });
  it("taken off the map, it is said to be nowhere", async () => {
    const onSave = vi.fn();
    render(MomentEditor, { moment: { ...moment, mapsUrl: "https://maps.google.com/?cid=5" }, galleries, onSave });
    for (const name of ["Latitude", "Longitude"]) await fireEvent.input(screen.getByLabelText(name), { target: { value: "" } });
    await press("Save");
    expect(onSave).toHaveBeenCalledWith({ spot: { lat: null, lng: null, mapsUrl: null, placeId: null } });
  });
  it("a tag still being typed counts", async () => {
    // Ctrl+Enter saved everything but the word under the cursor, and Escape
    // threw it away without asking.
    const onSave = vi.fn(), onClose = vi.fn();
    render(MomentEditor, { moment, galleries, onSave, onClose });
    const tag = screen.getByLabelText("Add a tag");
    await fireEvent.input(tag, { target: { value: " Night," } });
    await fireEvent.keyDown(tag, { key: "Escape" });
    expect(screen.getByText("Save what you changed?")).toBeInTheDocument(); expect(onClose).not.toHaveBeenCalled();
    await fireEvent.keyDown(tag, { key: "Escape" });
    await fireEvent.keyDown(tag, { key: "Enter", ctrlKey: true });
    expect(onSave).toHaveBeenCalledWith({ tags: ["food", "night"] }); expect(onClose).toHaveBeenCalledTimes(1);
  });
  it("changing the offset rewrites the stored time", async () => {
    render(MomentEditor, { moment, galleries });
    await fireEvent.change(document.querySelector("select"), { target: { value: "+05:30" } });
    expect(document.querySelector("code")).toHaveTextContent("2026-03-14T08:40:12+05:30");
  });
  it("says what is missing next to the field that fixes it, not as an alarm at the top", () => {
    // Every photo off a phone arrives with no GPS and no zone. Two orange
    // warning badges at the top of the editor meant opening ANY photo opened
    // with two alarms about its perfectly ordinary state.
    const { container } = render(MomentEditor, { moment: { ...moment, lat: null, lng: null, tz: "unknown" }, galleries });
    expect(container.querySelector(".badge.warn")).toBeNull();
    expect(screen.getByText(/No GPS in this photo, so it stays off the map until you place it/)).toBeInTheDocument();
    expect(screen.getByText(/the photo did not say/)).toBeInTheDocument();
    // ...and a photo that has both says neither.
    const clean = render(MomentEditor, { moment, galleries });
    expect(clean.container.querySelector(".says")).toBeNull();
  });
  it("offers the places either side of it by name, and one press is enough", async () => {
    const merlion = { id: "p", lat: 1.3, lng: 103.9, place: "Merlion" };
    const { unmount } = render(MomentEditor, { moment: { ...moment, place: "", lat: null, lng: null }, galleries, neighbours: { prev: merlion, next: { id: "n", lat: 1.4, lng: 103.7, place: "" } } });
    // "use previous photo's location" made somebody go and look which that was.
    expect(screen.getByRole("button", { name: "Where the next one was" })).toBeInTheDocument();
    await fireEvent.click(screen.getByRole("button", { name: "Also at Merlion" }));
    expect(screen.getByPlaceholderText("1.2829").value).toBe("1.3");
    expect(screen.getByPlaceholderText("103.8443").value).toBe("103.9");
    expect(screen.getByLabelText("Place")).toHaveValue("Merlion");
    unmount();
    // Both sides in the same spot is one answer, not two buttons for it.
    render(MomentEditor, { moment: { ...moment, lat: null, lng: null }, galleries, neighbours: { prev: merlion, next: { ...merlion, id: "n" } } });
    expect(screen.getAllByRole("button", { name: /Also at/ })).toHaveLength(1);
  });
  it("the map is one press away, and the button says what it is for", async () => {
    const { unmount } = render(MomentEditor, { moment: { ...moment, lat: null, lng: null }, galleries });
    expect(screen.queryByRole("application")).toBeNull();
    await fireEvent.click(screen.getByRole("button", { name: "Pick on map" }));
    expect(screen.getByRole("application")).toBeInTheDocument();
    unmount();
    render(MomentEditor, { moment, galleries });                                          // this one is on the map already
    await fireEvent.click(screen.getByRole("button", { name: "Move it on the map" }));
    expect(screen.getByRole("application")).toBeInTheDocument();
    await fireEvent.click(screen.getByRole("button", { name: "Hide the map" }));
    expect(screen.queryByRole("application")).toBeNull();
  });
});

describe("MomentEditor: a whole trip in one sitting", () => {
  const steps = { prev: null, next: "m2", at: 1, of: 2 };
  const write = (text) => fireEvent.input(screen.getByLabelText("Caption"), { target: { value: text } });
  it("next says what was written and goes on, without waiting for anybody", async () => {
    const onStep = vi.fn(), onSave = vi.fn(), onClose = vi.fn();
    render(MomentEditor, { moment, galleries, steps, onStep, onSave, onClose });
    expect(screen.getByText("1 of 2")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Previous photo" })).toBeDisabled();
    await write("Kaya toast");
    fireEvent.click(screen.getByRole("button", { name: "Next photo" }));
    expect(onSave.mock.calls).toEqual([[{ captions: [expect.objectContaining({ text: "Kaya toast" })] }]]);
    expect(onStep).toHaveBeenCalledWith("m2");
    expect(onClose).not.toHaveBeenCalled();
  });
  it("...says nothing when nothing was changed", async () => {
    const onStep = vi.fn(), onSave = vi.fn();
    render(MomentEditor, { moment, galleries, steps, onStep, onSave });
    await fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(onStep).toHaveBeenCalledWith("m2");
    expect(onSave).not.toHaveBeenCalled();
  });
  it("...and stays put on something that cannot be right", async () => {
    const onStep = vi.fn(), onSave = vi.fn();
    render(MomentEditor, { moment, galleries, steps, onStep, onSave });
    await write("Kaya toast"); await fireEvent.input(screen.getByLabelText("Longitude"), { target: { value: "" } });
    await press("Next photo");
    expect(onStep).not.toHaveBeenCalled(); expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("Give both");
    expect(screen.getByLabelText("Caption")).toHaveValue("Kaya toast");
  });
  it("arrow keys belong to the words while somebody is writing them", async () => {
    const onStep = vi.fn();
    render(MomentEditor, { moment, galleries, steps, onStep });
    await fireEvent.keyDown(screen.getByLabelText("Caption"), { key: "ArrowRight" });
    expect(onStep).not.toHaveBeenCalled();
  });
  it("leaving with unsaved words asks, whichever way out was taken", async () => {
    // Escape, the cross and a press outside all used to throw them away
    // without a word.
    const onClose = vi.fn(), onSave = vi.fn();
    const { component, container } = render(MomentEditor, { moment, galleries, onClose, onSave });
    await write("Kaya toast");
    await fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.getByRole("alert")).toHaveTextContent("Save what you changed?");
    expect(onClose).not.toHaveBeenCalled();
    await fireEvent.keyDown(window, { key: "Escape" });                                   // Escape undoes one layer: back to the photo
    expect(screen.queryByRole("alert")).toBeNull();
    await fireEvent.click(container.querySelector(".scrim"));
    expect(screen.getByRole("alert")).toBeInTheDocument();
    await fireEvent.keyDown(window, { key: "Escape" });
    // An impatient double press on the cross is still only a question, and so
    // is the phone's back gesture, which comes through here too.
    await fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(component.leave()).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
    await tick();
    await fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSave).not.toHaveBeenCalled();
  });
  // Every shape a photo has been stored in is one somebody may only be looking
  // at. A time without seconds came back out of the fields with them, so
  // opening such a photo and closing it asked to save nothing.
  it.each([
    ["as they are stored now", {}],
    ["a time without seconds", { t: "2026-03-18T11:00+08:00" }],
    ["a caption from before there could be several", { caption: "Kaya toast", captionStyle: { font: "retro", y: 0.4 } }],
    ["several captions", { caption: "One", captions: [{ text: "One", rot: -8 }, { text: "Two", x: 0.2 }] }],
    ["known to Google, never pinned", { google: { placeId: "ChIJx", rating: 4.7 } }],
    ["nowhere, called nothing, in nothing", { lat: null, lng: null, place: null, caption: null, tags: [], galleries: undefined }],
  ])("nothing changed, nothing asked: %s", async (_, stored) => {
    const onClose = vi.fn();
    render(MomentEditor, { moment: { ...moment, ...stored }, galleries, onClose });
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    await fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
  it("delete asks on the photo itself, and says what is kept", async () => {
    vi.stubGlobal("confirm", () => { throw new Error("window.confirm is not a design"); });
    const onDelete = vi.fn(async () => {});
    render(MomentEditor, { moment, galleries, onDelete });
    await press("Delete photo");
    expect(screen.getByText("It leaves every gallery. The original file is kept.")).toBeInTheDocument();
    await press("Keep it");
    expect(onDelete).not.toHaveBeenCalled();
    await press("Delete photo");
    onDelete.mockImplementationOnce(async () => { throw new Error("The server is not answering."); });
    await press("Delete"); await flush();
    expect(screen.getByRole("alert")).toHaveTextContent("The server is not answering.");
    await press("Delete"); await flush();
    expect(onDelete).toHaveBeenCalledTimes(2); expect(screen.queryByRole("alert")).toBeNull();
  });
  it("links to the photo as everybody else sees it, once somebody can", () => {
    const { unmount } = render(MomentEditor, { moment, galleries });
    expect(screen.getByRole("link", { name: "See it live" })).toHaveAttribute("href", "http://localhost:3000/#m/m1");
    unmount();
    render(MomentEditor, { moment: { ...moment, galleries: [] }, galleries });
    expect(screen.queryByRole("link", { name: "See it live" })).toBeNull();
    expect(screen.getByText("Only you can see this photo.")).toBeInTheDocument();
  });
});

describe("MomentEditor: the photo changes underneath", () => {
  // `moment` is read from the library, which goes on being read while somebody
  // is writing. A photo only looked at asked to be saved, and Next put the old
  // words back over the ones that had just been saved.
  const write = (text) => fireEvent.input(screen.getByLabelText("Caption"), { target: { value: text } });
  it("what was only looked at is not put back over what is there now", async () => {
    const onSave = vi.fn(), onStep = vi.fn(), steps = { prev: null, next: "m2", at: 1, of: 2 };
    const { rerender } = render(MomentEditor, { moment, galleries, steps, onSave, onStep });
    await rerender({ moment: { ...moment, caption: "Saved a moment ago", place: "Maxwell", galleries: [] } });
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    await press("Next photo");
    expect(onStep).toHaveBeenCalled(); expect(onSave).not.toHaveBeenCalled();
  });
  it("it lands while it is open: the sheet stays, the words too, and the rest is what the server read off the file", async () => {
    const onSave = vi.fn(), queued = { ...moment, id: "queue-1", place: "", tags: [], galleries: ["g1"], lat: null, lng: null, media: { src: "", type: "video", w: 0, h: 0 } };
    const { rerender, container } = render(MomentEditor, { moment: queued, pending: true, galleries, onSave });
    const sheet = container.querySelector(".sheet");
    expect(screen.getByText("Waiting to upload")).toBeInTheDocument();
    await write("Half a sentence about"); await fireEvent.click(screen.getByLabelText(/Friends/));
    await fireEvent.input(screen.getByLabelText("Add a tag"), { target: { value: "night" } }); await fireEvent.keyDown(screen.getByLabelText("Add a tag"), { key: "Enter" });
    await rerender({ pending: false, moment: { ...moment, id: "m9", t: "2026-03-14T07:00:00+08:00", place: "Merlion", tags: ["run"], galleries: ["g1"] } });
    expect(container.querySelector(".sheet")).toBe(sheet);
    expect(screen.getByLabelText("Caption")).toHaveValue("Half a sentence about");
    expect(screen.getByLabelText("Place")).toHaveValue("Merlion");
    expect(screen.getByLabelText("Latitude")).toHaveValue("1.28");                      // a video's own GPS, which only the server can read
    expect(document.querySelector('input[type="datetime-local"]').value).toBe("2026-03-14T07:00");
    expect(screen.queryByText("Waiting to upload")).toBeNull();
    await press("Save");
    expect(onSave).toHaveBeenCalledWith({ captions: [expect.objectContaining({ text: "Half a sentence about" })], tags: ["run", "night"], into: { g2: true } });
  });
});

describe("MomentEditor: Google Maps link", () => {
  it("shows the exact link, and drops it when the coordinates are typed over", async () => {
    const linked = { ...moment, mapsUrl: "https://maps.google.com/?cid=5" }, onSave = vi.fn();
    render(MomentEditor, { moment: linked, galleries, onSave });
    expect(screen.getByRole("link", { name: /exact place on Google Maps/ })).toHaveAttribute("href", "https://maps.google.com/?cid=5");
    await fireEvent.input(screen.getByLabelText("Latitude"), { target: { value: "1.29" } });
    expect(screen.queryByRole("link", { name: /exact place on Google Maps/ })).toBeNull();
    await press("Save");
    expect(onSave).toHaveBeenCalledWith({ spot: { ...spot, lat: 1.29 } });
  });
});

describe("MomentEditor: what Google says", () => {
  const cafe = { placeId: "ChIJa", rating: 4.2, ratingCount: 120, type: "Cafe", mapsUri: "https://maps.google.com/?cid=2" };
  it("shows the Google line when known, and asks the server to look again in words", async () => {
    const onGoogle = vi.fn(), onSave = vi.fn();
    render(MomentEditor, { moment: { ...moment, google: cafe }, galleries, onGoogle, onSave });
    expect(screen.getByText("4.2")).toBeInTheDocument(); expect(screen.getByText(/\(120\)/)).toBeInTheDocument(); expect(screen.getByText(/Cafe/)).toBeInTheDocument();
    // "↻" said nothing about what it would do, or to whom.
    await press("Ask Google again"); await flush();
    expect(api.refreshGoogle).toHaveBeenCalledWith("m1");
    expect(screen.getByText("4.5")).toBeInTheDocument(); expect(screen.getByText(/Museum/)).toBeInTheDocument();
    expect(onGoogle).toHaveBeenCalledWith(expect.objectContaining({ id: "m1", google }));
    // Another place than last time is what it is now, not something to save.
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    // Called something of one's own, it stays pinned to the answer on show.
    await fireEvent.input(screen.getByLabelText("Place"), { target: { value: "The laksa place" } });
    await press("Save");
    expect(onSave).toHaveBeenCalledWith({ place: "The laksa place", spot: { ...spot, placeId: "ChIJx" } });
  });
  it("a place picked while Google is being asked about the last one is the one that counts", async () => {
    let answer; api.refreshGoogle.mockImplementation(() => new Promise((ok) => { answer = () => ok({ ...moment, placeId: "ChIJa", google: cafe }); }));
    const known = [{ key: "g:ChIJyamo", name: "Yamo", lat: 37.7619, lng: -122.4194, placeId: "ChIJyamo", mapsUrl: null, google: { placeId: "ChIJyamo", rating: 4.8, name: "Yamo" }, count: 2 }], onSave = vi.fn();
    render(MomentEditor, { moment: { ...moment, placeId: "ChIJa", google: cafe }, galleries, known, onSave });
    await press("Ask Google again");
    await press("Move it on the map"); await fireEvent.click(await screen.findByRole("button", { name: /Yamo/ }));
    answer(); await flush();
    expect(screen.getByText("4.8")).toBeInTheDocument();
    await press("Save");
    expect(onSave).toHaveBeenCalledWith({ place: "Yamo", spot: { lat: 37.7619, lng: -122.4194, mapsUrl: null, placeId: "ChIJyamo" } });
  });
  it("nobody answering is said where it was asked", async () => {
    api.refreshGoogle.mockImplementation(async () => { throw new Error("The server is not answering."); });
    render(MomentEditor, { moment, galleries });
    await press("Ask Google about it"); await flush();
    expect(screen.getByText("The server is not answering.")).toBeInTheDocument();
  });
  it("keeps its own bookkeeping to itself when there is nothing to say", () => {
    // "Google: not looked up yet" appeared on every photo with no place named
    // yet -- which is every photo, to begin with. There is nothing to look up
    // and nothing to do about it; it was just plumbing on show.
    render(MomentEditor, { moment: { ...moment, place: "", google: null }, galleries, onClose: () => {} });
    expect(screen.queryByText(/not looked up yet/)).toBeNull();
    expect(screen.queryByTitle(/Ask Google about this place again/)).toBeNull();
  });
  it("...but offers the lookup as soon as there is a place to look up", () => {
    render(MomentEditor, { moment: { ...moment, place: "Chinatown Complex", google: null }, galleries, onClose: () => {} });
    expect(screen.getByTitle(/Ask Google about this place again/)).toBeInTheDocument();
  });
  it("a photo moved somewhere else does not take the last place's stars along", async () => {
    const known = [{ key: "n:laksa", name: "328 Katong Laksa", lat: 1.305, lng: 103.905, placeId: null, mapsUrl: null, google: null, count: 1 }];
    const was = { ...moment, placeId: "ChIJa", google: { placeId: "ChIJa", rating: 4.2, ratingCount: 120, type: "Cafe" } };
    render(MomentEditor, { moment: was, galleries, known, onClose: () => {} });
    const place = screen.getByLabelText("Place"), stars = () => screen.queryByText("4.2"), ask = () => screen.queryByTitle(/Ask Google about this place again/);
    // Called something of one's own, a pinned place is still that place. Google
    // would be asked about the name that was saved, though, so not yet.
    await fireEvent.input(place, { target: { value: "Ah Ma's café" } });
    expect(stars()).toBeInTheDocument(); expect(ask()).toBeNull();
    await fireEvent.input(place, { target: { value: "Chinatown" } });
    expect(ask()).toBeInTheDocument();
    await fireEvent.click(screen.getByRole("button", { name: "Move it on the map" }));
    await fireEvent.click(await screen.findByRole("button", { name: "328 Katong Laksa" }));
    expect(place).toHaveValue("328 Katong Laksa");
    expect(stars()).toBeNull(); expect(ask()).toBeNull();
  });
});

describe("MomentEditor: pinned to a Google place", () => {
  it("picking one of your places pins the photo, and Save says so", async () => {
    const known = [{ key: "g:ChIJyamo", name: "Yamo", lat: 37.7619, lng: -122.4194, placeId: "ChIJyamo", mapsUrl: "https://maps.google.com/?cid=77", google: { placeId: "ChIJyamo", rating: 4.5, name: "Yamo" }, count: 2 }];
    const onSave = vi.fn();
    render(MomentEditor, { moment, galleries, known, onSave });
    await fireEvent.click(screen.getByRole("button", { name: "Move it on the map" }));
    await fireEvent.click(screen.getByRole("button", { name: /Yamo/ }));
    expect(screen.getByText(/Pinned to a Google place/)).toBeInTheDocument();
    expect(screen.getByLabelText("Place")).toHaveValue("Yamo");
    await press("Save");
    expect(onSave).toHaveBeenCalledWith({ place: "Yamo", spot: { placeId: "ChIJyamo", lat: 37.7619, lng: -122.4194, mapsUrl: "https://maps.google.com/?cid=77" } });
  });
  it("with a caption, the styler appears: a face, a pill, a nudge, and Save says all of it", async () => {
    const onSave = vi.fn();
    render(MomentEditor, { moment: { ...moment, caption: "Kaya toast" }, galleries, onSave });
    expect(screen.getByTestId("caption-frame").querySelector(".cap")).toHaveTextContent("Kaya toast");
    // twelve faces, in three labelled moods, each chip written in the face it offers
    const picker = screen.getByRole("group", { name: "Font" });
    expect(picker.querySelectorAll("button")).toHaveLength(12);
    expect([...picker.querySelectorAll(".glabel")].map((e) => e.textContent)).toEqual(["Plain", "Classic", "Playful"]);
    expect(screen.getByRole("button", { name: "Punchy" }).getAttribute("style")).toContain("Shrikhand");
    await fireEvent.click(screen.getByRole("button", { name: "Editorial" }));
    await fireEvent.click(screen.getByRole("button", { name: "Dark" }));
    await fireEvent.keyDown(screen.getByRole("button", { name: /Caption\. Drag/ }), { key: "ArrowRight" });
    expect(screen.getByRole("button", { name: "Editorial" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("caption-frame").querySelector(".cap").getAttribute("style")).toContain("Playfair Display");
    // tilt: the slider and Straighten
    await fireEvent.input(screen.getByLabelText("Tilt"), { target: { value: "-8" } });
    expect(screen.getByTestId("caption-frame").querySelector(".cap").getAttribute("style").replace(/\s/g, "")).toContain("--cap-rot:-8deg");
    await press("Save");
    expect(onSave).toHaveBeenCalledWith({ captions: [expect.objectContaining({ text: "Kaya toast", font: "editorial", bg: "dark", x: 0.51, y: 0.82, rot: -8 })] });
  });
  it("a few captions on one photo: add, write, style and remove, each keeping its own place", async () => {
    const onSave = vi.fn();
    render(MomentEditor, { moment: { ...moment, caption: "Kaya toast" }, galleries, onSave });
    expect(screen.getByLabelText("Caption")).toHaveValue("Kaya toast");
    await fireEvent.click(screen.getByRole("button", { name: "+ caption" }));
    expect(screen.getByLabelText("Caption 2 of 2")).toHaveValue("");                       // the new one is empty and chosen
    await fireEvent.input(screen.getByLabelText("Caption 2 of 2"), { target: { value: "6am, before the queue" } });
    await fireEvent.click(screen.getByRole("button", { name: "Retro" }));   // a playful face
    const shown = [...screen.getByTestId("caption-frame").querySelectorAll(".cap")];
    expect(shown.map((c) => c.textContent.trim())).toEqual(["Kaya toast", "6am, before the queue"]);
    expect(shown[1].getAttribute("style")).toContain("Pacifico");                          // ...and wears it
    expect(shown[1].classList.contains("selected")).toBe(true);                            // the chosen one owns the handle
    expect(shown[0].querySelector(".turn")).toBeNull();
    await press("Save");
    expect(onSave).toHaveBeenCalledWith({ captions: [
      expect.objectContaining({ text: "Kaya toast", y: 0.82 }),
      expect.objectContaining({ text: "6am, before the queue", font: "retro", y: 0.68 }),   // stacked above the first, not on top of it
    ] });
    // choosing the first one puts the controls back on it; Remove drops the chosen one
    await fireEvent.click(screen.getByRole("button", { name: /^1\. Kaya toast/ }));
    expect(screen.getByLabelText("Caption 1 of 2")).toHaveValue("Kaya toast");
    await fireEvent.click(screen.getByRole("button", { name: "Remove caption 1" }));
    expect(screen.getByLabelText("Caption")).toHaveValue("6am, before the queue");
    expect(screen.getByTestId("caption-frame").querySelectorAll(".cap")).toHaveLength(1);
  });
  it("a caption nobody wrote anything in is not a change", async () => {
    render(MomentEditor, { moment: { ...moment, caption: "Kaya toast" }, galleries });
    await press("+ caption");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });
  it("Straighten puts a tilted caption upright again", async () => {
    render(MomentEditor, { moment: { ...moment, caption: "Kaya toast", captionStyle: { rot: -12 } }, galleries });
    expect(screen.getByLabelText("Tilt")).toHaveValue("-12");
    await fireEvent.click(screen.getByRole("button", { name: "Straighten" }));
    expect(screen.getByLabelText("Tilt")).toHaveValue("0");
    expect(screen.queryByRole("button", { name: "Straighten" })).toBeNull();
  });
  it("no caption, no controls for one; written from scratch it starts plain, and Reset returns it there", async () => {
    // A style with nothing written in it is not a caption, so it does not come back with the words.
    const onSave = vi.fn();
    render(MomentEditor, { moment: { ...moment, caption: "", captionStyle: { font: "editorial" } }, galleries, onSave });
    // The photo is there from the start, with a place on it for the words.
    const frame = screen.getByTestId("caption-frame");
    expect(frame.querySelector(".cap")).toBeNull(); expect(screen.queryByRole("group", { name: "Font" })).toBeNull();
    await fireEvent.click(screen.getByRole("button", { name: "Write on it" }));
    expect(screen.getByLabelText("Caption")).toHaveFocus();
    await fireEvent.input(screen.getByLabelText("Caption"), { target: { value: "Now with words" } });
    expect(frame.querySelector(".cap")).toHaveTextContent("Now with words");
    expect(screen.queryByRole("button", { name: "Write on it" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reset" })).toBeNull();                    // nothing to reset yet
    expect(screen.getByRole("button", { name: "Clean" })).toHaveAttribute("aria-pressed", "true");
    await fireEvent.click(screen.getByRole("button", { name: "Elegant" }));
    await fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(screen.queryByRole("button", { name: "Reset" })).toBeNull();
    await press("Save");
    expect(onSave).toHaveBeenCalledWith({ captions: [{ text: "Now with words", x: 0.5, y: 0.82, rot: 0, font: "clean", size: "m", bg: "none", ink: "light", align: "center" }] });
  });
  it("Unpin clears the pin", async () => {
    const onSave = vi.fn();
    render(MomentEditor, { moment: { ...moment, placeId: "ChIJold", google: { placeId: "ChIJold", name: "Old Place", rating: 4 } }, galleries, onSave });
    expect(screen.getByText(/Pinned to a Google place/)).toHaveTextContent("Old Place");
    await fireEvent.click(screen.getByRole("button", { name: "Unpin" }));
    expect(screen.queryByText(/Pinned to a Google place/)).toBeNull();
    await press("Save");
    expect(onSave).toHaveBeenCalledWith({ spot });
  });
});
