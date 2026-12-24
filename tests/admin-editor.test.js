import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/svelte";
import { tick } from "svelte";

vi.mock("../admin/lib/api.js", async (orig) => {
  const m = await orig();
  return { ...m, api: { ...m.api,
    patch: vi.fn(async (id, body) => ({ id, ...body, galleries: ["g1"], media: {}, tags: body.tags })),
    refreshGoogle: vi.fn(async (id) => ({ id, google: { placeId: "ChIJx", rating: 4.5, ratingCount: 762, type: "Museum", mapsUri: "https://maps.google.com/?cid=3" }, galleries: ["g1"] })),
    patchGallery: vi.fn(async () => ({})),
    remove: vi.fn(async () => ({})),
  } };
});
import { api } from "../admin/lib/api.js";
import MomentEditor from "../admin/MomentEditor.svelte";

const moment = { id: "m1", t: "2026-03-14T08:40:12+08:00", tz: "exif", lat: 1.28, lng: 103.84, place: "Chinatown", caption: "", tags: ["food"], galleries: ["g1"], media: { src: "media/x.webp", w: 1600, h: 1200 }, filename: "a.jpg" };
const galleries = [{ id: "g1", title: "Home", home: true }, { id: "g2", title: "Friends", home: false }];
const flush = () => new Promise((r) => setTimeout(r, 0));
beforeEach(() => { vi.clearAllMocks(); });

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
  it("saving writes fields and gallery membership changes", async () => {
    const onSaved = vi.fn();
    render(MomentEditor, { moment, galleries, onSaved, onClose: () => {} });
    await fireEvent.click(screen.getByLabelText(/Friends/));
    await fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await new Promise((r) => setTimeout(r, 0));
    expect(api.patch).toHaveBeenCalledWith("m1", expect.objectContaining({ place: "Chinatown", tags: ["food"], lat: 1.28, lng: 103.84, t: "2026-03-14T08:40:12+08:00" }));
    expect(api.patchGallery).toHaveBeenCalledWith("g2", { add: ["m1"] });
    expect(onSaved.mock.calls[0][0].galleries.sort()).toEqual(["g1", "g2"]);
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
  it("next keeps what was written and goes on to the next photo", async () => {
    const onStep = vi.fn(), onSaved = vi.fn(), onClose = vi.fn();
    render(MomentEditor, { moment, galleries, steps, onStep, onSaved, onClose });
    expect(screen.getByText("1 of 2")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Previous photo" })).toBeDisabled();
    await write("Kaya toast");
    await fireEvent.click(screen.getByRole("button", { name: "Next photo" })); await flush();
    expect(api.patch).toHaveBeenCalledWith("m1", expect.objectContaining({ captions: [expect.objectContaining({ text: "Kaya toast" })] }));
    expect(onStep).toHaveBeenCalledWith("m2");
    expect(onClose).not.toHaveBeenCalled();
  });
  it("...sends nothing when nothing was changed", async () => {
    const onStep = vi.fn();
    render(MomentEditor, { moment, galleries, steps, onStep });
    await fireEvent.keyDown(window, { key: "ArrowRight" }); await flush();
    expect(onStep).toHaveBeenCalledWith("m2");
    expect(api.patch).not.toHaveBeenCalled();
  });
  it("...and stays put when it could not be kept", async () => {
    api.patch.mockImplementationOnce(async () => { throw new Error("the server is not answering"); });
    const onStep = vi.fn();
    render(MomentEditor, { moment, galleries, steps, onStep });
    await write("Kaya toast");
    await fireEvent.click(screen.getByRole("button", { name: "Next photo" })); await flush();
    expect(onStep).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("the server is not answering");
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
    const onClose = vi.fn();
    const { component, container } = render(MomentEditor, { moment, galleries, onClose });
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
    expect(api.patch).not.toHaveBeenCalled();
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
    const onDeleted = vi.fn();
    render(MomentEditor, { moment, galleries, onDeleted });
    await fireEvent.click(screen.getByRole("button", { name: "Delete photo" }));
    expect(screen.getByText("It leaves every gallery. The original file is kept.")).toBeInTheDocument();
    await fireEvent.click(screen.getByRole("button", { name: "Keep it" }));
    expect(api.remove).not.toHaveBeenCalled();
    await fireEvent.click(screen.getByRole("button", { name: "Delete photo" }));
    await fireEvent.click(screen.getByRole("button", { name: "Delete" })); await flush();
    expect(api.remove).toHaveBeenCalledWith("m1"); expect(onDeleted).toHaveBeenCalledWith("m1");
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

describe("MomentEditor: Google Maps link", () => {
  it("shows the exact link, sends it with the location, and drops it when the coordinates are typed over", async () => {
    const linked = { ...moment, mapsUrl: "https://maps.google.com/?cid=5" };
    const { unmount } = render(MomentEditor, { moment: linked, galleries, onSaved: vi.fn(), onClose: () => {} });
    expect(screen.getByRole("link", { name: /exact place on Google Maps/ })).toHaveAttribute("href", "https://maps.google.com/?cid=5");
    await fireEvent.input(screen.getByLabelText("Caption"), { target: { value: "Mezze" } });
    await fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await new Promise((r) => setTimeout(r, 0));
    expect(api.patch).toHaveBeenCalledWith("m1", expect.objectContaining({ mapsUrl: "https://maps.google.com/?cid=5", lat: 1.28, lng: 103.84 }));
    unmount(); vi.clearAllMocks();
    render(MomentEditor, { moment: linked, galleries, onSaved: vi.fn(), onClose: () => {} });
    await fireEvent.input(screen.getByLabelText("Latitude"), { target: { value: "1.29" } });
    expect(screen.queryByRole("link", { name: /exact place on Google Maps/ })).toBeNull();
    await fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await new Promise((r) => setTimeout(r, 0));
    expect(api.patch).toHaveBeenCalledWith("m1", expect.objectContaining({ mapsUrl: null, lat: 1.29 }));
  });
});

describe("MomentEditor: what Google says", () => {
  it("shows the Google line when known, and asks the server to look again in words", async () => {
    const onSaved = vi.fn();
    render(MomentEditor, { moment: { ...moment, google: { placeId: "ChIJa", rating: 4.2, ratingCount: 120, type: "Cafe", mapsUri: "https://maps.google.com/?cid=2" } }, galleries, onSaved, onClose: () => {} });
    expect(screen.getByText("4.2")).toBeInTheDocument(); expect(screen.getByText(/\(120\)/)).toBeInTheDocument(); expect(screen.getByText(/Cafe/)).toBeInTheDocument();
    // "↻" said nothing about what it would do, or to whom.
    await fireEvent.click(screen.getByRole("button", { name: "Ask Google again" }));
    await new Promise((r) => setTimeout(r, 0));
    expect(api.refreshGoogle).toHaveBeenCalledWith("m1");
    expect(screen.getByText("4.5")).toBeInTheDocument(); expect(screen.getByText(/Museum/)).toBeInTheDocument();
    expect(onSaved).toHaveBeenCalled();
    // Another place than last time, and the photo goes by that one from now on:
    // the next Save used to pin it to the answer that had just been replaced.
    await fireEvent.input(screen.getByLabelText("Caption"), { target: { value: "Laksa" } });
    await fireEvent.click(screen.getByRole("button", { name: "Save" })); await flush();
    expect(api.patch).toHaveBeenCalledWith("m1", expect.objectContaining({ placeId: "ChIJx" }));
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
  it("picking one of your places pins the photo, and Save sends the Place ID", async () => {
    const known = [{ key: "g:ChIJyamo", name: "Yamo", lat: 37.7619, lng: -122.4194, placeId: "ChIJyamo", mapsUrl: "https://maps.google.com/?cid=77", google: { placeId: "ChIJyamo", rating: 4.5, name: "Yamo" }, count: 2 }];
    render(MomentEditor, { moment, galleries, known, onSaved: vi.fn(), onClose: () => {} });
    await fireEvent.click(screen.getByRole("button", { name: "Move it on the map" }));
    await fireEvent.click(screen.getByRole("button", { name: /Yamo/ }));
    expect(screen.getByText(/Pinned to a Google place/)).toBeInTheDocument();
    expect(screen.getByLabelText("Place")).toHaveValue("Yamo");
    await fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await new Promise((r) => setTimeout(r, 0));
    expect(api.patch).toHaveBeenCalledWith("m1", expect.objectContaining({ placeId: "ChIJyamo", lat: 37.7619, lng: -122.4194, place: "Yamo", mapsUrl: "https://maps.google.com/?cid=77" }));
  });
  it("with a caption, the styler appears: a face, a pill, a nudge, and Save sends captionStyle", async () => {
    render(MomentEditor, { moment: { ...moment, caption: "Kaya toast" }, galleries, onSaved: vi.fn(), onClose: () => {} });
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
    await fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await new Promise((r) => setTimeout(r, 0));
    expect(api.patch).toHaveBeenCalledWith("m1", expect.objectContaining({ captions: [expect.objectContaining({ text: "Kaya toast", font: "editorial", bg: "dark", x: 0.51, y: 0.82, rot: -8 })] }));
  });
  it("a few captions on one photo: add, write, style and remove, each keeping its own place", async () => {
    render(MomentEditor, { moment: { ...moment, caption: "Kaya toast" }, galleries, onSaved: vi.fn(), onClose: () => {} });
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
    await fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await new Promise((r) => setTimeout(r, 0));
    expect(api.patch).toHaveBeenCalledWith("m1", expect.objectContaining({ captions: [
      expect.objectContaining({ text: "Kaya toast", y: 0.82 }),
      expect.objectContaining({ text: "6am, before the queue", font: "retro", y: 0.68 }),   // stacked above the first, not on top of it
    ] }));
    // choosing the first one puts the controls back on it; Remove drops the chosen one
    await fireEvent.click(screen.getByRole("button", { name: /^1\. Kaya toast/ }));
    expect(screen.getByLabelText("Caption 1 of 2")).toHaveValue("Kaya toast");
    await fireEvent.click(screen.getByRole("button", { name: "Remove caption 1" }));
    expect(screen.getByLabelText("Caption")).toHaveValue("6am, before the queue");
    expect(screen.getByTestId("caption-frame").querySelectorAll(".cap")).toHaveLength(1);
  });
  it("a caption nobody wrote anything in is not sent", async () => {
    render(MomentEditor, { moment: { ...moment, caption: "Kaya toast" }, galleries, onSaved: vi.fn(), onClose: () => {} });
    await fireEvent.click(screen.getByRole("button", { name: "+ caption" }));
    await fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await new Promise((r) => setTimeout(r, 0));
    expect(api.patch).toHaveBeenCalledWith("m1", expect.objectContaining({ captions: [expect.objectContaining({ text: "Kaya toast" })] }));
  });
  it("Straighten puts a tilted caption upright again", async () => {
    render(MomentEditor, { moment: { ...moment, caption: "Kaya toast", captionStyle: { rot: -12 } }, galleries, onSaved: vi.fn(), onClose: () => {} });
    expect(screen.getByLabelText("Tilt")).toHaveValue("-12");
    await fireEvent.click(screen.getByRole("button", { name: "Straighten" }));
    expect(screen.getByLabelText("Tilt")).toHaveValue("0");
    expect(screen.queryByRole("button", { name: "Straighten" })).toBeNull();
  });
  it("no caption, no controls for one; written from scratch it starts plain, and Reset returns it there", async () => {
    // A style with nothing written in it is not a caption, so it does not come back with the words.
    render(MomentEditor, { moment: { ...moment, caption: "", captionStyle: { font: "editorial" } }, galleries, onSaved: vi.fn(), onClose: () => {} });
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
    await fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await new Promise((r) => setTimeout(r, 0));
    expect(api.patch).toHaveBeenCalledWith("m1", expect.objectContaining({ captions: [{ text: "Now with words", x: 0.5, y: 0.82, rot: 0, font: "clean", size: "m", bg: "none", ink: "light", align: "center" }] }));
  });
  it("Unpin clears the pin; typing coordinates does too", async () => {
    render(MomentEditor, { moment: { ...moment, placeId: "ChIJold", google: { placeId: "ChIJold", name: "Old Place", rating: 4 } }, galleries, onSaved: vi.fn(), onClose: () => {} });
    expect(screen.getByText(/Pinned to a Google place/)).toHaveTextContent("Old Place");
    await fireEvent.click(screen.getByRole("button", { name: "Unpin" }));
    expect(screen.queryByText(/Pinned to a Google place/)).toBeNull();
    await fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await new Promise((r) => setTimeout(r, 0));
    expect(api.patch).toHaveBeenCalledWith("m1", expect.objectContaining({ placeId: null }));
  });
});
